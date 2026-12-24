import Foundation

/// Дело в снимке. У повторов id общий, их различает день.
struct ErrandKey: Hashable {
    var id: String
    var day: Day
}

/// Галочка, нажатая в виджете. Живёт в связке ключей, пока приложение не перенесёт её в базу
/// (src/features/today/phoneWidgets/marks.ts, примеры в widgets.json). Каждое нажатие это своя строка
/// `<id>/<день>/<1 или 0>/<миллисекунды>`: виджет только добавляет, приложение убирает ровно прочитанное, и они не
/// затирают друг друга. Названий в ней нет: запись видят и другие приложения, подписанные тем же Apple ID.
struct WidgetMark: Equatable {
    var key: ErrandKey
    var isDone: Bool
    /// Миллисекунды от 1970 года.
    var at: Int

    /// Самая длинная строка: id 36, день 10, время до 15 цифр.
    static let longestText = 65

    var text: String { "\(key.id)/\(key.day.text)/\(isDone ? "1" : "0")/\(at)" }
}

extension WidgetMark {
    /// `nil`: не наша запись. Подходит только точный вид, лишнего знака быть не может.
    init?(_ text: String) {
        guard text.utf8.count <= WidgetMark.longestText else { return nil }
        let parts = text.split(separator: "/", omittingEmptySubsequences: false).map { String($0) }
        guard parts.count == 4, WidgetLink.isRecordId(parts[0]), let day = Day(parts[1]), let at = Int(parts[3]), at > 0 else { return nil }
        self.init(key: ErrandKey(id: parts[0], day: day), isDone: parts[2] == "1", at: at)
        guard self.text == text else { return nil }
    }

    /// Решение по каждому делу: последнее нажатие.
    static func latest(_ texts: [String]) -> [ErrandKey: WidgetMark] {
        var latest: [ErrandKey: WidgetMark] = [:]
        for mark in texts.compactMap({ WidgetMark($0) }) {
            if let known = latest[mark.key], known.at > mark.at { continue }
            latest[mark.key] = mark
        }
        return latest
    }

    /// Новое нажатие и строки, которые после него не нужны: прежние нажатия по тому же делу и мусор. Поэтому строк не
    /// больше, чем дел в снимке. Время всегда позже прежнего нажатия, даже если часы перевели назад.
    static func press(_ key: ErrandKey, isDone: Bool, now: Date, among texts: [String]) -> (mark: WidgetMark, outdated: [String]) {
        let known = latest(texts)[key]?.at ?? 0
        let at = max(Int(now.timeIntervalSince1970 * 1_000), known + 1)
        let outdated = texts.filter { text in
            guard let mark = WidgetMark(text) else { return true }
            return mark.key == key
        }
        return (WidgetMark(key: key, isDone: isDone, at: at), outdated)
    }
}

extension WidgetSnapshot {
    /// Снимок с наложенными отметками: ровно такой, какой соберёт приложение, когда их применит. Снимок может быть и
    /// новее отметки. Раз она ещё лежит, приложение её не учло: вместе с учтёнными оно убирает и сами отметки.
    func marked(_ marks: [ErrandKey: WidgetMark], device: TimeZone) -> WidgetSnapshot {
        var next = self
        next.errands = errands.map { errand in
            guard let id = errand.id, let mark = marks[ErrandKey(id: id, day: errand.day)], mark.isDone != errand.isDone else { return errand }
            var changed = errand
            changed.isDone = mark.isDone
            let day = Day(Date(timeIntervalSince1970: Double(mark.at) / 1_000), in: device)
            changed.doneOn = mark.isDone && errand.carries && errand.day < day ? day : nil
            return changed
        }
        return next
    }
}
