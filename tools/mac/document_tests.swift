// SPDX-License-Identifier: MIT
// Exercise the same file coordination APIs as the app, in an isolated folder.
import Foundation

@main struct DocumentTests {
    struct CheckFailure: Error { let reason:String }

    @MainActor
    static func run() async throws {
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent("RMX save \(UUID().uuidString) пример")
        try fm.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer { try? fm.removeItem(at:dir) }
        let path = dir.appendingPathComponent("Касса • café.py")
        let other = dir.appendingPathComponent("別のコピー.py")
        let writer = DocumentWriter()
        let tab = UUID().uuidString
        let original = Data("\u{feff}# Билет\r\nprint(100)\r\n".utf8)
        let changed = Data("\u{feff}# Билет\r\nprint(200)\r\n".utf8)
        var failures = [String]()
        var checked = 0
        func expect(_ ok:Bool,_ title:String) {
            checked += 1
            if !ok { failures.append(title) }
        }
        func save(_ data:Data, _ url:URL, _ confirmed:Bool = false, key:String? = nil) async -> String {
            await withCheckedContinuation { continuation in
                writer.save(data,key:key ?? tab,url:url,confirmed:confirmed) { outcome in
                    switch outcome {
                    case .saved: continuation.resume(returning:"saved")
                    case .failed: continuation.resume(returning:"failed")
                    case .chooseAgain: continuation.resume(returning:"choose")
                    }
                }
            }
        }
        expect(await save(original,path) == "choose", "unconfirmed destination")
        expect(!fm.fileExists(atPath:path.path), "unconfirmed file appeared")
        expect(await save(original,path,true) == "saved", "first Save As")
        expect(writer.savedURL(for:tab,name:path.lastPathComponent) == path, "remember choice")
        expect(writer.savedURL(for:tab,name:"renamed.py") == nil, "renamed tab inherited path")
        expect(await save(changed,path,key:"another") == "choose", "another tab used destination")
        expect(try Data(contentsOf:path) == original, "first bytes including encoding")
        expect(await save(changed,path) == "saved", "repeat Save")
        expect(try Data(contentsOf:path) == changed, "repeat bytes")
        try original.write(to:path,options:.atomic)
        expect(await save(changed,path) == "choose", "same-size conflict")
        expect(try Data(contentsOf:path) == original, "external change lost")
        expect(await save(changed,path,true) == "saved", "explicit replacement")
        try fm.setAttributes([.posixPermissions:0o400],ofItemAtPath:path.path)
        expect(await save(original,path) != "saved", "implicit save over read-only file")
        expect(try Data(contentsOf:path) == changed, "read-only bytes changed")
        expect(await save(original,path,true) != "saved", "confirmed save over read-only file")
        expect(try Data(contentsOf:path) == changed, "read-only data changed after Save As")
        expect(writer.savedURL(for:tab,name:path.lastPathComponent) == path, "failed write forgot destination")
        try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:path.path)
        try fm.removeItem(at:path)
        expect(await save(changed,path) == "choose", "deleted file recreated silently")
        try changed.write(to:other)
        try fm.createSymbolicLink(at:path,withDestinationURL:other)
        expect(await save(original,path) == "choose", "substituted link")
        expect(await save(original,path,true) == "failed", "explicit save over a link")
        expect(try Data(contentsOf:other) == changed, "symlink target modified")
        try fm.removeItem(at:path)
        expect(await save(original,dir,true) == "failed", "directory write")
        let missing = dir.appendingPathComponent("missing/file")
        expect(await save(original,missing,true) == "failed", "missing directory")
        expect(writer.savedURL(for:tab,name:path.lastPathComponent) == path, "failed Save As changed destination")
        expect(await save(original,other,true) == "saved", "new destination")
        expect(writer.savedURL(for:tab,name:path.lastPathComponent) == nil, "old path retained")
        writer.forget(tab)
        expect(await save(changed,other) == "choose", "closed tab retained access")
        expect(try Data(contentsOf:other) == original, "closed tab changed bytes")
        try fm.setAttributes([.posixPermissions:0o500],ofItemAtPath:dir.path)
        let blocked = await save(original,path,true)
        try fm.setAttributes([.posixPermissions:0o700],ofItemAtPath:dir.path)
        expect(blocked == "failed" && !fm.fileExists(atPath:path.path), "write to read-only directory")
        print("Document writer checks",checked,"failed",failures.count)
        guard failures.isEmpty else { throw CheckFailure(reason:failures.joined(separator:", ")) }
    }
    static func main() async {
        do { try await run() }
        catch { print("Document tests failed",error); exit(1) }
    }
}
