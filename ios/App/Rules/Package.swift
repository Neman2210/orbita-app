// swift-tools-version: 5.9
import PackageDescription

// Правила без iOS: адреса, запреты, разбор HTTP, снимок и лента виджетов. Пакет нужен только для `swift test` на Linux,
// приложение собирает эти же файлы напрямую (см. App.xcodeproj).
let package = Package(
    name: "Rules",
    platforms: [.iOS(.v17), .macOS(.v14)],
    targets: [
        .target(name: "Rules"),
        .testTarget(name: "RulesTests", dependencies: ["Rules"], resources: [.copy("cases.json"), .copy("widgets.json")]),
    ]
)
