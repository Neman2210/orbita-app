import SwiftUI
import Capacitor

struct CapacitorView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> CAPBridgeViewController {
        OrbitaViewController()
    }

    func updateUIViewController(_ controller: CAPBridgeViewController, context: Context) {}
}

/// Страница приложения. Свой плагин лежит в самом приложении, поэтому подключается здесь, а не через npm.
final class OrbitaViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(OrbitaPlugin())
    }
}
