import SwiftUI
import WidgetKit

extension NextLessonOptions: DataOptions {
    func content(_ reader: WidgetReader, at now: Date) -> WidgetContent<NextLesson> {
        reader.next(at: now, examsOnly: lessons == .exams)
    }
}

struct NextLessonWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: "app.orbita.next",
            intent: NextLessonOptions.self,
            provider: DataProvider<NextLessonOptions>()
        ) { entry in
            WidgetFrame(palette: entry.palette, url: WidgetLink.Section.campus.url) {
                switch entry.content {
                case .problem(let problem): ProblemView(problem: problem)
                case .value(let next): NextLessonView(next: next)
                }
            }
        }
        .configurationDisplayName("Следующая пара")
        .description("Идущая или ближайшая пара с обратным отсчётом.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
        .contentMarginsDisabled()
    }
}

private struct NextLessonView: View {
    let next: NextLesson

    @Environment(\.widgetFamily) private var family
    @Environment(\.ink) private var ink

    private var isNow: Bool { next.lesson?.phase == .now }
    private var caption: String {
        let isExam = next.lesson?.isExam == true
        // Подпись под отсчётом живёт в шапке: отдельной строке в маленьком нет места.
        if isNow { return isExam ? "До конца экзамена" : "До конца пары" }
        if next.countdown != nil { return isExam ? "До экзамена" : "До пары" }
        return isExam ? "Экзамен" : "Следующая пара"
    }

    var body: some View {
        switch family {
        case .accessoryInline: inline
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        case .systemMedium:
            HStack(alignment: .top, spacing: Fit.columnGap) {
                main
                if !next.following.isEmpty { following }
            }
        default: main
        }
    }

    // MARK: - Экран «Домой»

    @ViewBuilder private var main: some View {
        VStack(alignment: .leading, spacing: Fit.gap) {
            Caption(icon: "graduationcap.fill", title: caption)
            if let lesson = next.lesson {
                Spacer(minLength: 0)
                if let countdown = next.countdown {
                    CountdownText(countdown: countdown, size: Fit.countdown, weight: .bold)
                        .foregroundStyle(ink.accent)
                        .widgetAccentable()
                } else {
                    Text(next.when)
                        .font(.orbita(Fit.headline, .bold))
                        .foregroundStyle(ink.accent)
                        .widgetAccentable()
                        .lineLimit(2)
                        .minimumScaleFactor(Fit.scale)
                }
                Spacer(minLength: 0)
                Text(lesson.title)
                    .font(.orbita(Fit.title, .semibold))
                    .foregroundStyle(ink.primary)
                    .lineLimit(2)
                    .minimumScaleFactor(Fit.scale)
                    .privacySensitive()
                // При отсчёте время начала стоит здесь, иначе оно уже сказано крупно.
                let start = next.countdown == nil ? "" : lesson.start
                FitLine(full: joined(start, lesson.detail), short: joined(start, lesson.place), shortest: joined(start, lesson.spot))
                    .font(.orbita(Fit.note))
                    .foregroundStyle(ink.secondary)
                    .privacySensitive()
            } else {
                Quiet(text: next.free)
            }
            Updated(text: next.updated)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var following: some View {
        VStack(alignment: .leading, spacing: Fit.listGap) {
            Text("Дальше")
                .font(.orbita(Fit.caption, .semibold))
                .foregroundStyle(ink.secondary)
            FitRows(rows: next.following, limit: 4, spacing: Fit.compactRowGap) { lesson in
                ListLine(
                    title: lesson.title,
                    note: joined(lesson.start, lesson.detail),
                    shortNote: joined(lesson.start, lesson.place),
                    shortestNote: joined(lesson.start, lesson.spot),
                    mark: ink.mark(nil),
                    isCompact: true,
                    titleLines: 2
                )
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // MARK: - Экран блокировки

    /// «09:00» или «завтра, 09:00»: слово «сегодня» только занимает место.
    private var shortWhen: String {
        next.when.replacingOccurrences(of: "сегодня, ", with: "")
    }

    @ViewBuilder private var inline: some View {
        if let lesson = next.lesson {
            Text(verbatim: isNow ? "Идёт: \(lesson.title)" : "\(shortWhen) \(lesson.title)").privacySensitive()
        } else {
            Text(next.free)
        }
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Image(systemName: "graduationcap.fill").font(.system(size: 13, weight: .semibold)).widgetAccentable()
                if let lesson = next.lesson {
                    Text(isNow ? "идёт" : lesson.start).font(.orbita(15, .bold))
                    if !isNow, shortWhen != lesson.start {
                        Text(shortWhen.replacingOccurrences(of: ", \(lesson.start)", with: "")).font(.orbita(9))
                    }
                } else {
                    Text(next.isDoubtful ? "?" : "нет").font(.orbita(14, .bold))
                }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .padding(5)
        }
    }

    @ViewBuilder private var rectangular: some View {
        if let lesson = next.lesson {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Text(next.countdown == nil ? shortWhen : isNow ? "до конца" : "через")
                    if let countdown = next.countdown { CountdownText(countdown: countdown, size: 13, weight: .semibold) }
                }
                .font(.orbita(13, .semibold))
                .widgetAccentable()
                Text(lesson.title).font(.orbita(14, .semibold)).privacySensitive()
                FitLine(
                    full: joined(next.countdown == nil ? "" : lesson.start, lesson.detail),
                    short: joined(next.countdown == nil ? "" : lesson.start, lesson.place),
                    shortest: joined(next.countdown == nil ? "" : lesson.start, lesson.spot)
                )
                .font(.orbita(12))
                .privacySensitive()
            }
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            Text(next.free).font(.orbita(14, .semibold)).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
