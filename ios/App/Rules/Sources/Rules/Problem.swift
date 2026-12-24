/// Почему запрос не удался. Русские тексты и причины договора Platform лежат в src/platform/ios/messages.ts,
/// тест сверяет оба списка.
enum Problem: String, Error {
    case offline
    case timeout
    case failed
    case cancelled
    case tooLarge = "too-large"
    case notFound = "not-found"
    case badUrl = "bad-url"
    case notHttps = "not-https"
    case credentials
    case port
    case campus
    case local
    case redirects
    case encoding
    case foreign
    case loginUnknown = "login-unknown"
    case logout
    case notInstalled = "not-installed"
    case micDenied = "mic-denied"
    case micBusy = "mic-busy"
    case speechDenied = "speech-denied"
    case speechOff = "speech-off"
    case speechUnsupported = "speech-unsupported"
}
