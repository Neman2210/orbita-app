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
        .contentMarginsDisabled()
    }
}

private struct ScheduleView: View {
    let schedule: DaySchedule

    @Environment(\.widgetFamily) private var family
    @Environment(\.ink) private var ink

    private var isLarge: Bool { family == .systemLarge }

    /// Прошедшие пары видны только в большом: в остальных место нужнее тем, что впереди.
    private var rows: [LessonRow] {
        family == .systemLarge ? schedule.rows : schedule.ahead
    }

    var body: some View {
        if family == .accessoryRectangular {
            rectangular
        } else {
            VStack(alignment: .leading, spacing: isLarge ? 8 : Fit.listGap) {
                Caption(
                    icon: "calendar",
                    title: family == .systemSmall ? schedule.title : joined(schedule.title, schedule.date),
                    note: family == .systemSmall ? "" : schedule.updated
                )
                if rows.isEmpty {
                    Quiet(text: schedule.free)
                } else {
                    FitRows(rows: rows, limit: isLarge ? 9 : 4, spacing: isLarge ? Fit.rowGap : Fit.compactRowGap) { lesson in
                        line(lesson)
                    }
                }
                if family == .systemSmall { Updated(text: schedule.updated) }
            }
        }
    }

    /// У идущей пары в маленьком вместо начала слово «идёт»: важнее, где она.
    private func line(_ lesson: LessonRow) -> some View {
        let idle = lesson.phase == .now ? "идёт" : ""
        let start = lesson.phase == .now ? "" : lesson.start
        let small = family == .systemSmall
        return ListLine(
            title: lesson.title,
            note: small ? joined(idle, start, lesson.detail) : joined(idle, lesson.time, lesson.detail),
            shortNote: small ? joined(idle, start, lesson.place) : joined(idle, lesson.time, lesson.place),
            shortestNote: small ? joined(idle, start, lesson.spot) : joined(idle, lesson.time, lesson.spot),
            mark: lesson.phase == .now ? ink.accent : ink.tileLine,
            isDim: lesson.phase == .past,
            isCompact: !isLarge
        )
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(schedule.title).font(.orbita(12, .semibold)).widgetAccentable()
            if rows.isEmpty {
                Text(schedule.free).font(.orbita(13))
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
