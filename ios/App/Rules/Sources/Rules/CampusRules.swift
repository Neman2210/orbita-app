import Foundation

/// Что приложение может открыть у кампуса. Те же правила, что в electron/ipc/campusAddress.ts,
/// общие примеры в Tests/RulesTests/cases.json проверяют обе стороны.
enum CampusRules {
    static let host = "campus.example.edu"
    static let origin = "https://campus.example.edu"
    static let loginPath = "/ru/login"
    /// Есть ли сессия: 200 с ней и 401 без неё.
    static let probePath = "/api/notifications/count"

    /// `\z`, а не `$`: в этих выражениях `$` пропускает перевод строки в конце.
    private static let readable = [
        #"\A/ru(?:/(?:assignments|grades|schedule|attendance|exams))?\z"#,
        #"\A/api/notifications(?:/count|\?lang=ru&limit=[0-9]{1,3}(?:&before=[0-9]{1,20})?)\z"#,
    ]
    private static let signIn = #"\A(?:/[a-z]{2})?/(?:login|auth)(?:/|\z)"#
    private static let queue = #"\A(?:/[a-z]{2})?/__queue(?:/|\z)"#

    static func isReadable(_ path: String) -> Bool {
        readable.contains { matches($0, path) }
    }

    /// Страница самого кампуса: https, без логина в адресе и без чужого порта.
    static func isCampus(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https"
            && url.host()?.lowercased() == host
            && (url.port == nil || url.port == 443)
            && url.user() == nil
            && url.password() == nil
    }

    /// Страница входа или очистки сессии: запрос, который сюда привёл, сделан без входа.
    static func isSignIn(_ url: URL) -> Bool {
        isCampus(url) && matches(signIn, url.path())
    }

    /// Страница, на которой владелец мог оказаться после входа. Точный ответ даёт только запрос.
    static func isPastSignIn(_ url: URL) -> Bool {
        isCampus(url) && !matches(signIn, url.path()) && !matches(queue, url.path())
    }

    /// Подходит ли cookie запросу к кампусу. Окно входа открывает только кампус, но картинки и сценарии
    /// на странице бывают с чужих сайтов.
    static func isOwnCookie(domain: String, path: String, for url: URL) -> Bool {
        let domain = domain.lowercased()
        let isHost = domain == host || (domain.hasPrefix(".") && (host == domain.dropFirst() || host.hasSuffix(domain)))
        let target = url.path().isEmpty ? "/" : url.path()
        let isPath = path.isEmpty || target == path
            || (target.hasPrefix(path) && (path.hasSuffix("/") || target.dropFirst(path.count).first == "/"))
        return isHost && isPath
    }

    private static func matches(_ pattern: String, _ text: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }
}

/// Вошёл ли владелец. `unknown`: сайт перегружен, поставил в очередь или не ответил, спросить надо ещё раз.
enum SignInState {
    case yes, no, unknown

    init(status: Int, finalURL: URL, contentType: String) {
        if status == 401 || CampusRules.isSignIn(finalURL) {
            self = .no
        } else {
            self = status == 200 && contentType.contains("json") ? .yes : .unknown
        }
    }
}
