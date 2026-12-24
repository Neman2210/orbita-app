import Foundation
import WebKit

struct CampusAnswer: Sendable {
    let status: Int
    /// Адрес после перенаправлений. Истёкшая сессия: статус 200, а адрес уже страницы входа.
    let finalURL: URL
    let contentType: String
    let body: Data
}

/// Сессия кампуса и чтение с ней: только GET, каждое перенаправление проверяется до перехода.
/// Образец поведения: electron/ipc/campusReader.ts. Cookies живут в своём постоянном хранилище WebKit, ни страница
/// приложения, ни запросы к другим сайтам их не видят. Содержимое ответов нигде не пишется.
@MainActor
final class CampusSession {
    /// Постоянный: по нему WebKit находит ту же сессию после перезапуска.
    private static let storeId = UUID(uuidString: "590F67A3-4C83-4E06-B48B-2B6CD069143A")!
    /// Один на окно входа и на чтение: сайт видит одно и то же устройство.
    static let userAgent =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1"
    private static let maxRedirects = 5
    /// Короче минуты: столько ждёт загрузчик.
    private static let timeoutMs = 45_000
    private static let probeTimeoutMs = 15_000

    let store = WKWebsiteDataStore(forIdentifier: CampusSession.storeId)
    private var running: [UUID: Task<Result<CampusAnswer, Problem>, Never>] = [:]
    /// Меняется при выходе: ответ прежней сессии не должен вернуть её cookies.
    private var generation = 0

    func get(_ path: String, timeoutMs: Int = CampusSession.timeoutMs) async -> Result<CampusAnswer, Problem> {
        guard CampusRules.isReadable(path), let url = URL(string: CampusRules.origin + path) else { return .failure(.foreign) }
        let own = generation
        let task = Task { await withDeadline(milliseconds: timeoutMs) { try await self.follow(url, generation: own) } }
        let id = UUID()
        running[id] = task
        defer { running[id] = nil }
        let result = await task.value
        if case .failure(.failed) = result, !HttpClient.isOnline { return .failure(.offline) }
        return result
    }

    func signInState() async -> SignInState {
        guard case .success(let answer) = await get(CampusRules.probePath, timeoutMs: Self.probeTimeoutMs) else { return .unknown }
        return SignInState(status: answer.status, finalURL: answer.finalURL, contentType: answer.contentType)
    }

    /// Обрывает чтение и стирает сессию. `false`: что-то осталось.
    func clear() async -> Bool {
        generation += 1
        running.values.forEach { $0.cancel() }
        await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        guard let left = try? await savedCookies() else { return false }
        return left.isEmpty
    }

    private func follow(_ start: URL, generation own: Int) async throws -> CampusAnswer {
        var url = start
        for hop in 0... {
            let cookies = try await savedCookies().filter { cookie in
                CampusRules.isOwnCookie(domain: cookie.domain, path: cookie.path, for: url) && (cookie.expiresDate ?? .distantFuture) > .now
            }
            var request = URLRequest(url: url)
            request.httpShouldHandleCookies = false
            request.setValue(HTTPCookie.requestHeaderFields(with: cookies)["Cookie"], forHTTPHeaderField: "Cookie")
            request.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
            request.setValue("ru", forHTTPHeaderField: "Accept-Language")
            let (response, body) = try await CampusHop.load(request)
            guard own == generation else { throw CancellationError() }

            let target = HttpRules.isRedirect(response.statusCode)
                ? response.value(forHTTPHeaderField: "Location").flatMap { URL(string: $0, relativeTo: url)?.absoluteURL }
                : nil
            if let target {
                guard CampusRules.isCampus(target) else { throw Problem.foreign }
                // Дальше не идём и cookies не берём: `/auth/clear` стёр бы и сессию, которую владелец мог получить,
                // пока шёл этот запрос.
                if CampusRules.isSignIn(target) { return CampusAnswer(status: 200, finalURL: target, contentType: "", body: Data()) }
            }
            if response.statusCode != 401 { try await save(from: response, url: url, generation: own) }
            guard let target else {
                let type = response.value(forHTTPHeaderField: "Content-Type") ?? ""
                return CampusAnswer(status: response.statusCode, finalURL: url, contentType: type, body: body)
            }
            if hop >= Self.maxRedirects { break }
            url = target
        }
        throw Problem.redirects
    }

    private func savedCookies() async throws -> [HTTPCookie] {
        let jar = store.httpCookieStore
        return try await Once<[HTTPCookie]>.value { once in
            DispatchQueue.main.async { jar.getAllCookies { once.finish(.success($0)) } }
        }
    }

    /// Сайт мог продлить сессию: новые cookies возвращаются в хранилище.
    private func save(from response: HTTPURLResponse, url: URL, generation own: Int) async throws {
        let headers = response.allHeaderFields as? [String: String] ?? [:]
        let jar = store.httpCookieStore
        for cookie in HTTPCookie.cookies(withResponseHeaderFields: headers, for: url) {
            guard own == generation else { throw CancellationError() }
            let isExpired = (cookie.expiresDate ?? .distantFuture) <= .now
            _ = try await Once<Bool>.value { once in
                DispatchQueue.main.async {
                    if isExpired {
                        jar.delete(cookie) { once.finish(.success(true)) }
                    } else {
                        jar.setCookie(cookie) { once.finish(.success(true)) }
                    }
                }
            }
        }
    }
}

/// Один запрос без перенаправлений: решение о переходе принимает `CampusSession`.
private final class CampusHop: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    typealias Answer = (HTTPURLResponse, Data)

    private static let maxBytes = 5 * 1024 * 1024
    private let once: Once<Answer>
    private var response: HTTPURLResponse?
    private var body = Data()

    private init(_ once: Once<Answer>) {
        self.once = once
    }

    static func load(_ request: URLRequest) async throws -> Answer {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.waitsForConnectivity = false
        // Общий срок считает withDeadline.
        configuration.timeoutIntervalForRequest = 60
        var session: URLSession?
        defer { session?.invalidateAndCancel() }
        return try await Once.value { once in
            let created = URLSession(configuration: configuration, delegate: CampusHop(once), delegateQueue: nil)
            session = created
            created.dataTask(with: request).resume()
        }
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        // Само перенаправление и становится ответом.
        completionHandler(nil)
    }

    func urlSession(
        _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        guard let response = response as? HTTPURLResponse else {
            once.finish(.failure(Problem.failed))
            return completionHandler(.cancel)
        }
        if response.expectedContentLength > Int64(Self.maxBytes) {
            once.finish(.failure(Problem.tooLarge))
            return completionHandler(.cancel)
        }
        self.response = response
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        body.append(data)
        if body.count > Self.maxBytes {
            once.finish(.failure(Problem.tooLarge))
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error { return once.finish(.failure(Problem(loading: error))) }
        guard let response else { return once.finish(.failure(Problem.failed)) }
        once.finish(.success((response, body)))
    }
}

extension Problem {
    /// Причина по коду системы. Сам текст ошибки дальше не идёт: в нём бывает адрес.
    init(loading error: Error) {
        switch (error as? URLError)?.code {
        case .notConnectedToInternet, .cannotFindHost, .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff, .callIsActive:
            self = .offline
        case .timedOut:
            self = .timeout
        case .cancelled:
            self = .cancelled
        default:
            self = .failed
        }
    }
}
