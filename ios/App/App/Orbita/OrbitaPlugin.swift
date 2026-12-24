import Capacitor
import UIKit
import WidgetKit

/// Возможности iPhone для страницы приложения. Договор: src/platform/ios/native.ts.
/// Ожидаемые неудачи возвращаются значением `{ ok: false, code }`, исключение значит неверный вызов.
@objc(OrbitaPlugin)
final class OrbitaPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "OrbitaPlugin"
    let jsName = "Orbita"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretsAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "secretDelete", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "campusLogin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "campusGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "campusLogout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "httpRequest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "httpCancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speechStart", returnType: CAPPluginReturnCallback),
        CAPPluginMethod(name: "speechStop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "widgetsPublish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "widgetsMarks", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "widgetsInstalled", returnType: CAPPluginReturnPromise),
    ]

    @MainActor private lazy var campus = CampusSession()
    @MainActor private lazy var login = CampusLogin(session: campus)
    @MainActor private lazy var speech = SpeechListener()
    @MainActor private var requests: [String: Task<Void, Never>] = [:]

    override func load() {
        _ = HttpClient.isOnline
    }

    private func fail(_ call: CAPPluginCall, _ problem: Problem, site: String? = nil) {
        var answer: [String: Any] = ["ok": false, "code": problem.rawValue]
        if let site { answer["site"] = site }
        call.resolve(answer)
    }

    // MARK: - Открыть приложение или сайт

    @objc func open(_ call: CAPPluginCall) {
        guard let url = URL(string: call.getString("url") ?? ""), let scheme = url.scheme?.lowercased(),
              ["https", "http", "tg"].contains(scheme), url.user() == nil, url.password() == nil
        else { return fail(call, .badUrl) }
        DispatchQueue.main.async {
            // Для своих схем список разрешённых проверок лежит в Info.plist, LSApplicationQueriesSchemes.
            if scheme == "tg", !UIApplication.shared.canOpenURL(url) { return self.fail(call, .notInstalled) }
            UIApplication.shared.open(url, options: [:]) { isOpened in
                if isOpened { call.resolve(["ok": true]) } else { self.fail(call, .failed) }
            }
        }
    }

    // MARK: - Ключи

    private func keyName(_ call: CAPPluginCall) -> String? {
        guard let key = call.getString("key"), (1...100).contains(key.utf16.count) else {
            call.reject("Неверное имя ключа")
            return nil
        }
        return key
    }

    @objc func secretsAvailable(_ call: CAPPluginCall) {
        call.resolve(["value": Keychain.isAvailable])
    }

    @objc func secretGet(_ call: CAPPluginCall) {
        guard let key = keyName(call) else { return }
        do {
            if let value = try Keychain.read(key) { call.resolve(["value": value]) } else { call.resolve(["value": NSNull()]) }
        } catch {
            call.reject("Связка ключей недоступна")
        }
    }

    @objc func secretSet(_ call: CAPPluginCall) {
        guard let key = keyName(call) else { return }
        guard let value = call.getString("value"), value.utf16.count <= 10_000 else { return call.reject("Неверное значение ключа") }
        do {
            try Keychain.write(key, value)
            call.resolve()
        } catch {
            call.reject("Не удалось сохранить ключ")
        }
    }

    @objc func secretDelete(_ call: CAPPluginCall) {
        guard let key = keyName(call) else { return }
        do {
            try Keychain.delete(key)
            call.resolve()
        } catch {
            call.reject("Не удалось удалить ключ")
        }
    }

    // MARK: - Кампус

    @objc func campusLogin(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let presenter = self.bridge?.viewController else { return self.fail(call, .failed) }
            switch await self.login.open(from: presenter) {
            case .success: call.resolve(["ok": true])
            case .failure(let problem, let site): self.fail(call, problem, site: site)
            }
        }
    }

    @objc func campusGet(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), CampusRules.isReadable(path) else {
            return call.reject("Этот адрес кампуса не читается")
        }
        Task { @MainActor in
            switch await self.campus.get(path) {
            case .failure(let problem): self.fail(call, problem)
            case .success(let answer):
                call.resolve([
                    "ok": true,
                    "status": answer.status,
                    "finalUrl": answer.finalURL.absoluteString,
                    "contentType": answer.contentType,
                    "body": String(decoding: answer.body, as: UTF8.self),
                ])
            }
        }
    }

    @objc func campusLogout(_ call: CAPPluginCall) {
        Task { @MainActor in
            self.login.close()
            if await self.campus.clear() { call.resolve(["ok": true]) } else { self.fail(call, .logout) }
        }
    }

    // MARK: - Открытые страницы

    @objc func httpRequest(_ call: CAPPluginCall) {
        let headers = call.getObject("headers") ?? [:]
        let texts = headers.compactMapValues { $0 as? String }
        guard let id = call.getString("id"), !id.isEmpty, texts.count == headers.count,
              let input = HttpInput(
                url: call.getString("url") ?? "",
                method: call.getString("method") ?? "",
                headers: texts,
                body: call.getString("body"),
                timeoutMs: call.getInt("timeoutMs") ?? 0
              )
        else { return call.reject("Неверный запрос") }
        Task { @MainActor in
            guard self.requests[id] == nil else { return call.reject("Запрос с таким id уже идёт") }
            self.requests[id] = Task {
                let result = await HttpClient.request(input)
                self.requests[id] = nil
                switch result {
                case .failure(let problem): self.fail(call, problem)
                case .success(let answer):
                    call.resolve([
                        "ok": true,
                        "status": answer.status,
                        "finalUrl": answer.finalURL.absoluteString,
                        "contentType": answer.contentType,
                        "body": answer.body.base64EncodedString(),
                    ])
                }
            }
        }
    }

    @objc func httpCancel(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        Task { @MainActor in
            self.requests[id]?.cancel()
            call.resolve()
        }
    }

    // MARK: - Голос

    /// Ответов много, поэтому вызов живёт до итога. Очередь главного потока сохраняет порядок «начать» и «закончить».
    @objc func speechStart(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.isEmpty else { return call.reject("Неверный запрос") }
        call.keepAlive = true
        DispatchQueue.main.async {
            self.speech.start(id: id) { event in
                let answer: [String: Any]
                switch event {
                case .text(let text): return call.resolve(["type": "text", "text": text])
                case .end(let text): answer = ["type": "end", "text": text]
                case .fail(let problem): answer = ["type": "fail", "code": problem.rawValue]
                }
                call.keepAlive = false
                call.resolve(answer)
                self.bridge?.releaseCall(call)
            }
        }
    }

    @objc func speechStop(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            self.speech.stop(id: id)
            call.resolve()
        }
    }

    // MARK: - Виджеты

    /// Снимок собирает страница, здесь он кладётся туда, где его видит расширение.
    @objc func widgetsPublish(_ call: CAPPluginCall) {
        guard let snapshot = call.getString("snapshot"), snapshot.utf8.count <= SnapshotStore.maxBytes else {
            return call.reject("Неверный снимок для виджетов")
        }
        guard let settled = call.getArray("settled", String.self) else { return call.reject("Неверный список отметок") }
        guard SnapshotStore.write(Data(snapshot.utf8)) else { return fail(call, .failed) }
        // Отметки уходят только после снимка, который их учитывает: иначе галочка на миг отскочила бы.
        let isClean = MarkStore.remove(settled)
        WidgetCenter.shared.reloadAllTimelines()
        if isClean { call.resolve(["ok": true]) } else { fail(call, .failed) }
    }

    /// Галочки, нажатые в виджетах. Здесь они не разбираются: проверяет и применяет их страница.
    @objc func widgetsMarks(_ call: CAPPluginCall) {
        guard let marks = MarkStore.read() else { return fail(call, .failed) }
        call.resolve(["ok": true, "marks": marks])
    }

    /// Какие виджеты стоят на телефоне: лишнего в снимок страница не кладёт.
    @objc func widgetsInstalled(_ call: CAPPluginCall) {
        WidgetCenter.shared.getCurrentConfigurations { result in
            switch result {
            case .success(let widgets): call.resolve(["ok": true, "kinds": widgets.map { $0.kind }])
            case .failure: self.fail(call, .failed)
            }
        }
    }
}
