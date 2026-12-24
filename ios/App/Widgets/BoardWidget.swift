import SwiftUI
import WidgetKit

extension BoardOptions: DataOptions {
    func content(_ reader: WidgetReader, at now: Date) -> WidgetContent<Board> {
        content(reader, at: now, in: .systemLarge)
    }

    /// В большом четыре места: пятое и шестое там не показывает и «Изменить виджет».
    func content(_ reader: WidgetReader, at now: Date, in family: WidgetFamily) -> WidgetContent<Board> {
        let first = [block1, block2, block3, block4]
        let options = family == .systemLarge ? first : first + [block5, block6]
        return reader.board(at: now, slots: options.map { BoardSlot(rawValue: $0.rawValue) ?? .empty })
    }
}

/// Сборный виджет «Мой день». Kind знает и страница (`boardWidget` в src/platform/ios/index.ts): текст заметок она
/// передаёт, только пока такой виджет стоит.
struct BoardWidget: Widget {
    /// Вся страница на iPhone появилась в iOS 27, на прежних система этого размера не предложит.
    private var families: [WidgetFamily] {
        if #available(iOS 27.0, *) { return [.systemLarge, .systemExtraLargePortrait] }
        return [.systemLarge]
    }

    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: "app.orbita.board",
            intent: BoardOptions.self,
            provider: DataProvider<BoardOptions>()
        ) { entry in
            WidgetFrame(palette: entry.palette, url: WidgetLink.Section.today.url) {
                switch entry.content {
                case .problem(let problem): ProblemView(problem: problem)
                case .value(let board): BoardView(board: board)
                }
            }
        }
        .configurationDisplayName("Мой день")
        .description("Несколько блоков сразу: план, расписание, сроки, заметки. Состав выбираешь сам.")
        .supportedFamilies(families)
        .contentMarginsDisabled()
    }
}

private struct BoardView: View {
    let board: Board

    @Environment(\.ink) private var ink

    var body: some View {
        if board.blocks.isEmpty {
            Quiet(text: "Блоки не выбраны. Удерживай виджет и выбери их в настройке.")
        } else {
            GeometryReader { area in
                blocks(BoardLayout(board.blocks.map { $0.shape }, height: area.size.height))
            }
        }
    }

    private func blocks(_ layout: BoardLayout) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(board.blocks.enumerated()), id: \.offset) { item in
                if item.offset > 0 {
                    Rectangle()
                        .fill(ink.line)
                        .frame(height: 1)
                        .frame(height: layout.gap)
                }
                BlockView(block: item.element, place: layout.places[item.offset], tile: layout.tile)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}

/// Один блок. Все высоты заданы раскладкой: система ничего не сдвигает и не обрезает.
private struct BlockView: View {
    let block: BoardBlock
    let place: BoardPlace
    let tile: Double

    @Environment(\.ink) private var ink

    private var icon: String {
        switch block.slot {
        case .plan: "checklist"
        case .top3: "star.fill"
        case .schedule: "calendar"
        case .next: "graduationcap.fill"
        case .deadlines: "hourglass"
        case .notes: "note.text"
        case .launch, .empty: "square.grid.2x2.fill"
        }
    }

    private var title: String {
        let hidden = block.shape.hidden(place) + block.missing
        return joined(block.title, hidden > 0 ? "ещё \(hidden)" : block.detail)
    }

    var body: some View {
        switch block.slot {
        case .launch: tiles
        case .notes: notes
        // Кнопка внутри ссылки не работает. Нажатие мимо галочек ведёт туда же, куда весь виджет: в «Сегодня».
        case .plan, .top3:
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 6) {
                    header
                    if block.slot == .plan { AddErrand() }
                }
                content
            }
        default:
            Link(destination: block.url) {
                VStack(alignment: .leading, spacing: 0) {
                    header
                    content
                }
            }
        }
    }

    private var header: some View {
        Caption(icon: icon, title: title, note: block.stamp).frame(height: BoardSize.caption)
    }

    /// Ссылки внутри ссылки не работают, поэтому у шапки, кнопки и каждой заметки своя.
    private var notes: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Link(destination: block.url) {
                    Caption(icon: icon, title: title).frame(height: BoardSize.button)
                }
                Link(destination: WidgetLink.Section.newNote.url) {
                    HStack(spacing: 4) {
                        Image(systemName: "square.and.pencil").font(.system(size: 11, weight: .semibold))
                        Text("Написать").font(.orbita(Fit.caption, .semibold)).lineLimit(1)
                    }
                    .foregroundStyle(ink.accent)
                    .widgetAccentable()
                    .padding(.horizontal, 10)
                    .frame(height: BoardSize.button)
                    .background(ink.tile, in: Capsule())
                    .overlay(Capsule().strokeBorder(ink.tileLine, lineWidth: 1))
                }
            }
            content
        }
    }

    private var tiles: some View {
        HStack(spacing: 8) {
            ForEach(WidgetLink.Launch.allCases, id: \.rawValue) { app in
                Link(destination: app.url) { LaunchTile(app: app) }
            }
        }
        .frame(height: tile)
    }

    // MARK: - Строки

    @ViewBuilder private var content: some View {
        if place.isOpen {
            HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .leading, spacing: BoardSize.rowGap) {
                    if !block.phrase.isEmpty { phrase }
                    ForEach(Array(block.groups.enumerated()), id: \.offset) { item in
                        rows(item.element, notes: place.rows[item.offset])
                    }
                }
                if let countdown = block.countdown {
                    CountdownText(countdown: countdown, size: 22, weight: .bold, alignment: .trailing)
                        .foregroundStyle(ink.accent)
                        .widgetAccentable()
                        .frame(width: 92, height: BoardSize.title + BoardSize.note, alignment: .trailing)
                }
            }
            .padding(.top, BoardSize.captionGap)
        }
    }

    private var phrase: some View {
        Text(block.phrase)
            .font(.orbita(Fit.title, .semibold))
            .foregroundStyle(ink.secondary)
            .lineLimit(1)
            .minimumScaleFactor(Fit.scale)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: BoardSize.title)
    }

    @ViewBuilder private func rows(_ group: BoardGroup, notes: [Int]) -> some View {
        if !notes.isEmpty, !group.label.isEmpty {
            Text(group.label)
                .font(.orbita(Fit.caption, .semibold))
                .foregroundStyle(ink.secondary)
                .lineLimit(1)
                .frame(height: BoardSize.label)
        }
        ForEach(Array(notes.enumerated()), id: \.offset) { item in
            let row = group.rows[item.offset]
            if let url = row.url {
                Link(destination: url) { line(row, notes: item.element) }
            } else {
                line(row, notes: item.element)
            }
        }
    }

    private var hasBoxes: Bool { block.groups.contains { $0.rows.contains { $0.errand != nil } } }

    private func line(_ row: BoardRow, notes: Int) -> some View {
        BoardLine(row: row, notes: notes, isRoomy: place.isRoomy, isExcerpt: block.slot == .notes, isBesideBoxes: hasBoxes)
    }
}

/// Строка блока. Просторно: подпись под названием, тесно: коротко и справа от него.
private struct BoardLine: View {
    let row: BoardRow
    /// Строк подписи под названием.
    let notes: Int
    let isRoomy: Bool
    /// Подпись это начало текста, а не время и место: название важнее неё.
    let isExcerpt: Bool
    /// В блоке есть галочки: названия стоят на одной линии.
    let isBesideBoxes: Bool

    @Environment(\.ink) private var ink

    private var mark: Color {
        switch row.mark {
        case .accent: ink.mark(nil)
        case .quiet: ink.tileLine
        case .named(let name): ink.mark(name)
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: Fit.boxGap) {
            if row.errand == nil {
                Capsule()
                    .fill(mark)
                    .frame(width: 3)
                    .padding(.vertical, 1)
                    .widgetAccentable()
                    .frame(width: isBesideBoxes ? Fit.box : 3)
            } else {
                Color.clear.frame(width: Fit.box)
            }
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    title
                    if !isRoomy, !row.brief.isEmpty { brief }
                }
                .frame(height: BoardSize.title)
                if notes > 0 { note.frame(height: BoardSize.note * Double(notes), alignment: .topLeading) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: BoardSize.title + BoardSize.note * Double(notes))
        .overlay(alignment: .leading) {
            if let errand = row.errand {
                ErrandBox(errand: errand, title: row.title, isDone: row.isDone, color: mark, gap: BoardSize.rowGap)
            }
        }
        .opacity(row.isDone || row.isDim ? 0.6 : 1)
    }

    private var title: some View {
        HStack(spacing: 4) {
            Text(row.title)
                .font(.orbita(Fit.title, .semibold))
                .foregroundStyle(ink.primary)
                .strikethrough(row.isDone)
                .lineLimit(1)
                .minimumScaleFactor(Fit.scale)
                .privacySensitive()
            if row.isPinned {
                Image(systemName: "pin.fill")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(ink.tertiary)
                    .accessibilityLabel(Text("Закреплена"))
            }
        }
        .frame(maxWidth: isExcerpt ? nil : .infinity, alignment: .leading)
        .layoutPriority(isExcerpt ? 1 : 0)
    }

    private var brief: some View {
        Text(row.brief)
            .font(.orbita(Fit.note))
            .foregroundStyle(isExcerpt ? ink.tertiary : ink.secondary)
            .lineLimit(1)
            .privacySensitive()
            .layoutPriority(isExcerpt ? 0 : 1)
    }

    @ViewBuilder private var note: some View {
        if isExcerpt {
            Text(row.note)
                .font(.orbita(Fit.note))
                .foregroundStyle(ink.secondary)
                .lineLimit(notes)
                .privacySensitive()
        } else {
            FitLine(full: row.note, short: row.shortNote, shortest: row.shortestNote)
                .font(.orbita(Fit.note))
                .foregroundStyle(ink.secondary)
                .privacySensitive()
        }
    }
}
