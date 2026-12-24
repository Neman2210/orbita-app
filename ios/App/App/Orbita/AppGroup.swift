import Foundation

/// Проба общей папки приложения и виджета. Подписывающая программа меняет имя группы (AltStore дописывает код
/// команды) или убирает группу совсем, поэтому имя берётся из профиля, с которым приложение подписано сейчас.
/// Приложение вызывает этот код только в пробном варианте сборки (ORBITA_PROBE), см. docs/handoff/ios.md.
enum AppGroup {
    static let markName = "orbita-probe.txt"

    struct Report {
        let hasProfile: Bool
        let groups: [String]
        /// Группа, папку которой система действительно открыла.
        let folder: URL?
        /// Когда приложение последний раз писало в общую папку.
        let mark: String?
    }

    static func report() -> Report {
        let groups = groupsInProfile()
        let folder = (groups ?? []).lazy.compactMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }.first
        let mark = folder.flatMap { try? String(contentsOf: $0.appendingPathComponent(markName), encoding: .utf8) }
        return Report(hasProfile: groups != nil, groups: groups ?? [], folder: folder, mark: mark)
    }

    /// Приложение пишет в папку время запуска, виджет его показывает: так видно, что папка общая.
    static func leaveMark() {
        guard let folder = report().folder else { return }
        let time = Date.now.formatted(.dateTime.day().month().hour().minute().locale(Locale(identifier: "ru_RU")))
        try? time.write(to: folder.appendingPathComponent(markName), atomically: true, encoding: .utf8)
    }

    /// `nil`: профиля рядом нет. Профиль это подпись CMS, внутри неё лежит обычный plist.
    private static func groupsInProfile() -> [String]? {
        guard let file = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: file),
              let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
              let plist = try? PropertyListSerialization.propertyList(from: data[start.lowerBound..<end.upperBound], format: nil),
              let entitlements = (plist as? [String: Any])?["Entitlements"] as? [String: Any]
        else { return nil }
        return entitlements["com.apple.security.application-groups"] as? [String] ?? []
    }
}
