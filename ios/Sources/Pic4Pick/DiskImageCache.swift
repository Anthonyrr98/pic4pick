import Dispatch
import Foundation

// All access to the mutable cache runs on one FIFO queue. A subsequent read
// sees an enqueued write, but the decoder need not wait for persistence or LRU.
final class ImageDiskStore: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.rlzhao.pic4pick.image-disk", qos: .utility)
    private var cache: DiskImageCache
    // Backlogged writes retain compressed downloads. Skip optional persistence
    // beyond one full batch of the downloader's four concurrent requests.
    private let writeSlots = DispatchSemaphore(value: 4)

    init(cache: DiskImageCache = DiskImageCache()) {
        self.cache = cache
    }

    func data(forKey key: String, maxBytes: Int) async -> Data? {
        await withCheckedContinuation { continuation in
            queue.async {
                continuation.resume(returning: self.cache.data(forKey: key, maxBytes: maxBytes))
            }
        }
    }

    func enqueue(_ data: Data, forKey key: String) {
        guard writeSlots.wait(timeout: .now()) == .success else { return }
        let now = Date()
        queue.async {
            defer { self.writeSlots.signal() }
            self.cache.store(data, forKey: key, now: now)
        }
    }
}

// Compressed downloads share one source across all display sizes.
struct DiskImageCache {
    let directory: URL?
    let capacity: Int
    let maxAge: TimeInterval
    private struct Entry {
        let size: Int
        let storedAt: Date
        var usedAt: Date
    }
    private var entries: [String: Entry] = [:]
    private var indexed = false
    private var totalBytes = 0
    private var bytesSinceTrim = 0

    private struct Metadata: Codable {
        let storedAt: Date
        let byteCount: Int
    }

    init(directory: URL? = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
        .appendingPathComponent("pic4pick-images-v1", isDirectory: true),
        capacity: Int = 512 * 1024 * 1024, maxAge: TimeInterval = 7 * 24 * 60 * 60) {
        self.directory = directory
        self.capacity = capacity
        self.maxAge = maxAge
    }

    mutating func data(forKey key: String, now: Date = Date(), maxBytes: Int = .max) -> Data? {
        guard let file = fileURL(key) else { return nil }
        guard let metadataData = try? Data(contentsOf: file.appendingPathExtension("json")),
              let metadata = try? JSONDecoder().decode(Metadata.self, from: metadataData),
              now.timeIntervalSince(metadata.storedAt) >= 0,
              now.timeIntervalSince(metadata.storedAt) < maxAge,
              metadata.byteCount <= maxBytes,
              (try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) == metadata.byteCount,
              let data = try? Data(contentsOf: file), data.count == metadata.byteCount else {
            remove(key)
            return nil
        }
        // Modification time tracks use; storedAt remains unchanged for expiry.
        try? FileManager.default.setAttributes([.modificationDate: now], ofItemAtPath: file.path)
        entries[key]?.usedAt = now
        return data
    }

    mutating func store(_ data: Data, forKey key: String, now: Date = Date()) {
        guard let directory, let file = fileURL(key) else { return }
        guard !data.isEmpty, data.count <= capacity else { remove(key); return }
        do {
            if !FileManager.default.fileExists(atPath: directory.path) {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                // The OS may have removed the entire cache between requests.
                entries.removeAll()
                totalBytes = 0
                indexed = true
            }
            let metadata = try JSONEncoder().encode(Metadata(storedAt: now, byteCount: data.count))
            try data.write(to: file, options: .atomic)
            try metadata.write(to: file.appendingPathExtension("json"), options: .atomic)
            try FileManager.default.setAttributes([.modificationDate: now], ofItemAtPath: file.path)
            let firstWrite = !indexed
            if firstWrite { loadIndex(now: now) }
            let size = data.count + metadata.count
            record(key, Entry(size: size, storedAt: now, usedAt: now))
            bytesSinceTrim += size
            let reserve = capacity >= 64 * 1024 * 1024 ? 8 * 1024 * 1024 : 0
            if firstWrite || bytesSinceTrim >= reserve || totalBytes > capacity {
                trim(now: now, target: capacity - reserve)
                bytesSinceTrim = 0
            }
        } catch {
            // A full disk or a system cache purge must not prevent viewing.
            remove(key)
        }
    }

    private mutating func record(_ key: String, _ entry: Entry) {
        let previous = entries.updateValue(entry, forKey: key)
        totalBytes += entry.size - (previous?.size ?? 0)
    }

    private mutating func remove(_ key: String) {
        guard let file = fileURL(key) else { return }
        if let removed = entries.removeValue(forKey: key) { totalBytes -= removed.size }
        try? FileManager.default.removeItem(at: file)
        try? FileManager.default.removeItem(at: file.appendingPathExtension("json"))
    }

    private func fileURL(_ key: String) -> URL? {
        // Callers use a SHA-256 digest, never raw URLs or photo titles as paths.
        guard !key.isEmpty, key.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { return nil }
        return directory?.appendingPathComponent(key).appendingPathExtension("image")
    }

    // Rebuild once after launch. Subsequent trims operate on metadata in memory.
    private mutating func loadIndex(now: Date) {
        let manager = FileManager.default
        guard let directory, let files = try? manager.contentsOfDirectory(at: directory,
            includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey], options: .skipsHiddenFiles) else { return }
        entries.removeAll(keepingCapacity: true)
        totalBytes = 0
        for file in files where file.pathExtension == "image" {
            let key = file.deletingPathExtension().lastPathComponent
            guard fileURL(key) != nil, let bytes = try? Data(contentsOf: file.appendingPathExtension("json")),
                  let metadata = try? JSONDecoder().decode(Metadata.self, from: bytes),
                  now.timeIntervalSince(metadata.storedAt) >= 0,
                  now.timeIntervalSince(metadata.storedAt) < maxAge,
                  let values = try? file.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey]),
                  values.fileSize == metadata.byteCount else { remove(key); continue }
            record(key, Entry(size: metadata.byteCount + bytes.count, storedAt: metadata.storedAt,
                              usedAt: values.contentModificationDate ?? .distantPast))
        }
        indexed = true
    }

    private mutating func trim(now: Date, target: Int) {
        let expired = entries.compactMap { key, entry in
            let age = now.timeIntervalSince(entry.storedAt)
            return age < 0 || age >= maxAge ? key : nil
        }
        for key in expired { remove(key) }
        guard totalBytes > target else { return }
        for entry in entries.sorted(by: { $0.value.usedAt < $1.value.usedAt }) {
            guard totalBytes > target else { break }
            remove(entry.key)
        }
    }
}
