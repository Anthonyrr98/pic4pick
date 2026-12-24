import SwiftUI
import OSLog

struct WelcomeArtwork {
    let mountains = load("WelcomeMountains")
    let wordmark = load("brand-wordmark")

    private static func load(_ name: String) -> UIImage? {
        guard let url = Bundle.module.url(forResource: name, withExtension: "png"),
              let image = UIImage(contentsOfFile: url.path) else {
            Logger(subsystem: "com.rlzhao.pic4pick", category: "Welcome")
                .error("Could not load welcome artwork: \(name, privacy: .public)")
            return nil
        }
        return image
    }
}

struct WelcomeView: UIViewRepresentable {
    let onFinish: () -> Void
    @EnvironmentObject private var store: GalleryStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeUIView(context: Context) -> WelcomeSurface {
        let surface = WelcomeSurface()
        surface.isAccessibilityElement = true
        surface.accessibilityLabel = "见远方"
        surface.accessibilityIdentifier = "welcomeScreen"
        surface.isOpaque = false
        surface.backgroundColor = .clear
        surface.onFinish = onFinish
        return surface
    }

    func updateUIView(_ view: WelcomeSurface, context: Context) {
        view.reduceMotion = reduceMotion
        view.updateGallery(store)
    }

    static func dismantleUIView(_ view: WelcomeSurface, coordinator: ()) {
        view.stop()
    }
}

@MainActor
final class WelcomeSurface: UIView {
    var onFinish: (() -> Void)?
    var reduceMotion = false
    private let artwork = WelcomeArtwork()
    private let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    private let format = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
    private var renderedSize: CGSize = .zero
    private var particles: WelcomeParticles?
    private weak var gallery: GalleryStore?
    private var selection: Task<Void, Never>?
    private var deadline: Task<Void, Never>?
    private var backgroundPhoto: UIImage?
    private var posterReady = false
    private var hold: Task<Void, Never>?
    private var link: CADisplayLink?
    private var previousFrame: CFTimeInterval?
    private var elapsed: CFTimeInterval = 0

    override func layoutSubviews() {
        super.layoutSubviews()
        let size = bounds.size
        guard size.width > 0, size.height > 0, size != renderedSize else { return }
        renderedSize = size
        // Bound the bitmap cost on iPad. The still and animation share one pixel grid.
        let scale = min(2, sqrt(1_400_000 / (size.width * size.height)))
        let step = WelcomeParticles.cell
        let width = max(1, Int((size.width * scale / CGFloat(step)).rounded())) * step
        let height = max(1, Int((size.height * scale / CGFloat(step)).rounded())) * step
        var poster = Data(count: width * height * 4)
        let drawn = poster.withUnsafeMutableBytes { bytes -> Bool in
            guard let context = CGContext(data: bytes.baseAddress, width: width, height: height,
                bitsPerComponent: 8, bytesPerRow: width * 4, space: colorSpace, bitmapInfo: format) else { return false }
            context.translateBy(x: 0, y: CGFloat(height))
            context.scaleBy(x: CGFloat(width) / size.width, y: -CGFloat(height) / size.height)
            UIGraphicsPushContext(context)
            defer { UIGraphicsPopContext() }
            drawPoster(in: size)
            return true
        }
        guard drawn else { Task { self.finish() }; return }
        particles = WelcomeParticles(width: width, height: height, poster: poster)
        displayFrame()
        startIfVisible()
    }

    private func drawPoster(in size: CGSize) {
        let landscape = size.width > size.height
        UIColor(red: 0.02, green: 0.22, blue: 0.38, alpha: 1).setFill()
        UIRectFill(bounds)
        if let image = backgroundPhoto ?? (posterReady ? artwork.mountains : nil) {
            let scale = max(size.width / image.size.width, size.height / image.size.height)
            let w = image.size.width * scale, h = image.size.height * scale
            image.draw(in: CGRect(x: (size.width - w) / 2, y: (size.height - h) / 2, width: w, height: h))
        }
        if landscape {
            UIColor.black.withAlphaComponent(0.35).setFill()
            UIRectFillUsingBlendMode(bounds, .normal)
        }
        let width = min(276, size.width * 311 / 375)
        let height = width * 520 / 1496
        let y = landscape ? (size.height - height) / 2 : max(72, size.height * 106 / 812)
        if !landscape, backgroundPhoto != nil, let context = UIGraphicsGetCurrentContext(),
           let shade = CGGradient(colorsSpace: colorSpace, colors: [
               UIColor.black.withAlphaComponent(0.44).cgColor,
               UIColor.black.withAlphaComponent(0.32).cgColor,
               UIColor.black.withAlphaComponent(0).cgColor
           ] as CFArray, locations: [0, 0.6, 1]) {
            context.drawLinearGradient(shade, start: .zero, end: CGPoint(x: 0, y: y + height * 2), options: [])
        }
        let rect = CGRect(x: (size.width - width) / 2, y: y, width: width, height: height)
        if let logo = artwork.wordmark {
            logo.withTintColor(.white, renderingMode: .alwaysOriginal).draw(in: rect)
        } else {
            let title = "见远方" as NSString
            let style: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 64), .foregroundColor: UIColor.white]
            title.draw(at: CGPoint(x: (size.width - title.size(withAttributes: style).width) / 2, y: y), withAttributes: style)
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stop() } else { startIfVisible() }
    }

    func updateGallery(_ store: GalleryStore) {
        gallery = store
        startIfVisible()
    }

    private func chooseBackground() {
        if deadline == nil {
            deadline = Task { [weak self] in
                try? await Task.sleep(for: .seconds(3))
                if !Task.isCancelled { self?.showPoster(nil) }
            }
        }
        guard selection == nil, let gallery, let config = gallery.config, !gallery.photos.isEmpty else { return }
        let sources = gallery.photos.compactMap { WelcomePhoto.source(for: $0, config: config) }
        let portrait = bounds.height > bounds.width
        selection = Task { [weak self] in
            let url = await WelcomePhoto.select(from: sources, portrait: portrait) { url in
                try? await ImageCache.shared.load(url, size: 240).size
            }
            guard !Task.isCancelled else { return }
            var photo: UIImage?
            if let url, let image = try? await ImageCache.shared.load(url, size: 2000),
               WelcomePhoto.matches(image.size, portrait: portrait) {
                photo = image
            }
            if !Task.isCancelled { self?.showPoster(photo) }
        }
    }

    private func showPoster(_ photo: UIImage?) {
        guard !posterReady else { return }
        deadline?.cancel()
        selection?.cancel()
        backgroundPhoto = photo
        posterReady = true
        renderedSize = .zero
        setNeedsLayout()
    }

    private func startIfVisible() {
        guard window != nil, particles != nil, hold == nil, link == nil, onFinish != nil else { return }
        guard posterReady else { chooseBackground(); return }
        hold = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled, let self else { return }
            let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
            link.preferredFramesPerSecond = 60
            self.link = link
            link.add(to: .main, forMode: .common)
        }
    }

    @objc private func tick(_ link: CADisplayLink) {
        // Count visible frames only. A slow launch or background pause cannot skip the effect.
        if let previousFrame { elapsed += min(1.0 / 30, max(0, link.timestamp - previousFrame)) }
        previousFrame = link.timestamp
        if elapsed >= WelcomeParticles.duration { finish() }
        else { displayFrame() }
    }

    private func displayFrame() {
        guard let particles else { return }
        let progress = Float(elapsed / WelcomeParticles.duration)
        let frame = particles.frame(progress: progress, reduceMotion: reduceMotion)
        guard let provider = CGDataProvider(data: frame as CFData),
              let image = CGImage(width: particles.width, height: particles.height, bitsPerComponent: 8,
                  bitsPerPixel: 32, bytesPerRow: particles.width * 4, space: colorSpace,
                  bitmapInfo: CGBitmapInfo(rawValue: format), provider: provider, decode: nil,
                  shouldInterpolate: true, intent: .defaultIntent) else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.contents = image
        CATransaction.commit()
    }

    func stop() {
        deadline?.cancel()
        deadline = nil
        selection?.cancel()
        selection = nil
        hold?.cancel()
        hold = nil
        link?.invalidate()
        link = nil
        previousFrame = nil
    }

    private func finish() {
        stop()
        onFinish?()
        onFinish = nil
    }
}
