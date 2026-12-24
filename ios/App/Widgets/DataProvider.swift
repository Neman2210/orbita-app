import AppIntents
import Foundation
import WidgetKit

/// Виджет с данными: что выбрано и как из этого получить содержимое.
protocol DataOptions: WidgetConfigurationIntent {
    associatedtype Shown: Equatable

    var palette: PaletteOption { get }
    func content(_ reader: WidgetReader, at now: Date) -> WidgetContent<Shown>
}

struct DataEntry<Shown: Equatable>: TimelineEntry {
    let date: Date
    let content: WidgetContent<Shown>
    let palette: Palette
}

struct DataProvider<Options: DataOptions>: AppIntentTimelineProvider {
    typealias Entry = DataEntry<Options.Shown>
    typealias Intent = Options

    /// Раз в полдня снимок перечитывается и без просьбы: телефон мог сменить часовой пояс.
    private static var longestWait: TimeInterval { 12 * 60 * 60 }
    private static var unlockWait: TimeInterval { 10 * 60 }

    func placeholder(in context: Context) -> Entry {
        sample(Options())
    }

    func snapshot(for configuration: Options, in context: Context) async -> Entry {
        // В галерее до первого запуска приложения показывать нечего, кроме примера.
        guard case .success(let reader) = Self.load() else { return sample(configuration) }
        return entry(configuration, reader, at: .now)
    }

    func timeline(for configuration: Options, in context: Context) async -> Timeline<Entry> {
        let now = Date.now
        switch Self.load() {
        case .failure(let problem):
            let entry = Entry(date: now, content: .problem(problem), palette: configuration.palette.palette)
            let wait = problem == .locked ? Self.unlockWait : Self.longestWait
            return Timeline(entries: [entry], policy: .after(now.addingTimeInterval(wait)))
        case .success(let reader):
            let timeline = reader.timeline(from: now) { configuration.content(reader, at: $0) }
            let palette = configuration.palette.palette
            let entries = timeline.steps.map { Entry(date: $0.date, content: $0.content, palette: palette) }
            let latest = now.addingTimeInterval(Self.longestWait)
            let last = timeline.steps.last?.date ?? now
            return Timeline(entries: entries, policy: .after(timeline.isComplete ? latest : min(latest, last)))
        }
    }

    private func entry(_ options: Options, _ reader: WidgetReader, at now: Date) -> Entry {
        Entry(date: now, content: options.content(reader, at: now), palette: options.palette.palette)
    }

    private func sample(_ options: Options) -> Entry {
        let now = Date.now
        return entry(options, WidgetReader(snapshot: .sample(at: now), device: .autoupdatingCurrent), at: now)
    }

    /// Испорченный или чужой снимок это то же, что его отсутствие: приложение перепишет его при запуске.
    private static func load() -> Result<WidgetReader, WidgetProblem> {
        switch SnapshotStore.read() {
        case .json(let json):
            guard let snapshot = WidgetSnapshot(json: json) else { return .failure(.noData) }
            return .success(WidgetReader(snapshot: snapshot, device: .autoupdatingCurrent))
        case .locked: return .failure(.locked)
        case .missing, .failed: return .failure(.noData)
        }
    }
}

extension WidgetSnapshot {
    /// Выдуманный день для галереи виджетов.
    static func sample(at now: Date) -> WidgetSnapshot {
        let zone = TimeZone.autoupdatingCurrent
        let today = Day(now, in: zone)
        let hour = Int(now.timeIntervalSince(today.moment(0, in: zone))) / 3_600
        // Пары стоят вокруг «сейчас», но не выходят за полночь.
        let first = min(max(hour + 1, 1), 20) * 60
        func event(_ start: Int?, _ length: Int, _ kind: Kind, _ title: String, room: String? = nil, after days: Int = 0) -> Event {
            Event(
                day: today.adding(days), start: start, end: kind == .deadline ? start : start.map { $0 + length }, kind: kind,
                isCampus: true, title: title, room: room, isOnline: false, isDone: false, isUnclear: false
            )
        }
        func errand(_ title: String, _ start: Int?, top: Int?, isDone: Bool = false) -> Errand {
            Errand(day: today, start: start, end: nil, title: title, isDone: isDone, top: top, color: nil, carries: false)
        }
        return WidgetSnapshot(
            createdAt: now,
            zone: zone,
            first: today,
            last: today.adding(6),
            isCampusConnected: true,
            isExpired: false,
            lessonsAt: now,
            deadlinesAt: now,
            events: [
                event(first, 50, .lecture, "Основы навигации", room: "А-101"),
                event(first + 60, 50, .practice, "История космоса", room: "Б-202"),
                event(first + 120, 50, .lecture, "Введение в телескопы", room: "А-104"),
                event(18 * 60, 0, .deadline, "Эссе о спутниках", after: 1),
                event(12 * 60, 0, .deadline, "Карта созвездий", after: 3),
            ],
            errands: [
                errand("Дописать эссе", nil, top: 1),
                errand("Разобрать почту", nil, top: 2, isDone: true),
                errand("Позвонить домой", nil, top: 3),
            ]
        )
    }
}
