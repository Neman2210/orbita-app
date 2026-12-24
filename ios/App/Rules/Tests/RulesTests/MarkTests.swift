import XCTest

@testable import Rules

/// Галочки в виджетах, `marks` в widgets.json. Те же строки применяет к базе страница и проверяет, что её новый снимок
/// равен наложенному здесь: src/features/today/phoneWidgets/marks.test.ts.
private struct MarkCases: Decodable {
    struct Valid: Decodable { let text: String; let id: String; let day: String; let done: Bool; let at: Int }
    struct Plan: Decodable { let at: String; let left: Int; let done: Int; let top: [String]; let rows: [String] }
    struct Marks: Decodable {
        let valid: [Valid]
        let broken: [String]
        let list: [String]
        let plan: [Plan]
    }

    let marks: Marks
}

final class MarkTests: XCTestCase {
    private let almaty = TimeZone(identifier: "Asia/Almaty")!

    private func file() throws -> Data {
        try Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: "widgets", withExtension: "json")))
    }

    private func cases() throws -> MarkCases.Marks {
        try JSONDecoder().decode(MarkCases.self, from: file()).marks
    }

    /// Общий пример снимка. `afterMarks`: с делами, какими их соберёт приложение, когда применит отметки.
    private func snapshot(afterMarks: Bool = false, withoutIds: Bool = false) throws -> WidgetSnapshot {
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: file()) as? [String: Any])
        var json = try XCTUnwrap(root["snapshot"] as? [String: Any])
        if afterMarks { json["tasks"] = try XCTUnwrap(root["marks"] as? [String: Any])["tasks"] }
        if withoutIds {
            json["tasks"] = try XCTUnwrap(json["tasks"] as? [[String: Any]]).map { task in task.filter { $0.key != "id" } }
        }
        return try XCTUnwrap(WidgetSnapshot(json: JSONSerialization.data(withJSONObject: json)))
    }

    private func date(_ text: String) throws -> Date {
        try XCTUnwrap(ISO8601DateFormatter().date(from: text), text)
    }

    private func dayPlan(_ snapshot: WidgetSnapshot, at now: Date, _ choice: PlanChoice = .tasks) throws -> DayPlan {
        var found: DayPlan?
        if case .value(let plan) = WidgetReader(snapshot: snapshot, device: almaty).plan(at: now, choice: choice) { found = plan }
        return try XCTUnwrap(found, "Снимок кончился")
    }

    private func sorted(_ errands: [WidgetSnapshot.Errand]) -> [WidgetSnapshot.Errand] {
        errands.sorted { ($0.id ?? "", $0.day.number) < ($1.id ?? "", $1.day.number) }
    }

    func testText() throws {
        for item in try cases().valid {
            let mark = try XCTUnwrap(WidgetMark(item.text), item.text)
            XCTAssertEqual(mark.key, ErrandKey(id: item.id, day: try XCTUnwrap(Day(item.day))))
            XCTAssertEqual(mark.isDone, item.done)
            XCTAssertEqual(mark.at, item.at)
            XCTAssertEqual(mark.text, item.text)
        }
        for text in try cases().broken { XCTAssertNil(WidgetMark(text), text) }
    }

    /// Галочка не отскакивает: наложенное и собранное приложением одинаковы. Накладывать на новый снимок те же отметки
    /// безвредно: такое бывает, пока приложение убирает их.
    func testSameAsApp() throws {
        let marks = WidgetMark.latest(try cases().list)
        XCTAssertEqual(marks.count, 7)
        let ahead = try snapshot(afterMarks: true)
        let shown = try snapshot().marked(marks, device: almaty)
        XCTAssertEqual(sorted(shown.errands), sorted(ahead.errands))
        XCTAssertEqual(sorted(ahead.marked(marks, device: almaty).errands), sorted(ahead.errands))
        XCTAssertEqual(shown.events, ahead.events)
    }

    func testPlan() throws {
        let marked = try snapshot().marked(WidgetMark.latest(cases().list), device: almaty)
        for item in try cases().plan {
            let plan = try dayPlan(marked, at: date(item.at))
            XCTAssertEqual(plan.left, item.left, item.at)
            XCTAssertEqual(plan.done, item.done, item.at)
            XCTAssertEqual(plan.top.map { $0.title }, item.top, item.at)
            XCTAssertEqual(plan.rows.map { "\($0.time) | \($0.title)" }, item.rows, item.at)
        }
    }

    /// Снимок может быть и новее отметки: приложение записало его, но её ещё не прочитало.
    func testNewerSnapshot() throws {
        var fresh = try snapshot()
        fresh.createdAt = fresh.createdAt.addingTimeInterval(24 * 60 * 60)
        let marked = fresh.marked(WidgetMark.latest(try cases().list), device: almaty)
        XCTAssertEqual(marked.errands.first { $0.title == "Купить чай" }?.isDone, true)
    }

    func testOnlyOwnErrandsHaveBoxes() throws {
        let now = try date("2026-12-24T09:30:00+05:00")
        let rows = try dayPlan(snapshot(), at: now, .all).rows
        XCTAssertTrue(rows.contains { $0.kind != nil })
        for row in rows { XCTAssertEqual(row.errand == nil, row.kind != nil, row.title) }
        // Дело вчерашнего дня отмечается под своей датой.
        XCTAssertEqual(rows.first { $0.title == "Позвонить бабушке" }?.errand?.day.text, "2026-12-23")
        guard case .value(let board) = WidgetReader(snapshot: try snapshot(), device: almaty)
            .board(at: now, slots: [.top3, .plan, .schedule, .deadlines]) else { return XCTFail("Нет блоков") }
        for block in board.blocks {
            let isOwn = block.slot == .plan || block.slot == .top3
            for row in block.groups.flatMap({ $0.rows }) { XCTAssertEqual(row.errand != nil, isOwn, row.title) }
        }
    }

    /// Снимок прежней версии: дела видны, галочек нет, отметки его не касаются.
    func testSnapshotWithoutIds() throws {
        let old = try snapshot(withoutIds: true)
        XCTAssertEqual(old.errands.count, 6)
        XCTAssertEqual(old.marked(WidgetMark.latest(try cases().list), device: almaty), old)
        let now = try date("2026-12-24T09:30:00+05:00")
        XCTAssertTrue(try dayPlan(old, at: now).rows.allSatisfy { $0.errand == nil })
        XCTAssertEqual(try dayPlan(old, at: now).rows.map { $0.title }, try dayPlan(snapshot(), at: now).rows.map { $0.title })
    }

    func testEverythingDone() throws {
        let now = try date("2026-12-24T12:00:00+05:00")
        let source = try snapshot()
        let texts = source.errands.compactMap { errand in
            errand.id.map { WidgetMark(key: ErrandKey(id: $0, day: errand.day), isDone: true, at: Int(now.timeIntervalSince1970) * 1_000).text }
        }
        let marked = source.marked(WidgetMark.latest(texts), device: almaty)
        let day = try dayPlan(marked, at: now)
        XCTAssertEqual(day.left, 0)
        XCTAssertTrue(day.rows.allSatisfy { $0.isDone })
        XCTAssertEqual(day.top.map { $0.title }, ["Дописать эссе", "Разобрать почту"])
        guard case .value(let board) = WidgetReader(snapshot: marked, device: almaty).board(at: now, slots: [.top3, .schedule, .deadlines, .plan])
        else { return XCTFail("Нет блоков") }
        XCTAssertEqual(board.blocks.first?.detail, "всё сделано")
        // Срок в соседнем блоке ещё впереди, поэтому не «Всё сделано».
        XCTAssertEqual(board.blocks.last?.phrase, "Других дел нет")
    }

    func testPress() throws {
        let key = ErrandKey(id: "00000000-0000-4000-8000-000000000001", day: try XCTUnwrap(Day("2026-12-24")))
        let other = ErrandKey(id: key.id, day: key.day.adding(1))
        let now = Date(timeIntervalSince1970: 1_798_081_200)
        let first = WidgetMark.press(key, isDone: true, now: now, among: [])
        XCTAssertEqual(first.mark.text, "00000000-0000-4000-8000-000000000001/2026-12-24/1/1798081200000")
        XCTAssertEqual(first.outdated, [])
        // Часы перевели на час назад: второе нажатие всё равно последнее. Соседний повтор и чужое дело не трогаем.
        let neighbour = WidgetMark(key: other, isDone: true, at: 5).text
        let second = WidgetMark.press(key, isDone: false, now: now.addingTimeInterval(-3_600), among: [neighbour, "мусор", first.mark.text])
        XCTAssertEqual(second.outdated, ["мусор", first.mark.text])
        XCTAssertGreaterThan(second.mark.at, first.mark.at)
        // Прежняя строка не успела убраться.
        XCTAssertEqual(WidgetMark.latest([second.mark.text, first.mark.text])[key]?.isDone, false)
        XCTAssertEqual(WidgetMark.latest([first.mark.text, second.mark.text])[key]?.isDone, false)
        XCTAssertNotNil(WidgetMark(second.mark.text))
    }

    func testRecordId() {
        XCTAssertTrue(WidgetLink.isRecordId("00000000-0000-4000-8000-00000000000a"))
        for id in ["", "00000000-0000-4000-8000-00000000000A", "00000000-0000-4000-8000-00000000000", "00000000/0000-4000-8000-00000000000a"] {
            XCTAssertFalse(WidgetLink.isRecordId(id), id)
        }
    }
}
