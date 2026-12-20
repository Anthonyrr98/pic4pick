import SwiftUI
import Metal
import OSLog

@MainActor
struct SpatialContent {
    let photoID: String
    let image: UIImage
    let framedImage: UIImage
    let depth: SpatialDepth
    let photoRect: CGRect
    var size: CGSize { framedImage.size }
}

@MainActor
final class SpatialSceneModel: ObservableObject {
    @Published private(set) var content: SpatialContent?
    @Published private(set) var loading = false
    @Published private(set) var message = ""
    @Published var tiltEnabled = true
    @Published private(set) var calibration = 0
    private var generation = 0
    private let depthPrefetch = SpatialDepthPrefetch()
    private var loadTask: Task<Void, Never>?
    private static let logger = Logger(subsystem: "com.rlzhao.pic4pick", category: "Spatial")

    private static var canPrefetch: Bool {
        let power = ProcessInfo.processInfo
        return !power.isLowPowerModeEnabled && power.thermalState != .serious && power.thermalState != .critical
    }

    func updatePrefetchPolicy() {
        if !loading && !Self.canPrefetch { depthPrefetch.cancel() }
    }

    func select(_ photoID: String?, client: SpatialDepthClient?, prefetch: Bool) {
        stop()
        guard prefetch, let photoID, let client, Self.canPrefetch else { return }
        depthPrefetch.schedule(for: photoID) {
            guard await Self.canPrefetch else { return nil }
            return try await client.depth(photoID: photoID, poll: false)
        }
    }

    func stop() {
        if content != nil || loading { GalleryMetrics.event("SpatialStop") }
        generation += 1
        depthPrefetch.cancel()
        loadTask?.cancel(); loadTask = nil
        content = nil; loading = false; message = ""
    }

    func recenter() { calibration += 1 }

    func toggle(photo: Photo, config: ClientConfig?, client: SpatialDepthClient?) {
        if content != nil || loading { stop(); return }
        guard let config, let client else { message = "空间场景需要连接云端图库。"; return }
        guard MTLCreateSystemDefaultDevice() != nil else { message = "当前设备暂不支持空间场景。"; return }
        generation += 1
        GalleryMetrics.event("SpatialStart")
        let token = generation
        let prepared = depthPrefetch.prepared(for: photo.id)
        loading = true; message = "正在读取空间照片…"
        loadTask = Task { [weak self] in
            guard let self else { return }
            do {
                // Image and depth requests overlap; the prefetch is shared with the user action.
                async let image = Self.loadImage(photo: photo, config: config)
                let depth: SpatialDepth
                if let prepared, let cached = try? await prepared.value { depth = cached }
                else {
                    try Task.checkCancellation()
                    guard let loaded = try await client.depth(photoID: photo.id, poll: true, onPending: { [weak self] in
                        await self?.pending(token: token)
                    }) else { throw SpatialFailure.message("空间数据尚未准备好。") }
                    depth = loaded
                }
                let loadedImage = try await image
                try Task.checkCancellation()
                guard self.generation == token else { return }
                // Inverse depth must line up with the EXIF-corrected photograph.
                let ratio = Double(loadedImage.size.width / loadedImage.size.height)
                guard abs(ratio / (Double(depth.width) / Double(depth.height)) - 1) < 0.025 else {
                    throw SpatialFailure.message("景深与照片方向不匹配，请稍后重试。")
                }
                let framed = await ImageCache.shared.withFrame(loadedImage, photo: photo, key: "spatial-" + photo.imageURL)
                try Task.checkCancellation()
                let insets = SpatialMath.frameInsets(width: loadedImage.size.width, height: loadedImage.size.height,
                    film: photo.isFilm, stock: photo.frameStock)
                self.content = SpatialContent(photoID: photo.id, image: loadedImage, framedImage: framed, depth: depth,
                    photoRect: CGRect(x: insets.left, y: insets.top, width: loadedImage.size.width, height: loadedImage.size.height))
                self.message = ""; self.loading = false; self.depthPrefetch.cancel()
                Self.logger.info("Spatial assets ready")
            } catch {
                guard !Task.isCancelled, self.generation == token else { return }
                self.content = nil; self.loading = false; self.message = error.localizedDescription
                self.depthPrefetch.cancel()
                Self.logger.error("Spatial load failed (URLs omitted)")
            }
        }
    }

    private func pending(token: Int) {
        if generation == token { message = "空间照片正在后台准备…" }
    }

    func rendererFailed(_ message: String, photoID: String) {
        guard content?.photoID == photoID else { return }
        stop()
        self.message = message
        Self.logger.error("Spatial renderer failed (URLs omitted)")
    }

    private static func loadImage(photo: Photo, config: ClientConfig) async throws -> UIImage {
        // Use the same preview/original pixels as the website, without film artwork.
        for candidate in GalleryCatalogEngine.media(photo, detail: true).candidates where !candidate.isEmpty {
            try Task.checkCancellation()
            guard let url = config.mediaURL(candidate) else { continue }
            do { return try await ImageCache.shared.load(url, size: 2048) }
            catch { try Task.checkCancellation() }
        }
        throw SpatialFailure.message("照片读取失败，请检查网络后重试。")
    }
}
