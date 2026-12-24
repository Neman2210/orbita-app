import Foundation

struct HttpHead: Sendable {
    let status: Int
    /// Имена строчными буквами. При повторе остаётся первый.
    let headers: [String: String]
}

/// Разбор ответа HTTP/1.1 по мере прихода. Любая странность это отказ, а не догадка.
struct HttpResponseParser {
    private enum Phase {
        case head
        case sized(Int)
        case chunkSize
        case chunk(Int)
        case chunkEnd
        case trailer
        case untilClose
        case done
    }

    private static let maxHead = 64 * 1024
    private let maxBytes: Int
    private var phase = Phase.head
    /// Пришедшее и ещё не разобранное.
    private var pending: [UInt8] = []
    /// С какого места в pending искать дальше: раньше нужного там точно нет. Без этого ответ, приходящий
    /// по байту, просматривался бы каждый раз с начала.
    private var scanned = 0
    private(set) var head: HttpHead?
    private(set) var body = Data()

    init(maxBytes: Int) {
        self.maxBytes = maxBytes
    }

    var isDone: Bool {
        if case .done = phase { return true }
        return false
    }

    /// Сервер закрыл соединение. Для ответа без длины это и есть конец.
    var isCompleteAtClose: Bool {
        if case .untilClose = phase { return true }
        return isDone
    }

    mutating func feed(_ data: Data) throws {
        pending.append(contentsOf: data)
        while try step() {}
    }

    /// `false`: нужно больше данных.
    private mutating func step() throws -> Bool {
        switch phase {
        case .head:
            guard let end = headEnd() else {
                if pending.count > Self.maxHead { throw Problem.failed }
                return false
            }
            let parsed = try Self.parseHead(pending[..<end])
            pending.removeFirst(end)
            // «Подожди» и подобное: настоящий ответ идёт следом.
            if (100..<200).contains(parsed.status) {
                if parsed.status == 101 { throw Problem.failed }
                return true
            }
            head = parsed
            phase = try bodyPhase(of: parsed)
            return true
        case .sized(let left):
            return try take(left, rest: { .sized($0) }, end: .done)
        case .chunkSize:
            guard let line = nextLine() else {
                if pending.count > 1024 { throw Problem.failed }
                return false
            }
            let digits = line.prefix { $0 != UInt8(ascii: ";") && $0 != UInt8(ascii: " ") }
            guard !digits.isEmpty, digits.count <= 8, digits.allSatisfy(Self.isHexDigit),
                  let size = Int(String(decoding: digits, as: UTF8.self), radix: 16)
            else { throw Problem.failed }
            if body.count + size > maxBytes { throw Problem.tooLarge }
            phase = size == 0 ? .trailer : .chunk(size)
            return true
        case .chunk(let left):
            return try take(left, rest: { .chunk($0) }, end: .chunkEnd)
        case .chunkEnd:
            guard let line = nextLine() else {
                // После порции идёт только CR LF. Длиннее без перевода строки это уже не он, а копить
                // такое нельзя: в body эти байты не входят и под общий предел не попадают.
                if pending.count > 2 { throw Problem.failed }
                return false
            }
            guard line.isEmpty else { throw Problem.failed }
            phase = .chunkSize
            return true
        case .trailer:
            guard let line = nextLine() else {
                if pending.count > Self.maxHead { throw Problem.failed }
                return false
            }
            if line.isEmpty { phase = .done }
            return true
        case .untilClose:
            if body.count + pending.count > maxBytes { throw Problem.tooLarge }
            body.append(contentsOf: pending)
            pending.removeAll()
            return false
        case .done:
            return false
        }
    }

    private mutating func take(_ left: Int, rest: (Int) -> Phase, end: Phase) throws -> Bool {
        if left == 0 {
            phase = end
            return true
        }
        if pending.isEmpty { return false }
        let count = min(left, pending.count)
        body.append(contentsOf: pending[..<count])
        pending.removeFirst(count)
        phase = count == left ? end : rest(left - count)
        return true
    }

    private func bodyPhase(of head: HttpHead) throws -> Phase {
        if head.status == 204 || head.status == 304 { return .done }
        if let transfer = head.headers["transfer-encoding"] {
            guard transfer.lowercased() == "chunked" else { throw Problem.failed }
            return .chunkSize
        }
        if let length = head.headers["content-length"] {
            guard length.utf8.allSatisfy({ (0x30...0x39).contains($0) }), let size = Int(length) else { throw Problem.failed }
            if size > maxBytes { throw Problem.tooLarge }
            return .sized(size)
        }
        return .untilClose
    }

    /// Сколько байт занимает заголовок вместе с пустой строкой.
    private mutating func headEnd() -> Int? {
        guard pending.count >= 4 else { return nil }
        for index in stride(from: scanned, to: pending.count - 3, by: 1)
        where pending[index] == 13 && pending[index + 1] == 10 && pending[index + 2] == 13 && pending[index + 3] == 10 {
            scanned = 0
            return index + 4
        }
        // Конец заголовка может начинаться в трёх последних байтах.
        scanned = pending.count - 3
        return nil
    }

    private mutating func nextLine() -> [UInt8]? {
        guard let end = pending[scanned...].firstIndex(of: 10) else {
            scanned = pending.count
            return nil
        }
        scanned = 0
        var line = Array(pending[..<end])
        pending.removeFirst(end + 1)
        if line.last == 13 { line.removeLast() }
        return line
    }

    private static func parseHead(_ bytes: ArraySlice<UInt8>) throws -> HttpHead {
        let lines = bytes.split(separator: 10).map { line in line.last == 13 ? line.dropLast() : line }.filter { !$0.isEmpty }
        guard let first = lines.first else { throw Problem.failed }
        let parts = text(first).split(separator: " ", maxSplits: 2)
        guard parts.count >= 2, parts[0].hasPrefix("HTTP/1."), parts[1].count == 3, let status = Int(parts[1]), status >= 100 else {
            throw Problem.failed
        }
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: UInt8(ascii: ":")) else { throw Problem.failed }
            let name = text(line[..<colon]).lowercased()
            let value = text(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
            if headers[name] == nil { headers[name] = value }
        }
        return HttpHead(status: status, headers: headers)
    }

    private static func text(_ bytes: ArraySlice<UInt8>) -> String {
        String(bytes: bytes, encoding: .utf8) ?? String(bytes: bytes, encoding: .isoLatin1) ?? ""
    }

    private static func isHexDigit(_ byte: UInt8) -> Bool {
        (0x30...0x39).contains(byte) || (0x41...0x46).contains(byte) || (0x61...0x66).contains(byte)
    }
}
