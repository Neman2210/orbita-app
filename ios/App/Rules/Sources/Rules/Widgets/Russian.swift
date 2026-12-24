import Foundation

/// Даты и числа по-русски. Язык телефона может быть любым, поэтому системные форматы здесь не годятся.
enum Russian {
    private static let months = [
        "января", "февраля", "марта", "апреля", "мая", "июня",
        "июля", "августа", "сентября", "октября", "ноября", "декабря",
    ]
    private static let weekdays = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"]

    /// «24 декабря».
    static func dayMonth(_ day: Day) -> String {
        let (_, month, number) = day.parts
        return "\(number) \(months[month - 1])"
    }

    /// «чт, 24 декабря». Чужой год дописывается.
    static func weekdayDate(_ day: Day, today: Day) -> String {
        let year = day.parts.year
        return "\(weekdays[day.weekday - 1]), \(dayMonth(day))" + (year == today.parts.year ? "" : " \(year)")
    }

    /// «Сегодня», «Завтра», «Вчера», «пн, 28 декабря»: те же слова, что в приложении.
    static func dayTitle(_ day: Day, today: Day) -> String {
        switch day.number - today.number {
        case 0: "Сегодня"
        case 1: "Завтра"
        case -1: "Вчера"
        default: weekdayDate(day, today: today)
        }
    }

    /// Пометка старого дела: «вчера», «20 декабря».
    static func pastDay(_ day: Day, today: Day) -> String {
        if day.number - today.number == -1 { return "вчера" }
        let year = day.parts.year
        return dayMonth(day) + (year == today.parts.year ? "" : " \(year)")
    }

    /// «1 дело», «2 дела», «5 дел».
    static func count(_ number: Int, _ one: String, _ few: String, _ many: String) -> String {
        let (tens, units) = (number % 100, number % 10)
        let word = tens > 10 && tens < 20 ? many : units == 1 ? one : units > 1 && units < 5 ? few : many
        return "\(number) \(word)"
    }

    /// «обновлено 14:05», «обновлено вчера, 14:05», «обновлено 22 декабря».
    static func updated(_ moment: Date, now: Date, in zone: TimeZone) -> String {
        "обновлено \(Russian.moment(moment, now: now, in: zone))"
    }

    /// «14:05», «вчера, 14:05», «22 декабря». По часам телефона.
    static func moment(_ moment: Date, now: Date, in zone: TimeZone) -> String {
        let (day, today) = (Day(moment, in: zone), Day(now, in: zone))
        let time = ClockTime.text(Int(moment.timeIntervalSince(day.moment(0, in: zone))) / 60 % Day.minutes)
        switch day.number - today.number {
        case 0: return time
        case -1: return "вчера, \(time)"
        default: return pastDay(day, today: today)
        }
    }
}
