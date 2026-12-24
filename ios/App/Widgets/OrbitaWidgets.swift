import SwiftUI
import WidgetKit

/// Одно расширение на все виджеты: у бесплатного Apple ID каждый App ID на счету.
@main
struct OrbitaWidgets: WidgetBundle {
    var body: some Widget {
        NextLessonWidget()
        ScheduleWidget()
        PlanWidget()
        DeadlinesWidget()
        LaunchWidget()
    }
}
