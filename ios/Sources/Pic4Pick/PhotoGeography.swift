import Foundation
import CoreLocation
import ImageIO

struct PhotoCoordinate: Sendable {
    let latitude: Double
    let longitude: Double
    let altitude: Double?
    let gps: Bool
    var key: String { "\(gps ? "gps" : "autonavi"):\(longitude),\(latitude)" }
    var gpsPoint: CLLocationCoordinate2D {
        if gps { return CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }
        let converted = PhotoBearing.gpsFromAMap(latitude: latitude, longitude: longitude)
        return CLLocationCoordinate2D(latitude: converted.latitude, longitude: converted.longitude)
    }
    static func dms(_ value: Double, latitude: Bool) -> String {
        let degrees = Int(abs(value)), minutes = Int((abs(value) - Double(degrees)) * 60)
        return "\(degrees)°\(String(format: "%02d", minutes))′\(latitude ? (value >= 0 ? "N" : "S") : (value >= 0 ? "E" : "W"))"
    }
}

actor PhotoGeoReader {
    static let shared = PhotoGeoReader()
    private struct Entry {
        let key: String
        let coordinate: PhotoCoordinate?
    }
    private var cache: [Entry] = []
    private let session: URLSession
    init(session: URLSession = .shared) { self.session = session }
    private let pending = SharedImageRequests<String, PhotoCoordinate?>()

    func read(_ url: URL) async throws -> PhotoCoordinate? {
        try Task.checkCancellation()
        let key = url.absoluteString
        if let cached = cachedEntry(for: key) { return cached.coordinate }
        return try await pending.value(for: key) {
            try await self.load(url, key: key)
        }
    }

    private func cachedEntry(for key: String) -> Entry? {
        guard let index = cache.firstIndex(where: { $0.key == key }) else { return nil }
        let entry = cache.remove(at: index)
        cache.append(entry)
        return entry
    }

    private func load(_ url: URL, key: String) async throws -> PhotoCoordinate? {
        try Task.checkCancellation()
        if let cached = cachedEntry(for: key) { return cached.coordinate }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        // JPEG EXIF lives in the header. Avoid downloading a 100 MB original just for GPS.
        request.setValue("bytes=0-524287", forHTTPHeaderField: "Range")
        let (data, _) = try await BoundedDownload.read(request, session: session, limit: 512 * 1024, prefixOnly: true) { http in
            guard http.statusCode == 200 || (http.statusCode == 206 &&
                http.value(forHTTPHeaderField: "Content-Range")?.lowercased().hasPrefix("bytes 0-") == true)
            else { throw URLError(.badServerResponse) }
        }
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any] else { return nil }
        let value = Self.coordinate(from: properties)
        try Task.checkCancellation()
        // Only remember absence for a readable header. Never cache a failed transfer.
        cache.append(Entry(key: key, coordinate: value))
        if cache.count > 3 { cache.removeFirst() }
        return value
    }

    private static func coordinate(from properties: [String: Any]) -> PhotoCoordinate? {
        guard let gps = properties[kCGImagePropertyGPSDictionary as String] as? [String: Any],
              let lat = gps[kCGImagePropertyGPSLatitude as String] as? NSNumber,
              let lon = gps[kCGImagePropertyGPSLongitude as String] as? NSNumber else { return nil }
        let latitude = lat.doubleValue * ((gps[kCGImagePropertyGPSLatitudeRef as String] as? String) == "S" ? -1 : 1)
        let longitude = lon.doubleValue * ((gps[kCGImagePropertyGPSLongitudeRef as String] as? String) == "W" ? -1 : 1)
        guard latitude.isFinite, longitude.isFinite, abs(latitude) <= 90, abs(longitude) <= 180 else { return nil }
        let altitude = (gps[kCGImagePropertyGPSAltitude as String] as? NSNumber).map {
            $0.doubleValue * ((gps[kCGImagePropertyGPSAltitudeRef as String] as? NSNumber)?.intValue == 1 ? -1 : 1)
        }
        return PhotoCoordinate(latitude: latitude, longitude: longitude, altitude: altitude.flatMap(Photo.validAltitude), gps: true)
    }
}

@MainActor
final class PhotoGeography: ObservableObject {
    @Published private(set) var coordinate: PhotoCoordinate?
    @Published var mapCoordinate: PhotoCoordinate?
    @Published private(set) var altitude: Double?
    @Published private(set) var altitudeSource = ""
    @Published var address = ""
    @Published var place = ""
    private let photo: Photo
    private let geocoder = CLGeocoder()
    init(photo: Photo) {
        self.photo = photo
        if photo.hasCoordinate, let lat = photo.latitude, let lon = photo.longitude {
            coordinate = PhotoCoordinate(latitude: lat, longitude: lon, altitude: photo.altitude, gps: false)
        }
        altitude = photo.altitude; altitudeSource = photo.altitude == nil ? "" : "作品记录"
    }
    func resolveEXIF(config: ClientConfig?) async {
        guard !Task.isCancelled else { return }
        if coordinate?.gps != true, let url = config?.mediaURL(GalleryCatalogEngine.media(photo, detail: true).original),
           let exif = try? await PhotoGeoReader.shared.read(url), !Task.isCancelled, coordinate?.gps != true {
            coordinate = exif
            mapCoordinate = nil
            address = ""
            place = ""
            altitude = photo.altitude
            altitudeSource = photo.altitude == nil ? "" : "作品记录"
            if let value = exif.altitude { altitude = value; altitudeSource = "照片 EXIF" }
        }
    }

    func load(config: ClientConfig?) async {
        await resolveEXIF(config: config)
        guard !Task.isCancelled, let coordinate else { return }
        let point = coordinate.gpsPoint
        async let terrain: Void = loadTerrain(point)
        if address.isEmpty {
            do {
                let marks = try await geocoder.reverseGeocodeLocation(CLLocation(latitude: point.latitude, longitude: point.longitude))
                if !Task.isCancelled, address.isEmpty, let mark = marks.first {
                    address = [mark.country, mark.administrativeArea, mark.locality, mark.subLocality, mark.thoroughfare, mark.subThoroughfare]
                        .compactMap { $0 }.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }.joined()
                    place = [mark.thoroughfare, mark.subThoroughfare].compactMap { $0 }.joined()
                }
            } catch { }
        }
        await terrain
    }
    private func loadTerrain(_ coordinate: CLLocationCoordinate2D) async {
        guard altitude == nil, let url = URL(string: "https://api.open-meteo.com/v1/elevation?latitude=\(coordinate.latitude)&longitude=\(coordinate.longitude)") else { return }
        do {
            let (data, response) = try await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 12))
            guard !Task.isCancelled, (response as? HTTPURLResponse)?.statusCode == 200,
                  let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let value = (object["elevation"] as? [Double])?.first.flatMap(Photo.validAltitude), altitude == nil else { return }
            altitude = value; altitudeSource = "地形估算"
        } catch { }
    }
    func stop() { geocoder.cancelGeocode() }
}
