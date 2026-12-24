import Foundation
import Network
import Security

struct HttpAnswer: Sendable {
    let status: Int
    let finalURL: URL
    let contentType: String
    /// Как прислал сайт: кодировку разбирает src/platform/ios/text.ts.
    let body: Data
}

/// Запросы к открытым страницам. Cookies нет вообще, с сессией кампуса ничего общего.
/// Имя разрешаем сами, проверяем все адреса и подключаемся ровно к проверенному, поэтому здесь не URLSession:
/// она спросила бы DNS второй раз и могла бы попасть в домашнюю сеть. Каждое перенаправление проходит тот же
/// путь заново. Правила лежат в Rules, образец поведения: electron/http/client.ts.
enum HttpClient {
    private static let monitor: NWPathMonitor = {
        let monitor = NWPathMonitor()
        monitor.start(queue: DispatchQueue(label: "orbita.network"))
        return monitor
    }()

    /// Есть ли сеть вообще. Наблюдение начинается с первого вызова, поэтому плагин спрашивает при запуске.
    static var isOnline: Bool { monitor.currentPath.status != .unsatisfied }

    static func request(_ input: HttpInput) async -> Result<HttpAnswer, Problem> {
        let result = await withDeadline(milliseconds: input.timeoutMs) { try await follow(input) }
        if case .failure(let problem) = result, problem == .notFound || problem == .failed, !isOnline { return .failure(.offline) }
        return result
    }

    private static func follow(_ input: HttpInput) async throws -> HttpAnswer {
        var url = try HttpRules.target(input.url)
        var current = input
        for hop in 0... {
            let (head, body) = try await send(current, to: url)
            guard HttpRules.isRedirect(head.status), let location = head.headers["location"], !location.isEmpty else {
                let encoding = head.headers["content-encoding"]?.lowercased() ?? ""
                guard encoding.isEmpty || encoding == "identity" else { throw Problem.encoding }
                return HttpAnswer(status: head.status, finalURL: url, contentType: head.headers["content-type"] ?? "", body: body)
            }
            if hop >= HttpRules.maxRedirects { break }
            url = try HttpRules.target(location, base: url)
            current = current.afterRedirect(head.status)
        }
        throw Problem.redirects
    }

    private static func send(_ input: HttpInput, to url: URL) async throws -> (HttpHead, Data) {
        guard let host = HttpRules.host(of: url) else { throw Problem.badUrl }
        let (found, isLiteral) = try await resolve(host)
        if found.isEmpty { throw Problem.notFound }
        let usable = found.filter { isLiteral ? $0.isPublic : $0.isUsableAnswer }
        if usable.isEmpty { throw Problem.local }
        let message = input.message(to: url)
        for (index, address) in usable.enumerated() {
            do {
                // Пока есть запасной адрес, долго ждать этот незачем.
                return try await exchange(message, with: address, host: host, isLiteral: isLiteral, isLast: index == usable.count - 1)
            } catch is NoConnection {
                try Task.checkCancellation()
            }
        }
        throw Problem.failed
    }

    /// Соединение не открылось, запрос не отправлен: можно попробовать другой адрес.
    private struct NoConnection: Error {}

    private static func exchange(
        _ message: Data, with address: IPAddress, host: String, isLiteral: Bool, isLast: Bool
    ) async throws -> (HttpHead, Data) {
        guard let endpoint = networkHost(address) else { throw Problem.failed }
        let queue = DispatchQueue(label: "orbita.http")
        let tcp = NWProtocolTCP.Options()
        tcp.connectionTimeout = isLast ? 60 : 5
        let connection = NWConnection(
            host: endpoint, port: .https, using: NWParameters(tls: secure(host: host, isLiteral: isLiteral), tcp: tcp)
        )
        defer {
            connection.stateUpdateHandler = nil
            connection.cancel()
        }
        let exchange = Exchange(connection: connection, message: message)
        return try await Once.value { once in
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    exchange.start(once)
                case .waiting, .failed:
                    // `waiting`: сейчас не подключиться. Система ждала бы лучших времён, а нам нужен ответ.
                    once.finish(.failure(exchange.isStarted ? Problem.failed : NoConnection()))
                default:
                    break
                }
            }
            connection.start(queue: queue)
        }
    }

    /// Обмен по открытому соединению. Всё происходит в очереди соединения.
    private final class Exchange: @unchecked Sendable {
        private let connection: NWConnection
        private let message: Data
        private var parser = HttpResponseParser(maxBytes: HttpRules.maxBytes)
        private(set) var isStarted = false

        init(connection: NWConnection, message: Data) {
            self.connection = connection
            self.message = message
        }

        func start(_ once: Once<(HttpHead, Data)>) {
            guard !isStarted else { return }
            isStarted = true
            connection.send(content: message, completion: .contentProcessed { error in
                if error != nil { once.finish(.failure(Problem.failed)) }
            })
            receive(once)
        }

        private func receive(_ once: Once<(HttpHead, Data)>) {
            connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [self] data, _, isComplete, error in
                do {
                    if let data { try parser.feed(data) }
                    // Тело перенаправления не нужно: дальше идёт новый запрос.
                    if let head = parser.head, parser.isDone || (HttpRules.isRedirect(head.status) && head.headers["location"] != nil) {
                        return once.finish(.success((head, parser.body)))
                    }
                    if isComplete || error != nil {
                        guard error == nil || Self.isPlainClose(error), let head = parser.head, parser.isCompleteAtClose else {
                            throw Problem.failed
                        }
                        return once.finish(.success((head, parser.body)))
                    }
                    receive(once)
                } catch {
                    once.finish(.failure(error))
                }
            }
        }

        /// Часть серверов закрывает TLS без прощального сообщения. Браузеры это прощают.
        private static func isPlainClose(_ error: NWError?) -> Bool {
            if case .tls(let status)? = error { return status == errSSLClosedNoNotify }
            return false
        }
    }

    private static func networkHost(_ address: IPAddress) -> NWEndpoint.Host? {
        let data = Data(address.bytes)
        return address.isV4 ? IPv4Address(data).map { .ipv4($0) } : IPv6Address(data).map { .ipv6($0) }
    }

    /// Соединяемся по адресу, поэтому имя для сертификата задаём сами: на другом конце должен быть именно этот сайт.
    private static func secure(host: String, isLiteral: Bool) -> NWProtocolTLS.Options {
        let tls = NWProtocolTLS.Options()
        let options = tls.securityProtocolOptions
        sec_protocol_options_set_min_tls_protocol_version(options, .TLSv12)
        sec_protocol_options_add_tls_application_protocol(options, "http/1.1")
        if !isLiteral { sec_protocol_options_set_tls_server_name(options, host) }
        sec_protocol_options_set_verify_block(options, { _, trust, complete in
            let trust = sec_trust_copy_ref(trust).takeRetainedValue()
            guard SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, host as CFString)) == errSecSuccess else {
                return complete(false)
            }
            complete(SecTrustEvaluateWithError(trust, nil))
        }, DispatchQueue(label: "orbita.trust"))
        return tls
    }

    private static func resolve(_ host: String) async throws -> ([IPAddress], isLiteral: Bool) {
        try await Once.value { once in
            DispatchQueue.global(qos: .userInitiated).async {
                // Сначала как адрес: `https://2130706433/` это тоже 127.0.0.1, только записан числом.
                if let literal = lookup(host, flags: AI_NUMERICHOST) { return once.finish(.success((literal, true))) }
                once.finish(.success((lookup(host, flags: AI_ADDRCONFIG) ?? [], false)))
            }
        }
    }

    private static func lookup(_ host: String, flags: Int32) -> [IPAddress]? {
        var hints = addrinfo()
        hints.ai_flags = flags
        hints.ai_family = AF_UNSPEC
        hints.ai_socktype = SOCK_STREAM
        var list: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, nil, &hints, &list) == 0 else { return nil }
        defer { freeaddrinfo(list) }
        var found: [IPAddress] = []
        var next = list
        while let item = next {
            next = item.pointee.ai_next
            guard let socket = item.pointee.ai_addr else { continue }
            var bytes: [UInt8] = []
            if item.pointee.ai_family == AF_INET {
                bytes = socket.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { pointer in
                    withUnsafeBytes(of: pointer.pointee.sin_addr) { Array($0) }
                }
            } else if item.pointee.ai_family == AF_INET6 {
                bytes = socket.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { pointer in
                    withUnsafeBytes(of: pointer.pointee.sin6_addr) { Array($0) }
                }
            }
            if let address = IPAddress(bytes: bytes), !found.contains(address) { found.append(address) }
        }
        return found
    }
}
