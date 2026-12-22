import Foundation

struct SearchQuery: Equatable {
    let words: [String]
    var isEmpty: Bool { words.isEmpty }

    init(_ input: String) {
        words = input.split(whereSeparator: \.isWhitespace).map(String.init)
    }

    func matches(_ text: String) -> Bool {
        words.allSatisfy { text.localizedStandardContains($0) }
    }
}

struct Photo: Identifiable, Codable, Equatable, Sendable {
    let id: String
    let title: String
    let location: String
    let country: String
    let category: String
    let tags: String
    let searchable: String
    let imageURL: String
    let thumbnailURL: String
    let latitude: Double?
    let longitude: Double?
    let altitude: Double?
    let rating: Double?
    let rejectReason: String
    let camera: String
    let lens: String
    let focal: String
    let aperture: String
    let shutter: String
    let iso: String
    let filmStock: String
    let frameStock: String
    let shotDate: String
    let createdAt: String
    let status: String
    let hidden: Bool
    var likes: Int

    enum CodingKeys: String, CodingKey {
        case id, title, location, country, category, tags, latitude, longitude, camera, lens
        case focal, aperture, shutter, iso, status, hidden, likes
        case altitude, rating
        case rejectReason = "reject_reason"
        case imageURL = "image_url", thumbnailURL = "thumbnail_url", filmStock = "film_stock"
        case shotDate = "shot_date", createdAt = "created_at"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func text(_ key: CodingKeys) -> String {
            if let value = try? c.decode(String.self, forKey: key) { return value }
            if let value = try? c.decode(Double.self, forKey: key) { return String(value) }
            return ""
        }
        func number(_ key: CodingKeys) -> Double? {
            let value = (try? c.decode(Double.self, forKey: key)) ?? Double(text(key))
            return value?.isFinite == true ? value : nil
        }
        id = try c.decode(String.self, forKey: .id)
        imageURL = try c.decode(String.self, forKey: .imageURL)
        title = text(.title); location = text(.location); country = text(.country)
        tags = text(.tags); thumbnailURL = text(.thumbnailURL)
        let lat = number(.latitude), lon = number(.longitude)
        if let lat, let lon, abs(lat) > 90, abs(lat) <= 180, abs(lon) <= 90 {
            latitude = lon; longitude = lat
        } else {
            latitude = lat.flatMap { abs($0) <= 90 ? $0 : nil }
            longitude = lon.flatMap { abs($0) <= 180 ? $0 : nil }
        }
        altitude = number(.altitude).flatMap(Self.validAltitude)
        rating = number(.rating); rejectReason = text(.rejectReason)
        camera = text(.camera); lens = text(.lens); focal = text(.focal)
        aperture = text(.aperture); shutter = text(.shutter); iso = text(.iso)
        let explicit = text(.filmStock).trimmingCharacters(in: .whitespacesAndNewlines)
        filmStock = Self.canonicalFilmStock(explicit.isEmpty ? Self.legacyFilmStock(tags) : explicit)
        let rawCategory = text(.category).trimmingCharacters(in: .whitespacesAndNewlines)
        category = !filmStock.isEmpty || ["film", "胶片"].contains(rawCategory.lowercased()) ? "film" : rawCategory
        // Keep raw tags for round trips. The resolved stock is indexed separately.
        let searchableTags = tags.split(separator: ",").filter {
            !$0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("film_stock:")
        }.joined(separator: ",")
        let aliases: String
        frameStock = filmStock.isEmpty ? "" : Self.frameStock(for: filmStock)
        switch frameStock {
        case "fuji-simple-ace": aliases = "富士一次性相机 富士胶片一次性相机 FUJIFILM SIMPLE ACE 400"
        case "fuji-c200": aliases = "Fuji C200 FujiC200"
        case "kodak-gold-200": aliases = "Kodak Gold 200 Gold200"
        case "fomapan-400": aliases = "FOMAPAN 400 Foma Pan 400 Fomapan 400 Action"
        case "kodak-ultramax-400": aliases = "柯达全能 400 科达全能 400 Kodak UltraMax 400"
        default: aliases = ""
        }
        searchable = [title, location, country, camera, lens, filmStock, searchableTags, aliases].joined(separator: " ")
        shotDate = text(.shotDate); createdAt = text(.createdAt); status = text(.status)
        // Fail closed for missing visibility metadata.
        hidden = (try? c.decode(Bool.self, forKey: .hidden)) ?? true
        likes = max(0, number(.likes).flatMap { Int(exactly: $0) } ?? 0)
    }

    static func validAltitude(_ value: Double) -> Double? {
        value.isFinite && Int(exactly: value.rounded()) != nil ? value : nil
    }

    static func legacyFilmStock(_ tags: String) -> String {
        for part in tags.split(separator: ",") {
            let value = part.trimmingCharacters(in: .whitespacesAndNewlines)
            if value.lowercased().hasPrefix("film_stock:") {
                let stock = String(value.dropFirst(11)).trimmingCharacters(in: .whitespacesAndNewlines)
                if !stock.isEmpty { return stock }
            }
        }
        return ""
    }

    // Keep upload/edit choices and displayed stock names in the same official
    // English spelling as the website. Older rows and typed Chinese aliases
    // resolve to these names; frame matching below still accepts every alias.
    static let filmStockPresets = [
        "Kodak UltraMax 400", "FOMAPAN 400", "FUJIFILM SIMPLE ACE 400", "Fuji C200", "Kodak Gold 200",
    ]

    static func canonicalFilmStock(_ value: String) -> String {
        let name = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return "" }
        let key = name.lowercased().filter { !$0.isWhitespace }
        switch key {
        case "fujic200", "fujifilmc200", "fujicolorc200": return "Fuji C200"
        case "kodakgold200": return "Kodak Gold 200"
        case "富士一次性相机", "富士胶片一次性相机", "fujifilmsimpleace400", "fujisimpleace400",
             "simpleace400", "fujifilmsimpleace", "fujisimpleace", "simpleace":
            return "FUJIFILM SIMPLE ACE 400"
        case "fomapan400", "fomapan400action": return "FOMAPAN 400"
        case "柯达全能400", "科达全能400", "全能400", "kodakultramax400", "ultramax400":
            return "Kodak UltraMax 400"
        default: return name
        }
    }

    var isPublic: Bool { status == "approved" && !hidden }
    var isFilm: Bool { category == "film" }

    // A refresh may replace media without changing the row ID. A like or a
    // caption edit, on the other hand, must leave the current bitmap alone.
    struct ImageSource: Hashable, Sendable {
        let id: String
        let imageURL: String
        let thumbnailURL: String
    }
    struct RenderKey: Hashable, Sendable {
        let source: ImageSource
        // nil is digital, "" is film with a default frame. Use the decoded
        // stock here to avoid matching frame regexes on every view update.
        let filmStock: String?
    }
    var imageSource: ImageSource { ImageSource(id: id, imageURL: imageURL, thumbnailURL: thumbnailURL) }
    struct GeographyKey: Hashable, Sendable {
        let source: ImageSource
        let latitude: Double?
        let longitude: Double?
        let altitude: Double?
    }
    var geographyKey: GeographyKey {
        GeographyKey(source: imageSource, latitude: latitude, longitude: longitude, altitude: altitude)
    }
    var renderKey: RenderKey { RenderKey(source: imageSource, filmStock: isFilm ? filmStock : nil) }

    var displayTitle: String { title.isEmpty ? "无题" : title }
    var place: String { [country, location].filter { !$0.isEmpty }.joined(separator: " · ") }
    var date: String { String((shotDate.isEmpty ? createdAt : shotDate).prefix(10)) }
    var categoryLabel: String { ["latest": "最新", "random": "随览", "nearby": "附近", "far": "远方", "film": "胶片", "胶片": "胶片", "featured": "最新", "精选": "最新"][category] ?? "未分类" }
    var badge: String {
        let first = tags.split(separator: ",").first.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""
        if first.lowercased().hasPrefix("film_stock:") { return filmStock.isEmpty ? categoryLabel : filmStock }
        return first.isEmpty || ["原创作品", "精选", "未分类"].contains(first) ? categoryLabel : first
    }
    var displayRating: Int {
        let value = rating ?? 7
        return Int(min(10, max(1, (value.isFinite && value != 0 ? value : 7).rounded())))
    }
    var hasCoordinate: Bool {
        guard let latitude, let longitude else { return false }
        return latitude.isFinite && longitude.isFinite && abs(latitude) <= 90 && abs(longitude) <= 180
    }

    // Same getFilmFrameStock mapping as the web gallery, including legacy tags.
    private static func frameStock(for filmStock: String) -> String {
        let stock = filmStock.trimmingCharacters(in: .whitespacesAndNewlines)
        let patterns = [
            ("^fuji\\s*c200$", "fuji-c200"),
            ("^kodak\\s+gold\\s*200$", "kodak-gold-200"),
            ("^富士(?:胶片)?一次性相机$|^(?:fuji(?:film)?\\s+)?simple\\s*ace(?:\\s*400)?$", "fuji-simple-ace"),
            ("^foma\\s*pan\\s*400(?:\\s+action)?$", "fomapan-400"),
            ("^(?:[柯科]达\\s*)?全能\\s*400$|^(?:kodak\\s*)?ultra\\s*max\\s*400$", "kodak-ultramax-400")
        ]
        return patterns.first { stock.range(of: $0.0, options: [.regularExpression, .caseInsensitive]) != nil }?.1 ?? ""
    }

    func distance(latitude lat: Double, longitude lon: Double) -> Double {
        guard hasCoordinate, let latitude, let longitude else { return .infinity }
        let p = Double.pi / 180
        let a = pow(sin((latitude - lat) * p / 2), 2)
            + cos(lat * p) * cos(latitude * p) * pow(sin((longitude - lon) * p / 2), 2)
        return 6371 * 2 * asin(sqrt(min(1, max(0, a))))
    }
}

struct ClientConfig: Codable, Sendable {
    let supabaseURL: String
    let publicKey: String
    let apiBaseURL: String
    let websiteURL: String
    let mediaBaseURL: String

    static let defaultWebsiteURL = URL(string: "https://pic.rlzhao.com") ?? URL(fileURLWithPath: "/")

    static func httpsURL(_ value: String) -> URL? {
        guard let components = URLComponents(string: value),
              components.scheme?.lowercased() == "https", let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil else { return nil }
        return components.url
    }

    var isValid: Bool {
        [supabaseURL, apiBaseURL, websiteURL, mediaBaseURL].allSatisfy {
            guard let url = Self.httpsURL($0) else { return false }
            return url.query == nil && url.fragment == nil
        } && !publicKey.isEmpty
    }

    func mediaURL(_ raw: String) -> URL? {
        let value = raw.replacingOccurrences(of: "http://", with: "https://", options: [.anchored])
        guard !value.isEmpty else { return nil }
        let base = Self.httpsURL(mediaBaseURL)
        guard let url = URL(string: value, relativeTo: base)?.absoluteURL, Self.httpsURL(url.absoluteString) != nil else { return nil }
        return url
    }
}
