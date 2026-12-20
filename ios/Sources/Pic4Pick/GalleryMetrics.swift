import os

// Static event names only. Never log user queries, photo IDs, coordinates or URLs.
enum GalleryMetrics {
    private static let signposts = OSSignposter(subsystem: "com.rlzhao.pic4pick", category: "Gallery")

    static func event(_ name: StaticString) {
        signposts.emitEvent(name)
    }

    static func measure<T>(_ name: StaticString, _ work: () -> T) -> T {
        guard signposts.isEnabled else { return work() }
        let state = signposts.beginInterval(name, id: signposts.makeSignpostID())
        defer { signposts.endInterval(name, state) }
        return work()
    }

    @MainActor private static var reportedThumbnail = false
    @MainActor static func thumbnailReady() {
        guard !reportedThumbnail else { return }
        reportedThumbnail = true
        event("FirstThumbnailReady")
    }
}
