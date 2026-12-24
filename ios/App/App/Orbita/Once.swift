import Foundation

/// Ответ, который приходит один раз и не позже отмены. Чужой код с обратным вызовом (DNS, соединение, WebKit)
/// отменить нельзя, но и ждать его после отмены незачем.
final class Once<Value>: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<Value, Error>?
    private var result: Result<Value, Error>?

    func finish(_ value: Result<Value, Error>) {
        lock.lock()
        guard result == nil else { return lock.unlock() }
        result = value
        let waiting = continuation
        continuation = nil
        lock.unlock()
        waiting?.resume(with: value)
    }

    fileprivate func wait(_ waiting: CheckedContinuation<Value, Error>) {
        lock.lock()
        let ready = result
        if ready == nil { continuation = waiting }
        lock.unlock()
        if let ready { waiting.resume(with: ready) }
    }

    /// `start` получает ячейку для ответа. Вызывается не в главном потоке: WebKit звать через DispatchQueue.main.
    static func value(_ start: (Once<Value>) -> Void) async throws -> Value {
        let once = Once<Value>()
        start(once)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { once.wait($0) }
        } onCancel: {
            once.finish(.failure(CancellationError()))
        }
    }
}

/// Общий срок на всю работу. Отмена снаружи даёт `cancelled`, истёкшее время `timeout`.
func withDeadline<Value: Sendable>(
    milliseconds: Int,
    _ work: @escaping @Sendable () async throws -> Value
) async -> Result<Value, Problem> {
    await withTaskGroup(of: Result<Value, Problem>.self) { group in
        group.addTask {
            do {
                return .success(try await work())
            } catch let problem as Problem {
                return .failure(problem)
            } catch is CancellationError {
                return .failure(.cancelled)
            } catch {
                return .failure(.failed)
            }
        }
        group.addTask {
            do {
                try await Task.sleep(nanoseconds: UInt64(milliseconds) * 1_000_000)
                return .failure(.timeout)
            } catch {
                return .failure(.cancelled)
            }
        }
        let first = await group.next() ?? .failure(.failed)
        group.cancelAll()
        return first
    }
}
