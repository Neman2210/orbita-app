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

    var body: some View {
        content
            .environment(\.ink, Ink(palette: palette, isFullColor: mode == .fullColor))
            // Размеры виджета постоянные: очень крупный системный шрифт обрезал бы текст.
            .dynamicTypeSize(...DynamicTypeSize.large)
            .containerBackground(for: .widget) { Backdrop(palette: palette) }
            .widgetURL(url)
    }
}
