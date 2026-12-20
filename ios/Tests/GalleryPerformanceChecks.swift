import Foundation

// Run with swiftc -O. This isolates model work from network, UI, JS and image decoding.
@main
struct GalleryPerformanceChecks {
    static func main() throws {
        for count in [200, 2_000] {
            let rows = (0..<count).map { i in
                ["id": String(i), "title": "山海 \(i)", "image_url": "https://example.invalid/\(i).jpg",
                 "status": "approved", "hidden": false, "location": i % 2 == 0 ? "北京" : "杭州",
                 "camera": i % 4 == 0 ? "Nikon FM2" : "Sony", "film_stock": i % 4 == 0 ? "Fuji C200" : ""] as [String: Any]
            }
            let data = try JSONSerialization.data(withJSONObject: rows)
            let places = (0..<count).map { i in
                ExplorePlace(id: String(i), title: i % 2 == 0 ? "北京" : "杭州", subtitle: "中国 地点 \(i)",
                             latitude: nil, longitude: nil, photoIDs: [String(i)])
            }
            let photos = try JSONDecoder().decode([Photo].self, from: data)
            let index = ExploreDiscoveryIndex(places: places, photos: photos)
            func measure(_ name: String, expected: Int, _ body: () throws -> Int) rethrows {
                var samples: [Double] = []
                for trial in 0...5 {
                    let start = DispatchTime.now().uptimeNanoseconds
                    let result = try body()
                    let elapsed = DispatchTime.now().uptimeNanoseconds - start
                    precondition(result == expected, "Unexpected result for \(name)")
                    if trial > 0 { samples.append(Double(elapsed) / 1_000_000) }
                }
                samples.sort()
                print("\(count) \(name) ms median / worst", String(format: "%.2f / %.2f", samples[2], samples[4]))
            }
            try measure("decode", expected: count) { try JSONDecoder().decode([Photo].self, from: data).count }
            measure("gallery", expected: count) {
                ["北京", "Nikon", "C200", "missing"].reduce(0) { total, text in
                    let query = SearchQuery(text)
                    return total + photos.filter { query.matches($0.searchable) }.count
                }
            }
            measure("discovery", expected: count / 2) { index.results(for: "中国 杭州").count }
        }
    }
}
