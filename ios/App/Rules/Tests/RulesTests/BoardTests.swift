import XCTest

@testable import Rules

/// Сборный виджет «Мой день». Примеры раскладки (`board` в widgets.json) общие с её пересказом на TypeScript,
/// src/platform/ios/boardLayout.test.ts.
private struct BoardCases: Decodable {
    struct Shape: Decodable {
        struct Group: Decodable {
            let part: String
            let hasLabel: Bool
            let notes: [Int]
        }

        let header: Double
        let hasPhrase: Bool
        let isTiles: Bool
        let isRoomy: Bool
        let groups: [Group]
    }

    struct Layout: Decodable {
        let name: String
        let height: Double
        let shapes: [Shape]
        let rows: [[[Int]]]
        let open: [Bool]
        let roomy: [Bool]
        let hidden: [Int]
        let gap: Double
        let tile: Double
        let used: Double
    }

    struct Board: Decodable { let layouts: [Layout] }

    let board: Board
}

final class BoardTests: XCTestCase {
    private let almaty = TimeZone(identifier: "Asia/Almaty")!
    private let standard: [BoardSlot] = [.plan, .schedule, .deadlines, .notes, .launch, .empty]
    private let blocks: [BoardSlot] = [.plan, .top3, .schedule, .next, .deadlines, .notes, .launch]

    private func file() throws -> Data {
        try Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: "widgets", withExtension: "json")))
    }

    private func date(_ text: String) throws -> Date {
        try XCTUnwrap(ISO8601DateFormatter().date(from: text), text)
    }

    /// Общий пример снимка, с заметками или без них, как его читает виджет.
    private func snapshot(withNotes: Bool = true) throws -> WidgetSnapshot {
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: file()) as? [String: Any])
        var json = try XCTUnwrap(root["snapshot"] as? [String: Any])
        if withNotes {
            let notes = try XCTUnwrap(root["notes"] as? [String: Any])
            json["notes"] = notes["snapshot"]
            json["noteCount"] = notes["total"]
        }
        return try XCTUnwrap(WidgetSnapshot(json: JSONSerialization.data(withJSONObject: json)))
    }

    private func board(_ snapshot: WidgetSnapshot, at now: String, _ slots: [BoardSlot]) throws -> [BoardBlock] {
        let content = WidgetReader(snapshot: snapshot, device: almaty).board(at: try date(now), slots: slots)
        guard case .value(let board) = content else {
            XCTFail("Ничего не показано: \(content)")
            return []
        }
        return board.blocks
    }

    private func titles(_ block: BoardBlock?) -> [[String]] {
        block?.groups.map { $0.rows.map { $0.title } } ?? []
    }

    // MARK: - Содержимое

    func testChosenSlots() {
        XCTAssertEqual(BoardSlot.chosen([.empty, .notes, .plan, .notes, .empty, .plan]), [.notes, .plan])
        XCTAssertEqual(BoardSlot.chosen([.empty, .empty]), [])
    }

    func testStandardMorning() throws {
        let blocks = try board(snapshot(), at: "2026-12-24T09:30:00+05:00", standard)
        XCTAssertEqual(blocks.map { $0.slot }, [.plan, .schedule, .deadlines, .notes, .launch])
        // Пары и сроки стоят в своих блоках, поэтому в плане только дела.
        XCTAssertEqual(titles(blocks[0]), [["Зарядка", "Дописать эссе", "Купить чай", "Позвонить бабушке"], ["Разобрать почту"]])
        XCTAssertEqual(blocks[0].detail, "")
        XCTAssertEqual(blocks[0].groups[1].part, .done)
        XCTAssertEqual(blocks[1].title, "Расписание · сегодня")
        XCTAssertEqual(titles(blocks[1]), [["Основы звёздной навигации", "Введение в телескопы"], ["Ғарыш тарихы"]])
        XCTAssertEqual(blocks[1].groups.map { $0.label }, ["", "пн, 28 декабря"])
        XCTAssertEqual(blocks[1].groups[0].rows.map { $0.brief }, ["идёт · А-101", "10:00 · онлайн"])
        XCTAssertEqual(blocks[1].groups[0].rows[0].note, "идёт · 09:00–09:50 · Лекция, А-101")
        XCTAssertEqual(titles(blocks[2]), [["Эссе о спутниках Юпитера", "Карта созвездий", "Хакатон на орбите"]])
        XCTAssertEqual(blocks[2].groups[0].rows.map { $0.mark }, [.named("orange"), .accent, .named("violet")])
        XCTAssertEqual(titles(blocks[3]), [["Список на неделю", "Идея для эссе"]])
        XCTAssertEqual(blocks[3].missing, 7)
        XCTAssertEqual(blocks[3].groups[0].rows[0].url?.absoluteString, "orbita://open/notes/00000000-0000-4000-8000-00000000000a")
        XCTAssertTrue(blocks[3].groups[0].rows[0].isPinned)
        XCTAssertTrue(blocks.allSatisfy { $0.phrase.isEmpty })
        XCTAssertEqual(blocks.map { $0.url.absoluteString }, [
            "orbita://open/today", "orbita://open/campus", "orbita://open/campus/assignments", "orbita://open/notes", "orbita://open/launcher",
        ])
        XCTAssertEqual(blocks.map { $0.stamp }, ["обновлено 08:00", "обновлено 08:00", "обновлено 08:00", "", ""])
    }

    /// Один «План дня» полный, как отдельный виджет. Рядом с «Топ-3» главных дел в нём нет, и ничего не потеряно.
    func testPlanBesideOthers() throws {
        let now = "2026-12-24T09:30:00+05:00"
        let alone = try XCTUnwrap(board(snapshot(), at: now, [.plan]).first)
        XCTAssertEqual(alone.groups.reduce(0) { $0 + $1.rows.count }, 8)
        XCTAssertEqual(alone.detail, "осталось 6")
        let pair = try board(snapshot(), at: now, [.top3, .plan])
        XCTAssertEqual(titles(pair[0]), [["Дописать эссе", "Разобрать почту"]])
        XCTAssertEqual(titles(pair[1]).flatMap { $0 }.count, 6)
        XCTAssertEqual(pair[1].detail, "")
        let onlyTop = try board(snapshot(), at: "2026-12-24T09:30:00+05:00", [.top3, .schedule, .deadlines, .plan])
        XCTAssertEqual(titles(onlyTop[3]), [["Зарядка", "Купить чай", "Позвонить бабушке"]])
    }

    /// Все дела сделаны, а пары и сроки в соседних блоках: «Других дел нет» было бы неправдой.
    func testAllDone() throws {
        var done = try snapshot()
        done.events = []
        done.errands = done.errands.map { errand in
            var copy = errand
            copy.isDone = true
            return copy
        }
        let shown = try board(done, at: "2026-12-24T09:30:00+05:00", [.top3, .plan])
        XCTAssertEqual(shown[1].phrase, "Всё сделано")
        // Сделанное без места не считается скрытым.
        let layout = BoardLayout([shown[1].shape], height: 40)
        XCTAssertEqual(shown[1].shape.hidden(layout.places[0]), 0)
    }

    func testNextLesson() throws {
        let soon = try XCTUnwrap(board(snapshot(), at: "2026-12-24T08:30:00+05:00", [.next]).first)
        XCTAssertEqual(soon.title, "До пары")
        XCTAssertEqual(soon.countdown?.to, try date("2026-12-24T09:00:00+05:00"))
        XCTAssertEqual(soon.groups[0].rows[0].note, "09:00 · Лекция, А-101")
        let now = try XCTUnwrap(board(snapshot(), at: "2026-12-24T09:10:00+05:00", [.next]).first)
        XCTAssertEqual(now.title, "До конца пары")
        let far = try XCTUnwrap(board(snapshot(), at: "2026-12-24T12:00:00+05:00", [.next]).first)
        XCTAssertEqual(far.title, "Следующая пара")
        XCTAssertNil(far.countdown)
        XCTAssertEqual(far.groups[0].rows[0].note, "пн, 28 декабря, 09:00 · Лекция, Б-202")
    }

    /// Дни в «Расписании» те же, что у отдельного виджета, прошедших пар нет.
    func testLessonDays() throws {
        let reader = WidgetReader(snapshot: try snapshot(), device: almaty)
        for text in ["2026-12-24T07:00:00+05:00", "2026-12-24T09:55:00+05:00", "2026-12-24T12:00:00+05:00", "2026-12-29T12:00:00+05:00"] {
            let now = try date(text)
            guard case .value(let schedule) = reader.schedule(at: now) else { return XCTFail(text) }
            let first = reader.lessonDays(at: now).first
            XCTAssertEqual(first?.rows ?? [], schedule.ahead, text)
            if let first { XCTAssertEqual(first.title, schedule.title, text) }
        }
    }

    /// Каждый пустой блок говорит одну фразу, и она про него.
    func testEmpty() throws {
        var bare = try snapshot()
        bare.events = []
        bare.errands = []
        bare.notes = []
        bare.noteCount = 0
        let now = "2026-12-24T09:30:00+05:00"
        XCTAssertEqual(try board(bare, at: now, blocks).map { $0.phrase }, [
            "Дел на сегодня нет", "Топ-3 не выбран", "Пар нет", "Пар нет по 30 декабря", "Ближайших сроков нет", "Заметок пока нет", "",
        ])
        XCTAssertEqual(try board(bare, at: now, [.plan]).first?.phrase, "День свободен")
        // Заметки есть, но в снимок не попали.
        bare.noteCount = 21
        XCTAssertEqual(try board(bare, at: now, [.notes]).first?.phrase, "21 заметка в «Орбите»")
        bare.notes = nil
        XCTAssertEqual(try board(bare, at: now, [.notes]).first?.phrase, "Появятся, когда откроешь «Орбиту»")
        // Без кампуса дела и заметки на месте.
        bare.isCampusConnected = false
        XCTAssertEqual(try board(bare, at: now, [.schedule, .next, .deadlines, .plan]).map { $0.phrase }, [
            "Кампус не подключён", "Кампус не подключён", "Кампус не подключён", "Дел на сегодня нет",
        ])
        XCTAssertEqual(try board(bare, at: now, [.empty, .empty]), [])
    }

    /// Свежей подписи при старых данных кампуса нет ни у одного блока, где они есть.
    func testHonestTime() throws {
        var old = try snapshot()
        old.isExpired = true
        old.lessonsAt = try date("2026-12-20T10:00:00+05:00")
        old.deadlinesAt = try date("2026-12-24T08:00:00+05:00")
        let now = "2026-12-24T09:30:00+05:00"
        let shown = try board(old, at: now, [.schedule, .next, .deadlines, .plan])
        XCTAssertEqual(shown.map { $0.stamp }, [
            "нужен вход · 20 декабря", "нужен вход · 20 декабря", "нужен вход · 08:00", "обновлено 08:00",
        ])
        // Пары или сроки остались в плане: подпись говорит о них.
        XCTAssertEqual(try board(old, at: now, [.plan]).first?.stamp, "нужен вход · 20 декабря")
        XCTAssertEqual(try board(old, at: now, [.deadlines, .plan]).last?.stamp, "нужен вход · 20 декабря")
        old.events = []
        XCTAssertEqual(try board(old, at: now, [.schedule, .next, .deadlines]).map { $0.phrase }, Array(repeating: "Данные старые, войди в кампус", count: 3))
        old.lessonsAt = nil
        XCTAssertEqual(try board(old, at: now, [.schedule]).first?.phrase, "Расписание ещё не загружалось")
    }

    func testEnded() throws {
        let reader = WidgetReader(snapshot: try snapshot(), device: almaty)
        let late = try date("2027-01-05T12:00:00+05:00")
        let stale: [BoardSlot] = [.plan, .top3, .schedule, .next, .deadlines]
        for slot in stale {
            XCTAssertEqual(reader.board(at: late, slots: [slot]), .problem(.ended), slot.rawValue)
        }
        XCTAssertEqual(reader.board(at: late, slots: stale), .problem(.ended))
        // Заметкам и «Запуску» неделя не помеха, а вместо старых плана и кампуса одна строка.
        for kept in [BoardSlot.notes, .launch] {
            let shown = try board(snapshot(), at: "2027-01-05T12:00:00+05:00", stale + [kept])
            XCTAssertEqual(shown.map { $0.slot }, stale + [kept])
            XCTAssertEqual(shown.dropLast().map { $0.phrase }, Array(repeating: "Открой «Орбиту»", count: stale.count))
            XCTAssertTrue(shown.dropLast().allSatisfy { $0.groups.isEmpty && $0.stamp.isEmpty && $0.countdown == nil })
            XCTAssertEqual(shown.last?.phrase, "")
        }
    }

    func testTimeline() throws {
        let reader = WidgetReader(snapshot: try snapshot(), device: almaty)
        let timeline = reader.timeline(from: try date("2026-12-24T08:30:00+05:00")) { reader.board(at: $0, slots: self.blocks) }
        XCTAssertGreaterThan(timeline.steps.count, 5)
        // В наборе есть заметки и «Запуск», поэтому конец снимка не убирает виджет целиком.
        guard case .value(let ended)? = timeline.steps.last?.content else { return XCTFail("Нет заметок и «Запуска»") }
        XCTAssertEqual(ended.blocks.first?.phrase, "Открой «Орбиту»")
        for (step, next) in zip(timeline.steps, timeline.steps.dropFirst()) {
            XCTAssertEqual(reader.board(at: next.date.addingTimeInterval(-1), slots: blocks), step.content)
        }
    }

    // MARK: - Раскладка

    func testSharedLayouts() throws {
        for item in try JSONDecoder().decode(BoardCases.self, from: file()).board.layouts {
            let shapes = try item.shapes.map { shape in
                BoardShape(
                    header: shape.header,
                    hasPhrase: shape.hasPhrase,
                    isTiles: shape.isTiles,
                    isRoomy: shape.isRoomy,
                    groups: try shape.groups.map { group in
                        BoardShape.Group(part: try XCTUnwrap(BoardShape.Part(rawValue: group.part)), hasLabel: group.hasLabel, notes: group.notes)
                    }
                )
            }
            let layout = BoardLayout(shapes, height: item.height)
            XCTAssertEqual(layout.places.map { $0.rows }, item.rows, item.name)
            XCTAssertEqual(layout.places.map { $0.isOpen }, item.open, item.name)
            XCTAssertEqual(layout.places.map { $0.isRoomy }, item.roomy, item.name)
            XCTAssertEqual(zip(shapes, layout.places).map { $0.hidden($1) }, item.hidden, item.name)
            XCTAssertEqual(layout.gap, item.gap, accuracy: 0.01, item.name)
            XCTAssertEqual(layout.tile, item.tile, accuracy: 0.01, item.name)
            XCTAssertEqual(layout.height, item.used, accuracy: 0.01, item.name)
        }
    }

    /// Любой набор на обоих размерах: всё помещается, ни один блок не пропал.
    func testEverySet() throws {
        let usual = try snapshot()
        var empty = usual
        empty.events = []
        empty.errands = []
        empty.notes = []
        empty.noteCount = 0
        var busy = usual
        let long = String(repeating: "Очень длинное название ", count: 4)
        busy.events = busy.events.flatMap { event in
            (0..<12).map { index in
                var copy = event
                copy.title = "\(long)\(index)"
                copy.room = long
                return copy
            }
        }
        busy.errands = busy.errands.flatMap { errand in
            (0..<12).map { index in
                var copy = errand
                copy.title = "\(long)\(index)"
                return copy
            }
        }
        busy.notes = (0..<6).map { index in
            WidgetSnapshot.Note(
                id: "00000000-0000-4000-8000-00000000000\(index)", title: long, text: String(repeating: "Текст ", count: 23), isPinned: true, color: nil
            )
        }
        for (name, source) in [("обычно", usual), ("пусто", empty), ("много", busy)] {
            for bits in 1..<(1 << blocks.count) {
                let set = blocks.indices.filter { bits & (1 << $0) != 0 }.map { blocks[$0] }
                guard set.count <= 6 else { continue }
                let shown = try board(source, at: "2026-12-24T08:30:00+05:00", set)
                XCTAssertEqual(shown.map { $0.slot }, set)
                let shapes = shown.map { $0.shape }
                for height in set.count <= 4 ? [300.0, 330, 526] : [430.0, 526, 720] {
                    let layout = BoardLayout(shapes, height: height)
                    let message = "\(name), \(height), \(set.map { $0.rawValue })"
                    XCTAssertLessThanOrEqual(layout.height, height, message)
                    for (block, place) in zip(shown, layout.places) {
                        XCTAssertTrue(place.isOpen, message)
                        XCTAssertTrue(!block.phrase.isEmpty || block.slot == .launch || place.count > 0, message)
                    }
                }
            }
        }
    }
}
