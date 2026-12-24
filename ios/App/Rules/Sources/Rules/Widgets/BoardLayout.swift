import Foundation

/// Размеры сборного виджета «Мой день». Высоты строк округлены вверх до целой точки, и вид ставит именно их, поэтому
/// посчитанное здесь и нарисованное совпадают. Со шрифтом расширения их сверяет src/platform/ios/widgetLayout.test.ts.
enum BoardSize {
    static let title: Double = 16
    static let note: Double = 14
    static let caption: Double = 14
    /// У заметок в шапке кнопка «Написать»: по ней должно быть легко попасть.
    static let button: Double = 24
    /// «Завтра» над парами следующего дня.
    static let label: Double = 14
    static let captionGap: Double = 4
    static let rowGap: Double = 5
    /// Плитки «Запуска»: обычные и когда место осталось.
    static let tile: Double = 52
    static let tallTile: Double = 64
    /// Между блоками вместе с чертой: обычно и когда место осталось.
    static let gap: Double = 13
    static let wideGap: Double = 22
    static let longestNote = 3
}

/// Блок глазами раскладки: только то, от чего зависит высота.
struct BoardShape: Equatable {
    enum Part: String, Equatable {
        case main
        /// Сделанное: место получает последним.
        case done
        /// Следующие учебные дни: ими занимается свободное место. Пока такой день не начат, скрытым он не считается.
        case nextDay
    }

    struct Group: Equatable {
        var part: Part
        var hasLabel: Bool
        /// По строкам списка: сколько строк подписи пригодится. 0: подписи нет.
        var notes: [Int]
    }

    var header: Double
    /// Вместо главных строк одна фраза: «День свободен».
    var hasPhrase: Bool
    /// Ряд плиток, без шапки и строк.
    var isTiles: Bool
    /// Подпись стоит под названием, даже когда тесно: у «Следующей пары» строка одна.
    var isRoomy: Bool
    var groups: [Group]
}

/// Что из блока видно.
struct BoardPlace: Equatable {
    /// `false`: места хватило только на шапку.
    var isOpen: Bool
    /// Подписи стоят под названиями. `false`: справа от них, коротко, и строка вдвое ниже.
    var isRoomy: Bool
    /// По группам: у каждой видной строки столько строк подписи под названием.
    var rows: [[Int]]

    var count: Int { rows.reduce(0) { $0 + $1.count } }
}

extension BoardShape {
    fileprivate var closed: BoardPlace {
        BoardPlace(isOpen: isTiles, isRoomy: isRoomy, rows: groups.map { _ in [] })
    }

    /// Самое малое, что показывает открытый блок: фраза или одна строка.
    fileprivate var opened: BoardPlace {
        var place = closed
        place.isOpen = true
        return hasPhrase ? place : grown(place, allowsSpare: true) ?? place
    }

    /// На одну строку больше. `nil`: показано уже всё.
    fileprivate func grown(_ place: BoardPlace, allowsSpare: Bool) -> BoardPlace? {
        guard place.isOpen, let group = groups.indices.first(where: { place.rows[$0].count < groups[$0].notes.count }),
              allowsSpare || groups[group].part == .main
        else { return nil }
        var next = place
        next.rows[group].append(place.isRoomy ? min(1, groups[group].notes[place.rows[group].count]) : 0)
        return next
    }

    /// Те же строки с подписями под названиями. `nil`: они уже там.
    fileprivate func widened(_ place: BoardPlace) -> BoardPlace? {
        guard place.isOpen, !place.isRoomy else { return nil }
        var next = place
        next.isRoomy = true
        next.rows = zip(groups, place.rows).map { group, rows in rows.indices.map { min(1, group.notes[$0]) } }
        return next
    }

    func height(_ place: BoardPlace) -> Double {
        if isTiles { return BoardSize.tile }
        guard place.isOpen else { return header }
        var items: [Double] = hasPhrase ? [BoardSize.title] : []
        for (group, rows) in zip(groups, place.rows) where !rows.isEmpty {
            if group.hasLabel { items.append(BoardSize.label) }
            for lines in rows { items.append(BoardSize.title + BoardSize.note * Double(lines)) }
        }
        return header + BoardSize.captionGap + items.reduce(0, +) + BoardSize.rowGap * Double(max(0, items.count - 1))
    }

    /// Сколько строк не поместилось: «ещё N». Сделанное не в счёт.
    func hidden(_ place: BoardPlace) -> Int {
        zip(groups, place.rows).reduce(0) { sum, pair in
            let (group, rows) = pair
            if group.part == .done || (group.part == .nextDay && rows.isEmpty) { return sum }
            return sum + group.notes.count - rows.count
        }
    }
}

/// Делит высоту виджета между блоками. Сначала каждый получает шапку и строку, потом строки раздаются по одной тому,
/// у кого их меньше, поэтому короткий блок занимает мало, а остальные забирают его место. Когда главное показано или
/// больше не влезает, остаток идёт на подписи под названиями, сделанное, следующие дни и текст заметок.
struct BoardLayout: Equatable {
    let places: [BoardPlace]
    let gap: Double
    let tile: Double
    /// Занято из высоты виджета.
    let height: Double

    init(_ shapes: [BoardShape], height available: Double) {
        var places = shapes.map { $0.closed }
        let gaps = Double(max(0, shapes.count - 1))

        func total(_ places: [BoardPlace]) -> Double {
            var sum = BoardSize.gap * gaps
            for (shape, place) in zip(shapes, places) { sum += shape.height(place) }
            return sum
        }
        func fits(_ place: BoardPlace, at index: Int) -> Bool {
            var next = places
            next[index] = place
            guard total(next) <= available else { return false }
            places = next
            return true
        }

        for index in shapes.indices where !places[index].isOpen { _ = fits(shapes[index].opened, at: index) }

        for allowsSpare in [false, true] {
            if allowsSpare {
                for index in shapes.indices {
                    if let next = shapes[index].widened(places[index]) { _ = fits(next, at: index) }
                }
            }
            var full = Set<Int>()
            while true {
                var chosen: (index: Int, place: BoardPlace)?
                for index in shapes.indices where !full.contains(index) {
                    guard let next = shapes[index].grown(places[index], allowsSpare: allowsSpare) else { continue }
                    if let current = chosen, places[current.index].count <= places[index].count { continue }
                    chosen = (index, next)
                }
                guard let chosen else { break }
                if !fits(chosen.place, at: chosen.index) { full.insert(chosen.index) }
            }
        }

        // Осталось место: заметки показывают больше текста.
        for lines in 2...BoardSize.longestNote {
            for index in shapes.indices {
                for (group, rows) in places[index].rows.enumerated() {
                    for (row, now) in rows.enumerated() where places[index].isRoomy && now == lines - 1 && shapes[index].groups[group].notes[row] >= lines {
                        var next = places[index]
                        next.rows[group][row] = lines
                        _ = fits(next, at: index)
                    }
                }
            }
        }

        var rest = max(0, available - total(places))
        let extra = gaps > 0 ? min(BoardSize.wideGap - BoardSize.gap, rest / gaps) : 0
        rest -= extra * gaps
        let hasTiles = shapes.contains { $0.isTiles }
        let taller = hasTiles ? min(BoardSize.tallTile - BoardSize.tile, rest) : 0

        self.places = places
        gap = BoardSize.gap + extra
        tile = BoardSize.tile + taller
        height = total(places) + extra * gaps + taller
    }
}
