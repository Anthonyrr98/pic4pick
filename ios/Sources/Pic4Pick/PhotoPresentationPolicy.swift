import Foundation

enum PhotoPresentationPolicy {
    static let cardAspectRatio = 3.0 / 4.0

    static func cropsImage(card: Bool, film: Bool, detail: Bool) -> Bool {
        card && !film && !detail
    }
}

/// Keep the presentation's order while allowing the gallery to replace photos by ID.
struct PhotoPageOrder {
    let ids: [String]
    private let indices: [String: Int]

    init(ids: [String]) {
        self.ids = ids
        indices = Dictionary(ids.enumerated().lazy.map { ($0.element, $0.offset) },
            uniquingKeysWith: { first, _ in first })
    }

    func index(of id: String) -> Int? { indices[id] }

    func neighbor(of id: String, offset: Int) -> String? {
        guard offset != 0, let index = indices[id], ids.indices.contains(index + offset) else { return nil }
        return ids[index + offset]
    }
}
