/// Когда заканчивать слушать. Время в секундах, с любой точки отсчёта.
struct SpeechClock {
    /// Сервер Apple держит одну запись около минуты.
    static let longest = 55.0
    /// Владелец ещё не начал говорить.
    static let firstWord = 8.0
    /// Пауза после последнего нового слова.
    static let pause = 3.0

    private let startedAt: Double
    private var heardAt: Double?

    init(startedAt: Double) {
        self.startedAt = startedAt
    }

    mutating func hear(at now: Double) {
        heardAt = now
    }

    func isOver(at now: Double) -> Bool {
        if now - startedAt >= Self.longest { return true }
        if let heardAt { return now - heardAt >= Self.pause }
        return now - startedAt >= Self.firstWord
    }
}

/// Весь сказанный текст. Обычно система присылает его целиком, но распознавание на устройстве после паузы может
/// начать с пустого места: прежняя фраза тогда сохраняется здесь.
struct SpeechTranscript {
    private var past = ""
    private var phrase = ""
    private var isClosed = false

    var text: String { past.isEmpty ? phrase : phrase.isEmpty ? past : past + " " + phrase }

    /// `endsPhrase`: система закончила фразу. Возвращает, изменился ли текст.
    mutating func add(_ next: String, endsPhrase: Bool) -> Bool {
        defer { if endsPhrase { isClosed = true } }
        guard !next.isEmpty else { return false }
        let before = text
        if startsOver(next) { past = before }
        phrase = next
        isClosed = false
        return text != before
    }

    private func startsOver(_ next: String) -> Bool {
        let (old, new) = (Self.words(phrase), Self.words(next))
        guard !old.isEmpty else { return false }
        if isClosed {
            // Тот же текст, продолженный или с поправками, начинается так же.
            let common = zip(old, new).prefix(while: { $0.0 == $0.1 }).count
            return common * 2 <= old.count
        }
        // Поправка меняет слова, но не выбрасывает половину сказанного.
        return old.count >= 3 && new.count * 2 <= old.count
    }

    private static func words(_ text: String) -> [Substring] {
        text.lowercased().split { !$0.isLetter && !$0.isNumber }
    }
}

enum SpeechRules {
    /// Ошибка распознавания. `nil`: ничего не сказано или запись остановлена, это не сбой. Номера Apple не описывает.
    static func problem(domain: String, code: Int) -> Problem? {
        switch (domain, code) {
        case ("kAFAssistantErrorDomain", 203), ("kAFAssistantErrorDomain", 209), ("kAFAssistantErrorDomain", 216),
             ("kAFAssistantErrorDomain", 1110), ("kLSRErrorDomain", 301):
            return nil
        case ("kLSRErrorDomain", 201): return .speechOff
        case ("kAFAssistantErrorDomain", 1700): return .speechDenied
        case ("NSURLErrorDomain", _): return .offline
        default: return .failed
        }
    }
}
