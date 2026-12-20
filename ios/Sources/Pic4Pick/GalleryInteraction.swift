import Foundation

private struct PhotoLikeResponse: Decodable {
    struct Result: Decodable {
        let id: String
        let likes: Int
    }

    let success: Bool
    let data: Result
}

struct PendingLikeOperation: Codable {
    let id: UUID
    let delta: Int
    let createdAt: Date
}

// Keep the v2 defaults payload compatible across launches. In-flight state lives only in memory.
struct StoredLikes: Codable {
    var liked: Set<String>
    var pending: [String: PendingLikeOperation] = [:]

    enum Outcome: Equatable {
        case confirmed(Int), rejected, uncertain
    }

    mutating func begin(_ id: String, count: Int, now: Date = Date()) -> (operation: PendingLikeOperation, count: Int)? {
        if let prior = pending[id] {
            guard now.timeIntervalSince(prior.createdAt) < 7 * 24 * 60 * 60 else {
                pending.removeValue(forKey: id)
                return nil
            }
            // A refresh may already include this operation even if its response was lost.
            return (prior, count)
        }
        let operation = PendingLikeOperation(id: UUID(), delta: liked.contains(id) ? -1 : 1, createdAt: now)
        pending[id] = operation
        let (next, overflow) = count.addingReportingOverflow(operation.delta)
        return (operation, overflow ? count : max(0, next))
    }

    mutating func finish(_ id: String, status: Int?, data: Data?) -> Outcome {
        guard let operation = pending[id] else { return .uncertain }
        if status == 400 || status == 404 || status == 409 {
            pending.removeValue(forKey: id)
            return .rejected
        }
        guard let status, (200..<300).contains(status), let data,
              let result = try? JSONDecoder().decode(PhotoLikeResponse.self, from: data),
              result.success, result.data.id.lowercased() == id.lowercased(), result.data.likes >= 0 else {
            return .uncertain
        }
        if operation.delta < 0 { liked.remove(id) } else { liked.insert(id) }
        pending.removeValue(forKey: id)
        return .confirmed(result.data.likes)
    }
}

enum PublicMapStyle {
    // nil leaves the active style alone. A successful empty response explicitly restores defaults.
    static func replacement(status: Int?, data: Data, defaults defaultMapConfig: [String: JSONValue]) -> [String: JSONValue]? {
        struct Response: Decodable { let data: [String: String] }
        guard status == 200, let result = try? JSONDecoder().decode(Response.self, from: data) else { return nil }
        let cloud = result.data.filter { !$0.value.isEmpty }
        let allowed = ["VITE_MAP_STYLE_PRESET", "VITE_MAP_USE_AMAP_SDK", "VITE_AMAP_MAP_STYLE", "VITE_GAODE_RASTER_STYLE"]
        var next = defaultMapConfig
        for key in allowed {
            if let value = cloud[key] { next[key] = .string(value) }
        }
        // Legacy overrides can select an engine or theme without a preset ID.
        if cloud["VITE_MAP_STYLE_PRESET"] == nil,
           cloud["VITE_MAP_USE_AMAP_SDK"] != nil || cloud["VITE_AMAP_MAP_STYLE"] != nil {
            next.removeValue(forKey: "VITE_MAP_STYLE_PRESET")
        }
        return next
    }
}
