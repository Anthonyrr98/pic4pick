import Foundation

actor GalleryReader {
    private struct Revision: Decodable, Sendable {
        let revision: UUID
        let catalogRevision: UUID?
        enum CodingKeys: String, CodingKey {
            case revision, catalogRevision = "catalog_revision"
        }

        // Servers with a single token still require a fully stable read.
        var content: UUID { catalogRevision ?? revision }
    }

    private struct LikeCount: Decodable, Identifiable, Sendable {
        let id: String
        let likes: Int
    }

    private let catalog = GalleryCatalogEngine()
    private let session: URLSession
    private var diskCache: GalleryDiskCache
    private var verifiedSnapshot: GalleryCache?
    private var catalogSnapshot: (cache: GalleryCache, year: Int, timeZone: TimeZone, value: GalleryCatalog)?
    private var generation = 0

    init(session: URLSession = .shared, cacheURL: URL? = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
        .first?.appendingPathComponent("pic4pick-photos-v1.json")) {
        self.session = session
        diskCache = GalleryDiskCache(url: cacheURL)
    }

    func cached(source: String, generation: Int) -> (GalleryCache, GalleryCatalog)? {
        guard generation == self.generation, let cache = diskCache.load(source: source) else { return nil }
        let photos = cache.photos.filter(\.isPublic)
        let cleanCache = GalleryCache(source: cache.source, fetchedAt: cache.fetchedAt, photos: photos,
            revision: cache.revision, catalogRevision: cache.catalogRevision)
        verifiedSnapshot = cleanCache.revision == nil ? nil : cleanCache
        let age = Date().timeIntervalSince(cache.fetchedAt)
        return (cleanCache, (0..<300).contains(age) ? catalogForPhotos(cleanCache) : .empty)
    }

    func invalidate(generation: Int) {
        guard generation > self.generation else { return }
        self.generation = generation
        verifiedSnapshot = nil
        catalogSnapshot = nil
        diskCache.invalidate()
    }

    func fetch(config: ClientConfig, generation: Int) async throws -> (GalleryCache, GalleryCatalog) {
        // A server without revisions can still serve a full public read. Once a
        // revision was observed, never downgrade a contested read to that path.
        for attempt in 0...1 {
            let start = await revision(config: config)
            try Task.checkCancellation()
            guard generation == self.generation else { throw CancellationError() }
            if attempt > 0 && start == nil { break }
            if let verified = try await readSnapshot(config: config, generation: generation, startingRevision: start,
                                                     allowCountsOnly: attempt == 0) {
                return verified
            }
        }
        throw ClientError.message("图库正在更新，暂时无法确认完整列表，请稍后刷新。")
    }

    private func readSnapshot(config: ClientConfig, generation: Int, startingRevision: Revision?,
                              allowCountsOnly: Bool) async throws -> (GalleryCache, GalleryCatalog)? {
        try Task.checkCancellation()
        guard generation == self.generation else { throw CancellationError() }
        let previous = verifiedSnapshot?.source == config.supabaseURL ? verifiedSnapshot : nil
        if let startingRevision, let previous, previous.revision == startingRevision.revision,
           previous.catalogRevision == nil || previous.catalogRevision == startingRevision.catalogRevision {
            let cache = GalleryCache(source: previous.source, fetchedAt: Date(), photos: previous.photos,
                revision: startingRevision.revision, catalogRevision: startingRevision.catalogRevision)
            GalleryMetrics.event("SnapshotReused")
            return (cache, catalogForPhotos(cache))
        }

        var photos: [Photo]
        if allowCountsOnly, let token = startingRevision?.catalogRevision, let previous, previous.catalogRevision == token {
            let counts: [LikeCount] = try await readPages(config: config, generation: generation, fields: "id,likes")
            guard counts.count == previous.photos.count else { return nil }
            let byID = Dictionary(uniqueKeysWithValues: counts.map { ($0.id, $0.likes) })
            photos = previous.photos
            for index in photos.indices {
                guard let count = byID[photos[index].id] else { return nil }
                photos[index].likes = max(0, count)
            }
            GalleryMetrics.event("SnapshotLikesRefreshed")
        } else {
            let fields = "id,title,location,country,category,tags,image_url,thumbnail_url,latitude,longitude,altitude,rating,camera,lens,focal,aperture,shutter,iso,film_stock,shot_date,created_at,status,hidden,likes"
            let rows: [Photo] = try await readPages(config: config, generation: generation, fields: fields)
            photos = rows.filter(\.isPublic)
            photos.sort { $0.createdAt == $1.createdAt ? $0.id < $1.id : $0.createdAt > $1.createdAt }
        }

        let endingRevision = startingRevision == nil ? nil : await revision(config: config)
        try Task.checkCancellation()
        guard generation == self.generation else { throw CancellationError() }
        guard startingRevision?.content == endingRevision?.content else { return nil }
        // Keep the starting token. If likes changed between pages, the next
        // refresh will reconcile them without discarding a valid catalog.
        let cache = GalleryCache(source: config.supabaseURL, fetchedAt: Date(), photos: photos,
            revision: startingRevision?.revision, catalogRevision: startingRevision?.catalogRevision)
        GalleryMetrics.event("SnapshotFetched")
        return (cache, catalogForPhotos(cache))
    }

    private func readPages<Row: Identifiable & Decodable & Sendable>(config: ClientConfig, generation: Int,
                                                                     fields: String) async throws -> [Row] where Row.ID == String {
        var cursor: String?
        var rows: [Row] = []
        while true {
            try Task.checkCancellation()
            guard generation == self.generation else { throw CancellationError() }
            var params = [URLQueryItem(name: "select", value: fields), .init(name: "status", value: "eq.approved"),
                          .init(name: "hidden", value: "eq.false"), .init(name: "limit", value: "200"),
                          .init(name: "order", value: "id.asc")]
            if let cursor { params.append(.init(name: "id", value: "gt." + cursor)) }
            let data = try await read(config: config, table: "photos", params: params, fresh: true)
            let page = try JSONDecoder().decode([Row].self, from: data)
            if page.isEmpty { return rows }
            for row in page {
                guard UUID(uuidString: row.id) != nil, cursor.map({ $0 < row.id }) ?? true else {
                    throw ClientError.message("作品分页返回了无效游标。")
                }
                cursor = row.id
            }
            rows.append(contentsOf: page)
        }
    }

    func save(_ cache: GalleryCache, generation: Int) {
        guard generation == self.generation, !Task.isCancelled else { return }
        verifiedSnapshot = cache.revision == nil ? nil : cache
        diskCache.save(cache)
    }

    private func revision(config: ClientConfig) async -> Revision? {
        // Selecting catalog_revision by name would break pre-migration servers.
        let params = [URLQueryItem(name: "select", value: "*")]
        // Older servers and failed revision checks can still serve the public gallery.
        guard let data = try? await read(config: config, table: "ios_gallery_revision", params: params, fresh: true, timeout: 5),
              let rows = try? JSONDecoder().decode([Revision].self, from: data), rows.count == 1 else { return nil }
        return rows[0]
    }

    func brand(config: ClientConfig) async throws -> (title: String?, subtitle: String?, logo: String)? {
        let data = try await read(config: config, table: "brand_settings", params: [
            .init(name: "select", value: "site_title,site_subtitle,logo_data,logo_url"),
            .init(name: "id", value: "eq.camarts_brand"), .init(name: "limit", value: "1")
        ])
        guard let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]],
              let row = rows.first else { return nil }
        let logo = (row["logo_data"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? row["logo_url"] as? String ?? ""
        return (row["site_title"] as? String, row["site_subtitle"] as? String, logo)
    }

    private func catalogForPhotos(_ cache: GalleryCache) -> GalleryCatalog {
        let timeZone = TimeZone.current
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let year = calendar.component(.year, from: Date())
        if let catalogSnapshot, catalogSnapshot.year == year, catalogSnapshot.timeZone == timeZone,
           catalogSnapshot.cache.source == cache.source,
           (cache.catalogRevision != nil && catalogSnapshot.cache.catalogRevision == cache.catalogRevision)
                || catalogSnapshot.cache.photos == cache.photos { return catalogSnapshot.value }
        let value = catalog.make(cache.photos)
        if cache.photos.isEmpty || !value.summaries.isEmpty { catalogSnapshot = (cache, year, timeZone, value) }
        return value
    }

    private func read(config: ClientConfig, table: String, params: [URLQueryItem],
                      fresh: Bool = false, timeout: TimeInterval = 25) async throws -> Data {
        try Task.checkCancellation()
        guard var components = URLComponents(string: config.supabaseURL + "/rest/v1/" + table) else {
            throw ClientError.message("作品服务地址无效。")
        }
        components.queryItems = params
        guard let url = components.url else { throw ClientError.message("作品请求地址无效。") }
        var request = URLRequest(url: url,
            cachePolicy: fresh ? .reloadIgnoringLocalCacheData : .useProtocolCachePolicy, timeoutInterval: timeout)
        if fresh { request.setValue("no-cache", forHTTPHeaderField: "Cache-Control") }
        request.setValue(config.publicKey, forHTTPHeaderField: "apikey")
        request.setValue("public", forHTTPHeaderField: "Accept-Profile")
        if !config.publicKey.hasPrefix("sb_publishable_") { request.setValue("Bearer " + config.publicKey, forHTTPHeaderField: "Authorization") }
        let (data, response) = try await session.data(for: request)
        try Task.checkCancellation()
        guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode) else {
            let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            throw ClientError.message(body?["message"] as? String ?? "作品请求失败，请稍后重试。")
        }
        return data
    }
}
