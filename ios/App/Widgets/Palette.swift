import SwiftUI

// Собран из src/design тестом src/platform/ios/palette.test.ts, руками не правится.

/// Одна из палитр приложения.
struct Palette {
    let background: Color
    let glow: Color
    let glowSoft: Color
    let glowEdge: Color
    let text: Color
    let text2: Color
    let text3: Color
    let accent: Color
    let accentSoft: Color
    let accentLine: Color
    let line: Color
    let track: Color

    /// Зелёная.
    static let green = Palette(
        background: Color(rgba: 0x030804FF),
        glow: Color(rgba: 0x00783580),
        glowSoft: Color(rgba: 0x005E2757),
        glowEdge: Color(rgba: 0x3EC16859),
        text: Color(rgba: 0xF4F8F5FF),
        text2: Color(rgba: 0xCAD4CBFF),
        text3: Color(rgba: 0xB1BFB3FF),
        accent: Color(rgba: 0x45DB75FF),
        accentSoft: Color(rgba: 0x37D16C2E),
        accentLine: Color(rgba: 0x37D16C6B),
        line: Color(rgba: 0xD7EBDA21),
        track: Color(rgba: 0xC9E7CE24)
    )

    /// Сине-голубая.
    static let cyan = Palette(
        background: Color(rgba: 0x03070AFF),
        glow: Color(rgba: 0x006C9380),
        glowSoft: Color(rgba: 0x00547457),
        glowEdge: Color(rgba: 0x36B2E859),
        text: Color(rgba: 0xF4F7F9FF),
        text2: Color(rgba: 0xC9D3D8FF),
        text3: Color(rgba: 0xB0BDC4FF),
        accent: Color(rgba: 0x54C9FFFF),
        accentSoft: Color(rgba: 0x0EB3EF2E),
        accentLine: Color(rgba: 0x0EB3EF6B),
        line: Color(rgba: 0xD6E8F221),
        track: Color(rgba: 0xC7E3F224)
    )

    /// Красная.
    static let red = Palette(
        background: Color(rgba: 0x0D0404FF),
        glow: Color(rgba: 0xB7162380),
        glowSoft: Color(rgba: 0x90131B57),
        glowEdge: Color(rgba: 0xE7414259),
        text: Color(rgba: 0xFBF5F4FF),
        text2: Color(rgba: 0xDECCCAFF),
        text3: Color(rgba: 0xCCB4B2FF),
        accent: Color(rgba: 0xFF9B93FF),
        accentSoft: Color(rgba: 0xF02F382E),
        accentLine: Color(rgba: 0xF02F386B),
        line: Color(rgba: 0xFCDCD921),
        track: Color(rgba: 0xFFD1CD24)
    )

    /// Оранжевая.
    static let orange = Palette(
        background: Color(rgba: 0x0B0503FF),
        glow: Color(rgba: 0x9A490080),
        glowSoft: Color(rgba: 0x7A380057),
        glowEdge: Color(rgba: 0xF2833359),
        text: Color(rgba: 0xFAF6F3FF),
        text2: Color(rgba: 0xDACEC8FF),
        text3: Color(rgba: 0xC6B7AEFF),
        accent: Color(rgba: 0xFFA063FF),
        accentSoft: Color(rgba: 0xF97D142E),
        accentLine: Color(rgba: 0xF97D146B),
        line: Color(rgba: 0xF5E0D421),
        track: Color(rgba: 0xF7D6C324)
    )

    /// Фиолетовая.
    static let violet = Palette(
        background: Color(rgba: 0x07050DFF),
        glow: Color(rgba: 0x6C45BD80),
        glowSoft: Color(rgba: 0x54369457),
        glowEdge: Color(rgba: 0x9872F559),
        text: Color(rgba: 0xF7F6FBFF),
        text2: Color(rgba: 0xD1CFDDFF),
        text3: Color(rgba: 0xBBB8CAFF),
        accent: Color(rgba: 0xBFACFFFF),
        accentSoft: Color(rgba: 0x9A6DFF2E),
        accentLine: Color(rgba: 0x9A6DFF6B),
        line: Color(rgba: 0xE5E1F921),
        track: Color(rgba: 0xDFD8FE24)
    )

    /// Розовая.
    static let pink = Palette(
        background: Color(rgba: 0x0C0407FF),
        glow: Color(rgba: 0xA42C7180),
        glowSoft: Color(rgba: 0x81225857),
        glowEdge: Color(rgba: 0xED68AE59),
        text: Color(rgba: 0xFAF5F7FF),
        text2: Color(rgba: 0xDBCCD2FF),
        text3: Color(rgba: 0xC7B5BDFF),
        accent: Color(rgba: 0xFF92C8FF),
        accentSoft: Color(rgba: 0xF45FB02E),
        accentLine: Color(rgba: 0xF45FB06B),
        line: Color(rgba: 0xF6DCE721),
        track: Color(rgba: 0xF9D1E324)
    )

    /// Жёлтая.
    static let yellow = Palette(
        background: Color(rgba: 0x080602FF),
        glow: Color(rgba: 0x78600080),
        glowSoft: Color(rgba: 0x5E4B0057),
        glowEdge: Color(rgba: 0xC6A00059),
        text: Color(rgba: 0xF8F7F3FF),
        text2: Color(rgba: 0xD4D1C6FF),
        text3: Color(rgba: 0xBFBAACFF),
        accent: Color(rgba: 0xF2C50EFF),
        accentSoft: Color(rgba: 0xF2C50E2E),
        accentLine: Color(rgba: 0xF2C50E6B),
        line: Color(rgba: 0xEBE4D121),
        track: Color(rgba: 0xE8DEBF24)
    )

    /// Графит.
    static let graphite = Palette(
        background: Color(rgba: 0x060607FF),
        glow: Color(rgba: 0x60636980),
        glowSoft: Color(rgba: 0x4A4D5257),
        glowEdge: Color(rgba: 0xA1A5AC59),
        text: Color(rgba: 0xF6F7F7FF),
        text2: Color(rgba: 0xD0D1D2FF),
        text3: Color(rgba: 0xBABABBFF),
        accent: Color(rgba: 0xB6BBC2FF),
        accentSoft: Color(rgba: 0xB3B8BF2E),
        accentLine: Color(rgba: 0xB3B8BF6B),
        line: Color(rgba: 0xE4E4E621),
        track: Color(rgba: 0xDDDEE024)
    )

    /// Цвета пометок по именам из приложения.
    static let swatches: [String: Color] = [
        "red": Color(rgba: 0xFF8F8DFF),
        "orange": Color(rgba: 0xFEA660FF),
        "yellow": Color(rgba: 0xF4D660FF),
        "green": Color(rgba: 0x6DE18BFF),
        "cyan": Color(rgba: 0x59DEE5FF),
        "blue": Color(rgba: 0x86C0FCFF),
        "violet": Color(rgba: 0xC4A9FEFF),
        "pink": Color(rgba: 0xFC9AC9FF),
        "gray": Color(rgba: 0xB9BEC6FF),
    ]
}
