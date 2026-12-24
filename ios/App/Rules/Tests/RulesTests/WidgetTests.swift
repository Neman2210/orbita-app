import XCTest

@testable import Rules

/// Примеры из widgets.json. Снимок в них собирает src/features/today/phoneWidgets/snapshot.test.ts, и он же
/// сверяет ожидания с ответами самого приложения.
private struct Cases: Decodable {
    struct Next: Decodable {
        let at: String
        let device: String?
        let problem: String?
        let title: String?
        let detail: String?
        let phase: String?
        let when: String?
        let until: String?
        let following: [String]?
        let updated: String?
    }

    struct Schedule: Decodable {
        let at: String
        let day: String
        let problem: String?
        let title: String?
        let date: String?
        let rows: [String]?
    }

    struct Plan: Decodable {
        let at: String
        let choice: String
        let problem: String?
        let left: Int?
        let done: Int?
        let top: [String]?
        let rows: [String]?
    }

    struct Deadlines: Decodable {
        let at: String
        let choice: String
        let problem: String?
        let until: String?
        let rows: [String]?
    }

    /// `next`, `schedule`, `deadlines` и `updated` есть только у случаев без пар и дел: там пусто везде.
    struct State: Decodable {
        let name: String
        let at: String
        let next: String?
        let schedule: String?
        let deadlines: String?
        let updated: String?
        let isDoubtful: Bool?
        let plan: String
        let planRows: [String]
        let planUpdated: String
    }

    struct Timeline: Decodable { let from: String; let next: [String] }
    struct DayName: Decodable { let day: String; let today: String; let title: String; let weekday: Int }
    struct Links: Decodable {
        struct Note: Decodable { let id: String; let url: String }

        let sections: [String]
        let launch: [String]
        let foreign: [String]
        let note: Note
        let notNoteIds: [String]
    }

    let next: [Next]
    let states: [State]
    let exams: [Next]
    let schedule: [Schedule]
    let plan: [Plan]
    let deadlines: [Deadlines]
    let timeline: Timeline
    let days: [DayName]
    let notDays: [String]
    let links: Links
    let broken: [String]

    static func file() throws -> Data {
        try Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: "widgets", withExtension: "json")))
    }

    /// Снимки из `states`, в том же порядке.
    static func stateSnapshots() throws -> [Data] {
        let states = try JSONSerialization.jsonObject(with: part("states")) as? [[String: Any]]
        return try XCTUnwrap(states).map { try JSONSerialization.data(withJSONObject: XCTUnwrap($0["snapshot"])) }
    }

    static func load() throws -> Cases {
        try JSONDecoder().decode(Cases.self, from: file())
    }

    /// Кусок примеров как отдельный JSON: таким его получает виджет.
    static func part(_ name: String) throws -> Data {
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: file()) as? [String: Any])
        return try JSONSerialization.data(withJSONObject: XCTUnwrap(root[name]))
    }
}

final class WidgetTests: XCTestCase {
    private let almaty = TimeZone(identifier: "Asia/Almaty")!

    private func date(_ text: String) throws -> Date {
        try XCTUnwrap(ISO8601DateFormatter().date(from: text), text)
    }

    private func reader(device: String? = nil) throws -> WidgetReader {
        let snapshot = try XCTUnwrap(WidgetSnapshot(json: Cases.part("snapshot")))
        return WidgetReader(snapshot: snapshot, device: device.flatMap(TimeZone.init(identifier:)) ?? almaty)
    }

    private func value<Value>(_ content: WidgetContent<Value>) -> Value? {
        if case .value(let value) = content { return value }
        return nil
    }

    private func problem<Value>(_ content: WidgetContent<Value>) -> String? {
        if case .problem(let problem) = content { return problem.rawValue }
        return nil
    }

    func testSnapshot() throws {
        let snapshot = try reader().snapshot
        XCTAssertEqual(snapshot.first.text, "2026-12-24")
        XCTAssertEqual(snapshot.last.text, "2026-12-30")
        XCTAssertEqual(snapshot.events.count, 9)
        XCTAssertEqual(snapshot.errands.count, 6)
        XCTAssertEqual(snapshot.errands[2].top, 1)
        XCTAssertEqual(snapshot.errands[2].color, "violet")
        XCTAssertTrue(snapshot.isCampusConnected)
        XCTAssertEqual(snapshot.createdAt, try date("2026-12-24T08:00:00+05:00"))
        // Снимок без заметок: это не «заметок нет», а «их не передавали».
        XCTAssertNil(snapshot.notes)
    }

    func testBrokenSnapshots() throws {
        for text in try Cases.load().broken { XCTAssertNil(WidgetSnapshot(json: Data(text.utf8)), text) }
        let whole = try Cases.part("snapshot")
        for length in stride(from: 0, to: whole.count, by: 97) { XCTAssertNil(WidgetSnapshot(json: whole.prefix(length))) }
        // Негодная запись пропадает одна.
        let partly = try XCTUnwrap(WidgetSnapshot(json: Cases.part("partlyBroken")))
        XCTAssertEqual(partly.events.map { $0.title }, ["Годная"])
        XCTAssertEqual(partly.errands.map { $0.title }, ["Годное"])
        XCTAssertEqual(partly.notes?.map { $0.title }, ["Годная заметка"])
    }

    func testNextLesson() throws {
        for item in try Cases.load().next {
            let content = try reader(device: item.device).next(at: date(item.at))
            XCTAssertEqual(problem(content), item.problem, item.at)
            guard item.problem == nil else { continue }
            let next = try XCTUnwrap(value(content), item.at)
            XCTAssertEqual(next.lesson?.title, item.title, item.at)
            XCTAssertEqual(next.lesson?.phase.rawValue, item.phase, item.at)
            XCTAssertEqual(next.when, item.when, item.at)
            XCTAssertEqual(next.countdown?.to, try item.until.map(date), item.at)
            XCTAssertEqual(next.following.map { $0.title }, item.following, item.at)
            if let detail = item.detail { XCTAssertEqual(next.lesson?.detail, detail, item.at) }
            if let updated = item.updated { XCTAssertEqual(next.updated, updated, item.at) }
            if let countdown = next.countdown { XCTAssertLessThan(countdown.from, countdown.to, item.at) }
        }
        for item in try Cases.load().exams {
            let next = try XCTUnwrap(value(reader().next(at: date(item.at), examsOnly: true)), item.at)
            XCTAssertEqual(next.lesson?.title, item.title)
            XCTAssertEqual(next.when, item.when)
        }
    }

    func testNothingAhead() throws {
        var snapshot = try reader().snapshot
        snapshot.events = []
        let now = try date("2026-12-24T08:30:00+05:00")
        let empty = WidgetReader(snapshot: snapshot, device: almaty)
        XCTAssertEqual(value(empty.next(at: now))?.free, "Пар нет по 30 декабря")
        XCTAssertEqual(value(empty.next(at: now, examsOnly: true))?.free, "Экзаменов пока нет")
        XCTAssertEqual(value(empty.schedule(at: now))?.rows, [])
        XCTAssertEqual(value(empty.deadlines(at: now))?.rows, [])
        snapshot.isCampusConnected = false
        let foreign = WidgetReader(snapshot: snapshot, device: almaty)
        XCTAssertEqual(problem(foreign.next(at: now)), "noCampus")
        XCTAssertEqual(problem(foreign.schedule(at: now)), "noCampus")
        XCTAssertEqual(problem(foreign.deadlines(at: now)), "noCampus")
        XCTAssertEqual(value(foreign.deadlines(at: now, choice: .contests))?.rows, [])
        XCTAssertNil(problem(foreign.plan(at: now)))
    }

    /// Без вида занятия подпись короче, а где пара, не теряется.
    func testPlace() throws {
        let morning = try date("2026-12-24T08:30:00+05:00")
        let full = try reader()
        XCTAssertEqual(value(full.next(at: morning))?.lesson?.place, "А-101")
        XCTAssertEqual(value(full.next(at: morning))?.following.map { $0.place }, ["онлайн"])
        XCTAssertEqual(value(full.next(at: morning))?.following.map { $0.spot }, ["онлайн"])
        let rows = try XCTUnwrap(value(full.plan(at: morning))).rows
        XCTAssertEqual(rows.first { $0.title == "Основы звёздной навигации" }?.place, "А-101")
        XCTAssertEqual(rows.first { $0.title == "Купить чай" }?.place, "")
        var snapshot = full.snapshot
        snapshot.events = snapshot.events.map { event in
            var bare = event
            bare.room = nil
            bare.isOnline = false
            return bare
        }
        let lesson = value(WidgetReader(snapshot: snapshot, device: almaty).next(at: morning))?.lesson
        XCTAssertEqual(lesson?.place, "")
        XCTAssertEqual(lesson?.spot, "")
        XCTAssertEqual(lesson?.detail, "Лекция")
        // Онлайн с аудиторией: в самой короткой подписи остаётся номер.
        var mixed = full.snapshot
        mixed.events = mixed.events.map { event in
            var both = event
            both.room = "Аудитория 305"
            both.isOnline = true
            return both
        }
        let online = value(WidgetReader(snapshot: mixed, device: almaty).next(at: morning))?.lesson
        XCTAssertEqual(online?.place, "онлайн, Аудитория 305")
        XCTAssertEqual(online?.spot, "Аудитория 305")
    }

    /// «Пусто», «данные старые» и «ещё не загружалось» это три разных ответа. Подпись «Плана дня» говорит о
    /// самых старых данных кампуса, есть в нём что показать или нет.
    func testStates() throws {
        let states = try Cases.load().states
        let snapshots = try Cases.stateSnapshots()
        XCTAssertEqual(states.count, snapshots.count)
        for (state, json) in zip(states, snapshots) {
            let source = WidgetReader(snapshot: try XCTUnwrap(WidgetSnapshot(json: json), state.name), device: almaty)
            let now = try date(state.at)
            let plan = try XCTUnwrap(value(source.plan(at: now)), state.name)
            XCTAssertEqual(plan.free, state.plan, state.name)
            XCTAssertEqual(plan.rows.map { $0.title }, state.planRows, state.name)
            XCTAssertEqual(plan.updated, state.planUpdated, state.name)
            // Только дела от кампуса не зависят: там время записи.
            let own = try XCTUnwrap(value(source.plan(at: now, choice: .tasks)), state.name)
            XCTAssertEqual(own.updated, "обновлено 08:00", state.name)
            XCTAssertEqual(own.free, own.rows.isEmpty ? "День свободен" : "На сегодня всё", state.name)
            guard let free = state.next else { continue }
            let next = try XCTUnwrap(value(source.next(at: now)), state.name)
            XCTAssertEqual(next.free, free, state.name)
            XCTAssertEqual(next.isDoubtful, state.isDoubtful, state.name)
            XCTAssertEqual(next.updated, state.updated, state.name)
            XCTAssertEqual(value(source.schedule(at: now))?.free, state.schedule, state.name)
            XCTAssertEqual(value(source.schedule(at: now))?.updated, state.updated, state.name)
            let list = try XCTUnwrap(value(source.deadlines(at: now)), state.name)
            XCTAssertEqual(list.free, state.deadlines, state.name)
            XCTAssertEqual(list.isDoubtful, state.isDoubtful, state.name)
            XCTAssertEqual(list.updated, state.updated, state.name)
            XCTAssertEqual(value(source.deadlines(at: now, choice: .contests))?.free, "Ближайших сроков нет", state.name)
        }
    }

    /// С кончившейся сессией старые пары и сроки видны, но подпись просит войти.
    func testExpiredKeepsRows() throws {
        var snapshot = try reader().snapshot
        snapshot.isExpired = true
        let now = try date("2026-12-24T08:30:00+05:00")
        let home = WidgetReader(snapshot: snapshot, device: almaty)
        XCTAssertEqual(value(home.next(at: now))?.lesson?.title, "Основы звёздной навигации")
        XCTAssertEqual(value(home.next(at: now))?.updated, "нужен вход · 08:00")
        XCTAssertEqual(value(home.deadlines(at: now))?.updated, "нужен вход · 08:00")
        let away = WidgetReader(snapshot: snapshot, device: try XCTUnwrap(TimeZone(identifier: "Europe/London")))
        XCTAssertEqual(value(away.next(at: now))?.updated, "Алматы · нужен вход")
        // Расписание не приходило, а конкурсы есть: про кампус говорит подпись.
        snapshot.isExpired = false
        snapshot.deadlinesAt = nil
        snapshot.events = snapshot.events.filter { !$0.isCampus }
        let contests = WidgetReader(snapshot: snapshot, device: almaty)
        XCTAssertEqual(value(contests.deadlines(at: now))?.updated, "кампус не загружен")
    }

    /// Данные стареют и без приложения: в ленте есть шаг на этот момент.
    func testGrowingOld() throws {
        var snapshot = try reader().snapshot
        snapshot.events = []
        snapshot.lessonsAt = try date("2026-12-18T10:00:00+05:00")
        let source = WidgetReader(snapshot: snapshot, device: almaty)
        let start = try date("2026-12-24T08:30:00+05:00")
        let timeline = source.timeline(from: start) { value(source.schedule(at: $0))?.free }
        XCTAssertEqual(timeline.steps.first?.content, "Пар нет")
        // Сессия жива: войти не просим, называем день данных.
        let old = try XCTUnwrap(timeline.steps.first { $0.content == "Данные от 18 декабря" })
        XCTAssertEqual(old.date, try date("2026-12-25T10:00:00+05:00"))
    }

    func testSchedule() throws {
        for item in try Cases.load().schedule {
            let choice = try XCTUnwrap(ScheduleDay(rawValue: item.day))
            let content = try reader().schedule(at: date(item.at), day: choice)
            XCTAssertEqual(problem(content), item.problem, item.at)
            guard item.problem == nil else { continue }
            let schedule = try XCTUnwrap(value(content), item.at)
            XCTAssertEqual(schedule.title, item.title, item.at)
            XCTAssertEqual(schedule.date, item.date, item.at)
            XCTAssertEqual(schedule.rows.map { "\($0.phase.rawValue) \($0.time) \($0.title)" }, item.rows, item.at)
        }
    }

    func testPlan() throws {
        for item in try Cases.load().plan {
            let choice = try XCTUnwrap(PlanChoice(rawValue: item.choice))
            let content = try reader().plan(at: date(item.at), choice: choice)
            XCTAssertEqual(problem(content), item.problem, item.at)
            guard item.problem == nil else { continue }
            let plan = try XCTUnwrap(value(content), item.at)
            XCTAssertEqual(plan.left, item.left, item.at)
            XCTAssertEqual(plan.done, item.done, item.at)
            XCTAssertEqual(plan.top.map { $0.title }, item.top, item.at)
            XCTAssertEqual(plan.rows.map { "\($0.time) | \($0.title)" }, item.rows, item.at)
        }
    }

    func testDeadlines() throws {
        for item in try Cases.load().deadlines {
            let choice = try XCTUnwrap(DeadlineChoice(rawValue: item.choice))
            let content = try reader().deadlines(at: date(item.at), choice: choice)
            XCTAssertEqual(problem(content), item.problem, item.at)
            guard item.problem == nil else { continue }
            let list = try XCTUnwrap(value(content), item.at)
            XCTAssertEqual(list.rows.map { "\($0.when) | \($0.title)" }, item.rows, item.at)
            XCTAssertEqual(list.countdown?.to, try item.until.map(date), item.at)
        }
    }

    func testTimeline() throws {
        let example = try Cases.load().timeline
        let source = try reader()
        let start = try date(example.from)
        let whole = source.timeline(from: start) { source.next(at: $0) }
        XCTAssertEqual(whole.steps.map { $0.date }, try example.next.map(date))
        XCTAssertTrue(whole.isComplete)
        XCTAssertEqual(problem(try XCTUnwrap(whole.steps.last).content), "ended")

        let short = source.timeline(from: start, limit: 3) { source.next(at: $0) }
        XCTAssertEqual(short.steps.count, 3)
        XCTAssertFalse(short.isComplete)

        // Между шагами ничего не меняется: виджет не показывает прошлого.
        let plan = source.timeline(from: start) { source.plan(at: $0) }
        for (step, next) in zip(plan.steps, plan.steps.dropFirst()) {
            XCTAssertEqual(source.plan(at: next.date.addingTimeInterval(-1)), step.content)
        }

        // После конца снимка шаг один и лента не просит новых.
        let late = source.timeline(from: try date("2027-02-01T00:00:00+05:00")) { source.next(at: $0) }
        XCTAssertEqual(late.steps.count, 1)
        XCTAssertTrue(late.isComplete)
    }

    /// Пары стоят на времени Алматы, дела на времени телефона. Перелёт меняет только дела.
    func testTravel() throws {
        let now = try date("2026-12-24T23:30:00+05:00")
        let home = try reader()
        let away = try reader(device: "Europe/London")
        XCTAssertEqual(value(home.next(at: now))?.lesson, value(away.next(at: now))?.lesson)
        XCTAssertEqual(value(home.schedule(at: now))?.rows, value(away.schedule(at: now))?.rows)
        // В Алматы уже 25-е, в Лондоне ещё 24-е: дела 24-го на месте.
        let later = now.addingTimeInterval(60 * 60)
        XCTAssertEqual(value(home.plan(at: later, choice: .tasks))?.left, 0)
        XCTAssertEqual(value(away.plan(at: later, choice: .tasks))?.left, 3)
        XCTAssertEqual(value(away.next(at: later))?.updated, "Алматы · обн. 03:00")
        XCTAssertEqual(value(away.plan(at: later, choice: .tasks))?.updated, "обновлено 03:00")
    }

    func testDays() throws {
        let cases = try Cases.load()
        for item in cases.days {
            let day = try XCTUnwrap(Day(item.day), item.day)
            XCTAssertEqual(day.text, item.day)
            XCTAssertEqual(day.weekday, item.weekday, item.day)
            XCTAssertEqual(Russian.dayTitle(day, today: try XCTUnwrap(Day(item.today))), item.title, item.day)
        }
        for text in cases.notDays { XCTAssertNil(Day(text), text) }
        XCTAssertEqual(Day("1970-01-01")?.number, 0)
        for number in stride(from: -200_000, through: 200_000, by: 37) {
            XCTAssertEqual(Day(Day(number: number).text)?.number, number)
        }
        XCTAssertEqual(ClockTime.minutes("24:00"), 1_440)
        for text in ["24:01", "25:00", "9:00", "09:60", "09-00", "", "+9:00", "09:0a"] { XCTAssertNil(ClockTime.minutes(text), text) }
    }

    /// В день перевода часов полночь и утро считаются от своего сдвига.
    func testClockChange() throws {
        let berlin = try XCTUnwrap(TimeZone(identifier: "Europe/Berlin"))
        let day = try XCTUnwrap(Day("2026-03-29"))
        XCTAssertEqual(day.moment(0, in: berlin), try date("2026-03-29T00:00:00+01:00"))
        XCTAssertEqual(day.moment(9 * 60, in: berlin), try date("2026-03-29T09:00:00+02:00"))
        XCTAssertEqual(Day(try date("2026-03-29T23:59:00+02:00"), in: berlin), day)
        XCTAssertEqual(Day(try date("2026-03-30T00:00:00+02:00"), in: berlin), day.adding(1))
    }

    func testWords() {
        XCTAssertEqual([1, 2, 5, 11, 21, 112].map { Russian.count($0, "дело", "дела", "дел") },
                       ["1 дело", "2 дела", "5 дел", "11 дел", "21 дело", "112 дел"])
    }

    func testLinks() throws {
        let links = try Cases.load().links
        XCTAssertEqual(links.sections, WidgetLink.Section.allCases.map { $0.url.absoluteString })
        XCTAssertEqual(links.launch, WidgetLink.Launch.allCases.map { $0.url.absoluteString })
        for text in links.launch { XCTAssertNil(WidgetLink.section(try XCTUnwrap(URL(string: text))), text) }
        for text in links.sections { XCTAssertNil(WidgetLink.launch(try XCTUnwrap(URL(string: text))), text) }
        for text in links.foreign {
            guard let url = URL(string: text) else { continue }
            XCTAssertNil(WidgetLink.section(url), text)
            XCTAssertNil(WidgetLink.launch(url), text)
        }
        XCTAssertEqual(WidgetLink.note(links.note.id)?.absoluteString, links.note.url)
        XCTAssertNil(WidgetLink.section(try XCTUnwrap(URL(string: links.note.url))))
        for id in links.notNoteIds { XCTAssertNil(WidgetLink.note(id), id) }
        for launch in WidgetLink.Launch.allCases {
            XCTAssertTrue(["https", "tg"].contains(launch.destination.scheme ?? ""), launch.title)
        }
    }
}
