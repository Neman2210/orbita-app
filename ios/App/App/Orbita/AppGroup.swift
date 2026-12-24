import Foundation
import Security

/// Проба: чем приложение и виджет могут обмениваться после переподписи. Путей два: общая папка (App Group) и общая
/// группа Keychain. Подписывающая программа меняет имя группы или убирает её, а профиль может лежать только
/// в приложении, поэтому имя ищется везде, где оно бывает.
/// Приложение вызывает этот код только в пробном варианте сборки (ORBITA_PROBE), см. docs/handoff/ios.md.
enum AppGroup {
    static let markName = "orbita-probe.txt"
    private static let builtIn = "group.app.orbita.mobile"

    struct Report {
        /// Имена групп по источникам. `nil`: источника нет или он не читается.
        var ownProfile: [String]?
        var appProfile: [String]?
        var signature: [String]?
        /// Группа, папку которой система действительно открыла.
        var folder: URL?
        /// Когда приложение последний раз писало в общую папку и в Keychain.
        var folderMark: String?
        var keychainMark: String?
        /// Группа Keychain, куда этот процесс пишет по умолчанию.
        var keychainGroup: String?

        static let empty = Report()

        /// Код команды из Apple ID не показывается: снимок экрана могут переслать.
        var lines: [String] {
            func text(_ groups: [String]?) -> String {
                guard let groups else { return "нет" }
                return groups.isEmpty ? "без групп" : groups.map(AppGroup.masked).joined(separator: ", ")
            }
            return [
                "Профиль свой: \(text(ownProfile))",
                "Профиль приложения: \(text(appProfile))",
                "Подпись: \(text(signature))",
                "Keychain: \(keychainGroup.map(AppGroup.masked) ?? "нет")",
            ]
        }
    }

    static func report() -> Report {
        var report = Report()
        report.ownProfile = groupsInProfile(of: Bundle.main.bundleURL)
        // Виджет лежит в Приложение.app/PlugIns/Виджет.appex.
        if Bundle.main.bundleURL.pathExtension == "appex" {
            report.appProfile = groupsInProfile(of: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent())
        }
        report.signature = groupsInSignature()
        let names = (report.ownProfile ?? []) + (report.appProfile ?? []) + (report.signature ?? []) + [builtIn]
        report.folder = names.lazy.compactMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }.first
        report.folderMark = report.folder.flatMap { try? String(contentsOf: $0.appendingPathComponent(markName), encoding: .utf8) }
        report.keychainMark = readKeychain(account: "app").flatMap { $0[kSecValueData as String] as? Data }
            .flatMap { String(data: $0, encoding: .utf8) }
        report.keychainGroup = ownKeychainGroup()
        return report
    }

    /// Приложение пишет время запуска, виджет его показывает: так видно, что место общее.
    static func leaveMark() {
        let time = Date.now.formatted(.dateTime.day().month().hour().minute().locale(Locale(identifier: "ru_RU")))
        writeKeychain(account: "app", value: time)
        if let folder = report().folder {
            try? time.write(to: folder.appendingPathComponent(markName), atomically: true, encoding: .utf8)
        }
    }

    // MARK: - Имена групп

    private static func groups(in entitlements: [String: Any]) -> [String] {
        entitlements["com.apple.security.application-groups"] as? [String] ?? []
    }

    /// Профиль это подпись CMS, внутри неё лежит обычный plist.
    private static func groupsInProfile(of bundle: URL) -> [String]? {
        guard let data = try? Data(contentsOf: bundle.appendingPathComponent("embedded.mobileprovision")),
              let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
              let plist = try? PropertyListSerialization.propertyList(from: data[start.lowerBound..<end.upperBound], format: nil),
              let entitlements = (plist as? [String: Any])?["Entitlements"] as? [String: Any]
        else { return nil }
        return groups(in: entitlements)
    }

    /// Права в подписи самой программы: метка 0xfade7171, длина блока (4 байта, старший первым) и plist.
    private static func groupsInSignature() -> [String]? {
        guard let file = Bundle.main.executableURL, let data = try? Data(contentsOf: file, options: .mappedIfSafe) else { return nil }
        let magic = Data([0xfa, 0xde, 0x71, 0x71])
        var from = data.startIndex
        while let found = data.range(of: magic, in: from..<data.endIndex) {
            from = found.upperBound
            guard data.endIndex - found.upperBound >= 4 else { return nil }
            let length = data[found.upperBound..<found.upperBound + 4].reduce(0) { $0 << 8 | Int($1) }
            guard length > 8, length <= data.endIndex - found.lowerBound else { continue }
            let body = data.subdata(in: found.lowerBound + 8..<found.lowerBound + length)
            if let plist = try? PropertyListSerialization.propertyList(from: body, format: nil), let entitlements = plist as? [String: Any] {
                return groups(in: entitlements)
            }
        }
        return nil
    }

    // MARK: - Keychain

    private static func query(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "app.orbita.probe",
            kSecAttrAccount as String: account,
        ]
    }

    /// Группа не указана: система ищет во всех, что доступны процессу.
    private static func readKeychain(account: String) -> [String: Any]? {
        var request = query(account)
        request[kSecReturnAttributes as String] = true
        request[kSecReturnData as String] = true
        var result: CFTypeRef?
        return SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess ? result as? [String: Any] : nil
    }

    private static func writeKeychain(account: String, value: String) {
        SecItemDelete(query(account) as CFDictionary)
        var item = query(account)
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    private static func ownKeychainGroup() -> String? {
        let account = Bundle.main.bundleURL.pathExtension == "appex" ? "widget-own" : "app-own"
        writeKeychain(account: account, value: "1")
        return readKeychain(account: account)?[kSecAttrAccessGroup as String] as? String
    }

    static func masked(_ name: String) -> String {
        name.replacingOccurrences(of: "[A-Z0-9]{10}", with: "КОД", options: .regularExpression)
    }
}
