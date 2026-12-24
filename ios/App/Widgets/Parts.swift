import SwiftUI
import WidgetKit

/// Шапка: значок, название и справа короткая подпись.
struct Caption: View {
    let icon: String
    let title: String
    var note = ""

    @Environment(\.ink) private var ink

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: icon)
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(ink.accent)
                .widgetAccentable()
                .accessibilityHidden(true)
            Text(title)
                .font(.orbita(Fit.caption, .semibold))
                .foregroundStyle(ink.secondary)
            // Без пометки распорки нет: она отняла бы у названия ширину двух зазоров.
            if !note.isEmpty {
                Spacer(minLength: 2)
                Text(note)
                    .font(.orbita(Fit.stamp))
                    .foregroundStyle(ink.tertiary)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(Fit.scale)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// «обновлено 14:05» внизу виджета.
struct Updated: View {
    let text: String

    @Environment(\.ink) private var ink

    var body: some View {
        // Без данных кампуса подписывать нечего: пустая строка место не занимает.
        if !text.isEmpty {
            Text(text)
                .font(.orbita(Fit.stamp))
                .foregroundStyle(ink.tertiary)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// Отсчёт, который система двигает сама. По документации занимает всю ширину, поэтому прижат влево.
/// Шрифт системный: в Commissioner нет цифр одной ширины, и отсчёт дрожал бы.
struct CountdownText: View {
    let countdown: Countdown
    let size: CGFloat
    let weight: Font.Weight
    var alignment = TextAlignment.leading

    var body: some View {
        Text(timerInterval: countdown.from...countdown.to, countsDown: true)
            .font(.system(size: size, weight: weight))
            .monospacedDigit()
            .multilineTextAlignment(alignment)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
    }
}

/// Пусто: одна фраза посередине.
struct Quiet: View {
    let text: String

    @Environment(\.ink) private var ink

    var body: some View {
        Text(text)
            .font(.orbita(14, .semibold))
            .foregroundStyle(ink.secondary)
            .multilineTextAlignment(.leading)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

/// Показать нечего: почему и что сделать.
struct ProblemView: View {
    let problem: WidgetProblem

    @Environment(\.widgetFamily) private var family
    @Environment(\.ink) private var ink

    private var icon: String {
        problem == .locked ? "lock.fill" : "arrow.up.forward.app"
    }

    var body: some View {
        switch family {
        case .accessoryInline:
            Text(problem.title)
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: icon).font(.system(size: 20, weight: .semibold))
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(problem.title))
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text(problem.title).font(.orbita(14, .semibold)).widgetAccentable()
                Text(problem.detail).font(.orbita(12))
            }
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(ink.accent)
                    .widgetAccentable()
                    .accessibilityHidden(true)
                Spacer(minLength: 0)
                Text(problem.title).font(.orbita(16, .semibold)).foregroundStyle(ink.primary)
                Text(problem.detail).font(.orbita(12)).foregroundStyle(ink.secondary)
            }
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

/// Столько строк, сколько помещается целиком, и «ещё N» вместо обрезанной.
struct FitRows<Row, Line: View>: View {
    let rows: [Row]
    let limit: Int
    var spacing = Fit.rowGap
    @ViewBuilder let line: (Row) -> Line

    @Environment(\.ink) private var ink

    var body: some View {
        ViewThatFits(in: .vertical) {
            list(limit)
            list(limit - 1)
            list(limit - 2)
            list(limit - 3)
            list(limit - 4)
            list(limit - 5)
            list(limit - 6)
            list(1)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func list(_ count: Int) -> some View {
        let shown = max(1, min(count, rows.count))
        return VStack(alignment: .leading, spacing: spacing) {
            ForEach(Array(rows.prefix(shown).enumerated()), id: \.offset) { item in
                line(item.element)
            }
            if rows.count > shown {
                Text(verbatim: "ещё \(rows.count - shown)")
                    .font(.orbita(Fit.stamp))
                    .foregroundStyle(ink.tertiary)
            }
        }
    }
}

/// Одна строка подписи: полная, а если не помещается по ширине, короче. Сначала уходит вид занятия, потом
/// «онлайн»: номер аудитории остаётся. Самая короткая, которой тоже тесно, ужимается.
struct FitLine: View {
    let full: String
    let short: String
    let shortest: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            Text(full)
            Text(short)
            Text(shortest)
        }
        .lineLimit(1)
        .minimumScaleFactor(Fit.scale)
    }
}

/// Строка списка: цветная полоска, название и подпись.
struct ListLine: View {
    let title: String
    let note: String
    /// Подпись на случай, когда `note` не помещается по ширине.
    var shortNote: String? = nil
    /// И когда тесно даже `shortNote`.
    var shortestNote: String? = nil
    var mark: Color
    var isStruck = false
    var isDim = false
    /// Помельче и плотнее: для маленького и среднего виджета.
    var isCompact = false
    var titleLines = 1
    /// Своё дело: вместо полоски галочка.
    var errand: ErrandKey? = nil
    /// В списке есть галочки: названия стоят на одной линии.
    var isBesideBoxes = false
    /// Зазор между строками списка.
    var gap = Fit.rowGap

    @Environment(\.ink) private var ink

    private var markHeight: CGFloat {
        note.isEmpty ? (isCompact ? 13 : 14) : (isCompact ? 24 : 28)
    }

    var body: some View {
        HStack(alignment: .center, spacing: Fit.boxGap) {
            if errand == nil {
                Capsule()
                    .fill(mark)
                    .frame(width: 3, height: markHeight)
                    .widgetAccentable()
                    .frame(width: isBesideBoxes ? Fit.box : 3)
            } else {
                Color.clear.frame(width: Fit.box, height: 1)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(title)
                    .font(.orbita(isCompact ? Fit.compactTitle : Fit.title, .semibold))
                    .foregroundStyle(ink.primary)
                    .strikethrough(isStruck)
                    .lineLimit(titleLines)
                    .privacySensitive()
                if !note.isEmpty {
                    FitLine(full: note, short: shortNote ?? note, shortest: shortestNote ?? shortNote ?? note)
                        .font(.orbita(isCompact ? Fit.compactNote : Fit.note))
                        .foregroundStyle(ink.secondary)
                        .privacySensitive()
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) {
            if let errand { ErrandBox(errand: errand, title: title, isDone: isStruck, color: mark, gap: gap) }
        }
        .opacity(isStruck || isDim ? 0.6 : 1)
    }
}

/// Соединяет непустое: «09:00–10:30 · Лекция, А-101».
func joined(_ parts: String...) -> String {
    parts.filter { !$0.isEmpty }.joined(separator: " · ")
}
