import XCTest

@testable import Rules

final class SpeechTests: XCTestCase {
    private func text(_ parts: [(String, Bool)]) -> String {
        var transcript = SpeechTranscript()
        for (part, endsPhrase) in parts { _ = transcript.add(part, endsPhrase: endsPhrase) }
        return transcript.text
    }

    func testWholeTextIsReplaced() {
        XCTAssertEqual(text([("В", false), ("Во вторник", false), ("Во вторник встреча", false)]), "Во вторник встреча")
        // После паузы система прислала всё сначала, с точкой и поправкой.
        XCTAssertEqual(text([("во вторник встреча", true), ("Во вторник встреча. В девять", false)]), "Во вторник встреча. В девять")
        XCTAssertEqual(text([("завтра в девять утра", false), ("Завтра в 9", true)]), "Завтра в 9")
        XCTAssertEqual(text([("купить молоко", true), ("", true)]), "купить молоко")
    }

    func testPhraseAfterPauseIsAdded() {
        XCTAssertEqual(text([("Купить молоко", true), ("и", false), ("и хлеб", true), ("завтра", false)]), "Купить молоко и хлеб завтра")
        // Начало совпало, но это новая фраза.
        XCTAssertEqual(text([("купить молоко", true), ("купить", false), ("купить хлеб", false)]), "купить молоко купить хлеб")
        // Система начала заново, не сказав, что фраза закончена.
        XCTAssertEqual(text([("в понедельник встреча в девять", false), ("купить", false), ("купить хлеб", false)]),
                       "в понедельник встреча в девять купить хлеб")
    }

    func testChangeIsReportedOnce() {
        var transcript = SpeechTranscript()
        XCTAssertFalse(transcript.add("", endsPhrase: false))
        XCTAssertEqual(transcript.text, "")
        XCTAssertTrue(transcript.add("встреча", endsPhrase: false))
        XCTAssertFalse(transcript.add("встреча", endsPhrase: false))
    }

    func testClock() {
        var clock = SpeechClock(startedAt: 100)
        XCTAssertFalse(clock.isOver(at: 107.9))
        XCTAssertTrue(clock.isOver(at: 108))
        clock.hear(at: 107)
        XCTAssertFalse(clock.isOver(at: 109.9))
        XCTAssertTrue(clock.isOver(at: 110))
        clock.hear(at: 154)
        XCTAssertFalse(clock.isOver(at: 154.9))
        XCTAssertTrue(clock.isOver(at: 155))
    }

    func testProblems() {
        XCTAssertNil(SpeechRules.problem(domain: "kAFAssistantErrorDomain", code: 1110))
        XCTAssertEqual(SpeechRules.problem(domain: "kLSRErrorDomain", code: 201), .speechOff)
        XCTAssertEqual(SpeechRules.problem(domain: "NSURLErrorDomain", code: -1009), .offline)
        XCTAssertEqual(SpeechRules.problem(domain: "что-то новое", code: 1), .failed)
    }
}
