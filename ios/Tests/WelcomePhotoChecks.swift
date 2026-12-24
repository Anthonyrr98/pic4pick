import Foundation

@main struct WelcomePhotoChecks {
    static func main() async throws {
        let site = "https://example.com"
        let config = ClientConfig(supabaseURL: site, publicKey: "fixture", apiBaseURL: site,
                                  websiteURL: site, mediaBaseURL: site)
        let bucket = "https://pic4pick.oss-cn-beijing.aliyuncs.com"
        let legacy = "https://websiteanthony.oss-cn-beijing.aliyuncs.com/pic4pick/2025/pre/old.JPG"
        func source(_ preview: String, status: String = "approved", hidden: Bool = false) throws -> URL? {
            let data = try JSONSerialization.data(withJSONObject: [
                "id": "fixture", "image_url": bucket + "/origin/full.bmp", "category": "film",
                "thumbnail_url": preview, "status": status, "hidden": hidden
            ])
            return WelcomePhoto.source(for: try JSONDecoder().decode(Photo.self, from: data), config: config)
        }
        let hidden = try source(legacy, hidden: true)
        let pending = try source(legacy, status: "pending")
        precondition(hidden == nil && pending == nil)
        let vertical = try source(bucket + "/ore/hd/portrait.jpg")!
        let horizontal = try source(legacy)!
        let original = try source(bucket + "/ore/thumb.bmp")!
        precondition(horizontal.absoluteString == legacy && original.path == "/origin/full.bmp")
        let measure: @Sendable (URL) async -> CGSize? = { url in
            precondition(url.query?.contains("w_120") == true)
            if url.path == vertical.path { return CGSize(width: 120, height: 180) }
            if url.path == horizontal.path { return CGSize(width: 120, height: 80) }
            return nil
        }
        let sources = [original, vertical, horizontal]
        let phone = await WelcomePhoto.select(from: sources, portrait: true, measure: measure)
        let wide = await WelcomePhoto.select(from: sources, portrait: false, measure: measure)
        let none = await WelcomePhoto.select(from: [original, horizontal], portrait: true, measure: measure)
        precondition(phone?.path == "/ore/hd/portrait.jpg" && phone?.query?.contains("w_1080") == true)
        precondition(wide?.path == horizontal.path && wide?.query?.contains("w_1800") == true)
        precondition(none == nil && !WelcomePhoto.matches(CGSize(width: 1, height: 1), portrait: true))
        print("Welcome photo checks passed: public film, hidden/pending, orientation, HD, legacy, fallback.")
    }
}
