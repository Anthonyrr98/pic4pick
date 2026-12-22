import SwiftUI
import CoreLocation
import Observation

enum GalleryFilter: String, CaseIterable, Identifiable {
    case latest = "最新", random = "随览", nearby = "附近", far = "远方", film = "胶片"
    var id: String { rawValue }
}

enum GalleryRefreshNotice: Equatable {
    case updating, noNewPhotos, newPhotos
}

struct PhotoLikeState {
    let liked: Bool
    let count: Int
    var needsConfirmation = false
}

@MainActor @Observable
private final class PhotoLikeUpdate {
    var pending: PhotoLikeState?
    var needsConfirmation = false
}

@MainActor
final class GalleryStore: ObservableObject {
    enum RefreshFeedback { case silent, opening, pull }

    private struct DisplayedPhotos {
        let latitude: Double?
        let longitude: Double?
        var ordered: [Photo]?
        var matches: (query: SearchQuery, photos: [Photo])?
    }

    @Published private(set) var photos: [Photo] = [] {
        didSet { displayedPhotos.removeAll() }
    }
    private(set) var photoListRevision = 0
    private var photoIndices: [String: Int] = [:]
    @Published private(set) var loading = false
    @Published private(set) var error: String?
    @Published private(set) var refreshNotice: GalleryRefreshNotice?
    @Published var notice: String?
    @Published var filter: GalleryFilter = .latest
    @Published var search = ""
    @Published var favorites: Set<String> {
        didSet { displayedPhotos.removeValue(forKey: nil) }
    }
    private var likes: StoredLikes
    private var likeUpdates: [String: PhotoLikeUpdate] = [:]
    @Published private(set) var brandTitle = "Light of Anthony"
    @Published private(set) var brandSubtitle = "PHOTOGRAPHIC ARCHIVE"
    @Published private(set) var brandLogo = ""
    @Published private(set) var catalog = GalleryCatalog.empty {
        didSet {
            cachedDiscoveryIndex = nil
            displayedPhotos.removeAll()
            let locations = catalog.locations
            mapLocations = locations.map(\.mapMarker)
            mapLocationIndices = Dictionary(locations.indices.lazy.map { (locations[$0].id, $0) },
                uniquingKeysWith: { first, _ in first })
        }
    }
    private var cachedDiscoveryIndex: ExploreDiscoveryIndex?
    private var displayedPhotos: [GalleryFilter?: DisplayedPhotos] = [:]
    private(set) var mapLocations: [WebsiteMapMarker] = []
    private(set) var mapLocationIndices: [String: Int] = [:]
    @Published private(set) var mapConfig: [String: JSONValue] = [:]
    let config: ClientConfig?
    let spatialClient: SpatialDepthClient?
    private let defaultMapConfig: [String: JSONValue]
    private var fetchedAt: Date?
    private var readGeneration = 0
    private var lastKnownPhotoIDs: Set<String> = []
    private var didOpenGallery = false
    private var refreshFeedbackRequested = false
    private var activeRefreshResult: GalleryRefreshNotice?
    private var dismissRefreshNotice: Task<Void, Never>?
    private var likesUpdatedDuringRefresh: [String: Int] = [:]
    @Published private var randomRanks: [String: Int] = [:] {
        didSet { displayedPhotos.removeValue(forKey: .random) }
    }
    private let defaults = UserDefaults.standard
    private let reader = GalleryReader()
    private var didLoadCache = false
    var websiteURL: URL { config.flatMap { ClientConfig.httpsURL($0.websiteURL) } ?? ClientConfig.defaultWebsiteURL }

    var discoveryIndex: ExploreDiscoveryIndex {
        if let cachedDiscoveryIndex { return cachedDiscoveryIndex }
        // Catalog replacement accompanies every photo snapshot. Local likes do not affect covers.
        let index = GalleryMetrics.measure("DiscoveryIndex") {
            ExploreDiscoveryIndex(places: catalog.provinces.flatMap(\.discoveryPlaces), photos: photos,
                additionalSearchPlaces: catalog.locations.map(\.discoveryPlace))
        }
        cachedDiscoveryIndex = index
        return index
    }

    init() {
        favorites = Set(UserDefaults.standard.stringArray(forKey: "pic4pick.favorites") ?? [])
        let storedLikes = UserDefaults.standard.data(forKey: "pic4pick.likeState.v2")
            .flatMap { try? JSONDecoder().decode(StoredLikes.self, from: $0) }
        likes = storedLikes ?? StoredLikes(liked: Set(UserDefaults.standard.stringArray(forKey: "pic4pick.likes") ?? []))
        config = Bundle.module.url(forResource: "ClientConfig", withExtension: "json")
            .flatMap { try? Data(contentsOf: $0) }
            .flatMap { try? JSONDecoder().decode(ClientConfig.self, from: $0) }
            .flatMap { $0.isValid ? $0 : nil }
        spatialClient = config.map { SpatialDepthClient(config: $0) }
        let bundledMapConfig = Bundle.module.url(forResource: "PublicMapConfig", withExtension: "json")
            .flatMap { try? Data(contentsOf: $0) }
            .flatMap { try? JSONDecoder().decode([String: JSONValue].self, from: $0) } ?? [:]
        defaultMapConfig = bundledMapConfig
        mapConfig = bundledMapConfig
    }

    func reshuffle() {
        randomRanks = Dictionary(photos.map(\.id).shuffled().enumerated().map { ($0.element, $0.offset) },
            uniquingKeysWith: { first, _ in first })
    }

    func photo(withID id: String) -> Photo? {
        photoIndices[id].map { photos[$0] }
    }

    func containsPhoto(withID id: String) -> Bool {
        photoIndices[id] != nil
    }

    private func replacePhotos(with next: [Photo]) {
        let indices = Dictionary(next.indices.lazy.map { (next[$0].id, $0) },
            uniquingKeysWith: { first, _ in first })
        photos = next
        photoIndices = indices
        photoListRevision &+= 1
    }

    func displayed(favoritesOnly: Bool = false, location: CLLocation? = nil, filter: GalleryFilter? = nil) -> [Photo] {
        let filter = favoritesOnly ? nil : (filter ?? self.filter)
        let coordinate = filter == .nearby || filter == .far ? location?.coordinate : nil
        var snapshot: DisplayedPhotos
        if let cached = displayedPhotos[filter], cached.latitude == coordinate?.latitude,
           cached.longitude == coordinate?.longitude {
            snapshot = cached
        } else {
            snapshot = DisplayedPhotos(latitude: coordinate?.latitude, longitude: coordinate?.longitude)
        }
        let query = SearchQuery(search)
        if query.isEmpty {
            if let ordered = snapshot.ordered { return ordered }
            let ordered = orderedPhotos(filter: filter, coordinate: coordinate, query: query)
            snapshot.ordered = ordered
            displayedPhotos[filter] = snapshot
            return ordered
        }
        if let matches = snapshot.matches, matches.query == query { return matches.photos }
        // Without a cached order, only sort the works that match the search.
        let matches = GalleryMetrics.measure("GallerySearch") {
            snapshot.ordered?.filter { query.matches($0.searchable) }
                ?? orderedPhotos(filter: filter, coordinate: coordinate, query: query)
        }
        snapshot.matches = (query, matches)
        displayedPhotos[filter] = snapshot
        return matches
    }

    private func orderedPhotos(filter: GalleryFilter?, coordinate: CLLocationCoordinate2D?, query: SearchQuery) -> [Photo] {
        var result = photos
        if filter == nil || !query.isEmpty {
            result = result.filter { (filter != nil || favorites.contains($0.id)) &&
                query.matches($0.searchable) }
        }
        if let filter { result = result.filter { $0.isFilm == (filter == .film) } }
        if filter == .random {
            result.sort { randomRanks[$0.id, default: .max] < randomRanks[$1.id, default: .max] }
            return result
        }
        if let coordinate {
            let located = result.filter(\.hasCoordinate)
            if !located.isEmpty {
                return located.map { photo in
                    (photo: photo, distance: photo.distance(latitude: coordinate.latitude, longitude: coordinate.longitude))
                }.sorted {
                    filter == .nearby ? $0.distance < $1.distance : $0.distance > $1.distance
                }.map(\.photo)
            }
        }
        return result.sorted { (catalog.summaries[$0.id]?.time ?? 0) > (catalog.summaries[$1.id]?.time ?? 0) }
    }

    func invalidatePublicCache() {
        readGeneration += 1
        replacePhotos(with: [])
        fetchedAt = nil; loading = false
        likesUpdatedDuringRefresh.removeAll()
        refreshFeedbackRequested = false
        activeRefreshResult = nil
        showRefreshNotice(nil)
        catalog = .empty
        didLoadCache = true
        let generation = readGeneration
        Task { await reader.invalidate(generation: generation) }
    }

    func refreshOnForeground() async {
        guard !Task.isCancelled else { return }
        discardExpiredPhotos()
        let feedback: RefreshFeedback = didOpenGallery ? .silent : .opening
        didOpenGallery = true
        await refresh(feedback: feedback)
    }

    private func discardExpiredPhotos() {
        guard let fetchedAt, !(0..<300).contains(Date().timeIntervalSince(fetchedAt)) else { return }
        self.fetchedAt = nil
        replacePhotos(with: [])
        catalog = .empty
    }

    func refresh(feedback: RefreshFeedback = .silent) async {
        guard !Task.isCancelled else { return }
        if feedback != .silent {
            if let activeRefreshResult {
                showRefreshNotice(activeRefreshResult)
                return
            }
            refreshFeedbackRequested = true
            if feedback == .opening { showRefreshNotice(.updating) }
            else if refreshNotice != .updating { showRefreshNotice(nil) }
        }
        guard !loading else { return }
        let generation = readGeneration
        loading = true
        defer {
            if generation == readGeneration {
                likesUpdatedDuringRefresh.removeAll()
                loading = false
                finishRefreshFeedback(nil)
                activeRefreshResult = nil
            }
        }
        async let mapConfigRefresh: Void = loadMapConfig(generation: generation)
        do {
            guard let config else { throw ClientError.message("缺少有效的客户端配置。") }
            await reader.invalidate(generation: generation)
            if !didLoadCache {
                let cached = await reader.cached(source: config.supabaseURL, generation: generation)
                try Task.checkCancellation()
                guard generation == readGeneration else { return }
                didLoadCache = true
                if let (cache, cachedCatalog) = cached {
                    lastKnownPhotoIDs = Set(cache.photos.map(\.id))
                    if (0..<300).contains(Date().timeIntervalSince(cache.fetchedAt)) {
                        replacePhotos(with: cache.photos)
                        catalog = cachedCatalog
                        fetchedAt = cache.fetchedAt
                        reshuffle()
                    }
                }
            }
            let (cache, nextCatalog) = try await reader.fetch(config: config, generation: generation)
            try Task.checkCancellation()
            guard generation == readGeneration else { return }
            let ids = Set(cache.photos.map(\.id))
            var refreshedPhotos = cache.photos
            if !likesUpdatedDuringRefresh.isEmpty {
                for index in refreshedPhotos.indices {
                    if let likes = likesUpdatedDuringRefresh[refreshedPhotos[index].id] {
                        refreshedPhotos[index].likes = likes
                    }
                }
            }
            if photos != refreshedPhotos {
                replacePhotos(with: refreshedPhotos)
                cachedDiscoveryIndex = nil
            }
            activeRefreshResult = ids.isSubset(of: lastKnownPhotoIDs) ? .noNewPhotos : .newPhotos
            lastKnownPhotoIDs = ids
            fetchedAt = cache.fetchedAt
            if catalog != nextCatalog { catalog = nextCatalog }
            if error != nil { error = nil }
            if randomRanks.isEmpty || Set(randomRanks.keys) != ids { reshuffle() }
            finishRefreshFeedback(activeRefreshResult)
            // The revision confirms the server snapshot before local like overrides.
            await reader.save(cache, generation: generation)
            await loadBrand(generation: generation)
        } catch is CancellationError { }
        catch let error as URLError where error.code == .cancelled { }
        catch {
            guard !Task.isCancelled, generation == readGeneration else { return }
            self.error = error.localizedDescription
            discardExpiredPhotos()
        }
        await mapConfigRefresh
    }

    private func finishRefreshFeedback(_ notice: GalleryRefreshNotice?) {
        guard refreshFeedbackRequested else { return }
        refreshFeedbackRequested = false
        showRefreshNotice(notice)
    }

    private func showRefreshNotice(_ notice: GalleryRefreshNotice?) {
        dismissRefreshNotice?.cancel()
        dismissRefreshNotice = nil
        if refreshNotice != notice { refreshNotice = notice }
        guard let notice, notice != .updating else { return }
        dismissRefreshNotice = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1.8))
            guard !Task.isCancelled else { return }
            self?.refreshNotice = nil
        }
    }

    private func loadBrand(generation: Int) async {
        guard let config, let brand = try? await reader.brand(config: config),
              !Task.isCancelled, generation == readGeneration else { return }
        if let title = brand.title, !title.isEmpty, title != brandTitle { brandTitle = title }
        if let subtitle = brand.subtitle, !subtitle.isEmpty, subtitle != brandSubtitle { brandSubtitle = subtitle }
        if brand.logo != brandLogo { brandLogo = brand.logo }
    }

    private func loadMapConfig(generation: Int) async {
        guard let config, let url = ClientConfig.httpsURL(config.apiBaseURL + "/api/public/map-config"),
              let (data, response) = try? await URLSession.shared.data(for: URLRequest(url: url,
                  cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)),
              !Task.isCancelled, generation == readGeneration,
              let next = PublicMapStyle.replacement(status: (response as? HTTPURLResponse)?.statusCode,
                  data: data, defaults: defaultMapConfig) else { return }
        if next != mapConfig { mapConfig = next }
    }

    func toggleFavorite(_ photo: Photo) {
        if !favorites.insert(photo.id).inserted { favorites.remove(photo.id) }
        defaults.set(Array(favorites), forKey: "pic4pick.favorites")
        UISelectionFeedbackGenerator().selectionChanged()
    }

    func likeState(for photo: Photo) -> PhotoLikeState {
        let update = likeUpdate(for: photo.id)
        return update.pending ?? PhotoLikeState(liked: likes.liked.contains(photo.id),
            count: self.photo(withID: photo.id)?.likes ?? photo.likes, needsConfirmation: update.needsConfirmation)
    }

    func isUpdatingLike(_ photo: Photo) -> Bool { likeUpdate(for: photo.id).pending != nil }

    private func likeUpdate(for id: String) -> PhotoLikeUpdate {
        if let update = likeUpdates[id] { return update }
        let update = PhotoLikeUpdate()
        update.needsConfirmation = likes.pending[id] != nil
        likeUpdates[id] = update
        return update
    }

    @discardableResult
    func toggleLike(_ photo: Photo) -> PhotoLikeState? {
        let update = likeUpdate(for: photo.id)
        guard update.pending == nil else { return nil }
        guard let config, let photoID = UUID(uuidString: photo.id),
              let url = ClientConfig.httpsURL(config.apiBaseURL + "/api/v2/photos/\(photoID.uuidString.lowercased())/likes") else {
            notice = "点赞服务暂不可用。"
            return nil
        }
        let count = self.photo(withID: photo.id)?.likes ?? photo.likes
        guard let (operation, nextCount) = likes.begin(photo.id, count: count) else {
            update.needsConfirmation = false
            savePendingLikes()
            notice = "上次点赞结果已无法确认。再次点按会发起新操作。"
            return nil
        }
        savePendingLikes()
        let pending = PhotoLikeState(liked: operation.delta > 0, count: nextCount)
        update.pending = pending
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        Task { await submitLike(id: photo.id, operation: operation, url: url, update: update) }
        return pending
    }

    private func savePendingLikes() {
        if let data = try? JSONEncoder().encode(likes) {
            defaults.set(data, forKey: "pic4pick.likeState.v2")
        }
    }

    private func submitLike(id: String, operation: PendingLikeOperation, url: URL, update: PhotoLikeUpdate) async {
        var request = URLRequest(url: url, timeoutInterval: 60)
        request.httpMethod = "PATCH"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["delta": operation.delta, "operationId": operation.id.uuidString])
        let response = try? await URLSession.shared.data(for: request)
        let status = (response?.1 as? HTTPURLResponse)?.statusCode
        let outcome = likes.finish(id, status: status, data: response?.0)
        update.needsConfirmation = likes.pending[id] != nil
        update.pending = nil
        savePendingLikes()
        let action = operation.delta > 0 ? "点赞" : "取消点赞"
        switch outcome {
        case .confirmed(let count):
            if loading { likesUpdatedDuringRefresh[id] = count }
            if let index = photoIndices[id] { photos[index].likes = count }
        case .rejected:
            notice = status == 404 ? "作品已不可用，无法\(action)。" : "\(action)未成功，请刷新后重试。"
        case .uncertain:
            notice = "\(action)结果待确认。再次点按重试图标会确认同一次操作。"
        }
    }
}

enum ClientError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case let .message(value) = self { value } else { nil } }
}

@MainActor
final class LocationStore: NSObject, ObservableObject, @MainActor CLLocationManagerDelegate {
    @Published private(set) var location: CLLocation?
    @Published private(set) var message: String?
    private let manager = CLLocationManager()
    private var authorized: Bool {
        [.authorizedAlways, .authorizedWhenInUse].contains(manager.authorizationStatus)
    }
    private func unavailable(_ reason: String) {
        location = nil
        message = reason
    }
    override init() { super.init(); manager.delegate = self; manager.desiredAccuracy = kCLLocationAccuracyKilometer }
    func request() {
        switch manager.authorizationStatus {
        case .notDetermined: location = nil; message = nil; manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways: manager.requestLocation()
        default: unavailable("未开启定位，暂按时间排列。可在系统设置中允许位置访问。")
        }
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if authorized { message = nil; manager.requestLocation() }
        else { unavailable("未开启定位，暂按时间排列。") }
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard authorized else { unavailable("未开启定位，暂按时间排列。"); return }
        guard let fix = locations.last, fix.horizontalAccuracy >= 0,
              CLLocationCoordinate2DIsValid(fix.coordinate) else { unavailable("暂时无法定位，按时间排列。"); return }
        location = fix
        message = nil
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        unavailable(authorized ? "暂时无法定位，按时间排列。" : "未开启定位，暂按时间排列。")
    }
}
