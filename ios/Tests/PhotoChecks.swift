import Foundation

@main
struct PhotoChecks {
    static func main() throws {
        func check(_ condition: Bool) { precondition(condition) }
        func photo(_ additions: [String: Any]) throws -> Photo {
            var row: [String: Any] = ["id": "test", "image_url": "https://example.com/photo.jpg", "status": "approved", "hidden": false]
            additions.forEach { row[$0.key] = $0.value }
            return try JSONDecoder().decode(Photo.self, from: JSONSerialization.data(withJSONObject: row))
        }
        for (stock, expected) in [("Fuji C200", "fuji-c200"), ("  fuji c200  ", "fuji-c200"),
            ("Kodak Gold 200", "kodak-gold-200"), ("富士一次性相机", "fuji-simple-ace"),
            ("富士胶片一次性相机", "fuji-simple-ace"), ("FUJIFILM SIMPLE ACE 400", "fuji-simple-ace"),
            ("FOMAPAN 400", "fomapan-400"), ("Foma Pan 400 Action", "fomapan-400"),
            ("Kodak UltraMax 400", "kodak-ultramax-400"), ("柯达全能 400", "kodak-ultramax-400"),
            ("科达全能400", "kodak-ultramax-400"),
            ("未知胶卷", "")] {
            let value = try photo(["film_stock": stock, "category": "film"])
            precondition(value.frameStock == expected, "胶卷映射错误: \(stock)")
            precondition(value.isFilm)
        }
        for (legacyName, officialName) in [("富士一次性相机", "FUJIFILM SIMPLE ACE 400"),
            ("富士胶片一次性相机", "FUJIFILM SIMPLE ACE 400"), ("Foma Pan 400 Action", "FOMAPAN 400"),
            ("柯达全能 400", "Kodak UltraMax 400"), ("科达全能400", "Kodak UltraMax 400"),
            ("fujifilm c200", "Fuji C200")] {
            let value = try photo(["film_stock": legacyName, "category": "film"])
            precondition(value.filmStock == officialName, "胶卷名称错误: \(legacyName)")
            precondition(value.frameStock != "")
        }
        let legacyChinese = try photo(["tags": "film_stock:富士一次性相机"])
        precondition(legacyChinese.badge == "FUJIFILM SIMPLE ACE 400")
        precondition(Photo.filmStockPresets == ["Kodak UltraMax 400", "FOMAPAN 400",
            "FUJIFILM SIMPLE ACE 400", "Fuji C200", "Kodak Gold 200"])
        let legacy = try photo(["tags": "城市, film_stock:Kodak Gold 200"])
        precondition(legacy.badge == "城市")
        precondition(legacy.categoryLabel == "胶片")
        try check(photo(["category": "  胶片  "]).isFilm)
        try check(photo(["category": " FILM "]).isFilm)
        let iceland = try photo(["latitude": 64.1466, "longitude": -21.9426])
        precondition(iceland.latitude == 64.1466 && iceland.longitude == -21.9426)
        let swapped = try photo(["latitude": 116.4, "longitude": 39.9])
        precondition(swapped.latitude == 39.9 && swapped.longitude == 116.4)
        try check(photo(["latitude": 0, "longitude": 0]).hasCoordinate)
        let unscored = try photo(["rating": 0])
        let rated = try photo(["rating": 4.4])
        precondition(unscored.displayRating == 7 && rated.displayRating == 4)
        precondition(legacy.frameStock == "kodak-gold-200" && legacy.isFilm)
        try check(photo(["film_stock": "Fuji C200", "tags": "film_stock:Kodak Gold 200"]).frameStock == "fuji-c200")
        let conflict = try photo(["film_stock": "Fuji C200", "tags": " FILM_STOCK:Kodak Gold 200,城市,film_stock:Gold"])
        precondition(conflict.badge == "Fuji C200" && conflict.frameStock == "fuji-c200")
        precondition(conflict.searchable.contains("城市") && conflict.searchable.contains("Fuji C200")
            && !conflict.searchable.contains("Gold"))
        let searchPhoto = try photo(["title": "snow", "location": "北京", "camera": "Nikon FM2", "film_stock": "富士一次性相机"])
        precondition(SearchQuery("  snow \n").matches(searchPhoto.searchable))
        precondition(SearchQuery("　北京  FM2\tfujiFILM simple ace ").matches(searchPhoto.searchable))
        precondition(!SearchQuery("北京 上海").matches(searchPhoto.searchable))
        precondition(SearchQuery(" \t　").isEmpty && SearchQuery("\n").matches(searchPhoto.searchable))
        precondition(SearchQuery("Nikon FM2") == SearchQuery("  Nikon  FM2  "))
        try check(SearchQuery("富士一次性相机").matches(photo(["film_stock": "FUJIFILM SIMPLE ACE 400"]).searchable))
        try check(photo(["tags": "film_stock:,film_stock:Fuji C200"]).badge == "Fuji C200")
        for invalid in ["NaN", "inf", "-Infinity", "1e300", ""] {
            let invalidPhoto = try photo(["altitude": invalid, "likes": invalid, "rating": invalid, "latitude": invalid])
            precondition(invalidPhoto.altitude == nil && invalidPhoto.likes == 0 && !invalidPhoto.hasCoordinate)
            _ = try JSONEncoder().encode([invalidPhoto, conflict])
        }
        try check(photo(["likes": "42", "altitude": "-18.5"]).likes == 42)
        try check(photo(["altitude": "-18.5"]).altitude == -18.5)
        let digital = try photo([:])
        try check(photo(["latitude": 31, "longitude": 120]).geographyKey != digital.geographyKey)
        try check(photo(["altitude": 200]).geographyKey != digital.geographyKey)
        try check(photo(["likes": 10]).geographyKey == digital.geographyKey)
        let film = try photo(["category": "film"])
        let c200 = try photo(["film_stock": "Fuji C200"])
        precondition(digital.renderKey != film.renderKey, "Default film frame and digital must not share a bitmap")
        precondition(c200.imageSource == legacy.imageSource && c200.renderKey != legacy.renderKey)
        try check(photo(["film_stock": "Kodak Gold 200"]).renderKey == legacy.renderKey)
        try check(photo(["image_url": "https://example.com/replacement.jpg"]).renderKey != digital.renderKey)
        try check(photo(["thumbnail_url": "/replacement.jpg"]).renderKey != digital.renderKey)
        try check(photo(["title": "编辑", "likes": 25]).renderKey == digital.renderKey)
        try check(photo([:]).isPublic)
        try check(!photo(["status": "pending"]).isPublic)
        try check(!photo(["hidden": true]).isPublic)
        try check(!photo(["hidden": NSNull()]).isPublic)
        let coordinate = try photo(["latitude": "30.25", "longitude": "120.15", "iso": 200, "likes": 4])
        precondition(coordinate.hasCoordinate && coordinate.iso == "200.0")
        precondition(coordinate.distance(latitude: 30.25, longitude: 120.15) < 0.001)
        try check(!photo(["latitude": 100, "longitude": 120]).hasCoordinate)
        let roundTrip = try JSONDecoder().decode(Photo.self, from: JSONEncoder().encode(legacy))
        precondition(roundTrip.filmStock == legacy.filmStock && roundTrip.isPublic)
        let config = ClientConfig(supabaseURL: "https://example.supabase.co", publicKey: "test", apiBaseURL: "https://api.example.com",
            websiteURL: "https://example.com", mediaBaseURL: "https://media.example.com")
        precondition(config.mediaURL("/a.jpg")?.absoluteString == "https://media.example.com/a.jpg")
        precondition(config.mediaURL("http://example.com/a.jpg")?.scheme == "https")
        precondition(config.mediaURL("file:///etc/passwd") == nil)
        precondition(config.mediaURL("") == nil)
        if CommandLine.arguments.count > 1 {
            let live = try JSONDecoder().decode([Photo].self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
            precondition(!live.isEmpty && live.allSatisfy(\.isPublic))
            print("线上照片模型解析通过：\(live.count) 张。")
        }
        print("通过：胶卷匹配、旧标签、可见性、数据容错、坐标、缓存编解码、媒体 URL。")
    }
}
