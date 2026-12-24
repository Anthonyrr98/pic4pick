import Foundation

@main struct WelcomeParticleChecks {
    static func main() {
        let width = 360, height = 780
        let source = Data(repeating: 255, count: width * height * 4)
        let effect = WelcomeParticles(width: width, height: height, poster: source)
        precondition(effect.frame(progress: 0, reduceMotion: false) == source)
        precondition(effect.frame(progress: 1, reduceMotion: false).allSatisfy { $0 == 0 })
        let middle = effect.frame(progress: 0.5, reduceMotion: false)
        let still = effect.frame(progress: 0.5, reduceMotion: true)
        precondition(middle != still)
        precondition(middle == effect.frame(progress: 0.5, reduceMotion: false))
        // Require separate, visible moving grains, not a uniform opacity transition.
        var detached = 0, empty = 0, opaque = 0
        for i in stride(from: 3, to: middle.count, by: 4) {
            if middle[i] == 0 { empty += 1 }
            if middle[i] == 255 { opaque += 1 }
            if middle[i] > 100 && still[i] == 0 { detached += 1 }
        }
        precondition(empty > width * height / 4 && opaque > 1000 && detached > 1000)
        print("Welcome checks passed: \(detached) moving pixels outside stationary grains, \(empty) transparent pixels.")
    }
}
