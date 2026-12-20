import XCTest

final class GalleryLaunchTests: XCTestCase {
    @MainActor func testGalleryHeaderShowsSearchWithoutPrivacyShortcut() {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.buttons["搜索作品"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.descendants(matching: .any)["privacyPolicy"].firstMatch.exists)
    }

    @MainActor func testGallerySearchClearsAndCloses() {
        let app = XCUIApplication()
        app.launch()
        let search = app.buttons["搜索作品"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        let field = app.textFields["gallerySearch"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("  Nikon FM2  ")
        app.buttons["清空搜索"].tap()
        XCTAssertFalse(app.buttons["清空搜索"].exists)
        app.buttons["关闭搜索"].tap()
        XCTAssertTrue(field.waitForNonExistence(timeout: 5))
    }

    @MainActor func testDiscoverySearchAtLargeType() {
        let app = XCUIApplication()
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        let explore = app.buttons["bottom-tab-1"]
        XCTAssertTrue(explore.waitForExistence(timeout: 10))
        explore.tap()
        let field = app.textFields["locationSearch"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("Hangzhou")
        let clear = app.buttons["清空地点搜索"]
        XCTAssertTrue(clear.waitForExistence(timeout: 5))
        clear.tap()
        XCTAssertTrue(clear.waitForNonExistence(timeout: 5))
    }
}
