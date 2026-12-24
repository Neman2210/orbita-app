import Foundation
import Security

/// Галочки из виджетов на пути в приложение. Расширение не может писать в базу: она внутри страницы. Лежат там же, где
/// снимок (SnapshotStore), но отдельно: снимок приложение переписывает целиком.
///
/// Каждое нажатие это своя запись, всё нужное в её имени (`WidgetMark.text`). Поэтому запись никогда не меняется, и
/// убрать можно ровно ту, которую прочитали.
enum MarkStore {
    /// Своих записей не больше, чем дел в снимке, это запас на чужие.
    private static let longestList = 1_000

    private static var items: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "app.orbita.widgets.marks",
            kSecAttrSynchronizable: false,
        ]
    }

    private static func item(_ text: String) -> [CFString: Any] {
        items.merging([kSecAttrAccount: text]) { $1 }
    }

    /// `nil`: связка ключей недоступна.
    static func read() -> [String]? {
        var query = items
        // Имени хватает: сами данные нескольких записей сразу система не отдаёт.
        query[kSecReturnAttributes] = true
        query[kSecMatchLimit] = longestList
        var found: CFTypeRef?
        switch SecItemCopyMatching(query as CFDictionary, &found) {
        case errSecSuccess:
            let list = found as? [[String: Any]] ?? []
            return list.compactMap { $0[kSecAttrAccount as String] as? String }
        case errSecItemNotFound: return []
        default: return nil
        }
    }

    static func add(_ text: String) -> Bool {
        let attributes: [CFString: Any] = [
            kSecValueData: Data([1]),
            // То же, что у снимка: только на этом устройстве, после первой разблокировки.
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemAdd(item(text).merging(attributes) { $1 } as CFDictionary, nil)
        return status == errSecSuccess || status == errSecDuplicateItem
    }

    /// `false`: что-то не убралось. Уже убранное не ошибка.
    static func remove(_ texts: [String]) -> Bool {
        var isClean = true
        for text in texts {
            let status = SecItemDelete(item(text) as CFDictionary)
            if status != errSecSuccess && status != errSecItemNotFound { isClean = false }
        }
        return isClean
    }
}
