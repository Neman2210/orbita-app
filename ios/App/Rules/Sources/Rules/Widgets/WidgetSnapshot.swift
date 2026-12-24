import Foundation

/// Снимок, который приложение передаёт виджетам. Пишет его src/features/today/phoneWidgets/snapshot.ts,
/// общие примеры лежат в Tests/RulesTests/widgets.json.
struct WidgetSnapshot: Equatable {
    /// Снимок другой версии виджет не читает: приложение перепишет его при первом запуске.
    static let version = 1

    enum Kind: String, Decodable {
        case lecture, practice, exam, deadline, other
    }

    struct Event: Equatable {
        var day: Day
        /// Минуты от полуночи в поясе снимка. `nil`: время неизвестно.
        var start: Int?
        var end: Int?
        var kind: Kind
        var isCampus: Bool
        var title: String
        var room: String?
        var isOnline: Bool
        var isDone: Bool
        var isUnclear: Bool
    }

    struct Errand: Equatable {
        var day: Day
        /// По часам телефона.
        var start: Int?
        var end: Int?
        var title: String
        var isDone: Bool
        /// Место в топ-3 своего дня.
        var top: Int?
        var color: String?
        /// Несделанным переходит на следующий день.
        var carries: Bool
        /// По нему ставится галочка. `nil`: снимок прежней версии, такое дело показывается без неё.
        var id: String?
        /// День, когда отметили дело прошлого дня: до полуночи его ещё видно.
        var doneOn: Day?
    }

    struct Note: Equatable {
        /// Уже проверен: `WidgetLink.note(id)` не `nil`.
        var id: String
        var title: String
        /// Начало текста. Пусто: в записи только название.
        var text: String
        var isPinned: Bool
        var color: String?
    }

    var createdAt: Date
    /// Пояс занятий и сроков.
    var zone: TimeZone
    var first: Day
    var last: Day
    var isCampusConnected: Bool
    /// Сессия кампуса кончилась: новых данных не будет, пока владелец не войдёт.
    var isExpired: Bool
    /// Когда пришли расписание и сроки кампуса. `nil`: ещё не приходили.
    var lessonsAt: Date?
    var deadlinesAt: Date?
    var events: [Event]
    var errands: [Errand]
    /// Закреплённые, потом последние. `nil`: приложение их не передавало, показывать было негде.
    var notes: [Note]?
    /// Всего заметок, вместе с теми, что в снимок не вошли.
    var noteCount = 0
}

extension WidgetSnapshot {
    /// `nil`: снимка нет смысла показывать. Одна негодная запись остальным не мешает.
    init?(json: Data) {
        guard let raw = try? JSONDecoder().decode(Raw.self, from: json), raw.version == WidgetSnapshot.version,
              let first = Day(raw.from), let last = Day(raw.to), first <= last, let zone = TimeZone(identifier: raw.timeZone)
        else { return nil }
        func date(_ milliseconds: Double) -> Date { Date(timeIntervalSince1970: milliseconds / 1_000) }
        self.init(
            createdAt: date(raw.createdAt),
            zone: zone,
            first: first,
            last: last,
            isCampusConnected: raw.campus,
            isExpired: raw.expired ?? false,
            lessonsAt: raw.lessonsAt.map(date),
            deadlinesAt: raw.deadlinesAt.map(date),
            events: raw.events.compactMap { $0.value?.event },
            errands: raw.tasks.compactMap { $0.value?.errand },
            notes: raw.notes.map { list in list.compactMap { $0.value?.note } },
            noteCount: raw.noteCount ?? 0
        )
    }
}

/// То же слово в слово, что в JSON.
private struct Raw: Decodable {
    let version: Int
    let createdAt: Double
    let timeZone: String
    let from: String
    let to: String
    let campus: Bool
    let expired: Bool?
    let lessonsAt: Double?
    let deadlinesAt: Double?
    let events: [Lossy<RawEvent>]
    let tasks: [Lossy<RawErrand>]
    let notes: [Lossy<RawNote>]?
    let noteCount: Int?
}

private struct Lossy<Value: Decodable>: Decodable {
    let value: Value?

    init(from decoder: Decoder) throws {
        value = try? Value(from: decoder)
    }
}

/// Время есть, но прочесть его нельзя: запись негодная.
private func readTime(_ text: String?) -> Int?? {
    guard let text else { return .some(nil) }
    guard let minutes = ClockTime.minutes(text) else { return nil }
    return .some(minutes)
}

private struct RawEvent: Decodable {
    let day: String
    let start: String?
    let end: String?
    let kind: WidgetSnapshot.Kind
    let source: String
    let title: String
    let room: String?
    let online: Bool?
    let done: Bool?
    let unclear: Bool?

    var event: WidgetSnapshot.Event? {
        guard let day = Day(self.day), let start = readTime(self.start), let end = readTime(self.end) else { return nil }
        return WidgetSnapshot.Event(
            day: day,
            start: start,
            end: end,
            kind: kind,
            isCampus: source == "campus",
            title: title,
            room: room,
            isOnline: online ?? false,
            isDone: done ?? false,
            isUnclear: unclear ?? false
        )
    }
}

private struct RawErrand: Decodable {
    let day: String
    let start: String?
    let end: String?
    let title: String
    let done: Bool?
    let top: Int?
    let color: String?
    let carries: Bool?
    let id: String?
    let doneOn: String?

    var errand: WidgetSnapshot.Errand? {
        guard let day = Day(self.day), let start = readTime(self.start), let end = readTime(self.end) else { return nil }
        return WidgetSnapshot.Errand(
            day: day,
            start: start,
            end: end,
            title: title,
            isDone: done ?? false,
            top: top,
            color: color,
            carries: carries ?? false,
            id: id.flatMap { WidgetLink.isRecordId($0) ? $0 : nil },
            doneOn: doneOn.flatMap { Day($0) }
        )
    }
}

private struct RawNote: Decodable {
    let id: String
    let title: String
    let text: String?
    let pinned: Bool?
    let color: String?

    var note: WidgetSnapshot.Note? {
        guard WidgetLink.note(id) != nil else { return nil }
        return WidgetSnapshot.Note(id: id, title: title, text: text ?? "", isPinned: pinned ?? false, color: color)
    }
}
