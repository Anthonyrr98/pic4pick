import Foundation
import XCTest
@testable import Pic4Pick

final class GalleryRefreshTests: XCTestCase {
    func testLikesNeverInvalidateCatalogButUnpublishingStillDoes() async throws {
        let endpoint = "https://gallery-refresh.example.invalid"
        let config = ClientConfig(supabaseURL: endpoint, publicKey: "sb_publishable_fixture",
            apiBaseURL: endpoint, websiteURL: endpoint, mediaBaseURL: endpoint)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [GalleryFixtureProtocol.self]
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let reader = GalleryReader(session: session, cacheURL: nil)
        let catalog = UUID(), changed = UUID()
        let first = UUID(), second = UUID(), third = UUID(), fourth = UUID(), fifth = UUID()
        let id = "00000000-0000-0000-0000-000000000001"
        let other = "00000000-0000-0000-0000-000000000002"
        let mismatched = UUID()
        let original = """
        [{"id":"\(id)","image_url":"https://images.example.invalid/test.jpg",
          "status":"approved","hidden":false,"title":"Original","likes":1}]
        """
        let fixture = GalleryFixtureProtocol.fixture
        fixture.prepare([
            // A like arrives during a full read and another during the first counts read.
            .revision(first, catalog), .page(original), .page("[]", after: id), .revision(second, catalog),
            .revision(second, catalog), .counts(id, 2), .countsEnd(after: id), .revision(third, catalog),
            .revision(third, catalog), .counts(id, 3), .countsEnd(after: id), .revision(third, catalog),
            .revision(third, catalog),
            // A matching row count alone does not verify membership.
            .revision(mismatched, catalog), .counts(other, 10), .countsEnd(after: other),
            .revision(mismatched, catalog), .page(original), .page("[]", after: id), .revision(mismatched, catalog),
            // Removing the photo while the counts page is in flight requires a full retry.
            .revision(fourth, catalog), .counts(id, 4), .countsEnd(after: id), .revision(fifth, changed),
            .revision(fifth, changed), .page("[]"), .revision(fifth, changed)
        ])
        for (index, token) in [first, second, third, third].enumerated() {
            let (snapshot, _) = try await reader.fetch(config: config, generation: 0)
            XCTAssertEqual(snapshot.revision, token)
            XCTAssertEqual(snapshot.catalogRevision, catalog)
            XCTAssertEqual(snapshot.photos.map(\.title), ["Original"])
            XCTAssertEqual(snapshot.photos.map(\.likes), [min(3, index + 1)])
            await reader.save(snapshot, generation: 0)
        }
        let (reloaded, _) = try await reader.fetch(config: config, generation: 0)
        XCTAssertEqual(reloaded.photos.map(\.id), [id])
        XCTAssertEqual(reloaded.photos.map(\.likes), [1])
        await reader.save(reloaded, generation: 0)
        let (removed, _) = try await reader.fetch(config: config, generation: 0)
        XCTAssertEqual(removed.catalogRevision, changed)
        XCTAssertTrue(removed.photos.isEmpty)
        XCTAssertTrue(fixture.matchedEveryRequest)
    }

    func testRefreshReusesOnlyAVerifiedSnapshot() async throws {
        let endpoint = "https://gallery-refresh.example.invalid"
        let config = ClientConfig(supabaseURL: endpoint, publicKey: "sb_publishable_fixture",
            apiBaseURL: endpoint, websiteURL: endpoint, mediaBaseURL: endpoint)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [GalleryFixtureProtocol.self]
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let url = directory.appendingPathComponent("gallery.json")
        let reader = GalleryReader(session: session, cacheURL: url)
        let firstRevision = UUID(), editedRevision = UUID(), removedRevision = UUID(), emptyRevision = UUID()
        let photoID = "00000000-0000-0000-0000-000000000001"
        func photo(_ title: String) -> String {
            """
            [{"id":"\(photoID)","image_url":"https://images.example.invalid/photo.jpg",
              "status":"approved","hidden":false,"title":"\(title)"}]
            """
        }

        func page(_ range: ClosedRange<Int>) -> String {
            "[" + range.map { index in
                photo("Photo \(index)").dropFirst().dropLast()
                    .replacingOccurrences(of: photoID, with: String(format: "00000000-0000-0000-0000-%012d", index))
            }.joined(separator: ",") + "]"
        }
        let cursor200 = "00000000-0000-0000-0000-000000000200"
        let cursor201 = "00000000-0000-0000-0000-000000000201"
        let cursor400 = "00000000-0000-0000-0000-000000000400"
        let cursor401 = "00000000-0000-0000-0000-000000000401"
        let fixture = GalleryFixtureProtocol.fixture
        fixture.prepare([
            .revision(firstRevision), .page(photo("Original")), .page("[]", after: photoID), .revision(firstRevision),
            .revision(firstRevision),
            .revision(firstRevision),
            // Page one still contains a photo that disappears during this read.
            .revision(editedRevision), .page(page(1...200)), .page(page(201...400), after: cursor200),
            .page(page(401...401), after: cursor400), .page("[]", after: cursor401), .revision(removedRevision),
            .revision(removedRevision), .page(page(2...201)), .page(page(202...401), after: cursor201),
            .page("[]", after: cursor401), .revision(removedRevision),
            .revision(emptyRevision), .page("[]"), .revision(emptyRevision), .revision(emptyRevision),
            .revision(firstRevision), .page("[]"), .revision(editedRevision),
            .revision(editedRevision), .page("[]"), .revision(firstRevision),
            .revision(firstRevision), .page("[]"), .revisionUnavailable, .revisionUnavailable,
            .revisionUnavailable, .page(photo("Fallback")), .page("[]", after: photoID)
        ])

        let (initial, _) = try await reader.fetch(config: config, generation: 0)
        XCTAssertEqual(initial.revision, firstRevision)
        XCTAssertEqual(initial.photos.map(\.title), ["Original"])
        await reader.save(initial, generation: 0)

        let (unchanged, _) = try await reader.fetch(config: config, generation: 0)
        XCTAssertEqual(unchanged.photos, initial.photos)
        XCTAssertGreaterThanOrEqual(unchanged.fetchedAt, initial.fetchedAt)
        await reader.save(unchanged, generation: 0)

        let restarted = GalleryReader(session: session, cacheURL: url)
        let restored = await restarted.cached(source: endpoint, generation: 0)
        XCTAssertEqual(restored?.0.revision, firstRevision)
        let (validated, _) = try await restarted.fetch(config: config, generation: 0)
        XCTAssertEqual(validated.photos, initial.photos)

        let (removed, _) = try await restarted.fetch(config: config, generation: 0)
        XCTAssertEqual(removed.photos.count, 400)
        XCTAssertFalse(removed.photos.contains { $0.id == photoID })
        XCTAssertEqual(removed.revision, removedRevision)
        await restarted.save(removed, generation: 0)
        let (empty, _) = try await restarted.fetch(config: config, generation: 0)
        XCTAssertTrue(empty.photos.isEmpty)
        await restarted.save(empty, generation: 0)
        let (stillEmpty, _) = try await restarted.fetch(config: config, generation: 0)
        XCTAssertTrue(stillEmpty.photos.isEmpty)
        XCTAssertEqual(stillEmpty.revision, emptyRevision)

        for _ in 0..<2 {
            do {
                _ = try await restarted.fetch(config: config, generation: 0)
                XCTFail("Must not publish an inconsistent or unconfirmed retry")
            } catch let error as ClientError {
                XCTAssertTrue(error.localizedDescription.contains("确认完整列表"))
            }
            let disk = await restarted.cached(source: endpoint, generation: 0)
            XCTAssertEqual(disk?.0.fetchedAt, empty.fetchedAt)
        }

        let (fallback, _) = try await restarted.fetch(config: config, generation: 0)
        XCTAssertEqual(fallback.photos.map(\.title), ["Fallback"])
        XCTAssertNil(fallback.revision)
        XCTAssertTrue(fixture.matchedEveryRequest)
    }
}

private final class GalleryRefreshFixture: @unchecked Sendable {
    struct Reply: Sendable {
        let table: String
        let cursor: String?
        let status: Int
        let body: String
        var countsOnly = false

        static func revision(_ value: UUID, _ catalog: UUID? = nil) -> Self {
            let field = catalog.map { ",\"catalog_revision\":\"\($0)\"" } ?? ""
            return .init(table: "ios_gallery_revision", cursor: nil, status: 200, body: "[{\"revision\":\"\(value)\"\(field)}]")
        }

        static let revisionUnavailable = Self(table: "ios_gallery_revision", cursor: nil, status: 404, body: "{}")

        static func page(_ body: String, after id: String? = nil) -> Self {
            .init(table: "photos", cursor: id.map { "gt.\($0)" }, status: 200, body: body)
        }

        static func counts(_ id: String, _ likes: Int) -> Self {
            .init(table: "photos", cursor: nil, status: 200,
                  body: "[{\"id\":\"\(id)\",\"likes\":\(likes)}]", countsOnly: true)
        }

        static func countsEnd(after id: String) -> Self {
            .init(table: "photos", cursor: "gt." + id, status: 200, body: "[]", countsOnly: true)
        }
    }

    private let lock = NSLock()
    private var replies: ArraySlice<Reply> = []
    private var unexpectedRequest = false
    var matchedEveryRequest: Bool { lock.withLock { replies.isEmpty && !unexpectedRequest } }

    func prepare(_ replies: [Reply]) {
        lock.withLock {
            self.replies = replies[...]
            unexpectedRequest = false
        }
    }

    func response(to request: URLRequest) throws -> Reply {
        let url = request.url
        let items = url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) }?.queryItems
        func value(_ name: String) -> String? { items?.first(where: { $0.name == name })?.value }
        return try lock.withLock {
            guard let reply = replies.popFirst(), url?.path == "/rest/v1/" + reply.table, value("id") == reply.cursor,
                  reply.countsOnly == (value("select") == "id,likes"),
                  reply.table != "photos" || (value("status") == "eq.approved" && value("hidden") == "eq.false"),
                  reply.table != "ios_gallery_revision" || value("select") == "*",
                  request.cachePolicy == .reloadIgnoringLocalCacheData,
                  request.value(forHTTPHeaderField: "Cache-Control") == "no-cache" else {
                unexpectedRequest = true
                throw URLError(.badServerResponse)
            }
            return reply
        }
    }
}

private final class GalleryFixtureProtocol: URLProtocol {
    static let fixture = GalleryRefreshFixture()

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "gallery-refresh.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        do {
            let reply = try Self.fixture.response(to: request)
            guard let client, let url = request.url,
                  let response = HTTPURLResponse(url: url, statusCode: reply.status, httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]) else { throw URLError(.badServerResponse) }
            client.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client.urlProtocol(self, didLoad: Data(reply.body.utf8))
            client.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }

    override func stopLoading() {}
}
