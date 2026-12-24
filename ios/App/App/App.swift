import SwiftUI
import UIKit
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                .ignoresSafeArea()
                .onOpenURL { url in
                    open(url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }

    /// Нажатие в виджете. Разделы открывает страница (src/platform/ios/links.ts), а «Запуск» сразу передаётся
    /// системе: ждать загрузки страницы незачем. Адрес программы берётся из списка, а не из ссылки.
    @MainActor private func open(_ url: URL) {
        guard let launch = WidgetLink.launch(url) else {
            SceneDelegateProxy.shared.handle(openURL: url)
            return
        }
        UIApplication.shared.open(launch.destination, options: [:]) { isOpened in
            // Приложения нет на телефоне: остаёмся в разделе «Запуск».
            if !isOpened { SceneDelegateProxy.shared.handle(openURL: WidgetLink.Section.launcher.url) }
        }
    }
}
