import Foundation

/// День календаря без времени и пояса. В снимке это `ГГГГ-ММ-ДД`.
struct Day: Hashable, Comparable {
    static let minutes = 24 * 60

    /// Дней от 1 января 1970 года. Соседние дни отличаются на единицу, перевод часов ни при чём.
    let number: Int

    init(number: Int) {
        self.number = number
    }

    /// `nil`: не дата, в том числе `2026-02-30`.
    init?(_ text: String) {
        let bytes = Array(text.utf8)
        guard bytes.count == 10, bytes[4] == UInt8(ascii: "-"), bytes[7] == UInt8(ascii: "-") else { return nil }
        func value(_ range: Range<Int>) -> Int? {
            var result = 0
            for byte in bytes[range] {
                guard (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(byte) else { return nil }
                result = result * 10 + Int(byte - UInt8(ascii: "0"))
            }
            return result
        }
        guard let year = value(0..<4), let month = value(5..<7), let day = value(8..<10), (1...12).contains(month), day >= 1
        else { return nil }
        // Счёт от 1 марта: високосный день оказывается последним в году.
        let shifted = month <= 2 ? year - 1 : year
        let era = Day.floorDiv(shifted, 400)
        let yearOfEra = shifted - era * 400
        let dayOfYear = (153 * (month > 2 ? month - 3 : month + 9) + 2) / 5 + day - 1
        let dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear
        self.init(number: era * 146_097 + dayOfEra - 719_468)
        guard self.text == text else { return nil }
    }

    /// Какой сейчас день на часах в этом поясе.
    init(_ moment: Date, in zone: TimeZone) {
        let wall = moment.timeIntervalSince1970 + TimeInterval(zone.secondsFromGMT(for: moment))
        self.init(number: Int((wall / 86_400).rounded(.down)))
    }

    var parts: (year: Int, month: Int, day: Int) {
        let shifted = number + 719_468
        let era = Day.floorDiv(shifted, 146_097)
        let dayOfEra = shifted - era * 146_097
        let yearOfEra = (dayOfEra - dayOfEra / 1_460 + dayOfEra / 36_524 - dayOfEra / 146_096) / 365
        let dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100)
        let index = (5 * dayOfYear + 2) / 153
        let month = index < 10 ? index + 3 : index - 9
        return (yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, dayOfYear - (153 * index + 2) / 5 + 1)
    }

    var text: String {
        let (year, month, day) = parts
        return "\(Day.padded(year, to: 4))-\(Day.padded(month, to: 2))-\(Day.padded(day, to: 2))"
    }

    /// 1 это понедельник, 7 воскресенье.
    var weekday: Int {
        let shifted = number + 3
        return shifted - Day.floorDiv(shifted, 7) * 7 + 1
    }

    func adding(_ days: Int) -> Day {
        Day(number: number + days)
    }

    /// Момент, когда часы в поясе показывают столько минут от полуночи. 1440 это полночь следующего дня.
    func moment(_ minutes: Int, in zone: TimeZone) -> Date {
        let wall = TimeInterval(number) * 86_400 + TimeInterval(minutes) * 60
        // Сдвиг пояса зависит от самого момента, поэтому уточняется вторым шагом.
        let guess = wall - TimeInterval(zone.secondsFromGMT(for: Date(timeIntervalSince1970: wall)))
        return Date(timeIntervalSince1970: wall - TimeInterval(zone.secondsFromGMT(for: Date(timeIntervalSince1970: guess))))
    }

    static func < (left: Day, right: Day) -> Bool {
        left.number < right.number
    }

    static func padded(_ value: Int, to length: Int) -> String {
        let digits = String(value)
        return String(repeating: "0", count: max(0, length - digits.count)) + digits
    }

    private static func floorDiv(_ value: Int, _ divisor: Int) -> Int {
        value >= 0 ? value / divisor : (value - divisor + 1) / divisor
    }
}

/// `ЧЧ:ММ` в минуты от полуночи и обратно. `24:00` бывает только у конца.
enum ClockTime {
    static func minutes(_ text: String) -> Int? {
        let parts = text.split(separator: ":", omittingEmptySubsequences: false)
        guard text.utf8.count == 5, parts.count == 2, parts[0].utf8.count == 2,
              text.utf8.allSatisfy({ $0 == UInt8(ascii: ":") || (UInt8(ascii: "0")...UInt8(ascii: "9")).contains($0) }),
              let hours = Int(parts[0]), let minutes = Int(parts[1]),
              (0...59).contains(minutes), (0...24).contains(hours), hours < 24 || minutes == 0
        else { return nil }
        return hours * 60 + minutes
    }

    static func text(_ minutes: Int) -> String {
        "\(Day.padded(minutes / 60, to: 2)):\(Day.padded(minutes % 60, to: 2))"
    }
}
