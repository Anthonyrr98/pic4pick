import Foundation

enum WelcomePhoto {
    static func source(for photo: Photo, config: ClientConfig) -> URL? {
        guard photo.isPublic else { return nil }
        // Older originals are too large for OSS transforms. Use the gallery's
        // correctly oriented 2560px preview for these, and HD scans when available.
        if let preview = config.mediaURL(photo.thumbnailURL),
           preview.path.hasPrefix("/ore/hd/") || preview.host == "websiteanthony.oss-cn-beijing.aliyuncs.com" {
            return preview
        }
        return config.mediaURL(photo.imageURL)
    }

    static func resized(_ source: URL, width: Int) -> URL {
        guard source.host?.hasSuffix(".aliyuncs.com") == true,
              var parts = URLComponents(url: source, resolvingAgainstBaseURL: false) else { return source }
        let quality = width == 120 ? 60 : 82
        parts.queryItems = [URLQueryItem(name: "x-oss-process",
            value: "image/resize,w_\(width),m_lfit/quality,q_\(quality)/format,webp")]
        return parts.url ?? source
    }

    static func matches(_ size: CGSize, portrait: Bool) -> Bool {
        portrait ? size.height > size.width : size.width > size.height
    }

    // Race three tiny previews at a time. Only download one large image.
    static func select(from sources: [URL], portrait: Bool,
                       measure: @escaping @Sendable (URL) async -> CGSize?) async -> URL? {
        var candidates = sources.shuffled().prefix(12)
        while !candidates.isEmpty && !Task.isCancelled {
            let batch = candidates.prefix(3)
            candidates = candidates.dropFirst(batch.count)
            let winner = await withTaskGroup(of: URL?.self) { group -> URL? in
                for url in batch {
                    group.addTask {
                        guard let size = await measure(resized(url, width: 120)),
                              matches(size, portrait: portrait) else { return nil }
                        return url
                    }
                }
                for await result in group {
                    if let result {
                        group.cancelAll()
                        return result
                    }
                }
                return nil
            }
            if let winner { return resized(winner, width: portrait ? 1080 : 1800) }
        }
        return nil
    }
}
