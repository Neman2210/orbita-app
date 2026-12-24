import Foundation

/// Что стоит на месте сборного виджета «Мой день». Значения те же, что у BoardOption в «Изменить виджет».
enum BoardSlot: String, CaseIterable {
    case plan, top3, schedule, next, deadlines, notes, launch, empty

    var title: String {
        switch self {
        case .plan: "План дня"
        case .top3: "Топ-3"
        case .schedule: "Расписание"
        case .next: "Следующая пара"
        case .deadlines: "Дедлайны"
        case .notes: "Заметки"
        case .launch: "Запуск"
        case .empty: "Пусто"
        }
    }

    /// Без пустых мест и повторов, в порядке владельца.
    static func chosen(_ slots: [BoardSlot]) -> [BoardSlot] {
        slots.enumerated().filter { $0.element != .empty && slots.firstIndex(of: $0.element) == $0.offset }.map { $0.element }
    }
}

/// Строка любого блока.
struct BoardRow: Equatable {
    enum Mark: Equatable {
        case accent, quiet
        case named(String)
    }

    var title: String
    var note = ""
    /// На случай, когда `note` не помещается по ширине, и когда тесно даже этой подписи.
    var shortNote = ""
    var shortestNote = ""
    /// Справа от названия, когда места под ним нет: «09:00 · А-101».
    var brief = ""
    var mark = Mark.accent
    var isDone = false
    var isDim = false
    var isPinned = false
    /// Сколько строк займёт `note`, если место есть. Больше одной только у заметок.
    var noteLines = 1
    /// Своя ссылка есть только у заметок, у остальных нажатие ведёт в раздел блока.
    var url: URL?
    /// Есть у своих дел: их отмечают прямо здесь.
    var errand: ErrandKey?
}

struct BoardGroup: Equatable {
    var part = BoardShape.Part.main
    /// «Завтра»: день, к которому относятся строки. Пусто: он назван в шапке.
    var label = ""
    var rows: [BoardRow]
}

struct BoardBlock: Equatable {
    var slot: BoardSlot
    var title: String
    /// «осталось 4». Когда строки не поместились, вместо этого в шапке «ещё N».
    var detail = ""
    /// Когда пришли данные: «обновлено 14:05», «нужен вход · 08:00».
    var stamp = ""
    var groups: [BoardGroup] = []
    /// Строк, которых нет в самом снимке: они тоже входят в «ещё N».
    var missing = 0
    /// Что сказать, когда главных строк нет.
    var phrase = ""
    var countdown: Countdown?
    var url: URL

    var shape: BoardShape {
        BoardShape(
            header: slot == .notes ? BoardSize.button : BoardSize.caption,
            hasPhrase: !phrase.isEmpty,
            isTiles: slot == .launch,
            isRoomy: slot == .next,
            groups: groups.map { group in
                BoardShape.Group(
                    part: group.part,
                    hasLabel: !group.label.isEmpty,
                    notes: group.rows.map { $0.note.isEmpty ? 0 : $0.noteLines }
                )
            }
        )
    }
}

struct Board: Equatable {
    /// Пусто: владелец выключил все места.
    var blocks: [BoardBlock]
}

/// Соединяет непустое: «09:00–10:30 · Лекция, А-101».
private func dotted(_ parts: String...) -> String {
    parts.filter { !$0.isEmpty }.joined(separator: " · ")
}

/// Длинное название места вытеснило бы из короткой строки название пары.
private func clipped(_ text: String) -> String {
    text.count > 16 ? "\(text.prefix(15))…" : text
}

extension WidgetReader {
    /// Знаков в строке подписи заметки. Меньше настоящего: лишняя строка хуже обрезанного хвоста.
    private static let noteLineLength = 46

    /// Это одна карточка, поэтому одна и та же запись дважды в ней не стоит: пары есть в «Расписании», сроки в
    /// «Дедлайнах», главное в «Топ-3», и рядом с ними «План дня» их не повторяет.
    func board(at now: Date, slots: [BoardSlot]) -> WidgetContent<Board> {
        let chosen = BoardSlot.chosen(slots)
        var blocks: [BoardBlock] = []
        for slot in chosen {
            let content: WidgetContent<BoardBlock>
            switch slot {
            case .plan: content = planBlock(at: now, beside: Set(chosen))
            case .top3: content = topBlock(at: now)
            case .schedule: content = scheduleBlock(at: now)
            case .next: content = nextBlock(at: now)
            case .deadlines: content = deadlineBlock(at: now)
            case .notes: content = .value(noteBlock())
            case .launch: content = .value(BoardBlock(slot: .launch, title: slot.title, url: WidgetLink.Section.launcher.url))
            case .empty: continue
            }
            switch content {
            case .value(let block): blocks.append(block)
            // Снимок кончился: «Запуску» и заметкам это не мешает. Без них просьба открыть занимает весь виджет.
            case .problem(.ended):
                guard chosen.contains(.notes) || chosen.contains(.launch) else { return .problem(.ended) }
                let section: WidgetLink.Section = switch slot {
                case .plan, .top3: .today
                case .deadlines: .assignments
                default: .campus
                }
                blocks.append(BoardBlock(slot: slot, title: slot.title, phrase: WidgetProblem.ended.title, url: section.url))
            case .problem(let problem):
                blocks.append(BoardBlock(slot: slot, title: slot.title, phrase: problem.title, url: WidgetLink.Section.campus.url))
            }
        }
        return .value(Board(blocks: blocks))
    }

    private func map<Value>(_ content: WidgetContent<Value>, _ make: (Value) -> BoardBlock) -> WidgetContent<BoardBlock> {
        switch content {
        case .problem(let problem): .problem(problem)
        case .value(let value): .value(make(value))
        }
    }

    /// Без пометки это цвет темы.
    private func mark(_ color: String?) -> BoardRow.Mark {
        guard let color else { return .accent }
        return .named(color)
    }

    // MARK: - Дела

    private func boardRow(_ row: PlanRow) -> BoardRow {
        BoardRow(
            title: row.title,
            note: dotted(row.time, row.detail),
            shortNote: dotted(row.time, row.place),
            shortestNote: dotted(row.time, row.spot),
            brief: dotted(row.time, clipped(row.spot)),
            mark: mark(row.color),
            isDone: row.isDone,
            isDim: row.isUnclear,
            errand: row.errand
        )
    }

    private func groups(_ rows: [PlanRow]) -> [BoardGroup] {
        [
            BoardGroup(rows: rows.filter { !$0.isDone }.map { boardRow($0) }),
            BoardGroup(part: .done, rows: rows.filter { $0.isDone }.map { boardRow($0) }),
        ].filter { !$0.rows.isEmpty }
    }

    private func planBlock(at now: Date, beside slots: Set<BoardSlot>) -> WidgetContent<BoardBlock> {
        func isElsewhere(_ row: PlanRow) -> Bool {
            guard let kind = row.kind else { return row.isTop && slots.contains(.top3) }
            switch kind {
            case .lecture, .practice, .exam: return slots.contains(.schedule)
            case .deadline: return slots.contains(.deadlines)
            case .other: return false
            }
        }
        guard case .value(let whole) = plan(at: now) else { return .problem(.ended) }
        let rows = whole.rows.filter { !isElsewhere($0) }
        // Остались только свои дела: данные кампуса ни при чём, и время здесь записи снимка.
        let isOwn = slots.contains(.schedule) && slots.contains(.deadlines) && rows.allSatisfy { $0.kind == nil }
        var stamp = whole.updated
        if isOwn, case .value(let own) = plan(at: now, choice: .tasks) { stamp = own.updated }
        let hasMoved = rows.count < whole.rows.count
        var phrase = ""
        if !rows.contains(where: { !$0.isDone }) {
            if hasMoved {
                // Несделанное может стоять в соседних блоках. Если его нет нигде, так и говорим.
                let isAllDone = !whole.rows.isEmpty && whole.rows.allSatisfy { $0.isDone }
                phrase = isAllDone ? "Всё сделано" : "Других дел нет"
            } else if isOwn {
                phrase = rows.isEmpty ? "Дел на сегодня нет" : "На сегодня всё"
            } else {
                phrase = whole.free
            }
        }
        return .value(BoardBlock(
            slot: .plan,
            title: BoardSlot.plan.title,
            // Число из приложения считает и то, что стоит в соседних блоках: рядом с ними оно путало бы.
            detail: !hasMoved && whole.left > 0 ? "осталось \(whole.left)" : "",
            stamp: stamp,
            groups: groups(rows),
            phrase: phrase,
            url: WidgetLink.Section.today.url
        ))
    }

    private func topBlock(at now: Date) -> WidgetContent<BoardBlock> {
        map(plan(at: now, choice: .top3)) { plan in
            let isDone = !plan.top.contains { !$0.isDone }
            return BoardBlock(
                slot: .top3,
                title: BoardSlot.top3.title,
                detail: isDone && !plan.top.isEmpty ? "всё сделано" : "",
                stamp: plan.updated,
                // Места топ-3 стоят по порядку, поэтому сделанное остаётся на своём.
                groups: plan.top.isEmpty ? [] : [BoardGroup(rows: plan.top.map { boardRow($0) })],
                phrase: plan.top.isEmpty ? plan.free : "",
                url: WidgetLink.Section.today.url
            )
        }
    }

    // MARK: - Кампус

    private func boardRow(_ lesson: LessonRow) -> BoardRow {
        let idle = lesson.phase == .now ? "идёт" : ""
        return BoardRow(
            title: lesson.title,
            note: dotted(idle, lesson.time, lesson.detail),
            shortNote: dotted(idle, lesson.time, lesson.place),
            shortestNote: dotted(idle, lesson.time, lesson.spot),
            brief: dotted(lesson.phase == .now ? idle : lesson.start, clipped(lesson.spot)),
            mark: lesson.phase == .now ? .accent : .quiet
        )
    }

    private func scheduleBlock(at now: Date) -> WidgetContent<BoardBlock> {
        map(schedule(at: now)) { schedule in
            let days = lessonDays(at: now)
            return BoardBlock(
                slot: .schedule,
                title: dotted(BoardSlot.schedule.title, days.first?.title.lowercased() ?? ""),
                stamp: schedule.updated,
                groups: days.enumerated().map { item in
                    BoardGroup(
                        part: item.offset == 0 ? .main : .nextDay,
                        label: item.offset == 0 ? "" : item.element.title,
                        rows: item.element.rows.map { boardRow($0) }
                    )
                },
                phrase: days.isEmpty ? schedule.free : "",
                url: WidgetLink.Section.campus.url
            )
        }
    }

    private func nextBlock(at now: Date) -> WidgetContent<BoardBlock> {
        map(next(at: now)) { next in
            var block = BoardBlock(slot: .next, title: BoardSlot.next.title, stamp: next.updated, url: WidgetLink.Section.campus.url)
            guard let lesson = next.lesson else {
                block.phrase = next.free
                return block
            }
            if next.countdown != nil {
                let word = lesson.isExam ? "экзамена" : "пары"
                block.title = lesson.phase == .now ? "До конца \(word)" : "До \(word)"
            }
            block.countdown = next.countdown
            // При отсчёте день и так ясен, хватает времени начала.
            let start = next.countdown == nil ? next.when : lesson.start
            block.groups = [BoardGroup(rows: [BoardRow(
                title: lesson.title,
                note: dotted(start, lesson.detail),
                shortNote: dotted(start, lesson.place),
                shortestNote: dotted(start, lesson.spot)
            )])]
            return block
        }
    }

    private func deadlineBlock(at now: Date) -> WidgetContent<BoardBlock> {
        map(deadlines(at: now)) { list in
            let rows = list.rows.map { row in
                BoardRow(
                    title: row.title,
                    note: dotted(row.when, row.isCampus ? "" : "конкурс"),
                    shortNote: row.when,
                    shortestNote: row.when,
                    brief: row.when,
                    mark: row.days <= 1 ? .named("orange") : row.isCampus ? .accent : .named("violet"),
                    isDim: row.isUnclear
                )
            }
            // Открывается раздел, откуда самый близкий срок.
            let isContest = list.rows.first.map { !$0.isCampus } ?? false
            return BoardBlock(
                slot: .deadlines,
                title: BoardSlot.deadlines.title,
                stamp: list.updated,
                groups: rows.isEmpty ? [] : [BoardGroup(rows: rows)],
                phrase: rows.isEmpty ? list.free : "",
                url: isContest ? WidgetLink.Section.contests.url : WidgetLink.Section.assignments.url
            )
        }
    }

    // MARK: - Заметки

    private func noteBlock() -> BoardBlock {
        var block = BoardBlock(slot: .notes, title: BoardSlot.notes.title, url: WidgetLink.Section.notes.url)
        guard let notes = snapshot.notes else {
            // Виджет поставили после последнего запуска: приложение ещё не знает, что заметки нужны.
            block.phrase = "Появятся, когда откроешь «Орбиту»"
            return block
        }
        let missing = max(0, snapshot.noteCount - notes.count)
        guard !notes.isEmpty else {
            // Есть, но в снимок не влезли.
            let count = Russian.count(missing, "заметка", "заметки", "заметок")
            block.phrase = missing > 0 ? "\(count) в «Орбите»" : "Заметок пока нет"
            return block
        }
        block.missing = missing
        block.groups = [BoardGroup(rows: notes.map { note in
            let lines = (note.text.count + WidgetReader.noteLineLength - 1) / WidgetReader.noteLineLength
            return BoardRow(
                title: note.title,
                note: note.text,
                shortNote: note.text,
                shortestNote: note.text,
                brief: note.text,
                mark: mark(note.color),
                isPinned: note.isPinned,
                noteLines: min(BoardSize.longestNote, max(1, lines)),
                url: WidgetLink.note(note.id)
            )
        })]
        return block
    }
}
