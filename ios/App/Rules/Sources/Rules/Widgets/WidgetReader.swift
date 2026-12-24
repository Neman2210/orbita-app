import Foundation

/// Почему показать нечего.
enum WidgetProblem: String, Error, Equatable {
    /// Снимка нет или он не читается: приложение ещё не открывали после установки или обновления.
    case noData
    /// Снимок кончился: приложение не открывали неделю.
    case ended
    /// После перезагрузки iPhone ещё не разблокировали, связка ключей закрыта.
    case locked
    case noCampus

    var title: String {
        switch self {
        case .noData, .ended: "Открой «Орбиту»"
        case .locked: "Разблокируй iPhone"
        case .noCampus: "Кампус не подключён"
        }
    }

    var detail: String {
        switch self {
        case .noData: "Данные появятся здесь"
        case .ended: "Данные виджета устарели"
        case .locked: "Данные откроются сами"
        case .noCampus: "Войди в разделе «Кампус»"
        }
    }
}

/// Что показать: данные или причина, почему их нет.
enum WidgetContent<Value: Equatable>: Equatable {
    case problem(WidgetProblem)
    case value(Value)
}

/// Живой отсчёт. Идёт сам, без перерисовки виджета.
struct Countdown: Equatable {
    var from: Date
    var to: Date
}

struct LessonRow: Equatable {
    enum Phase: String, Equatable {
        case past, now, ahead
    }

    var title: String
    /// «Лекция, онлайн, А-101».
    var detail: String
    /// «онлайн, А-101», без вида занятия: на случай, когда `detail` не помещается по ширине.
    var place: String
    /// Только «А-101», без аудитории «онлайн»: на случай, когда тесно и `place`.
    var spot: String
    /// «09:00–10:30».
    var time: String
    /// «09:00» или «–».
    var start: String
    var phase: Phase
    var isExam: Bool
}

struct NextLesson: Equatable {
    /// `nil`: впереди ничего нет, причина в `free`.
    var lesson: LessonRow?
    /// «сегодня, 14:00», «завтра, 09:00», «пн, 28 декабря, 09:00».
    var when: String
    /// До начала, а у идущего до конца.
    var countdown: Countdown?
    /// Дальше в тот же день.
    var following: [LessonRow]
    var free: String
    /// Впереди пусто, но этому нельзя верить: данные старые или не приходили.
    var isDoubtful: Bool
    var updated: String
}

enum ScheduleDay: String {
    case auto, today, tomorrow
}

/// Пары одного дня, прошедших среди них нет.
struct LessonDay: Equatable {
    /// «Сегодня», «Завтра», «пн, 28 декабря».
    var title: String
    var rows: [LessonRow]
}

struct DaySchedule: Equatable {
    /// «Сегодня», «Завтра», «пн, 28 декабря».
    var title: String
    /// «чт, 24 декабря», если этого нет в `title`.
    var date: String
    var rows: [LessonRow]
    /// Что сказать, когда показать нечего.
    var free: String
    var updated: String

    var ahead: [LessonRow] { rows.filter { $0.phase != .past } }
}

enum PlanChoice: String {
    case all, tasks, top3
}

struct PlanRow: Equatable {
    var title: String
    /// «09:00–10:30», «до полуночи», «вчера». Пусто: времени нет.
    var time: String
    /// «Лекция, А-101». У дел пусто: описание в снимок не попадает.
    var detail: String
    /// «онлайн, А-101», без вида: на случай, когда `detail` не помещается по ширине.
    var place: String
    /// Только аудитория, без неё «онлайн».
    var spot: String
    /// Имя цвета пометки. `nil`: цвет темы.
    var color: String?
    var isDone: Bool
    var isUnclear: Bool
    /// Главное дело дня.
    var isTop: Bool
    /// Чем это было в снимке. `nil`: своё дело.
    var kind: WidgetSnapshot.Kind?
    /// Своё дело, которое можно отметить. `nil`: галочки у строки нет.
    var errand: ErrandKey?
}

struct DayPlan: Equatable {
    /// Осталось на сегодня, без старых дел: то же число, что в приложении.
    var left: Int
    var done: Int
    /// Сначала по времени, потом без времени, потом дела с прошлых дней, в конце сделанные, старые из них до полуночи.
    var rows: [PlanRow]
    /// Места топ-3 по порядку. Пустой массив: главные дела не выбраны.
    var top: [PlanRow]
    /// Что сказать, когда показать нечего.
    var free: String
    var updated: String
}

enum DeadlineChoice: String {
    case all, campus, contests
}

struct DeadlineRow: Equatable {
    var title: String
    /// «сегодня, до полуночи», «пт, 26 декабря, до 18:00».
    var when: String
    var isCampus: Bool
    /// Полных дней до даты срока: 0 это сегодня.
    var days: Int
    var isUnclear: Bool
}

struct DeadlineList: Equatable {
    var rows: [DeadlineRow]
    /// До самого близкого.
    var countdown: Countdown?
    /// Что сказать, когда показать нечего.
    var free: String
    /// Пусто, но этому нельзя верить: данные старые или не приходили.
    var isDoubtful: Bool
    var updated: String
}

/// Отвечает, что показывать виджету в данный момент. Своих часов нет: время всегда передаётся.
struct WidgetReader {
    /// За столько до начала пары включается живой отсчёт. Раньше полезнее день и время.
    static let countdownLength: TimeInterval = 4 * 60 * 60
    /// Снимок накрывает неделю. Данные старше уже не отвечают за то, что «ничего нет».
    static let staleAfter: TimeInterval = 7 * 24 * 60 * 60

    let snapshot: WidgetSnapshot
    /// Пояс телефона: по нему живут дела.
    let device: TimeZone

    init(snapshot: WidgetSnapshot, device: TimeZone) {
        self.snapshot = snapshot
        self.device = device
    }

    private func covers(_ day: Day) -> Bool {
        snapshot.first <= day && day <= snapshot.last
    }

    /// Часы телефона идут не так, как в кампусе: об этом говорит подпись.
    private func isAway(_ now: Date) -> Bool {
        device.secondsFromGMT(for: now) != snapshot.zone.secondsFromGMT(for: now)
    }

    /// Подпись о снимке приложения: дела и конкурсы всегда свежие на момент его записи.
    /// `hasCampusTime`: рядом стоят пары или сроки по времени Алматы.
    private func written(now: Date, hasCampusTime: Bool) -> String {
        hasCampusTime && isAway(now)
            ? "Алматы · обн. \(Russian.moment(snapshot.createdAt, now: now, in: device))"
            : Russian.updated(snapshot.createdAt, now: now, in: device)
    }

    /// Подпись о данных кампуса. `nil`: они не приходили, и времени у них нет.
    private func fetched(_ loaded: Date?, now: Date) -> String {
        guard let loaded else { return "" }
        let time = Russian.moment(loaded, now: now, in: device)
        if snapshot.isExpired { return isAway(now) ? "Алматы · нужен вход" : "нужен вход · \(time)" }
        return isAway(now) ? "Алматы · обн. \(time)" : Russian.updated(loaded, now: now, in: device)
    }

    /// Почему «ничего нет» может быть неправдой. `nil`: данным можно верить.
    /// Войти просим, только когда сессия кончилась: при живой данные обновятся сами.
    private func distrust(_ loaded: Date?, never: String, now: Date) -> String? {
        guard let loaded else { return never }
        if snapshot.isExpired { return "Данные старые, войди в кампус" }
        let isOld = now.timeIntervalSince(loaded) >= WidgetReader.staleAfter
        return isOld ? "Данные от \(Russian.moment(loaded, now: now, in: device))" : nil
    }

    private func lessonDoubt(now: Date) -> String? {
        distrust(snapshot.lessonsAt, never: "Расписание ещё не загружалось", now: now)
    }

    private func deadlineDoubt(now: Date) -> String? {
        distrust(snapshot.deadlinesAt, never: "Сроки ещё не загружались", now: now)
    }

    /// Для «Плана дня» с парами и сроками: чего-то не было совсем, или старше всего что-то из двух.
    private func planDoubt(now: Date) -> String? {
        guard let lessons = snapshot.lessonsAt else { return lessonDoubt(now: now) }
        guard let deadlines = snapshot.deadlinesAt else { return deadlineDoubt(now: now) }
        return distrust(min(lessons, deadlines), never: "", now: now)
    }

    /// Подпись «Плана дня» с парами и сроками: по самым старым из них. Чего нет совсем, то названо.
    private func planStamp(now: Date) -> String {
        let missing: String
        switch (snapshot.lessonsAt, snapshot.deadlinesAt) {
        case let (.some(lessons), .some(deadlines)): return fetched(min(lessons, deadlines), now: now)
        case (.none, .none): missing = "кампус не загружен"
        case (.none, .some): missing = "нет расписания"
        case (.some, .none): missing = "нет сроков"
        }
        return snapshot.isExpired ? "нужен вход" : missing
    }

    /// «09:00–10:30», «09:00». `nil`: времени нет.
    private func range(_ start: Int?, _ end: Int?) -> String? {
        guard let start else { return nil }
        guard let end else { return ClockTime.text(start) }
        return "\(ClockTime.text(start))–\(ClockTime.text(end))"
    }

    // MARK: - Занятия

    private struct Span {
        let event: WidgetSnapshot.Event
        let start: Date
        let end: Date
    }

    private var lessons: [WidgetSnapshot.Event] {
        snapshot.events.filter { $0.isCampus && [.lecture, .practice, .exam].contains($0.kind) }
    }

    /// Конец раньше начала: занятие кончается на следующий день. Без конца считается часовым, как в приложении.
    private func span(_ event: WidgetSnapshot.Event) -> Span? {
        guard let start = event.start else { return nil }
        var length = 60
        if let end = event.end { length = end < start ? end + Day.minutes - start : end - start }
        return Span(
            event: event,
            start: event.day.moment(start, in: snapshot.zone),
            end: event.day.moment(start + length, in: snapshot.zone)
        )
    }

    private func row(_ event: WidgetSnapshot.Event, at now: Date) -> LessonRow {
        var phase = LessonRow.Phase.ahead
        if let placed = span(event) {
            phase = placed.end <= now ? .past : placed.start <= now ? .now : .ahead
        } else if event.day < Day(now, in: snapshot.zone) {
            phase = .past
        }
        return LessonRow(
            title: event.title,
            detail: detail(event),
            place: place(event),
            spot: spot(event),
            time: range(event.start, event.end) ?? "время не указано",
            start: event.start.map(ClockTime.text) ?? "–",
            phase: phase,
            isExam: event.kind == .exam
        )
    }

    private func detail(_ event: WidgetSnapshot.Event) -> String {
        let kind = switch event.kind {
        case .lecture: "Лекция"
        case .practice: "Практика"
        case .exam: "Экзамен"
        case .deadline: "Срок"
        case .other: "Событие"
        }
        return [kind, place(event)].filter { !$0.isEmpty }.joined(separator: ", ")
    }

    private func place(_ event: WidgetSnapshot.Event) -> String {
        [event.isOnline ? "онлайн" : nil, event.room].compactMap { $0 }.joined(separator: ", ")
    }

    /// Номер аудитории нужнее слова «онлайн».
    private func spot(_ event: WidgetSnapshot.Event) -> String {
        event.room ?? (event.isOnline ? "онлайн" : "")
    }

    /// Идущее или ближайшее занятие. При наложении важнее то, что началось последним.
    func next(at now: Date, examsOnly: Bool = false) -> WidgetContent<NextLesson> {
        let today = Day(now, in: snapshot.zone)
        guard covers(today) else { return .problem(.ended) }
        guard snapshot.isCampusConnected else { return .problem(.noCampus) }
        let spans = lessons
            .filter { !examsOnly || $0.kind == .exam }
            .compactMap { span($0) }
            .filter { $0.end > now }
            .sorted { ($0.start, $0.event.title) < ($1.start, $1.event.title) }
        let stamp = fetched(snapshot.lessonsAt, now: now)
        guard let index = spans.lastIndex(where: { $0.start <= now }) ?? spans.indices.first else {
            let doubt = lessonDoubt(now: now)
            let free = doubt ?? (examsOnly ? "Экзаменов пока нет" : "Пар нет по \(Russian.dayMonth(snapshot.last))")
            return .value(NextLesson(
                lesson: nil, when: "", countdown: nil, following: [], free: free, isDoubtful: doubt != nil, updated: stamp
            ))
        }
        let chosen = spans[index]
        let opens = chosen.start.addingTimeInterval(-WidgetReader.countdownLength)
        var countdown: Countdown?
        if chosen.start <= now {
            countdown = Countdown(from: chosen.start, to: chosen.end)
        } else if opens <= now {
            countdown = Countdown(from: opens, to: chosen.start)
        }
        let day = Russian.dayTitle(chosen.event.day, today: today).lowercased()
        let lesson = row(chosen.event, at: now)
        return .value(NextLesson(
            lesson: lesson,
            when: "\(day), \(lesson.start)",
            countdown: countdown,
            following: spans[(index + 1)...].filter { $0.event.day == chosen.event.day }.map { row($0.event, at: now) },
            free: "",
            isDoubtful: false,
            updated: stamp
        ))
    }

    func schedule(at now: Date, day choice: ScheduleDay = .auto) -> WidgetContent<DaySchedule> {
        let today = Day(now, in: snapshot.zone)
        guard covers(today) else { return .problem(.ended) }
        guard snapshot.isCampusConnected else { return .problem(.noCampus) }
        func rows(_ day: Day) -> [LessonRow] {
            lessons
                .filter { $0.day == day }
                .sorted { ($0.start ?? -1, $0.title) < ($1.start ?? -1, $1.title) }
                .map { row($0, at: now) }
        }
        var day = today
        switch choice {
        case .today: break
        case .tomorrow: day = today.adding(1)
        case .auto:
            // Сегодняшние кончились: показываем ближайший учебный день, в пятницу вечером это понедельник.
            if !rows(today).contains(where: { $0.phase != .past }) {
                let ahead = lessons.map(\.day).filter { today < $0 && $0 <= snapshot.last }
                day = ahead.min() ?? today
            }
        }
        guard covers(day) else { return .problem(.ended) }
        let isNear = abs(day.number - today.number) <= 1
        let shown = rows(day)
        return .value(DaySchedule(
            title: Russian.dayTitle(day, today: today),
            date: isNear ? Russian.weekdayDate(day, today: today) : "",
            rows: shown,
            free: shown.isEmpty ? lessonDoubt(now: now) ?? "Пар нет" : "Пары закончились",
            updated: fetched(snapshot.lessonsAt, now: now)
        ))
    }

    /// Сегодня, если пары ещё впереди, и все следующие учебные дни до конца снимка.
    func lessonDays(at now: Date) -> [LessonDay] {
        let today = Day(now, in: snapshot.zone)
        let ahead = lessons.filter { today <= $0.day && $0.day <= snapshot.last }
        return Set(ahead.map { $0.day }).sorted().compactMap { day -> LessonDay? in
            let rows = ahead
                .filter { $0.day == day }
                .sorted { ($0.start ?? -1, $0.title) < ($1.start ?? -1, $1.title) }
                .map { row($0, at: now) }
                .filter { $0.phase != .past }
            return rows.isEmpty ? nil : LessonDay(title: Russian.dayTitle(day, today: today), rows: rows)
        }
    }

    // MARK: - План дня

    private struct Placed {
        let row: PlanRow
        let start: Int?
        let end: Int?
        let isOver: Bool
    }

    private func placed(_ event: WidgetSnapshot.Event, minutes: Int) -> Placed {
        let isMidnight = event.kind == .deadline && event.end == Day.minutes
        var time = ""
        var end = event.end
        if event.kind == .deadline {
            end = nil
            time = isMidnight ? "до полуночи" : event.start.map { "до \(ClockTime.text($0))" } ?? "в течение дня"
        } else if let start = event.start {
            time = range(start, event.end) ?? ""
            if let finish = event.end, finish < start { end = Day.minutes }
        }
        let closes = event.start == nil || isMidnight ? nil : end ?? event.start
        return Placed(
            row: PlanRow(
                title: event.title,
                time: time,
                detail: detail(event),
                place: place(event),
                spot: spot(event),
                color: event.isUnclear ? "gray" : WidgetReader.color(event.kind),
                isDone: event.isDone,
                isUnclear: event.isUnclear,
                isTop: false,
                kind: event.kind
            ),
            start: event.start,
            end: end,
            isOver: event.isDone || closes.map { $0 <= minutes } ?? false
        )
    }

    /// Те же цвета, что в «Плане дня» приложения.
    private static func color(_ kind: WidgetSnapshot.Kind) -> String {
        switch kind {
        case .lecture: "cyan"
        case .practice: "blue"
        case .exam: "red"
        case .deadline: "orange"
        case .other: "violet"
        }
    }

    private func row(_ errand: WidgetSnapshot.Errand, today: Day) -> PlanRow {
        let time = range(errand.start, errand.end) ?? ""
        return PlanRow(
            title: errand.title,
            time: errand.day < today ? Russian.pastDay(errand.day, today: today) : time,
            detail: "",
            place: "",
            spot: "",
            color: errand.color,
            isDone: errand.isDone,
            isUnclear: false,
            isTop: errand.top != nil && errand.day == today,
            kind: nil,
            errand: errand.id.map { ErrandKey(id: $0, day: errand.day) }
        )
    }

    func plan(at now: Date, choice: PlanChoice = .all) -> WidgetContent<DayPlan> {
        let today = Day(now, in: device)
        let campusDay = Day(now, in: snapshot.zone)
        guard covers(today), covers(campusDay) else { return .problem(.ended) }
        let own = snapshot.errands.filter { $0.day == today && (choice != .top3 || $0.top != nil) }
        let campusMinutes = Int(now.timeIntervalSince(campusDay.moment(0, in: snapshot.zone))) / 60
        var items = own.map { Placed(row: row($0, today: today), start: $0.start, end: $0.end, isOver: $0.isDone) }
        if choice == .all {
            items += snapshot.events.filter { $0.day == campusDay }.map { placed($0, minutes: campusMinutes) }
        }
        // Дело без времени ждёт до вечера, а пара через час важнее. Неясное в конце.
        func order(_ item: Placed) -> (Int, Int, Int, String) {
            (item.row.isUnclear ? 1 : 0, item.start ?? Day.minutes + 1, item.end ?? 0, item.row.title)
        }
        let waiting = items.filter { !$0.isOver }.sorted { order($0) < order($1) }
        let carried = snapshot.errands
            .filter { $0.day < today && $0.carries && (!$0.isDone || $0.doneOn == today) }
            .sorted { ($1.day, $0.title) < ($0.day, $1.title) }
        let top = own
            .filter { $0.top != nil }
            .sorted { ($0.top ?? 0, $0.title) < ($1.top ?? 0, $1.title) }
            .map { row($0, today: today) }
        var rows = top
        if choice != .top3 {
            rows = waiting.map { $0.row }
            rows += carried.filter { !$0.isDone }.map { row($0, today: today) }
            rows += (own + carried).filter { $0.isDone }.map { row($0, today: today) }
        }
        var free = choice == .top3 ? "Топ-3 не выбран" : items.isEmpty ? "День свободен" : "На сегодня всё"
        // Свои дела свежие на момент записи, а пары и сроки только на момент ответа кампуса.
        let usesCampus = choice == .all && snapshot.isCampusConnected
        // Без свежих расписания и сроков день только выглядит свободным.
        if usesCampus, waiting.isEmpty, let doubt = planDoubt(now: now) { free = doubt }
        return .value(DayPlan(
            left: waiting.filter { !$0.row.isUnclear }.count,
            done: items.filter { $0.isOver }.count,
            rows: rows,
            top: Array(top.prefix(3)),
            free: free,
            updated: usesCampus ? planStamp(now: now) : written(now: now, hasCampusTime: choice == .all)
        ))
    }

    // MARK: - Сроки

    /// Момент срока. Без времени это конец дня.
    private func due(_ event: WidgetSnapshot.Event) -> Date {
        let minutes = event.end == Day.minutes ? Day.minutes : event.start ?? Day.minutes
        return event.day.moment(minutes, in: snapshot.zone)
    }

    func deadlines(at now: Date, choice: DeadlineChoice = .all) -> WidgetContent<DeadlineList> {
        let today = Day(now, in: snapshot.zone)
        guard covers(today) else { return .problem(.ended) }
        let events = snapshot.events
            .filter { $0.kind == .deadline && !$0.isDone && due($0) > now }
            .filter { choice == .all || $0.isCampus == (choice == .campus) }
            .sorted { (due($0), $0.title) < (due($1), $1.title) }
        guard snapshot.isCampusConnected || choice == .contests || !events.isEmpty else { return .problem(.noCampus) }
        let rows = events.map { event in
            let time = event.end == Day.minutes ? "до полуночи" : event.start.map { "до \(ClockTime.text($0))" }
            let day = Russian.dayTitle(event.day, today: today).lowercased()
            return DeadlineRow(
                title: event.title,
                when: [day, time].compactMap { $0 }.joined(separator: ", "),
                isCampus: event.isCampus,
                days: event.day.number - today.number,
                isUnclear: event.isUnclear
            )
        }
        var countdown: Countdown?
        if let first = events.first, first.start != nil {
            let opens = due(first).addingTimeInterval(-WidgetReader.countdownLength)
            if opens <= now { countdown = Countdown(from: opens, to: due(first)) }
        }
        let usesCampus = choice != .contests && snapshot.isCampusConnected
        let doubt = usesCampus && rows.isEmpty
            ? deadlineDoubt(now: now)
            : nil
        var stamp = written(now: now, hasCampusTime: choice != .contests)
        if usesCampus { stamp = snapshot.deadlinesAt == nil ? "кампус не загружен" : fetched(snapshot.deadlinesAt, now: now) }
        // Пустой виджет без данных кампуса: всё уже сказано посередине.
        if rows.isEmpty, usesCampus, snapshot.deadlinesAt == nil { stamp = "" }
        return .value(DeadlineList(
            rows: rows,
            countdown: countdown,
            free: doubt ?? "Ближайших сроков нет",
            isDoubtful: doubt != nil,
            updated: stamp
        ))
    }
}
