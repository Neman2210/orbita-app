import Foundation
#if canImport(Glibc)
import Glibc
#endif

/// Адрес в сети и правила, куда можно подключаться. Списки те же, что в electron/http/address.ts.
struct IPAddress: Hashable, Sendable {
    /// 4 байта у IPv4, 16 у IPv6.
    let bytes: [UInt8]

    init?(bytes: [UInt8]) {
        guard bytes.count == 4 || bytes.count == 16 else { return nil }
        self.bytes = bytes
    }

    init?(_ text: String) {
        var v4 = in_addr()
        var v6 = in6_addr()
        if inet_pton(AF_INET, text, &v4) == 1 {
            bytes = withUnsafeBytes(of: v4) { Array($0) }
        } else if inet_pton(AF_INET6, text, &v6) == 1 {
            bytes = withUnsafeBytes(of: v6) { Array($0) }
        } else {
            return nil
        }
    }

    var isV4: Bool { bytes.count == 4 }

    /// Адрес в открытом интернете: не это устройство, не домашняя сеть, не служебный.
    var isPublic: Bool {
        if isV4 { return !isInside(Self.closedV4) }
        // В IPv6 публичны только адреса 2000::/3, и то не все: Teredo и 6to4 прячут внутри чужой IPv4.
        return isInside(Self.globalV6) && !isInside(Self.closedV6)
    }

    /// Годится ли как ответ DNS. Кроме публичных это два случая, где соединение ведёт посредник, а сайт всё
    /// равно доказывает имя сертификатом: подменный адрес VPN и IPv4 внутри адреса мобильной сети без IPv4.
    var isUsableAnswer: Bool {
        if isPublic || (isV4 && isInside(Self.substitutedV4)) { return true }
        guard !isV4, isInside(Self.translatedV6) else { return false }
        return IPAddress(bytes: Array(bytes.suffix(4)))?.isPublic ?? false
    }

    private typealias Network = (address: IPAddress, prefix: Int)

    private func isInside(_ networks: [Network]) -> Bool {
        networks.contains { network, prefix in
            guard network.bytes.count == bytes.count else { return false }
            return (0..<prefix).allSatisfy { bit in
                let mask = UInt8(0x80) >> UInt8(bit % 8)
                return bytes[bit / 8] & mask == network.bytes[bit / 8] & mask
            }
        }
    }

    private static func networks(_ list: [(String, Int)]) -> [Network] {
        list.map { text, prefix in
            guard let address = IPAddress(text) else { preconditionFailure("Неверная сеть \(text)") }
            return (address, prefix)
        }
    }

    /// Служебные и частные диапазоны IPv4 (реестр IANA special-purpose).
    private static let closedV4 = networks([
        ("0.0.0.0", 8),
        ("10.0.0.0", 8),
        ("100.64.0.0", 10),
        ("127.0.0.0", 8),
        ("169.254.0.0", 16),
        ("172.16.0.0", 12),
        ("192.0.0.0", 24),
        ("192.0.2.0", 24),
        ("192.88.99.0", 24),
        ("192.168.0.0", 16),
        ("198.18.0.0", 15),
        ("198.51.100.0", 24),
        ("203.0.113.0", 24),
        ("224.0.0.0", 4),
        ("240.0.0.0", 4),
    ])
    /// Сюда VPN-программы с «fake-IP» подменяют ответы DNS, чтобы забрать соединение себе.
    private static let substitutedV4 = networks([("198.18.0.0", 15)])
    private static let globalV6 = networks([("2000::", 3)])
    private static let closedV6 = networks([("2001::", 23), ("2001:db8::", 32), ("2002::", 16), ("3fff::", 20)])
    /// NAT64: в сети только с IPv6 телефон получает адреса сайтов IPv4 в таком виде.
    private static let translatedV6 = networks([("64:ff9b::", 96)])
}
