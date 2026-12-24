import XCTest

final class GalleryLaunchTests: XCTestCase {
    @MainActor private func launchGallery(arguments: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments += arguments
        app.launch()
        XCTAssertFalse(app.buttons["welcomeExplore"].exists)
        XCTAssertTrue(app.tabBars.buttons["图库"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.otherElements["welcomeScreen"].exists)
        return app
    }

    @MainActor func testWelcomeStaysDismissedAfterForegrounding() {
        let app = launchGallery()
        XCTAssertTrue(app.tabBars.buttons["图库"].waitForExistence(timeout: 5))
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(app.tabBars.buttons["图库"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.otherElements["welcomeScreen"].exists)
    }

    @MainActor func testGalleryHeaderShowsSearchWithoutPrivacyShortcut() {
        let app = launchGallery()
        XCTAssertTrue(app.buttons["搜索作品"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.descendants(matching: .any)["privacyPolicy"].firstMatch.exists)
    }

    @MainActor func testGallerySearchClearsAndCloses() {
        let app = launchGallery()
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
        let app = launchGallery(arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        let tabs = app.tabBars.firstMatch
        let gallery = tabs.buttons["图库"]
        let explore = tabs.buttons["发现"]
        XCTAssertTrue(explore.waitForExistence(timeout: 10))
        XCTAssertTrue(gallery.isSelected)
        explore.tap()
        XCTAssertTrue(explore.isSelected)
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
