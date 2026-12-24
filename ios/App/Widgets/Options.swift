import AppIntents
import WidgetKit

// Что выбирается в «Изменить виджет». Порядок параметров здесь это порядок строк на экране.

enum PaletteOption: String, AppEnum {
    case green, cyan, red, orange, violet, pink, yellow, graphite

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Цвет"
    static var caseDisplayRepresentations: [PaletteOption: DisplayRepresentation] = [
        .green: "Зелёная",
        .cyan: "Сине-голубая",
        .red: "Красная",
        .orange: "Оранжевая",
        .violet: "Фиолетовая",
        .pink: "Розовая",
        .yellow: "Жёлтая",
        .graphite: "Графит",
    ]

    var palette: Palette {
        switch self {
        case .green: .green
        case .cyan: .cyan
        case .red: .red
        case .orange: .orange
        case .violet: .violet
        case .pink: .pink
        case .yellow: .yellow
        case .graphite: .graphite
        }
    }
}

enum LessonOption: String, AppEnum {
    case all, exams

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Занятия"
    static var caseDisplayRepresentations: [LessonOption: DisplayRepresentation] = [
        .all: "Пары и экзамены",
        .exams: "Только экзамены",
    ]
}

/// Значения те же, что у ScheduleDay.
enum ScheduleOption: String, AppEnum {
    case auto, today, tomorrow

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "День"
    static var caseDisplayRepresentations: [ScheduleOption: DisplayRepresentation] = [
        .auto: "Сегодня, потом следующий учебный",
        .today: "Только сегодня",
        .tomorrow: "Завтра",
    ]
}

/// Значения те же, что у PlanChoice.
enum PlanOption: String, AppEnum {
    case all, tasks, top3

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Содержимое"
    static var caseDisplayRepresentations: [PlanOption: DisplayRepresentation] = [
        .all: "Дела, пары и сроки",
        .tasks: "Только дела",
        .top3: "Только топ-3",
    ]
}

/// Значения те же, что у DeadlineChoice.
enum DeadlineOption: String, AppEnum {
    case all, campus, contests

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Сроки"
    static var caseDisplayRepresentations: [DeadlineOption: DisplayRepresentation] = [
        .all: "Кампус и конкурсы",
        .campus: "Только кампус",
        .contests: "Только конкурсы",
    ]
}

/// Значения те же, что у WidgetLink.Launch.
enum LaunchOption: String, AppEnum {
    case claude, chatgpt, telegram, browser

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Приложение"
    static var caseDisplayRepresentations: [LaunchOption: DisplayRepresentation] = [
        .claude: "Claude",
        .chatgpt: "ChatGPT",
        .telegram: "Telegram",
        .browser: "Safari",
    ]
}

/// Значения те же, что у BoardSlot.
enum BoardOption: String, AppEnum {
    case plan, top3, schedule, next, deadlines, notes, launch, empty

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Блок"
    static var caseDisplayRepresentations: [BoardOption: DisplayRepresentation] = [
        .plan: "План дня",
        .top3: "Топ-3",
        .schedule: "Расписание",
        .next: "Следующая пара",
        .deadlines: "Дедлайны",
        .notes: "Заметки",
        .launch: "Запуск",
        .empty: "Пусто",
    ]
}

struct NextLessonOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Следующая пара"
    static var description = IntentDescription("Идущая или ближайшая пара с обратным отсчётом.")

    @Parameter(title: "Показывать", default: .all)
    var lessons: LessonOption

    @Parameter(title: "Цвет", default: .green)
    var palette: PaletteOption
}

struct ScheduleOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Расписание"
    static var description = IntentDescription("Пары одного дня.")

    @Parameter(title: "День", default: .auto)
    var day: ScheduleOption

    @Parameter(title: "Цвет", default: .green)
    var palette: PaletteOption
}

struct PlanOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "План дня"
    static var description = IntentDescription("Дела на сегодня и топ-3.")

    @Parameter(title: "Показывать", default: .all)
    var items: PlanOption

    @Parameter(title: "Цвет", default: .green)
    var palette: PaletteOption
}

struct DeadlinesOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Дедлайны"
    static var description = IntentDescription("Ближайшие сроки кампуса и конкурсов.")

    @Parameter(title: "Показывать", default: .all)
    var sources: DeadlineOption

    @Parameter(title: "Цвет", default: .green)
    var palette: PaletteOption
}

struct LaunchOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Запуск"
    static var description = IntentDescription("Приложения одним нажатием.")

    /// На экране «Домой» видны все четыре, выбор нужен только круглому виджету.
    @Parameter(title: "На экране блокировки", default: .claude)
    var app: LaunchOption

    @Parameter(title: "Цвет", default: .green)
    var palette: PaletteOption
}

/// Места сборного виджета по порядку сверху вниз. Значения по умолчанию рассчитаны на оба размера: в большом видны
/// первые четыре.
struct BoardOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Мой день"
    static var description = IntentDescription("Несколько блоков в одном виджете.")

    @Parameter(title: "Блок 1", default: .plan)
    var block1: BoardOption

    @Parameter(title: "Блок 2", default: .schedule)
    var block2: BoardOption

    @Parameter(title: "Блок 3", default: .deadlines)
    var block3: BoardOption

    @Parameter(title: "Блок 4", default: .notes)
    var block4: BoardOption

    @Parameter(title: "Блок 5", default: .launch)
    var block5: BoardOption

    @Parameter(title: "Блок 6", default: .empty)
    var block6: BoardOption

    @Parameter(title: "Цвет", default: .green)
    var palette: PaletteOption

    static var parameterSummary: some ParameterSummary {
        When(widgetFamily: .equalTo, .systemLarge) {
            Summary {
                \.$block1
                \.$block2
                \.$block3
                \.$block4
                \.$palette
            }
        } otherwise: {
            Summary {
                \.$block1
                \.$block2
                \.$block3
                \.$block4
                \.$block5
                \.$block6
                \.$palette
            }
        }
    }
}
