import AppIntents
import SwiftUI
import WidgetKit

/// Нажатие на галочку. Система выполняет его в процессе расширения, приложение не открывается, а потом сама
/// перечитывает ленту этого виджета. Записано не «переключить», а чего хотели: второе нажатие, пришедшее раньше новой
/// картинки, ничего не испортит.
struct MarkErrand: AppIntent {
    static var title: LocalizedStringResource = "Отметить дело"
    /// Смысл есть только у кнопки в виджете: в «Командах» её не видно.
    static var isDiscoverable: Bool { false }

    @Parameter(title: "Дело")
    var errand: String

    @Parameter(title: "День")
    var day: String

    @Parameter(title: "Сделано")
    var isDone: Bool

    init() {}

    init(_ key: ErrandKey, isDone: Bool) {
        self.errand = key.id
        self.day = key.day.text
        self.isDone = isDone
    }

    func perform() async throws -> some IntentResult {
        guard WidgetLink.isRecordId(errand), let date = Day(day) else { return .result() }
        let press = WidgetMark.press(ErrandKey(id: errand, day: date), isDone: isDone, now: .now, among: MarkStore.read() ?? [])
        // Сначала новое, потом прежнее: прервут посреди, и решение всё равно последнее.
        if MarkStore.add(press.mark.text) { _ = MarkStore.remove(press.outdated) }
        // Это же дело может стоять и в соседнем виджете.
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

/// Кружок слева от дела. Нажимается вся высота строки вместе с зазорами и полем виджета, а места он занимает
/// `Fit.box`: раскладка о размере кнопки не знает.
struct ErrandBox: View {
    let errand: ErrandKey
    let title: String
    let isDone: Bool
    let color: Color
    /// Зазор между строками: по половине достаётся каждой из соседних.
    let gap: CGFloat

    var body: some View {
        Button(intent: MarkErrand(errand, isDone: !isDone)) {
            Image(systemName: isDone ? "checkmark.circle.fill" : "circle")
                .resizable()
                .scaledToFit()
                .fontWeight(.semibold)
                .foregroundStyle(color)
                .widgetAccentable()
                .frame(width: Fit.box, height: Fit.box)
                .padding(.leading, Fit.margin)
                .padding(.trailing, Fit.boxGap)
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.leading, -Fit.margin)
        .padding(.vertical, -gap / 2)
        .accessibilityLabel(Text(isDone ? "Снять отметку: \(title)" : "Отметить сделанным: \(title)"))
    }
}

/// «+» справа в шапке плана: сразу открывает «Новое дело». В раскладке он ростом с шапку, нажимается шире.
struct AddErrand: View {
    @Environment(\.ink) private var ink

    var body: some View {
        Link(destination: WidgetLink.Section.newTask.url) {
            Image(systemName: "plus.circle.fill")
                .resizable()
                .scaledToFit()
                .foregroundStyle(ink.accent)
                .widgetAccentable()
                .frame(width: Fit.add, height: Fit.add)
                .padding(.leading, 20)
                .padding(.trailing, Fit.margin)
                .padding(.vertical, 8)
                .contentShape(Rectangle())
        }
        .padding(.leading, -20)
        .padding(.trailing, -Fit.margin)
        .padding(.vertical, -9)
        .accessibilityLabel(Text("Новое дело"))
    }
}
