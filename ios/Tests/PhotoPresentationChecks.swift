import Foundation

@main
struct PhotoPresentationChecks {
    static func main() {
        for card in [false, true] {
            for film in [false, true] {
                for detail in [false, true] {
                    let crop = PhotoPresentationPolicy.cropsImage(card: card, film: film, detail: detail)
                    precondition(crop == (card && !film && !detail))
                    if film || detail { precondition(!crop, "Film and detail images must retain the complete composition") }
                }
            }
        }
        for viewport in [320.0, 390, 430, 844, 1024] {
            let width = (viewport - 40 - 14) / 2
            let height = width / PhotoPresentationPolicy.cardAspectRatio
            precondition(abs(height / width - 4.0 / 3.0) < 0.00001)
        }
        let ids = (0..<10000).map(String.init)
        let pages = PhotoPageOrder(ids: ids)
        precondition(pages.neighbor(of: "0", offset: -1) == nil)
        precondition(pages.neighbor(of: "9999", offset: 1) == nil)
        precondition(pages.neighbor(of: "5000", offset: 0) == nil)
        precondition(pages.neighbor(of: "5000", offset: -1) == "4999")
        let refreshed = PhotoPageOrder(ids: ids.filter { $0 != "4999" })
        precondition(refreshed.index(of: "5000") == 4999)
        precondition(refreshed.neighbor(of: "5000", offset: -1) == "4998")
        precondition(refreshed.neighbor(of: "4999", offset: 1) == nil)
        print("Photo presentation checks passed: 3:4 cards, full film/detail composition, ordered paging and removals.")
    }
}
