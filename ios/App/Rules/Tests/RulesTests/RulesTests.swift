import XCTest

@testable import Rules

/// Примеры из cases.json. Те же примеры src/platform/ios/rules.test.ts прогоняет через код Electron:
/// правила двух платформ не должны разойтись.
private struct Cases: Decodable {
    struct Paths: Decodable { let allowed: [String]; let denied: [String] }
    struct Urls: Decodable { let own: [String]; let foreign: [String] }
    struct SignIn: Decodable { let signIn: [String]; let queue: [String]; let past: [String] }
    struct Addresses: Decodable { let `public`: [String]; let closed: [String]; let substituted: [String] }
    struct Denied: Decodable { let url: String; let code: String }
    struct Targets: Decodable { let allowed: [String]; let denied: [Denied] }
    struct HostName: Decodable { let url: String; let host: String }

    let readablePaths: Paths
    let campusUrls: Urls
    let signInUrls: SignIn
    let addresses: Addresses
    let hostNames: [HostName]
    let httpTargets: Targets

    static func load() throws -> Cases {
        let file = try XCTUnwrap(Bundle.module.url(forResource: "cases", withExtension: "json"))
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: file))
    }
}

final class RulesTests: XCTestCase {
    private func url(_ text: String) throws -> URL { try XCTUnwrap(URL(string: text), text) }

    func testCampusAddresses() throws {
        let cases = try Cases.load()
        for path in cases.readablePaths.allowed { XCTAssertTrue(CampusRules.isReadable(path), path) }
        for path in cases.readablePaths.denied { XCTAssertFalse(CampusRules.isReadable(path), path) }
        for text in cases.campusUrls.own { XCTAssertTrue(CampusRules.isCampus(try url(text)), text) }
        for text in cases.campusUrls.foreign {
            guard let url = URL(string: text) else { continue }
            XCTAssertFalse(CampusRules.isCampus(url), text)
            XCTAssertFalse(CampusRules.isPastSignIn(url), text)
        }
        for text in cases.signInUrls.signIn {
            XCTAssertTrue(CampusRules.isSignIn(try url(text)), text)
            XCTAssertFalse(CampusRules.isPastSignIn(try url(text)), text)
        }
        for text in cases.signInUrls.queue {
            XCTAssertFalse(CampusRules.isSignIn(try url(text)), text)
            XCTAssertFalse(CampusRules.isPastSignIn(try url(text)), text)
        }
        for text in cases.signInUrls.past { XCTAssertTrue(CampusRules.isPastSignIn(try url(text)), text) }
    }

    func testCookiesOfOtherSitesStayHome() throws {
        let page = try url("https://campus.example.edu/ru/grades")
        for (domain, path) in [("campus.example.edu", "/"), (".campus.example.edu", "/ru"), (".example.edu", "/ru/")] {
            XCTAssertTrue(CampusRules.isOwnCookie(domain: domain, path: path, for: page), domain + path)
        }
        for (domain, path) in [
            ("example.edu", "/"), ("evil.test", "/"), (".evil.test", "/"), ("notcampus.example.edu", "/"),
            (".us.example.edu", "/"), ("campus.example.edu", "/api"), ("campus.example.edu", "/r"),
        ] {
            XCTAssertFalse(CampusRules.isOwnCookie(domain: domain, path: path, for: page), domain + path)
        }
    }

    func testSignInState() throws {
        let probe = try url(CampusRules.origin + CampusRules.probePath)
        XCTAssertEqual(SignInState(status: 200, finalURL: probe, contentType: "application/json"), .yes)
        XCTAssertEqual(SignInState(status: 401, finalURL: probe, contentType: "application/json"), .no)
        XCTAssertEqual(SignInState(status: 200, finalURL: try url("https://campus.example.edu/ru/login"), contentType: ""), .no)
        XCTAssertEqual(SignInState(status: 200, finalURL: probe, contentType: "text/html"), .unknown)
        XCTAssertEqual(SignInState(status: 503, finalURL: probe, contentType: "application/json"), .unknown)
    }

    func testAddresses() throws {
        let cases = try Cases.load().addresses
        for text in cases.public {
            let address = try XCTUnwrap(IPAddress(text), text)
            XCTAssertTrue(address.isPublic, text)
            XCTAssertTrue(address.isUsableAnswer, text)
        }
        for text in cases.closed { XCTAssertFalse(try XCTUnwrap(IPAddress(text), text).isPublic, text) }
        for text in cases.substituted { XCTAssertTrue(try XCTUnwrap(IPAddress(text), text).isUsableAnswer, text) }
        for text in ["127.0.0.1", "192.168.1.1", "::1", "fe80::1", "64:ff9b::7f00:1", "64:ff9b::c0a8:101"] {
            XCTAssertFalse(try XCTUnwrap(IPAddress(text), text).isUsableAnswer, text)
        }
        XCTAssertTrue(try XCTUnwrap(IPAddress("64:ff9b::808:808")).isUsableAnswer)
        XCTAssertNil(IPAddress("example.com"))
        XCTAssertNil(IPAddress(bytes: [1, 2, 3]))
    }

    func testHttpTargets() throws {
        let cases = try Cases.load().httpTargets
        for text in cases.allowed { XCTAssertNoThrow(try HttpRules.target(text), text) }
        for item in cases.denied {
            XCTAssertThrowsError(try HttpRules.target(item.url), item.url) { error in
                XCTAssertEqual((error as? Problem)?.rawValue, item.code, item.url)
            }
        }
        let page = try url("https://example.com/a/b")
        XCTAssertEqual(try HttpRules.target("../c?d=1", base: page).absoluteString, "https://example.com/c?d=1")
        XCTAssertThrowsError(try HttpRules.target("//campus.example.edu/ru", base: page))
        XCTAssertThrowsError(try HttpRules.target("", base: nil))
    }

    /// Это имя идёт в DNS, SNI, Host и в сверку сертификата.
    func testInternationalHostNames() throws {
        for item in try Cases.load().hostNames {
            let target = try HttpRules.target(item.url)
            XCTAssertEqual(HttpRules.host(of: target), item.host, item.url)
            let input = try XCTUnwrap(HttpInput(url: item.url, method: "GET", headers: [:], body: nil, timeoutMs: 1_000))
            XCTAssertTrue(String(decoding: input.message(to: target), as: UTF8.self).contains("host: \(item.host)"), item.url)
        }
    }

    func testRequestIsAnonymousAndWhole() throws {
        func input(headers: [String: String] = [:], method: String = "GET", body: String? = nil, timeoutMs: Int = 1_000) -> HttpInput? {
            HttpInput(url: "https://example.com/", method: method, headers: headers, body: body, timeoutMs: timeoutMs)
        }
        for name in ["Cookie", "Authorization", "Host", "Origin"] { XCTAssertNil(input(headers: [name: "x"]), name) }
        XCTAssertNil(input(headers: ["accept": "a\r\nCookie: x"]))
        XCTAssertNil(input(method: "DELETE"))
        XCTAssertNil(input(body: "x"))
        XCTAssertNil(input(timeoutMs: 99))
        let post = try XCTUnwrap(input(headers: ["Content-Type": "text/plain"], method: "POST", body: "привет"))
        let text = String(decoding: post.message(to: try HttpRules.target("https://example.com/a?b=1")), as: UTF8.self)
        XCTAssertTrue(text.utf8.starts(with: "POST /a?b=1 HTTP/1.1\r\n".utf8))
        XCTAssertTrue(text.contains("host: example.com"))
        XCTAssertTrue(text.contains("content-length: 12"))
        XCTAssertTrue(text.hasSuffix("привет"))
        let next = post.afterRedirect(302)
        XCTAssertEqual(next.method, "GET")
        XCTAssertNil(next.body)
        XCTAssertNil(next.headers["content-type"])
        XCTAssertEqual(post.afterRedirect(307).method, "POST")
    }

    private func parse(_ text: String, pieces: Int = 7, maxBytes: Int = 100) throws -> HttpResponseParser {
        var parser = HttpResponseParser(maxBytes: maxBytes)
        let bytes = Array(text.utf8)
        for start in stride(from: 0, to: bytes.count, by: pieces) {
            try parser.feed(Data(bytes[start..<min(start + pieces, bytes.count)]))
        }
        return parser
    }

    func testResponses() throws {
        for pieces in [1, 2, 3, 1_000] {
            let sized = try parse("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 5\r\n\r\nhello", pieces: pieces)
            XCTAssertTrue(sized.isDone)
            XCTAssertEqual(sized.head?.headers["content-type"], "text/html")
            XCTAssertEqual(String(decoding: sized.body, as: UTF8.self), "hello")

            let chunked = try parse(
                "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 404 Not Found\r\nTransfer-Encoding: chunked\r\n\r\n5;x=1\r\nhello\r\nA\r\n0123456789\r\n0\r\nX: y\r\n\r\n",
                pieces: pieces
            )
            XCTAssertTrue(chunked.isDone)
            XCTAssertEqual(chunked.head?.status, 404)
            XCTAssertEqual(String(decoding: chunked.body, as: UTF8.self), "hello0123456789")

            let open = try parse("HTTP/1.0 200 OK\r\n\r\nabc", pieces: pieces)
            XCTAssertFalse(open.isDone)
            XCTAssertTrue(open.isCompleteAtClose)
            XCTAssertEqual(open.body.count, 3)
        }
        XCTAssertFalse(try parse("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhel").isCompleteAtClose)
        XCTAssertTrue(try parse("HTTP/1.1 304 Not Modified\r\nContent-Length: 5\r\n\r\n").isDone)
    }

    /// Конец порции, разорванный между двумя приходами, не ошибка.
    func testChunkEndSplitBetweenPieces() throws {
        var parser = HttpResponseParser(maxBytes: 100)
        for piece in ["HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na", "\r", "\n", "0\r\n\r", "\n"] {
            try parser.feed(Data(piece.utf8))
        }
        XCTAssertTrue(parser.isDone)
        XCTAssertEqual(String(decoding: parser.body, as: UTF8.self), "a")
    }

    /// Поток без перевода строки после порции отклоняется сразу, а не копится мимо предела размера.
    func testEndlessChunkEndIsRefusedAtOnce() throws {
        var parser = HttpResponseParser(maxBytes: 100)
        try parser.feed(Data("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na".utf8))
        try parser.feed(Data("xx".utf8))
        XCTAssertThrowsError(try parser.feed(Data("x".utf8))) { XCTAssertEqual($0 as? Problem, .failed) }
    }

    func testBrokenResponses() {
        let tooLarge = [
            "HTTP/1.1 200 OK\r\nContent-Length: 101\r\n\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nFF\r\n",
            "HTTP/1.1 200 OK\r\n\r\n" + String(repeating: "x", count: 101),
        ]
        for text in tooLarge {
            XCTAssertThrowsError(try parse(text), text) { XCTAssertEqual($0 as? Problem, .tooLarge) }
        }
        for text in [
            "SSH-2.0-OpenSSH\r\n\r\n",
            "HTTP/1.1 101 Switching Protocols\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip, chunked\r\n\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n-5\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\nabc\r\n",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na" + String(repeating: "x", count: 1_000),
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na\r\r\r",
        ] {
            for pieces in [1, 2, 3, 7, 10_000] {
                XCTAssertThrowsError(try parse(text, pieces: pieces), "\(pieces): \(text)") { XCTAssertEqual($0 as? Problem, .failed) }
            }
        }
    }
}
