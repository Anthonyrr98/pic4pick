import Foundation
import ImageIO
import CoreGraphics

actor SpatialDepthClient {
    private let config: ClientConfig
    private let session: URLSession
    private var cache: [(key: String, depth: SpatialDepth)] = []

    init(config: ClientConfig) {
        self.config = config
        // Signed URLs and depth bytes are never persisted to disk.
        let settings = URLSessionConfiguration.ephemeral
        settings.urlCache = nil
        settings.timeoutIntervalForRequest = 25
        settings.timeoutIntervalForResource = 65
        session = URLSession(configuration: settings)
    }

    private func request(_ url: URL, publicRead: Bool = false, body: Data? = nil, prefetch: Bool = false) -> URLRequest {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60)
        request.allowsConstrainedNetworkAccess = !prefetch
        if publicRead {
            request.setValue(config.publicKey, forHTTPHeaderField: "apikey")
            request.setValue("public", forHTTPHeaderField: "Accept-Profile")
            if !config.publicKey.hasPrefix("sb_publishable_") { request.setValue("Bearer " + config.publicKey, forHTTPHeaderField: "Authorization") }
        }
        if let body { request.httpMethod = "POST"; request.httpBody = body; request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        return request
    }

    private func fetch(_ request: URLRequest) async throws -> Data {
        try Task.checkCancellation()
        let (data, _) = try await BoundedDownload.read(request, session: session, limit: 1_048_576) { http in
            guard (200..<300).contains(http.statusCode) else { throw SpatialFailure.http(http.statusCode) }
        }
        return data
    }

    private func metadata(_ photoID: String, prefetch: Bool) async throws -> SpatialMetadata? {
        guard UUID(uuidString: photoID) != nil else { throw SpatialFailure.message("无效的照片编号。") }
        var components = URLComponents(string: config.supabaseURL + "/rest/v1/photo_spatial")
        components?.queryItems = [.init(name: "select", value: "photo_id,generation,status,storage_backend,depth_path,width,height"),
                          .init(name: "photo_id", value: "eq." + photoID), .init(name: "limit", value: "1")]
        guard let url = components?.url, ClientConfig.httpsURL(url.absoluteString) != nil else {
            throw SpatialFailure.message("空间照片服务地址无效。")
        }
        let rows = try JSONDecoder().decode([SpatialMetadata].self, from: await fetch(request(url, publicRead: true, prefetch: prefetch)))
        guard let row = rows.first else { return nil }
        guard row.photoID == photoID else { throw SpatialFailure.message("空间照片编号不匹配。") }
        return row
    }

    private func signedURL(_ row: SpatialMetadata, prefetch: Bool) async throws -> URL {
        let data: Data
        let raw: String
        if row.storageBackend == "oss" {
            guard let url = ClientConfig.httpsURL(config.apiBaseURL + "/api/photos/\(row.photoID)/spatial-depth") else {
                throw SpatialFailure.message("空间照片服务地址无效。")
            }
            data = try await fetch(request(url, prefetch: prefetch))
            struct Signature: Decodable { let signedUrl: String; let generation: String }
            let value = try JSONDecoder().decode(Signature.self, from: data)
            guard value.generation == row.generation else { throw SpatialFailure.message("照片已更新，请重新打开空间场景。") }
            raw = value.signedUrl
        } else {
            guard row.storageBackend == nil || row.storageBackend == "supabase" else { throw SpatialFailure.message("暂不支持此景深存储。") }
            guard let path = row.depthPath,
                  let url = ClientConfig.httpsURL(config.supabaseURL + "/storage/v1/object/sign/spatial-depth/" + path) else {
                throw SpatialFailure.message("景深存储地址无效。")
            }
            data = try await fetch(request(url,
                publicRead: true, body: Data("{\"expiresIn\":300}".utf8), prefetch: prefetch))
            struct Signature: Decodable { let signedURL: String }
            let value = try JSONDecoder().decode(Signature.self, from: data)
            raw = value.signedURL.hasPrefix("/") ? config.supabaseURL + "/storage/v1" + value.signedURL : value.signedURL
        }
        guard let url = ClientConfig.httpsURL(raw) else { throw SpatialFailure.message("景深链接无效。") }
        return url
    }

    func depth(photoID: String, poll: Bool, onPending: @escaping @Sendable () async -> Void = {}) async throws -> SpatialDepth? {
        let deadline = ContinuousClock.now.advanced(by: .seconds(30))
        while true {
            try Task.checkCancellation()
            guard let row = try await metadata(photoID, prefetch: !poll) else {
                // RLS returns no row for a hidden/removed photo. Do not reuse cached depth.
                cache.removeAll { $0.key.hasPrefix(photoID + ":") }
                if !poll { return nil }
                throw SpatialFailure.message("这张作品的空间数据尚不可用，请稍后重试。")
            }
            if row.status == "failed" { throw SpatialFailure.message("这张作品的空间效果暂未生成成功，请稍后再试。") }
            if row.status == "ready" {
                guard row.validReady, let width = row.width, let height = row.height else {
                    throw SpatialFailure.message("空间照片数据异常，请稍后重试。")
                }
                if let index = cache.firstIndex(where: { $0.key == row.cacheKey }) {
                    let cached = cache.remove(at: index)
                    if cached.depth.width == width && cached.depth.height == height { cache.append(cached); return cached.depth }
                }
                let png: Data
                do { png = try await fetch(request(try await signedURL(row, prefetch: !poll), prefetch: !poll)) }
                catch SpatialFailure.http(let code) where code == 401 || code == 403 {
                    // Refresh one expired signature, without an unbounded retry loop.
                    png = try await fetch(request(try await signedURL(row, prefetch: !poll), prefetch: !poll))
                }
                let depth = try Self.decode(png, width: width, height: height)
                try Task.checkCancellation()
                cache.removeAll { $0.key.hasPrefix(photoID + ":") }
                cache.append((row.cacheKey, depth))
                if cache.count > 3 { cache.removeFirst(cache.count - 3) }
                return depth
            }
            guard poll else { return nil }
            await onPending()
            guard ContinuousClock.now < deadline else { throw SpatialFailure.message("空间照片正在后台准备，请稍后重试。") }
            try await Task.sleep(for: .seconds(3))
        }
    }

    func clearCache() { cache.removeAll() }

    static func decode(_ data: Data, width: Int, height: Int) throws -> SpatialDepth {
        guard data.count <= 1_048_576, data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]),
              width > 0 && width <= 1024 && height > 0 && height <= 1024,
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              properties[kCGImagePropertyPixelWidth] as? Int == width,
              properties[kCGImagePropertyPixelHeight] as? Int == height,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw SpatialFailure.message("景深图尺寸或格式不匹配。") }
        var values = [UInt8](repeating: 0, count: width * height)
        let decoded = values.withUnsafeMutableBytes { bytes -> Bool in
            guard let context = CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            context.interpolationQuality = .none
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        guard decoded else { throw SpatialFailure.message("无法读取景深图。") }
        return SpatialDepth(width: width, height: height, values: values)
    }
}

enum SpatialFailure: LocalizedError {
    case message(String)
    case http(Int)
    var errorDescription: String? {
        switch self {
        case .message(let value): value
        case .http(let code): "空间照片读取失败（\(code)），请检查网络后重试。"
        }
    }
}
