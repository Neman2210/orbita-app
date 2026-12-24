import Foundation

/// Ссылки виджетов. Схему `orbita:` может вызвать любой сайт и любая программа, поэтому подходит только точное
/// совпадение со списком или с адресом заметки. Те же адреса знает страница: src/platform/ios/links.ts.
enum WidgetLink {
    /// Раздел внутри «Орбиты».
    enum Section: String, CaseIterable {
        case today = "/today"
        /// На странице сразу открывается окно «Новое дело». Создаёт дело только сам владелец, текста в ссылке не бывает.
        case newTask = "/today/new"
        case campus = "/campus"
        case assignments = "/campus/assignments"
        case contests = "/contests"
        case launcher = "/launcher"
        case notes = "/notes"
        /// На странице сразу открывается пустая запись, текста в ссылке не бывает.
        case newNote = "/notes/new"

        var url: URL { URL(string: "orbita://open\(rawValue)")! }
    }

    /// Чужая программа. Виджет открывает только своё приложение, поэтому «Орбита» передаёт переход дальше.
    enum Launch: String, CaseIterable {
        case claude, chatgpt, telegram, browser

        var url: URL { URL(string: "orbita://launch/\(rawValue)")! }

        /// Те же адреса, что у готовых ярлыков в src/features/launcher/model.ts.
        var destination: URL {
            switch self {
            case .claude: URL(string: "https://claude.ai/new")!
            case .chatgpt: URL(string: "https://chatgpt.com/")!
            case .telegram: URL(string: "tg://")!
            case .browser: URL(string: "https://www.google.com/")!
            }
        }

        var title: String {
            switch self {
            case .claude: "Claude"
            case .chatgpt: "ChatGPT"
            case .telegram: "Telegram"
            case .browser: "Safari"
            }
        }
    }

    /// id из приложения: строчные шестнадцатеричные цифры `8-4-4-4-12`.
    static func isRecordId(_ id: String) -> Bool {
        let groups = id.split(separator: "-", omittingEmptySubsequences: false)
        let digits = Set("0123456789abcdef".utf8)
        guard groups.map({ $0.utf8.count }) == [8, 4, 4, 4, 12] else { return false }
        return groups.allSatisfy { group in group.utf8.allSatisfy { digits.contains($0) } }
    }

    /// Одна заметка. `nil`: это не id из приложения.
    static func note(_ id: String) -> URL? {
        isRecordId(id) ? URL(string: "orbita://open/notes/\(id)") : nil
    }

    static func section(_ url: URL) -> Section? {
        Section.allCases.first { $0.url.absoluteString == url.absoluteString }
    }

    static func launch(_ url: URL) -> Launch? {
        Launch.allCases.first { $0.url.absoluteString == url.absoluteString }
    }
}
