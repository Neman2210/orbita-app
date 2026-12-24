import SwiftUI
import WidgetKit

extension PlanOptions: DataOptions {
    func content(_ reader: WidgetReader, at now: Date) -> WidgetContent<DayPlan> {
        reader.plan(at: now, choice: PlanChoice(rawValue: items.rawValue) ?? .all)
    }
}

struct PlanWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: "app.orbita.plan",
            intent: PlanOptions.self,
            provider: DataProvider<PlanOptions>()
        ) { entry in
            WidgetFrame(palette: entry.palette, url: WidgetLink.Section.today.url) {
                switch entry.content {
                case .problem(let problem): ProblemView(problem: problem)
                case .value(let plan): PlanView(plan: plan)
                }
            }
        }
        .configurationDisplayName("План дня")
        .description("Дела, пары и сроки на сегодня и топ-3.")
        .supportedFamilies([
            .systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryInline, .accessoryCircular,
        ])
        .contentMarginsDisabled()
    }
}

private struct PlanView: View {
    let plan: DayPlan

    @Environment(\.widgetFamily) private var family
    @Environment(\.ink) private var ink

    /// Остальное, кроме главных дел: они стоят отдельно.
    private var others: [PlanRow] { plan.rows.filter { !$0.isTop } }
    private var next: PlanRow? { plan.rows.first { !$0.isDone } }
    private var leftText: String { plan.left > 0 ? "осталось \(plan.left)" : plan.done > 0 ? "всё сделано" : "" }

    var body: some View {
        switch family {
        case .accessoryInline: inline
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        case .systemSmall: small
        case .systemMedium: medium
        default: large
        }
    }

    // MARK: - Экран «Домой»

    private var small: some View {
        VStack(alignment: .leading, spacing: Fit.listGap) {
            Caption(icon: "checklist", title: "План дня", note: plan.left > 0 ? "\(plan.left)" : "")
            list(plan.rows, limit: 4)
            Updated(text: plan.updated)
        }
    }

    private var medium: some View {
        VStack(alignment: .leading, spacing: Fit.listGap) {
            header
            HStack(alignment: .top, spacing: Fit.columnGap) {
                if !plan.top.isEmpty { list(plan.top, limit: 3) }
                if plan.top.isEmpty || !others.isEmpty { list(others, limit: 4) }
            }
        }
    }

    private var large: some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            if !plan.top.isEmpty { mainThree }
            if plan.top.isEmpty || !others.isEmpty { list(others, limit: 9) } else { Spacer(minLength: 0) }
        }
    }

    private var header: some View {
        HStack(spacing: 6) {
            Caption(icon: "checklist", title: joined("План дня", leftText), note: plan.updated)
            AddErrand()
        }
    }

    private var mainThree: some View {
        VStack(alignment: .leading, spacing: Fit.topGap) {
            Text("Топ-3")
                .font(.orbita(11, .semibold))
                .foregroundStyle(ink.accent)
                .widgetAccentable()
            ForEach(Array(plan.top.enumerated()), id: \.offset) { item in
                line(item.element, beside: plan.top, gap: Fit.topGap)
            }
        }
        .padding(10)
        .background(ink.tile, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    @ViewBuilder private func list(_ rows: [PlanRow], limit: Int) -> some View {
        if rows.isEmpty {
            Quiet(text: plan.free)
        } else {
            let gap = family == .systemLarge ? Fit.rowGap : Fit.compactRowGap
            FitRows(rows: rows, limit: limit, spacing: gap) { line($0, beside: rows, gap: gap) }
        }
    }

    private func line(_ row: PlanRow, beside rows: [PlanRow], gap: CGFloat) -> some View {
        ListLine(
            title: row.title,
            note: joined(row.time, family == .systemSmall ? "" : row.detail),
            shortNote: joined(row.time, family == .systemSmall ? "" : row.place),
            shortestNote: joined(row.time, family == .systemSmall ? "" : row.spot),
            mark: ink.mark(row.color),
            isStruck: row.isDone,
            isDim: row.isUnclear,
            isCompact: family != .systemLarge,
            errand: row.errand,
            isBesideBoxes: rows.contains { $0.errand != nil },
            gap: gap
        )
    }

    // MARK: - Экран блокировки

    @ViewBuilder private var inline: some View {
        if let next {
            Text([next.time, next.title].filter { !$0.isEmpty }.joined(separator: " ")).privacySensitive()
        } else {
            Text(plan.free)
        }
    }

    private var circular: some View {
        Gauge(value: Double(plan.done), in: 0...Double(max(1, plan.done + plan.left))) {
            Text("дел")
        } currentValueLabel: {
            Text(verbatim: "\(plan.left)").font(.orbita(18, .bold))
        }
        .gaugeStyle(.accessoryCircularCapacity)
        .widgetAccentable()
        .accessibilityLabel(Text(leftText.isEmpty ? plan.free : leftText))
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(joined("План", leftText)).font(.orbita(12, .semibold)).widgetAccentable()
            if next == nil { Text(plan.free).font(.orbita(13)) }
            ForEach(Array(plan.rows.filter { !$0.isDone }.prefix(2).enumerated()), id: \.offset) { item in
                Text(joined(item.element.time, item.element.title)).font(.orbita(13)).privacySensitive()
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
