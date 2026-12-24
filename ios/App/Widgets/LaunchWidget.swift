import SwiftUI
import WidgetKit

struct LaunchEntry: TimelineEntry {
    let date: Date
    let app: WidgetLink.Launch
    let palette: Palette
}

struct LaunchProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LaunchEntry {
        entry(LaunchOptions())
    }

    func snapshot(for configuration: LaunchOptions, in context: Context) async -> LaunchEntry {
        entry(configuration)
    }

    func timeline(for configuration: LaunchOptions, in context: Context) async -> Timeline<LaunchEntry> {
        Timeline(entries: [entry(configuration)], policy: .never)
    }

    private func entry(_ options: LaunchOptions) -> LaunchEntry {
        LaunchEntry(
            date: .now,
            app: WidgetLink.Launch(rawValue: options.app.rawValue) ?? .claude,
            palette: options.palette.palette
        )
    }
}

struct LaunchWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "app.orbita.launch", intent: LaunchOptions.self, provider: LaunchProvider()) { entry in
            LaunchView(entry: entry)
        }
        .configurationDisplayName("Запуск")
        .description("Claude, ChatGPT, Telegram и Safari одним нажатием.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular])
        .contentMarginsDisabled()
    }
}

/// Нажатие получает «Орбита» и сразу передаёт переход дальше: чужой адрес виджет открыть сам не может.
private struct LaunchView: View {
    let entry: LaunchEntry

    @Environment(\.widgetFamily) private var family

    var body: some View {
        WidgetFrame(palette: entry.palette, url: family == .accessoryCircular ? entry.app.url : WidgetLink.Section.launcher.url) {
            switch family {
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    Image(systemName: LaunchTile.icon(entry.app)).font(.system(size: 22, weight: .semibold)).widgetAccentable()
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(entry.app.title))
            case .systemSmall:
                VStack(spacing: 8) {
                    HStack(spacing: 8) { tile(.claude); tile(.chatgpt) }
                    HStack(spacing: 8) { tile(.telegram); tile(.browser) }
                }
            default:
                HStack(spacing: 10) { tile(.claude); tile(.chatgpt); tile(.telegram); tile(.browser) }
            }
        }
    }

    private func tile(_ app: WidgetLink.Launch) -> some View {
        Link(destination: app.url) { LaunchTile(app: app) }
    }
}

/// Плитка программы, её же ставит «Мой день».
struct LaunchTile: View {
    let app: WidgetLink.Launch

    @Environment(\.ink) private var ink

    static func icon(_ app: WidgetLink.Launch) -> String {
        switch app {
        case .claude: "sparkles"
        case .chatgpt: "bubble.left.fill"
        case .telegram: "paperplane.fill"
        case .browser: "safari.fill"
        }
    }

    var body: some View {
        VStack(spacing: 4) {
            Image(systemName: Self.icon(app))
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(ink.accent)
                .widgetAccentable()
            Text(app.title)
                .font(.orbita(11, .semibold))
                .foregroundStyle(ink.primary)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .padding(4)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(ink.tile, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(ink.tileLine, lineWidth: 1))
    }
}
