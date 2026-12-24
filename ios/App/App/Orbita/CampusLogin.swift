import UIKit
import WebKit

enum LoginAnswer {
    case success
    case failure(Problem, site: String?)
}

/// Окно, в котором владелец входит сам. Мост Capacitor сюда не подключён: страница кампуса не видит приложения,
/// а приложение не видит пароля. Уйти с сайта кампуса окно не может. Образец поведения: electron/ipc/campusLogin.ts.
@MainActor
final class CampusLogin {
    private let session: CampusSession
    private var controller: CampusLoginController?
    private var waiting: [CheckedContinuation<LoginAnswer, Never>] = []

    init(session: CampusSession) {
        self.session = session
    }

    /// Повторный вызов ждёт уже открытое окно.
    func open(from presenter: UIViewController) async -> LoginAnswer {
        await withCheckedContinuation { continuation in
            waiting.append(continuation)
            guard self.controller == nil else { return }
            let page = CampusLoginController(session: session) { [weak self] answer in self?.finish(answer) }
            self.controller = page
            let navigation = UINavigationController(rootViewController: page)
            navigation.modalPresentationStyle = .fullScreen
            var top = presenter
            while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
            top.present(navigation, animated: true)
        }
    }

    func close() {
        controller?.finish(.failure(.cancelled, site: nil))
    }

    private func finish(_ answer: LoginAnswer) {
        let answered = waiting
        waiting = []
        controller?.navigationController?.dismiss(animated: true)
        controller = nil
        answered.forEach { $0.resume(returning: answer) }
    }
}

@MainActor
private final class CampusLoginController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    /// Паузы перед повторной проверкой, если сайт на неё не ответил. Дальше ждём нового перехода или закрытия окна.
    private static let retryPauses: [UInt64] = [2, 5, 10]

    private let session: CampusSession
    private let onFinish: @MainActor (LoginAnswer) -> Void
    private let webView: WKWebView
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var addressObservation: NSKeyValueObservation?
    private var retry: Task<Void, Never>?
    private var isOpened = false
    private var isDone = false
    private var isChecking = false
    /// Страница, на которой сейчас владелец, могла открыться уже после входа.
    private var isPast = false
    /// Хоть одна страница показана: запрещённый переход оставляет владельца на ней.
    private var isShown = false
    /// Номер последнего перехода: повторы для прежней страницы прекращаются.
    private var visit = 0
    private var lastURL: URL?

    init(session: CampusSession, onFinish: @escaping @MainActor (LoginAnswer) -> Void) {
        self.session = session
        self.onFinish = onFinish
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = session.store
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("Окно создаётся только из кода")
    }

    override func loadView() {
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Адрес виден всегда: владелец вводит здесь пароль.
        navigationItem.title = "Вход в кампус"
        navigationItem.prompt = CampusRules.host
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: "Закрыть", primaryAction: UIAction { [weak self] _ in self?.closeByOwner() }
        )
        navigationItem.rightBarButtonItem = UIBarButtonItem(customView: spinner)

        webView.customUserAgent = CampusSession.userAgent
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsLinkPreview = false
        webView.allowsBackForwardNavigationGestures = true
        // Next.js меняет адрес без загрузки страницы.
        addressObservation = webView.observe(\.url) { [weak self] _, _ in
            DispatchQueue.main.async { self?.addressChanged() }
        }
        spinner.startAnimating()
    }

    /// Загрузка начинается, когда окно уже на экране: без сети оно закроется сразу, а закрыть окно посреди
    /// появления iOS не даёт.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !isOpened, let url = URL(string: CampusRules.origin + CampusRules.loginPath) else { return }
        isOpened = true
        webView.load(URLRequest(url: url))
    }

    func finish(_ answer: LoginAnswer) {
        guard !isDone else { return }
        isDone = true
        retry?.cancel()
        addressObservation = nil
        webView.stopLoading()
        onFinish(answer)
    }

    // MARK: - Вошёл ли владелец

    private func addressChanged() {
        // Пока страница загружается, `url` это адрес, куда ещё только идём. После запрета он возвращается к прежнему.
        guard isShown, !webView.isLoading, let url = webView.url, url != lastURL, CampusRules.isCampus(url) else { return }
        arrived()
    }

    private func arrived() {
        guard !isDone, let url = webView.url else { return }
        visit += 1
        lastURL = url
        retry?.cancel()
        isShown = true
        navigationItem.prompt = CampusRules.host
        isPast = CampusRules.isPastSignIn(url)
        if isPast { check(visit: visit, attempt: 0) }
    }

    /// Адрес ничего не доказывает: открытые страницы есть и без входа. Спрашиваем сайт с этой сессией.
    private func check(visit own: Int, attempt: Int) {
        // Страница может сменить адрес много раз подряд: сайту уходит по одному запросу, затем один для последнего перехода.
        guard !isChecking, !isDone else { return }
        isChecking = true
        retry = Task { [weak self] in
            guard let self else { return }
            // Проверка живёт в своей задаче: новый переход отменяет только ожидание повтора.
            let state = await session.signInState()
            isChecking = false
            if isDone { return }
            if state == .yes { return finish(.success) }
            if own != visit {
                if isPast { check(visit: visit, attempt: 0) }
                return
            }
            guard state == .unknown, attempt < Self.retryPauses.count else { return }
            do {
                try await Task.sleep(nanoseconds: Self.retryPauses[attempt] * 1_000_000_000)
            } catch {
                return
            }
            check(visit: own, attempt: attempt + 1)
        }
    }

    /// Владелец мог войти и закрыть окно раньше, чем сайт ответил на проверку.
    private func closeByOwner() {
        guard isPast else { return finish(.failure(.cancelled, site: nil)) }
        navigationItem.leftBarButtonItem?.isEnabled = false
        spinner.startAnimating()
        Task { [weak self] in
            guard let self else { return }
            switch await session.signInState() {
            case .yes: finish(.success)
            case .no: finish(.failure(.cancelled, site: nil))
            case .unknown: finish(.failure(.loginUnknown, site: nil))
            }
        }
    }

    // MARK: - Куда окно может перейти

    /// Имена методов для Objective-C заданы явно: если подпись в новой версии iOS изменится, проверка адреса
    /// не должна молча перестать вызываться.
    @objc(webView:decidePolicyForNavigationAction:decisionHandler:)
    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        // Новое окно: WebKit спросит createWebView, там решение то же.
        guard let frame = action.targetFrame else {
            decisionHandler(CampusRules.isCampus(url) ? .allow : .cancel)
            if !CampusRules.isCampus(url) { refuse(url) }
            return
        }
        if frame.isMainFrame {
            if CampusRules.isCampus(url) && !action.shouldPerformDownload { return decisionHandler(.allow) }
            decisionHandler(.cancel)
            if !CampusRules.isCampus(url) { refuse(url) }
        } else {
            decisionHandler(["https", "about"].contains(url.scheme?.lowercased() ?? "") ? .allow : .cancel)
        }
    }

    @objc(webView:decidePolicyForNavigationResponse:decisionHandler:)
    func webView(
        _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        // Файлы окно не скачивает.
        decisionHandler(response.canShowMIMEType ? .allow : .cancel)
    }

    @objc(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:)
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url, CampusRules.isCampus(url) { webView.load(URLRequest(url: url)) }
        return nil
    }

    /// Сайту входа ни камера, ни микрофон не нужны.
    @objc(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:)
    func webView(
        _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(.deny)
    }

    /// Имя сайта без остального адреса: в нём бывают ключи и почта.
    private func refuse(_ url: URL) {
        guard !isDone else { return }
        let name = url.host() ?? "другую программу"
        if isShown {
            navigationItem.prompt = "Переход на \(name) запрещён"
        } else {
            let port = url.port.map { ":\($0)" } ?? ""
            finish(.failure(.foreign, site: url.host().map { "\(url.scheme ?? "https")://\($0)\(port)" }))
        }
    }

    // MARK: - Загрузка

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        spinner.startAnimating()
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        arrived()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        spinner.stopAnimating()
        // Адрес мог смениться без загрузки, пока страница ещё загружалась.
        addressChanged()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        spinner.stopAnimating()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        spinner.stopAnimating()
        // Прерванная загрузка: владелец, сайт или наш запрет остановили переход. Это не сбой.
        guard let code = (error as? URLError)?.code, code != .cancelled else { return }
        let problem = Problem(loading: error)
        finish(.failure(problem == .failed && !HttpClient.isOnline ? .offline : problem, site: nil))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        finish(.failure(.failed, site: nil))
    }
}
