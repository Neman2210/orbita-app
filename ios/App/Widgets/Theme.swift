import SwiftUI
import WidgetKit

extension Color {
    /// `0xRRGGBBAA`.
    init(rgba: UInt32) {
        func channel(_ shift: UInt32) -> Double { Double((rgba >> shift) & 0xFF) / 255 }
        self.init(.sRGB, red: channel(24), green: channel(16), blue: channel(8), opacity: channel(0))
    }
}

extension Font {
    enum Commissioner: String {
        case regular = "Commissioner-Regular"
        case semibold = "Commissioner-SemiBold"
        case bold = "Commissioner-Bold"
    }

    /// Шрифт приложения. Если файл не нашёлся, система сама возьмёт обычный.
    static func orbita(_ size: CGFloat, _ weight: Commissioner = .regular) -> Font {
        .custom(weight.rawValue, size: size, relativeTo: .body)
    }
}

/// Размеры, от которых зависит, поместится ли текст. Самый маленький виджет это 148×148 pt, на iPhone 16
/// 158×158. Их читает расчёт src/platform/ios/widgetLayout.test.ts: меняешь здесь, прогони его.
enum Fit {
    /// Свои поля вместо системных 16.
    static let margin: CGFloat = 12
    /// Между блоками маленького виджета.
    static let gap: CGFloat = 2
    static let caption: CGFloat = 11
    static let countdown: CGFloat = 24
    /// «пт, 8 января 2027, 10:00».
    static let headline: CGFloat = 15
    /// «через 3 дня».
    static let days: CGFloat = 20
    static let title: CGFloat = 13
    static let note: CGFloat = 11
    static let stamp: CGFloat = 10
    /// Строки списка в маленьком и среднем: три помещаются по высоте.
    static let compactTitle: CGFloat = 12
    static let compactNote: CGFloat = 10
    static let rowGap: CGFloat = 5
    static let compactRowGap: CGFloat = 3
    /// Между делами топ-3 в большом.
    static let topGap: CGFloat = 7
    static let listGap: CGFloat = 4
    static let columnGap: CGFloat = 14
    /// Галочка у дела и зазор после неё. Рядом с галочками по той же ширине стоят и полоски пар.
    static let box: CGFloat = 15
    static let boxGap: CGFloat = 6
    /// «+» в шапке плана.
    static let add: CGFloat = 15
    /// До какой доли кегля ужимается строка, прежде чем обрезаться.
    static let scale: CGFloat = 0.8
}

/// Цвета содержимого. В тонированном и прозрачном виде и на экране блокировки система сама выбирает цвет и
/// учитывает только непрозрачность, поэтому там всё белое, а важность держится на ней.
struct Ink {
    var palette: Palette = .green
    var isFullColor = false

    var primary: Color { isFullColor ? palette.text : .white }
    var secondary: Color { isFullColor ? palette.text2 : .white.opacity(0.85) }
    var tertiary: Color { isFullColor ? palette.text3 : .white.opacity(0.7) }
    var accent: Color { isFullColor ? palette.accent : .white }
    var tile: Color { isFullColor ? palette.accentSoft : .white.opacity(0.14) }
    var tileLine: Color { isFullColor ? palette.accentLine : .white.opacity(0.3) }
    /// Черта между блоками.
    var line: Color { isFullColor ? palette.line : .white.opacity(0.22) }

    /// Цвет пометки по имени из приложения. Без пометки это цвет темы.
    func mark(_ name: String?) -> Color {
        guard isFullColor else { return .white.opacity(0.85) }
        return name.flatMap { Palette.swatches[$0] } ?? palette.accent
    }
}

private struct InkKey: EnvironmentKey {
    static let defaultValue = Ink()
}

extension EnvironmentValues {
    var ink: Ink {
        get { self[InkKey.self] }
        set { self[InkKey.self] = newValue }
    }
}

/// Тёмное стекло со свечением, как в приложении. В прозрачном виде и на экране блокировки система убирает этот
/// слой сама и ставит своё стекло.
struct Backdrop: View {
    let palette: Palette

    var body: some View {
        ZStack {
            palette.background
            RadialGradient(
                colors: [palette.glow, palette.glow.opacity(0)],
                center: .bottomTrailing, startRadius: 0, endRadius: 260
            )
            RadialGradient(
                colors: [palette.glowSoft, palette.glowSoft.opacity(0)],
                center: .topLeading, startRadius: 0, endRadius: 220
            )
            ContainerRelativeShape()
                .strokeBorder(
                    LinearGradient(colors: [palette.glowEdge, palette.line], startPoint: .top, endPoint: .bottom),
                    lineWidth: 1
                )
        }
    }
}

/// Общее для всех виджетов: цвета режима, подложка и раздел, который открывает нажатие.
struct WidgetFrame<Content: View>: View {
    let palette: Palette
    let url: URL
    @ViewBuilder let content: Content

    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetContentMargins) private var margins

    /// Системные поля выключены (`contentMarginsDisabled`): на «Домой» ставятся свои, на блокировке прежние.
    private var insets: EdgeInsets {
        switch family {
        case .accessoryRectangular, .accessoryInline, .accessoryCircular: margins
        default: EdgeInsets(top: Fit.margin, leading: Fit.margin, bottom: Fit.margin, trailing: Fit.margin)
        }
    }

    var body: some View {
        content
            .padding(insets)
            .environment(\.ink, Ink(palette: palette, isFullColor: mode == .fullColor))
            // Размеры виджета постоянные: очень крупный системный шрифт обрезал бы текст.
            .dynamicTypeSize(...DynamicTypeSize.large)
            .containerBackground(for: .widget) { Backdrop(palette: palette) }
            .widgetURL(url)
    }
}
