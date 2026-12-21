// SPDX-License-Identifier: MIT
import Foundation
import CryptoKit

// A path only becomes reusable after the native Save As panel accepts it.
// Identifiers live for one tab in one window. No paths enter the web view,
// project documents, preferences or the provider context.
final class DocumentWriter {
    enum Outcome {
        case saved
        case chooseAgain
        case failed(Error)
    }
    struct Destination {
        let url:URL
        let digest:SHA256.Digest
        let length:Int
        let canonicalPath:String
        init(url:URL, data:Data) {
            self.url = url
            canonicalPath = url.resolvingSymlinksInPath().standardizedFileURL.path
            digest = SHA256.hash(data:data)
            length = data.count
        }
        func matches(_ proposed:URL) throws -> Bool {
            guard url.standardizedFileURL == proposed.standardizedFileURL,
                  url.resolvingSymlinksInPath().standardizedFileURL.path == canonicalPath else { return false }
            let values = try proposed.resourceValues(forKeys:[.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard values.isRegularFile == true, values.isSymbolicLink != true,
                  values.fileSize == length else { return false }
            let input = try FileHandle(forReadingFrom:proposed)
            defer { try? input.close() }
            var current = SHA256(), seen = 0
            while let chunk = try input.read(upToCount:262144), !chunk.isEmpty {
                seen += chunk.count
                if seen > length { return false }
                current.update(data:chunk)
            }
            return seen == length && current.finalize() == digest
        }
    }
    private var destinations:[String:Destination] = [:]
    private let queue = DispatchQueue(label:"local.reversemaxxing.files",qos:.userInitiated)

    func forget(_ key:String) { destinations.removeValue(forKey:key) }

    func savedURL(for key:String, name:String) -> URL? {
        guard let saved = destinations[key], saved.url.lastPathComponent == name else { return nil }
        return saved.url
    }

    // A coordinated Save verifies the previous bytes immediately before
    // replacement. A missing, moved, renamed or externally edited file must
    // go back through native confirmation. Only a successful write advances
    // this tab's remembered destination.
    func save(_ bytes:Data, key:String?, url:URL, confirmed:Bool,
              completion:@escaping (Outcome)->Void) {
        let prior = key.flatMap { destinations[$0] }
        queue.async {
            let outcome = Self.write(bytes,url:url,prior:prior,confirmed:confirmed)
            var target:Destination?
            if case .saved = outcome, key != nil { target = Destination(url:url,data:bytes) }
            let finalTarget = target
            DispatchQueue.main.async {
                if let key, let finalTarget { self.destinations[key] = finalTarget }
                completion(outcome)
            }
        }
    }

    // Foundation's atomic rename may replace a read-only file when its
    // parent directory is writable. Check the item itself, including on
    // explicit Save As. Missing files are new documents, never implicit saves.
    private static func replace(_ bytes:Data, at url:URL) throws {
        let manager = FileManager.default
        let attributes:[FileAttributeKey:Any]
        do {
            attributes = try manager.attributesOfItem(atPath:url.path)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
            try bytes.write(to:url,options:.atomic)
            return
        }
        guard attributes[.type] as? FileAttributeType == .typeRegular,
              let mode = attributes[.posixPermissions] as? NSNumber,
              mode.intValue & 0o222 != 0,
              manager.isWritableFile(atPath:url.path) else {
            throw CocoaError(.fileWriteNoPermission)
        }
        try bytes.write(to:url,options:.atomic)
    }

    private static func write(_ bytes:Data, url:URL, prior:Destination?, confirmed:Bool) -> Outcome {
        do {
            if confirmed {
                try replace(bytes,at:url)
                return .saved
            }
            guard let prior, FileManager.default.fileExists(atPath:url.path) else { return .chooseAgain }
            var failure:NSError?
            var result = Outcome.chooseAgain
            NSFileCoordinator().coordinate(writingItemAt:url,options:.forReplacing,error:&failure) { path in
                guard (try? prior.matches(path)) == true else { return }
                do {
                    try replace(bytes,at:path)
                    result = .saved
                } catch { result = .failed(error) }
            }
            if let failure { return .failed(failure) }
            return result
        } catch { return .failed(error) }
    }
}
