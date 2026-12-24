import SwiftUI
import WidgetKit

/// Временный виджет: показывает, пережила ли общая папка подпись. Настоящие виджеты появятся в ios-widgets.
@main
struct ProbeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.orbita.probe", provider: ProbeProvider()) { entry in
            ProbeView(report: entry.report)
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("Проба Орбиты")
        .description("Чем виджет и приложение могут обмениваться.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct ProbeEntry: TimelineEntry {
    let date: Date
    let report: AppGroup.Report
}

struct ProbeProvider: TimelineProvider {
    func placeholder(in context: Context) -> ProbeEntry {
        ProbeEntry(date: .now, report: .empty)
    }

    func getSnapshot(in context: Context, completion: @escaping (ProbeEntry) -> Void) {
        completion(ProbeEntry(date: .now, report: AppGroup.report()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ProbeEntry>) -> Void) {
        let entry = ProbeEntry(date: .now, report: AppGroup.report())
        completion(Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(15 * 60))))
    }
}

private struct ProbeView: View {
    let report: AppGroup.Report

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("Папка: \(folder)").font(.caption.bold())
            Text("Keychain: \(report.keychainMark ?? "не виден")").font(.caption.bold())
            ForEach(report.lines, id: \.self) { Text($0).font(.caption2).lineLimit(2) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var folder: String {
        report.folderMark ?? (report.folder == nil ? "нет" : "пустая")
    }
}
