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
        .description("Есть ли у виджета общая папка с приложением.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct ProbeEntry: TimelineEntry {
    let date: Date
    let report: AppGroup.Report
}

struct ProbeProvider: TimelineProvider {
    func placeholder(in context: Context) -> ProbeEntry {
        ProbeEntry(date: .now, report: AppGroup.Report(hasProfile: false, groups: [], folder: nil, mark: nil))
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
        VStack(alignment: .leading, spacing: 4) {
            Text(verdict).font(.headline)
            Text(details).font(.caption)
            // Только начало имени: дальше идёт код команды из Apple ID.
            if let group = report.groups.first { Text(group.prefix(18) + "…").font(.caption2) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var verdict: String {
        if report.mark != nil { return "Группа работает" }
        return report.folder == nil ? "Группы нет" : "Папка пустая"
    }

    private var details: String {
        if let mark = report.mark { return "Приложение открывали: \(mark)" }
        if report.folder != nil { return "Открой «Орбиту» и подожди до 15 минут." }
        if !report.hasProfile { return "Нет профиля подписи." }
        return report.groups.isEmpty ? "Подпись убрала группу." : "Группа есть, но папка не открылась."
    }
}
