import Foundation
import XCTest
@testable import Pic4Pick

final class ImageDownloadTests: XCTestCase {
    func testBoundedPrefixAndCompleteResource() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ImageFixtureProtocol.self]
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        for path in ["streamed", "ignored-range"] {
            let request = URLRequest(url: try XCTUnwrap(URL(string: "https://images.example.invalid/\(path)")))
            let (prefix, _) = try await BoundedDownload.read(request, session: session, limit: 256, prefixOnly: true) { _ in }
            XCTAssertEqual(prefix.count, 256)
            do {
                _ = try await BoundedDownload.read(request, session: session, limit: 256) { _ in }
                XCTFail("Complete resources must not accept truncated bytes")
            } catch let error as ClientError {
                XCTAssertTrue(error.localizedDescription.contains("大小限制"))
            }
        }
    }

    func testGeographyRangeAndNegativeCache() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ImageFixtureProtocol.self]
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let reader = PhotoGeoReader(session: session)
        let url = try XCTUnwrap(URL(string: "https://images.example.invalid/partial"))
        let before = ImageFixtureProtocol.partialRequests.value
        for _ in 0..<2 {
            let point = try await reader.read(url)
            XCTAssertNil(point)
        }
        XCTAssertEqual(ImageFixtureProtocol.partialRequests.value, before + 1)
        let invalid = try XCTUnwrap(URL(string: "https://images.example.invalid/wrong-range"))
        for _ in 0..<2 {
            do {
                _ = try await reader.read(invalid)
                XCTFail("An invalid range must not be cached as a missing GPS tag")
            } catch let error as URLError {
                XCTAssertEqual(error.code, .badServerResponse)
            }
        }
    }

    func testGPSAndLegacyMapCoordinates() {
        let gps = PhotoCoordinate(latitude: 39.9, longitude: 116.4, altitude: nil, gps: true)
        let legacy = PhotoCoordinate(latitude: 39.9, longitude: 116.4, altitude: nil, gps: false)
        XCTAssertEqual(gps.gpsPoint.latitude, gps.latitude)
        XCTAssertEqual(gps.gpsPoint.longitude, gps.longitude)
        XCTAssertEqual(legacy.gpsPoint.latitude, 39.8986, accuracy: 0.0002)
        XCTAssertEqual(legacy.gpsPoint.longitude, 116.3938, accuracy: 0.0002)
    }

    func testRejectsExcessiveDeclaredAndStreamingSizes() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ImageFixtureProtocol.self]
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let download = ImageDownload(session: session, byteLimit: 256)
        for path in ["declared", "streamed"] {
            let url = try XCTUnwrap(URL(string: "https://images.example.invalid/\(path)"))
            do {
                _ = try await download.fetch(url)
                XCTFail("Oversized response was accepted")
            } catch let error as ClientError {
                XCTAssertTrue(error.localizedDescription.contains("大小限制"))
            }
        }
    }

    func testRejectsNonImageAndAcceptsSupportedImage() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ImageFixtureProtocol.self]
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let download = ImageDownload(session: session)
        let validURL = try XCTUnwrap(URL(string: "https://images.example.invalid/valid"))
        let (data, store) = try await download.fetch(validURL)
        XCTAssertEqual(data, ImageFixtureProtocol.pixel)
        XCTAssertFalse(store)
        let fakeURL = try XCTUnwrap(URL(string: "https://images.example.invalid/fake"))
        do {
            _ = try await download.fetch(fakeURL)
            XCTFail("A non-image body was accepted as an image")
        } catch let error as ClientError {
            XCTAssertTrue(error.localizedDescription.contains("图片格式"))
        }
    }
}

private final class RequestCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    func increment() { lock.withLock { count += 1 } }
    var value: Int { lock.withLock { count } }
}

private final class ImageFixtureProtocol: URLProtocol, @unchecked Sendable {
    static let partialRequests = RequestCounter()
    static let pixel = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==") ?? Data()

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "images.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url, let client else { return }
        var headers = ["Content-Type": "image/png", "Cache-Control": "no-store"]
        var status = 200
        let data: Data
        switch url.lastPathComponent {
        case "declared":
            headers["Content-Length"] = String(50 * 1024 * 1024)
            data = Data()
        case "streamed":
            data = Data(repeating: 0, count: 257)
        case "ignored-range":
            headers["Content-Length"] = "257"
            data = Data(repeating: 0, count: 257)
        case "partial", "wrong-range":
            guard request.value(forHTTPHeaderField: "Range") == "bytes=0-524287" else {
                return client.urlProtocol(self, didFailWithError: URLError(.badURL))
            }
            Self.partialRequests.increment()
            data = Self.pixel
            status = 206
            headers["Content-Range"] = url.lastPathComponent == "partial" ? "bytes 0-\(data.count - 1)/\(data.count)" : "bytes 1-2/3"
        case "valid":
            data = Self.pixel
        default:
            data = Data("not an image".utf8)
        }
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) else {
            return client.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
        }
        client.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if !data.isEmpty { client.urlProtocol(self, didLoad: data) }
        client.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
