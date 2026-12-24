import Foundation
import Security

/// Ключи API в связке ключей. Доступны только на этом устройстве и только при снятой блокировке,
/// в iCloud и резервные копии для других устройств не попадают. Значения не печатаются.
enum Keychain {
    private static let service = "app.orbita.secrets"

    struct Failure: Error {}

    private static func item(_ key: String) -> [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: key,
            kSecAttrSynchronizable: false,
        ]
    }

    /// `false`: приложение подписано без права на связку ключей.
    static var isAvailable: Bool {
        let status = SecItemCopyMatching(item("probe") as CFDictionary, nil)
        return status == errSecItemNotFound || status == errSecSuccess
    }

    static func read(_ key: String) throws -> String? {
        var query = item(key)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = found as? Data else { throw Failure() }
        return String(data: data, encoding: .utf8)
    }

    static func write(_ key: String, _ value: String) throws {
        let data = Data(value.utf8)
        let attributes: [CFString: Any] = [
            kSecValueData: data,
            kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        var status = SecItemUpdate(item(key) as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(item(key).merging(attributes) { $1 } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw Failure() }
    }

    static func delete(_ key: String) throws {
        let status = SecItemDelete(item(key) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure() }
    }
}
