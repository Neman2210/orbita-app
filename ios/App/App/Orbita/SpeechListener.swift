import AVFoundation
import Speech
import UIKit

enum SpeechEvent {
    /// Весь текст с начала.
    case text(String)
    case end(String)
    case fail(Problem)
}

/// Голосовой ввод: слушает один раз за другим. Договор: `SpeechApi` в src/platform/types.ts.
@MainActor
final class SpeechListener {
    private var current: SpeechSession?

    /// Прежняя запись, если она ещё идёт, сразу заканчивается со своим текстом.
    func start(id: String, onEvent: @escaping @MainActor (SpeechEvent) -> Void) {
        current?.finishNow()
        let session = SpeechSession(id: id, onEvent: onEvent)
        current = session
        session.begin()
    }

    func stop(id: String) {
        if let current, current.id == id { current.stop() }
    }
}

private struct SpeechAnswer: Sendable {
    let text: String
    let endsPhrase: Bool
    let isFinal: Bool
    let hasError: Bool
    let problem: Problem?
}

/// Одна запись. Любой исход проходит через `finish`: он отпускает микрофон и сообщает итог, второй раз не срабатывает.
@MainActor
private final class SpeechSession {
    private enum Stage { case asking, listening, closing, done }

    /// Сколько ждать последние слова после остановки.
    private static let lastWords: UInt64 = 1_500_000_000

    let id: String
    private let onEvent: @MainActor (SpeechEvent) -> Void
    private var stage = Stage.asking
    private var transcript = SpeechTranscript()
    private var clock = SpeechClock(startedAt: 0)
    private var hasAudio = false
    private var engine: AVAudioEngine?
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var recognition: SFSpeechRecognitionTask?
    private var waiting: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []

    init(id: String, onEvent: @escaping @MainActor (SpeechEvent) -> Void) {
        self.id = id
        self.onEvent = onEvent
    }

    func begin() {
        watch()
        Task {
            let isSpeechAllowed = await Self.askForSpeech()
            guard stage == .asking else { return }
            guard isSpeechAllowed else { return finish(.fail(.speechDenied)) }
            let isMicAllowed = await AVAudioApplication.requestRecordPermission()
            guard stage == .asking else { return }
            guard isMicAllowed else { return finish(.fail(.micDenied)) }
            listen()
        }
    }

    /// Микрофон отпускается сразу, итог ждёт последних слов.
    func stop() {
        switch stage {
        case .asking: finish(.end(""))
        case .listening:
            stage = .closing
            releaseAudio()
            request?.endAudio()
            waiting?.cancel()
            waiting = Task { [weak self] in
                try? await Task.sleep(nanoseconds: Self.lastWords)
                self?.finishNow()
            }
        case .closing, .done: break
        }
    }

    func finishNow() {
        finish(.end(transcript.text))
    }

    // MARK: - Запись

    private func listen() {
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ru-RU")) else {
            return finish(.fail(.speechUnsupported))
        }
        let isLocal = recognizer.supportsOnDeviceRecognition
        guard isLocal || recognizer.isAvailable else { return finish(.fail(HttpClient.isOnline ? .speechOff : .offline)) }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = isLocal
        request.addsPunctuation = true
        request.taskHint = .dictation

        let engine = AVAudioEngine()
        do {
            let audio = AVAudioSession.sharedInstance()
            hasAudio = true
            try audio.setCategory(.record, mode: .measurement)
            try audio.setActive(true)
            let format = engine.inputNode.outputFormat(forBus: 0)
            // С пустым форматом installTap роняет приложение. Так бывает, когда микрофон занят.
            guard format.sampleRate > 0, format.channelCount > 0 else { return finish(.fail(.micBusy)) }
            Self.connect(engine.inputNode, format: format, to: request)
            self.engine = engine
            engine.prepare()
            try engine.start()
        } catch {
            return finish(.fail(.micBusy))
        }

        self.recognizer = recognizer
        self.request = request
        stage = .listening
        clock = SpeechClock(startedAt: ProcessInfo.processInfo.systemUptime)
        recognition = Self.recognize(recognizer, request) { [weak self] answer in self?.hear(answer) }
        waiting = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                guard let self, self.stage == .listening else { return }
                if self.clock.isOver(at: ProcessInfo.processInfo.systemUptime) { return self.stop() }
            }
        }
    }

    private func hear(_ answer: SpeechAnswer) {
        guard stage == .listening || stage == .closing else { return }
        if transcript.add(answer.text, endsPhrase: answer.endsPhrase) {
            clock.hear(at: ProcessInfo.processInfo.systemUptime)
            onEvent(.text(transcript.text))
        }
        if answer.hasError, transcript.text.isEmpty, let problem = answer.problem {
            finish(.fail(problem))
        } else if answer.hasError || answer.isFinal {
            // Уже распознанное при сбое не теряется.
            finishNow()
        }
    }

    // MARK: - Конец

    private func finish(_ event: SpeechEvent) {
        guard stage != .done else { return }
        stage = .done
        waiting?.cancel()
        waiting = nil
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        releaseAudio()
        recognition?.cancel()
        recognition = nil
        request = nil
        recognizer = nil
        onEvent(event)
    }

    private func releaseAudio() {
        if let engine {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
        }
        engine = nil
        guard hasAudio else { return }
        hasAudio = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: - Система

    private func watch() {
        observe(UIApplication.didEnterBackgroundNotification) { session, _ in session.finishNow() }
        // Звонок, Siri, другая программа с микрофоном.
        observe(AVAudioSession.interruptionNotification, AVAudioSessionInterruptionTypeKey) { session, type in
            if type == AVAudioSession.InterruptionType.began.rawValue { session.stop() }
        }
        // Своё включение микрофона тоже меняет маршрут, поэтому важны только эти причины.
        observe(AVAudioSession.routeChangeNotification, AVAudioSessionRouteChangeReasonKey) { session, reason in
            switch reason.flatMap(AVAudioSession.RouteChangeReason.init(rawValue:)) {
            case .newDeviceAvailable, .oldDeviceUnavailable, .noSuitableRouteForCategory: session.stop()
            default: break
            }
        }
        observe(.AVAudioEngineConfigurationChange) { session, _ in
            if let engine = session.engine, !engine.isRunning { session.stop() }
        }
        observe(AVAudioSession.mediaServicesWereResetNotification) { session, _ in session.finishNow() }
    }

    /// Ответ всегда отдельным шагом главной очереди: разбирать AVAudioEngine прямо в его уведомлении нельзя.
    private func observe(
        _ name: Notification.Name, _ key: String? = nil, _ react: @escaping @MainActor @Sendable (SpeechSession, UInt?) -> Void
    ) {
        observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] note in
            let value = key.flatMap { note.userInfo?[$0] as? UInt }
            DispatchQueue.main.async { [weak self] in
                if let self { react(self, value) }
            }
        })
    }

    // Эти обработчики система зовёт не в главном потоке, поэтому они созданы вне @MainActor.

    private nonisolated static func askForSpeech() async -> Bool {
        await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0 == .authorized) }
        }
    }

    private nonisolated static func connect(
        _ input: AVAudioInputNode, format: AVAudioFormat, to request: SFSpeechAudioBufferRecognitionRequest
    ) {
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
    }

    private nonisolated static func recognize(
        _ recognizer: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest,
        onAnswer: @escaping @MainActor @Sendable (SpeechAnswer) -> Void
    ) -> SFSpeechRecognitionTask {
        recognizer.recognitionTask(with: request) { result, error in
            let failure = error.map { $0 as NSError }
            let answer = SpeechAnswer(
                text: result?.bestTranscription.formattedString ?? "",
                endsPhrase: result?.speechRecognitionMetadata != nil,
                isFinal: result?.isFinal ?? false,
                hasError: failure != nil,
                problem: failure.flatMap { SpeechRules.problem(domain: $0.domain, code: $0.code) }
            )
            DispatchQueue.main.async { onAnswer(answer) }
        }
    }
}
