import Foundation
import Security

/// Общее место приложения и виджетов. App Group подпись бесплатным Apple ID убирает, а группа связки ключей у них
/// одна (docs/handoff/ios-widgets.md), поэтому снимок лежит в Keychain. Группа не указана намеренно: её имя зависит
/// от того, кто подписал. По той же причине запись видна и другим приложениям, подписанным тем же Apple ID.
enum SnapshotStore {
    enum Reading {
        case json(Data)
        case missing
        /// После перезагрузки телефон ещё не разблокировали.
        case locked
        case failed
    }

    /// Приложение само держится в 32 КБ, здесь запас.
    static let maxBytes = 64 * 1024

    /// Маленький снимок лежит как есть, большой сжимается. Первый байт говорит, какой он: JSON начинается с `{`.
    private static let compressFrom = 4 * 1024
    private static let compressedMark = UInt8(ascii: "Z")

    private static var item: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "app.orbita.widgets",
            kSecAttrAccount: "snapshot",
            kSecAttrSynchronizable: false,
        ]
    }

    /// Прежний снимок заменяется одной операцией: виджет видит либо старый, либо новый.
    static func write(_ json: Data) -> Bool {
        let attributes: [CFString: Any] = [
            kSecValueData: pack(json),
            // Виджет на экране блокировки читает снимок, пока телефон закрыт. На другое устройство запись не уходит.
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(item as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(item.merging(attributes) { $1 } as CFDictionary, nil)
        }
        return status == errSecSuccess
    }

    static func read() -> Reading {
        var query = item
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var found: CFTypeRef?
        switch SecItemCopyMatching(query as CFDictionary, &found) {
        case errSecSuccess:
            guard let data = found as? Data, let json = unpack(data) else { return .failed }
            return .json(json)
        case errSecItemNotFound: return .missing
        case errSecInteractionNotAllowed: return .locked
        default: return .failed
        }
    }

    private static func pack(_ json: Data) -> Data {
        guard json.count > compressFrom, let small = try? (json as NSData).compressed(using: .zlib) as Data else { return json }
        return Data([compressedMark]) + small
    }

    private static func unpack(_ data: Data) -> Data? {
        guard data.first == compressedMark else { return data }
        return try? (Data(data.dropFirst()) as NSData).decompressed(using: .zlib) as Data
    }
}
