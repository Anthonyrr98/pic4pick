import Foundation

@main
struct AppNavigationChecks {
    static func main() {
        precondition(AppSection.allCases.map(\.rawValue) == [0, 1])
        precondition(AppSection.allCases.map(\.title) == ["图库", "发现"])
        precondition(Set(AppSection.allCases.map(\.symbol)).count == 2)
        precondition(AppSection(rawValue: 2) == nil && AppSection(rawValue: 3) == nil)
        let forward = GallerySwipeLayout(origin: 1, destination: 2, startPosition: 0.5, startTranslation: -12)
        precondition(forward.pages == 0...2)
        precondition(forward.position(translation: -12, signedWidth: 400) == 0.5)
        precondition(forward.position(translation: -212, signedWidth: 400) == 1)
        precondition(forward.position(translation: -1_212, signedWidth: 400) == 2)
        let reverse = GallerySwipeLayout(origin: 1, destination: 0, startPosition: 0.5, startTranslation: 12)
        precondition(reverse.pages == 0...1)
        precondition(reverse.position(translation: 12, signedWidth: 400) == 0.5)
        precondition(reverse.position(translation: 112, signedWidth: 400) == 0.25)
        let mirrored = GallerySwipeLayout(origin: 1, destination: 0, startPosition: 0.5, startTranslation: -12)
        precondition(mirrored.position(translation: -112, signedWidth: -400) == 0.25)
        precondition(GallerySwipeLayout.destination(from: 0, step: -1, count: 5) == nil)
        precondition(GallerySwipeLayout.destination(from: 4, step: 1, count: 5) == nil)
        precondition(GallerySwipeLayout.destination(from: 3, step: 1, count: 5) == 4)
        print("Gallery swipe checks passed: continuous re-grab, reversal, RTL, and category bounds.")
        print("App navigation checks passed: stable gallery and explore tab definitions.")
    }
}
