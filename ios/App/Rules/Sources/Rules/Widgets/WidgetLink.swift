import Foundation

/// Ссылки виджетов. Схему `orbita:` может вызвать любой сайт и любая программа, поэтому подходит только точное
/// совпадение со списком. Те же адреса разделов знает страница: src/platform/ios/links.ts.
enum WidgetLink {
    /// Раздел внутри «Орбиты».
    enum Section: String, CaseIterable {
        case today = "/today"
        case campus = "/campus"
        case assignments = "/campus/assignments"
        case contests = "/contests"
        case launcher = "/launcher"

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

    static func section(_ url: URL) -> Section? {
        Section.allCases.first { $0.url.absoluteString == url.absoluteString }
    }

    static func launch(_ url: URL) -> Launch? {
        Launch.allCases.first { $0.url.absoluteString == url.absoluteString }
    }
}
