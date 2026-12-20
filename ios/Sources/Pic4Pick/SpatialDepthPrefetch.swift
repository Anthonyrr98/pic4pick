import Foundation

/// An explicit request may join a depth fetch, but must never wait for the idle delay.
@MainActor
final class SpatialDepthPrefetch {
    private var timer: Task<Void, Never>?
    private var started: (id: String, task: Task<SpatialDepth?, Error>)?

    func schedule(for id: String, after delay: Duration = .milliseconds(800),
                  load: @escaping @Sendable () async throws -> SpatialDepth?) {
        cancel()
        timer = Task { [weak self] in
            do { try await Task.sleep(for: delay) } catch { return }
            guard let self, !Task.isCancelled else { return }
            timer = nil
            started = (id, Task {
                try Task.checkCancellation()
                return try await load()
            })
        }
    }

    func prepared(for id: String) -> Task<SpatialDepth?, Error>? {
        guard let started, started.id == id else {
            cancel()
            return nil
        }
        return started.task
    }

    func cancel() {
        timer?.cancel()
        timer = nil
        started?.task.cancel()
        started = nil
    }
}
