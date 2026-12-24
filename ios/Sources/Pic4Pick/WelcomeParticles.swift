import Foundation

// A deterministic RGBA renderer shared by the app and the offline animation checks.
// The source is opaque, output is premultiplied RGBA with the gallery underneath.
struct WelcomeParticles {
    static let duration = 1.5
    static let cell = 6
    let width: Int
    let height: Int
    private let poster: Data
    private let grains: [Grain]

    private struct Grain {
        let x, y: Int
        let release, lifetime, dx, dy, bend, radius: Float
        let color: UInt32
    }

    init(width: Int, height: Int, poster: Data) {
        let cell = Self.cell
        precondition(width > 0 && height > 0 && width % cell == 0 && height % cell == 0)
        precondition(poster.count == width * height * 4)
        self.width = width
        self.height = height
        self.poster = poster
        var seed: UInt32 = 0x71932
        func random() -> Float {
            seed = seed &* 1664525 &+ 1013904223
            return Float(seed >> 8) / 16777216
        }
        let reach = Float(min(width, height))
        var grains = [Grain]()
        grains.reserveCapacity(width * height / (cell * cell))
        poster.withUnsafeBytes { source in
            for y in stride(from: 0, to: height, by: cell) {
                for x in stride(from: 0, to: width, by: cell) {
                    let u = Float(x + cell / 2) / Float(width)
                    let v = Float(y + cell / 2) / Float(height)
                    let phase = u * 9 + v * 13
                    let front = 0.65 * v + 0.35 * (1 - u)
                    let ripple = 0.38 * sin(phase) + 0.16 * sin(2.3 * phase + 5 * u)
                    let wave = front + ripple * front * (1 - front)
                    let index = (y + cell / 2) * width + x + cell / 2
                    grains.append(Grain(x: x, y: y,
                        release: 0.45 * wave + 0.12 * random(),
                        lifetime: 0.32 + 0.11 * random(),
                        dx: reach * (0.03 + 0.28 * random()),
                        dy: -reach * (0.07 + 0.36 * random()),
                        bend: reach * (0.05 * sin(phase) + 0.07 * (random() - 0.5)),
                        radius: 1.6 + 2.4 * random(),
                        color: source.loadUnaligned(fromByteOffset: index * 4, as: UInt32.self)))
                }
            }
        }
        self.grains = grains
    }

    func frame(progress: Float, reduceMotion: Bool) -> Data {
        if progress <= 0 { return poster }
        if progress >= 1 { return Data(count: poster.count) }
        var frame = poster
        frame.withUnsafeMutableBytes { raw in
            let pixels = raw.bindMemory(to: UInt32.self)
            // Cut the holes before drawing any grains so they can cross other cells.
            for grain in grains where progress > grain.release {
                let start = grain.y * width + grain.x
                for row in 0..<Self.cell {
                    let first = start + row * width
                    for i in first..<(first + Self.cell) { pixels[i] = 0 }
                }
            }
            for grain in grains {
                let t = (progress - grain.release) / grain.lifetime
                guard t > 0, t < 1 else { continue }
                let drift = reduceMotion ? 0 : t * (0.6 + t * (1.4 - t))
                let curl = 4 * drift * (1 - drift) * grain.bend
                let cx = Float(grain.x + Self.cell / 2) + drift * grain.dx + curl
                let cy = Float(grain.y + Self.cell / 2) + drift * grain.dy + 0.35 * curl
                let radius = grain.radius * (1 - 0.75 * t * t)
                let opacity = 1 - t * t * t
                disc(x: cx, y: cy, radius: radius, opacity: opacity, color: grain.color, pixels: pixels)
            }
        }
        return frame
    }

    private func disc(x: Float, y: Float, radius: Float, opacity: Float, color: UInt32,
                      pixels: UnsafeMutableBufferPointer<UInt32>) {
        let left = max(0, Int(x - radius - 1)), right = min(width, Int(x + radius + 1))
        let top = max(0, Int(y - radius - 1)), bottom = min(height, Int(y + radius + 1))
        guard left < right, top < bottom else { return }
        let outer = (radius + 0.5) * (radius + 0.5)
        let feather = 0.5 / radius
        for row in top..<bottom {
            let dy = Float(row) + 0.5 - y
            let remaining = outer - dy * dy
            for col in left..<right {
                let dx = Float(col) + 0.5 - x
                let coverage = (remaining - dx * dx) * feather
                guard coverage > 0 else { continue }
                let alpha = UInt32(min(1, coverage) * opacity * 256)
                let i = row * width + col
                // Blend two channels together with space between them for the carry.
                let dst = pixels[i]
                let mask: UInt32 = 0x00ff00ff
                let rb = (color & mask) * alpha + (dst & mask) * (256 - alpha)
                let ga = ((color >> 8) & mask) * alpha + ((dst >> 8) & mask) * (256 - alpha)
                pixels[i] = ((rb >> 8) & mask) | (ga & 0xff00ff00)
            }
        }
    }
}
