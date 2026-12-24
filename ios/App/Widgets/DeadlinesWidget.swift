import SwiftUI
import WidgetKit

extension DeadlinesOptions: DataOptions {
    func content(_ reader: WidgetReader, at now: Date) -> WidgetContent<DeadlineList> {
        reader.deadlines(at: now, choice: DeadlineChoice(rawValue: sources.rawValue) ?? .all)
    }
}

struct DeadlinesWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: "app.orbita.deadlines",
            intent: DeadlinesOptions.self,
            provider: DataProvider<DeadlinesOptions>()
        ) { entry in
            WidgetFrame(palette: entry.palette, url: url(entry.content)) {
                switch entry.content {
                case .problem(let problem): ProblemView(problem: problem)
                case .value(let list): DeadlinesView(list: list)
                }
            }
        }
        .configurationDisplayName("Дедлайны")
        .description("Ближайшие сроки кампуса и конкурсов.")
        .supportedFamilies([
            .systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryInline, .accessoryCircular,
        ])
        .contentMarginsDisabled()
    }

    /// Открывается раздел, откуда самый близкий срок.
    private func url(_ content: WidgetContent<DeadlineList>) -> URL {
        if case .value(let list) = content, let first = list.rows.first, !first.isCampus { return WidgetLink.Section.contests.url }
        return WidgetLink.Section.assignments.url
    }
}

private struct DeadlinesView: View {
    let list: DeadlineList

    @Environment(\.widgetFamily) private var family
    @Environment(\.ink) private var ink

    var body: some View {
        switch family {
        case .accessoryInline: inline
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        case .systemSmall: small
        default: rows
        }
    }

    private func left(_ row: DeadlineRow) -> String {
        row.days == 0 ? "сегодня" : row.days == 1 ? "завтра" : "через \(Russian.count(row.days, "день", "дня", "дней"))"
    }

    // MARK: - Экран «Домой»

    private var small: some View {
        VStack(alignment: .leading, spacing: Fit.gap) {
            Caption(
                icon: "hourglass",
                title: list.countdown == nil ? "Дедлайны" : "До срока",
                note: list.rows.count > 1 ? "\(list.rows.count)" : ""
            )
            if let first = list.rows.first {
                Spacer(minLength: 0)
                if let countdown = list.countdown {
                    CountdownText(countdown: countdown, size: Fit.countdown, weight: .bold)
                        .foregroundStyle(ink.accent)
                        .widgetAccentable()
                } else {
                    Text(left(first))
                        .font(.orbita(Fit.days, .bold))
                        .foregroundStyle(ink.accent)
                        .widgetAccentable()
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                Spacer(minLength: 0)
                Text(first.title)
                    .font(.orbita(Fit.title, .semibold))
                    .foregroundStyle(ink.primary)
                    .lineLimit(2)
                    .minimumScaleFactor(Fit.scale)
                    .privacySensitive()
                Text(first.when)
                    .font(.orbita(Fit.note))
                    .foregroundStyle(ink.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(Fit.scale)
            } else {
                Quiet(text: list.free)
            }
            Updated(text: list.updated)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var rows: some View {
        let isLarge = family == .systemLarge
        return VStack(alignment: .leading, spacing: isLarge ? 8 : Fit.listGap) {
            Caption(icon: "hourglass", title: "Дедлайны", note: list.updated)
            if list.rows.isEmpty {
                Quiet(text: list.free)
            } else {
                FitRows(rows: list.rows, limit: isLarge ? 9 : 4, spacing: isLarge ? Fit.rowGap : Fit.compactRowGap) { row in
                    ListLine(
                        title: row.title,
                        note: joined(row.when, row.isCampus ? "" : "конкурс"),
                        mark: row.days <= 1 ? ink.mark("orange") : ink.mark(row.isCampus ? nil : "violet"),
                        isDim: row.isUnclear,
                        isCompact: !isLarge
                    )
                }
            }
        }
    }

    // MARK: - Экран блокировки

    @ViewBuilder private var inline: some View {
        if let first = list.rows.first {
            Text(verbatim: "\(left(first)): \(first.title)").privacySensitive()
        } else {
            Text(list.isDoubtful ? list.free : "Сроков нет")
        }
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Image(systemName: "hourglass").font(.system(size: 12, weight: .semibold)).widgetAccentable()
                if let first = list.rows.first {
                    Text(verbatim: first.days == 0 ? "сегодня" : "\(first.days)").font(.orbita(first.days == 0 ? 11 : 18, .bold))
                    if first.days > 0 { Text("дн.").font(.orbita(9)) }
                } else {
                    Text(list.isDoubtful ? "?" : "нет").font(.orbita(14, .bold))
                }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .padding(5)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(list.rows.first.map { "Срок \(left($0))" } ?? list.free))
    }

    @ViewBuilder private var rectangular: some View {
        if let first = list.rows.first {
            VStack(alignment: .leading, spacing: 1) {
                if let countdown = list.countdown {
                    HStack(spacing: 4) {
                        Text("осталось")
                        CountdownText(countdown: countdown, size: 13, weight: .semibold)
                    }
                    .font(.orbita(13, .semibold))
                    .widgetAccentable()
                } else {
                    Text(first.when).font(.orbita(13, .semibold)).widgetAccentable()
                }
                Text(first.title).font(.orbita(14, .semibold)).privacySensitive()
                if list.rows.count > 1 { Text(list.rows[1].title).font(.orbita(12)).privacySensitive() }
            }
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            Text(list.free).font(.orbita(14, .semibold)).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
