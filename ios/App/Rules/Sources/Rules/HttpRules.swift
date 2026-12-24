import Foundation

/// Запрос к открытой странице после проверки. Правила те же, что в electron/http/client.ts и electron/ipc/http.ts.
struct HttpInput: Sendable {
    let url: String
    var method: String
    var headers: [String: String]
    var body: Data?
    let timeoutMs: Int

    /// Без Authorization, Cookie, Host и Origin: запрос всегда анонимный.
    static let allowedHeaders: Set<String> = [
        "accept", "accept-language", "content-type", "if-modified-since", "if-none-match", "referer", "user-agent",
    ]

    /// `nil`: интерфейс прислал то, чего договор не допускает.
    init?(url: String, method: String, headers: [String: String], body: String?, timeoutMs: Int) {
        guard url.utf16.count <= 4_000, method == "GET" || method == "POST", (100...60_000).contains(timeoutMs),
              body == nil || (method == "POST" && (body?.utf16.count ?? 0) <= 100_000)
        else { return nil }
        var clean: [String: String] = [:]
        for (name, value) in headers {
            let isPrintable = value.utf8.allSatisfy { $0 == 0x09 || (0x20...0x7e).contains($0) }
            guard Self.allowedHeaders.contains(name.lowercased()), value.utf8.count <= 1_000, isPrintable else { return nil }
            clean[name.lowercased()] = value
        }
        self.url = url
        self.method = method
        self.headers = clean
        self.body = body.map { Data($0.utf8) }
        self.timeoutMs = timeoutMs
    }

    /// Как в браузере: после 303, а для POST и после 301 и 302 дальше идёт GET без тела.
    func afterRedirect(_ status: Int) -> HttpInput {
        guard status == 303 || (method == "POST" && status < 303) else { return self }
        var next = self
        next.method = "GET"
        next.body = nil
        next.headers["content-type"] = nil
        return next
    }

    /// Текст запроса HTTP/1.1. Сжатие не просим: его пришлось бы распаковывать самим, а сайты отвечают и без него.
    func message(to url: URL) -> Data {
        let path = url.path().isEmpty ? "/" : url.path()
        let query = url.query().map { "?\($0)" } ?? ""
        let host = HttpRules.host(of: url) ?? ""
        var lines = headers
        lines["user-agent"] = lines["user-agent"] ?? "Mozilla/5.0 (compatible; Orbita/1.0)"
        lines["accept"] = lines["accept"] ?? "*/*"
        lines["host"] = host.contains(":") ? "[\(host)]" : host
        lines["accept-encoding"] = "identity"
        lines["connection"] = "close"
        if let body { lines["content-length"] = String(body.count) }
        let head = lines.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value)\r\n" }.joined()
        return Data("\(method) \(path)\(query) HTTP/1.1\r\n\(head)\r\n".utf8) + (body ?? Data())
    }
}

enum HttpRules {
    static let maxRedirects = 5
    static let maxBytes = 5 * 1024 * 1024

    /// Адрес страницы или причина, по которой его нельзя запросить. `base`: страница, с которой перенаправили.
    static func target(_ address: String, base: URL? = nil) throws -> URL {
        guard let url = URL(string: address, relativeTo: base)?.absoluteURL, let scheme = url.scheme?.lowercased() else {
            throw Problem.badUrl
        }
        guard scheme == "https" else { throw Problem.notHttps }
        guard let host = Self.host(of: url), !host.isEmpty else { throw Problem.badUrl }
        guard url.user() == nil, url.password() == nil else { throw Problem.credentials }
        guard url.port == nil || url.port == 443 else { throw Problem.port }
        // У кампуса своя сессия и свой список адресов.
        guard host != CampusRules.host else { throw Problem.campus }
        // Строка запроса собирается вручную: перевод строки внутри дописал бы в неё чужой заголовок.
        guard (url.path() + (url.query() ?? "")).utf8.allSatisfy({ (0x21...0x7e).contains($0) }) else { throw Problem.badUrl }
        guard host.utf8.allSatisfy({ (0x21...0x7e).contains($0) }) else { throw Problem.badUrl }
        return url
    }

    /// Имя без скобок IPv6 и без точки в конце: с ней это то же самое имя.
    /// `percentEncoded: false`: для кириллического домена так приходит `xn--…`, как в браузере, а `host()`
    /// вернул бы проценты, которых не поймут ни DNS, ни сертификат.
    static func host(of url: URL) -> String? {
        guard var host = url.host(percentEncoded: false)?.lowercased() else { return nil }
        if host.hasPrefix("["), host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
        if host.hasSuffix(".") { host.removeLast() }
        return host
    }

    static func isRedirect(_ status: Int) -> Bool {
        [301, 302, 303, 307, 308].contains(status)
    }
}
