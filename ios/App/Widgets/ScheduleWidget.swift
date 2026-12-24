import SwiftUI
import WidgetKit

extension ScheduleOptions: DataOptions {
    func content(_ reader: WidgetReader, at now: Date) -> WidgetContent<DaySchedule> {
        reader.schedule(at: now, day: ScheduleDay(rawValue: day.rawValue) ?? .auto)
    }
}

struct ScheduleWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: "app.orbita.schedule",
            intent: ScheduleOptions.self,
            provider: DataProvider<ScheduleOptions>()
        ) { entry in
            WidgetFrame(palette: entry.palette, url: WidgetLink.Section.campus.url) {
                switch entry.content {
                case .problem(let problem): ProblemView(problem: problem)
                case .value(let schedule): ScheduleView(schedule: schedule)
                }
            }
        }
        .configurationDisplayName("Расписание")
        .description("Пары на сегодня или на следующий учебный день.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular])
    }
}

private struct ScheduleView: View {
    let schedule: DaySchedule

    @Environment(\.widgetFamily) private var family
    @Environment(\.ink) private var ink

    /// Прошедшие пары видны только в большом: в остальных место нужнее тем, что впереди.
    private var rows: [LessonRow] {
        family == .systemLarge ? schedule.rows : schedule.ahead
    }

    private var emptyText: String {
        schedule.rows.isEmpty ? "Пар нет" : "Пары закончились"
    }

    var body: some View {
        if family == .accessoryRectangular {
            rectangular
        } else {
            VStack(alignment: .leading, spacing: 8) {
                Caption(
                    icon: "calendar",
                    title: family == .systemSmall ? schedule.title : joined(schedule.title, schedule.date),
                    note: family == .systemSmall ? "" : schedule.updated
                )
                if rows.isEmpty {
                    Quiet(text: emptyText)
                } else {
                    FitRows(rows: rows, limit: family == .systemLarge ? 9 : 4) { lesson in
                        ListLine(
                            title: lesson.title,
                            note: joined(
                                lesson.phase == .now ? "идёт" : "",
                                family == .systemSmall ? lesson.start : lesson.time,
                                lesson.detail
                            ),
                            mark: lesson.phase == .now ? ink.accent : ink.tileLine,
                            isDim: lesson.phase == .past
                        )
                    }
                }
                if family == .systemSmall { Updated(text: schedule.updated) }
            }
        }
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(schedule.title).font(.orbita(12, .semibold)).widgetAccentable()
            if rows.isEmpty {
                Text(emptyText).font(.orbita(13))
            } else {
                ForEach(Array(rows.prefix(2).enumerated()), id: \.offset) { item in
                    Text(joined(item.element.start, item.element.title)).font(.orbita(13)).privacySensitive()
                }
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
