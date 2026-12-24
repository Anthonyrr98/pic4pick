import Foundation

enum AppSection: Int, CaseIterable, Identifiable, Sendable {
    case gallery = 0
    case explore = 1

    var id: Int { rawValue }
    var title: String { self == .gallery ? "图库" : "发现" }
    var symbol: String { self == .gallery ? "rectangle.split.2x1.fill" : "map.fill" }
}

struct GallerySwipeLayout {
    let origin: Int
    let destination: Int
    let startPosition: Double
    let startTranslation: Double

    private var lower: Double { min(startPosition, Double(origin), Double(destination)) }
    private var upper: Double { max(startPosition, Double(origin), Double(destination)) }
    var pages: ClosedRange<Int> { Int(lower.rounded(.down))...Int(upper.rounded(.up)) }

    func position(translation: Double, signedWidth: Double) -> Double {
        min(upper, max(lower, startPosition - (translation - startTranslation) / signedWidth))
    }

    static func destination(from origin: Int, step: Int, count: Int) -> Int? {
        let target = origin + step
        return (0..<count).contains(target) ? target : nil
    }
}
