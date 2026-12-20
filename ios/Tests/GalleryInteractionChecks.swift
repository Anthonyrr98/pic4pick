import Foundation

@main
struct GalleryInteractionChecks {
    static func main() throws {
        let id = "abc"
        let start = Date(timeIntervalSince1970: 1000)
        let ok = Data(#"{"success":true,"data":{"id":"ABC","likes":4}}"#.utf8)
        var likes = StoredLikes(liked: [])
        let first = likes.begin(id, count: 3, now: start)!
        precondition(first.count == 4 && first.operation.delta == 1)
        precondition(likes.finish(id, status: nil, data: nil) == .uncertain)
        let bytes = try JSONEncoder().encode(likes)
        likes = try JSONDecoder().decode(StoredLikes.self, from: bytes)
        for (status, data) in [(500, ok), (200, Data()), (200, Data(#"{"success":true,"data":{"id":"wrong","likes":4}}"#.utf8))] {
            let retry = likes.begin(id, count: 4, now: start.addingTimeInterval(60))!
            precondition(retry.count == 4 && retry.operation.id == first.operation.id)
            precondition(likes.finish(id, status: status, data: data) == .uncertain)
        }
        precondition(likes.finish(id, status: 200, data: ok) == .confirmed(4))
        precondition(likes.liked.contains(id) && likes.pending.isEmpty)
        for status in [400, 404, 409] {
            let undo = likes.begin(id, count: 4, now: start)!
            precondition(undo.count == 3 && undo.operation.delta == -1)
            precondition(likes.finish(id, status: status, data: nil) == .rejected)
            precondition(likes.liked.contains(id) && likes.pending.isEmpty)
        }
        let expired = likes.begin(id, count: 0, now: start)!
        precondition(expired.count == 0)
        precondition(likes.begin(id, count: 4, now: start.addingTimeInterval(604800)) == nil)
        precondition(likes.pending.isEmpty && likes.liked.contains(id))
        precondition(likes.begin(id, count: 5)!.operation.id != expired.operation.id)
        precondition(likes.finish(id, status: 200, data: ok) == .confirmed(4))
        precondition(likes.liked.isEmpty)
        precondition(likes.begin(id, count: Int.max)!.count == Int.max)

        let preset = "VITE_MAP_STYLE_PRESET"
        let defaults: [String: JSONValue] = [preset: .string("default"), "token": .string("bundled")]
        func style(_ status: Int, _ json: String) -> [String: JSONValue]? {
            PublicMapStyle.replacement(status: status, data: Data(json.utf8), defaults: defaults)
        }
        precondition(style(503, #"{"data":{}}"#) == nil && style(200, "{}") == nil)
        precondition(style(200, #"{"data":{}}"#) == defaults)
        let cloud = style(200, #"{"data":{"VITE_MAP_STYLE_PRESET":"dark","token":"new"}}"#)
        precondition(cloud?[preset] == .string("dark") && cloud?["token"] == defaults["token"])
        precondition(style(200, #"{"data":{"VITE_AMAP_MAP_STYLE":"gray"}}"#)?[preset] == nil)
        print("Gallery interaction checks passed")
    }
}
