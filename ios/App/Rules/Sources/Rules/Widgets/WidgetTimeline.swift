import Foundation

/// Лента виджета: моменты, когда меняется то, что на нём видно. Виджет сам переключает пары и дни до конца
/// снимка, приложение для этого не запускается.
struct WidgetTimeline<Content: Equatable> {
    struct Step {
        let date: Date
        let content: Content
    }

    var steps: [Step]
    /// `false`: шагов больше предела, продолжение система попросит, когда эти закончатся.
    var isComplete: Bool
}

extension WidgetReader {
    /// Каждый шаг это готовая картинка в памяти расширения, поэтому их число ограничено.
    static let longestTimeline = 40

    /// Все моменты позже `now`, в которые может что-то измениться.
    private func moments(after now: Date) -> [Date] {
        var moments = Set<Date>()
        for number in snapshot.first.number...(snapshot.last.number + 1) {
            for zone in [device, snapshot.zone] { moments.insert(Day(number: number).moment(0, in: zone)) }
        }
        for event in snapshot.events {
            guard let start = event.start else { continue }
            let from = event.day.moment(start, in: snapshot.zone)
            let end = event.end.map { event.day.moment($0 < start ? $0 + Day.minutes : $0, in: snapshot.zone) }
            let to = end ?? event.day.moment(start + 60, in: snapshot.zone)
            for moment in [from, to] {
                moments.insert(moment)
                moments.insert(moment.addingTimeInterval(-WidgetReader.countdownLength))
            }
        }
        // Данные стареют и сами: пустой ответ после этого значит другое.
        for loaded in [snapshot.lessonsAt, snapshot.deadlinesAt].compactMap({ $0 }) {
            moments.insert(loaded.addingTimeInterval(WidgetReader.staleAfter))
        }
        return moments.filter { $0 > now }.sorted()
    }

    /// `content` отвечает, что видно в этот момент. Одинаковые шаги подряд сливаются.
    func timeline<Content: Equatable>(
        from now: Date,
        limit: Int = WidgetReader.longestTimeline,
        content: (Date) -> Content
    ) -> WidgetTimeline<Content> {
        var steps = [WidgetTimeline<Content>.Step(date: now, content: content(now))]
        for moment in moments(after: now) {
            let next = content(moment)
            guard next != steps.last?.content else { continue }
            guard steps.count < limit else { return WidgetTimeline(steps: steps, isComplete: false) }
            steps.append(WidgetTimeline<Content>.Step(date: moment, content: next))
        }
        return WidgetTimeline(steps: steps, isComplete: true)
    }
}
