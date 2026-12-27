import AppKit
import SQLite3
@preconcurrency import WebKit

private struct StartupError: LocalizedError {
    let description: String
    init(_ text: String) { description = text }
    var errorDescription: String? { description }
}

private func encoded<T: Encodable>(_ value: T) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
}

final class ReverseMaxxing: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate,
                  WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    let files = FileManager.default
    let resources = Bundle.main.resourceURL!
    let worker = Process()
    let control = Pipe()
    let bootstrap = Pipe()
    let isCheck = CommandLine.arguments.dropFirst().first == "--self-check"
    private let launchedAt = ProcessInfo.processInfo.systemUptime
    var dataDir: URL!
    var window: NSWindow!
    var page: WKWebView?
    private var startingView: WKWebView?
    var origin = ""
    var settings: [String:String] = [:]
    private var testWriteFailure = false
    private var preserveOriginalSettings = false
    var closing = false
    var confirmed = false
    var failed = false
    var checkDone = false
    var testedOpen = false
    private var newMenu: NSMenuItem?
    private var openMenu: NSMenuItem?
    private var saveMenu: NSMenuItem?
    private var saveAsMenu: NSMenuItem?
    private var editorActive = false
    private var checkedEditorExport = false
    private var checkPanels: Bool {
        isCheck && CommandLine.arguments.dropFirst(2).first == "--check-panels"
    }
    var manualPanel: Bool {
        checkPanels && CommandLine.arguments.dropFirst(3).contains("--confirm-panel-save")
    }
    private var openCancelled = false
    private var saveCancelled = false
    private var panelFolder: URL { dataDir.appendingPathComponent("Panel export",isDirectory:true) }
    private var readOnlyRefused = false
    private var checkReopen: Bool { isCheck && CommandLine.arguments.dropFirst(2).first == "--check-reopen" }
    private var previousFixture: URL?
    private var noteFixture: URL?
    private func priorPanelCopy() throws -> URL {
        // Only a new, isolated self-check folder may contain this exact pair.
        let base = dataDir.deletingLastPathComponent()
        let candidates = try files.contentsOfDirectory(at:base,includingPropertiesForKeys:nil).filter { dir in
            guard dir.lastPathComponent.hasPrefix("ui-"),
                  UUID(uuidString:String(dir.lastPathComponent.dropFirst(3))) != nil else { return false }
            let old = dir.appendingPathComponent(editorFixture)
            let copy = dir.appendingPathComponent("Panel export").appendingPathComponent(editorFixture)
            for (url,amount) in [(old,380),(copy,800)] {
                guard url.resolvingSymlinksInPath().path.hasPrefix(base.resolvingSymlinksInPath().path + "/"),
                      let info = try? url.resourceValues(forKeys:[.isRegularFileKey,.fileSizeKey]),
                      info.isRegularFile == true, info.fileSize == 29,
                      (try? Data(contentsOf:url)) == Data("\u{feff}# Билет\r\nprint(\(amount))\r\n".utf8)
                else { return false }
            }
            return true
        }
        guard candidates.count == 1, let source = candidates.first else {
            throw StartupError("Run --check-panels first in an empty test folder.")
        }
        return source.appendingPathComponent("Panel export").appendingPathComponent(editorFixture)
    }
    private func driveTestSheet(_ panel:NSSavePanel, confirm:Bool = false, attempt:Int = 0) {
        guard checkPanels else { return }
        DispatchQueue.main.asyncAfter(deadline:.now() + (attempt == 0 ? 0.65 : 0.15)) {
            if self.failed || self.closing { return }
            if self.window.attachedSheet == nil || !panel.isVisible {
                if attempt < 30 {
                    self.driveTestSheet(panel, confirm:confirm, attempt:attempt+1)
                } else {
                    panel.cancel(nil)
                    self.failure("Диалог файла не появился")
                }
                return
            }
            if confirm {
                guard panel.nameFieldStringValue == self.editorFixture,
                      panel.directoryURL?.standardizedFileURL.resolvingSymlinksInPath().path ==
                        self.panelFolder.standardizedFileURL.resolvingSymlinksInPath().path else {
                    panel.cancel(nil)
                    self.failure("В окне выбрана другая папка")
                    return
                }
                print("Awaiting Save in disposable folder Panel export")
                fflush(stdout)
                DispatchQueue.main.asyncAfter(deadline:.now()+95.0) {
                    if panel.isVisible && self.window.attachedSheet != nil { panel.cancel(nil) }
                }
            } else {
                panel.cancel(nil)
            }
        }
    }
    private let editorFixture = "Касса.py"
    var testedExport = false
    var testedManifest = false
    var checkMacDemo: Bool { isCheck && CommandLine.arguments.dropFirst(2).contains("--check-mac-demo") }
    var checkWorksheets: Bool { isCheck && CommandLine.arguments.dropFirst(2).contains("--check-worksheets") }
    var checkSmall: Bool { isCheck && CommandLine.arguments.dropFirst(2).contains("--check-small") }
    var checkWide: Bool { isCheck && CommandLine.arguments.dropFirst(2).contains("--check-wide") }
    var checkWidth: Bool { isCheck && CommandLine.arguments.dropFirst(2).first == "--check-width" }
    private var checkCatalog: Bool { isCheck && CommandLine.arguments.dropFirst(2).first == "--check-catalog" }
    private var catalogSteps: [WindowChecks.Step] = []
    var checkOnboarding: Bool { isCheck && CommandLine.arguments.dropFirst(2).first == "--check-onboarding" }
    var checkGuide: Bool { isCheck && CommandLine.arguments.dropFirst(2).first == "--check-guide" }
    var checkResume: Bool { isCheck && CommandLine.arguments.dropFirst(2).first == "--check-resume" }
    var checkTransfer: Bool { isCheck && CommandLine.arguments.dropFirst(2).first == "--check-transfer" }
    private var checkedTransfer = false
    private func resumeGuide(in base: URL) throws -> URL {
        let choices = try files.contentsOfDirectory(at:base,includingPropertiesForKeys:nil).filter { previous in
            guard previous.lastPathComponent.hasPrefix("ui-"),
                  UUID(uuidString:String(previous.lastPathComponent.dropFirst(3))) != nil,
                  previous.resolvingSymlinksInPath().deletingLastPathComponent().path == base.resolvingSymlinksInPath().path
            else { return false }
            let marker = previous.appendingPathComponent(".guide-check")
            let report = previous.appendingPathComponent("Exports/ReverseMaxxing-evidence.md")
            for file in [marker,report,previous.appendingPathComponent("library.sqlite3"),
                         previous.appendingPathComponent("workspace.json")] {
                guard file.resolvingSymlinksInPath().path.hasPrefix(previous.resolvingSymlinksInPath().path + "/"),
                      let info = try? file.resourceValues(forKeys:[.isRegularFileKey]), info.isRegularFile == true
                else { return false }
            }
            return (try? Data(contentsOf:marker)) == Data(previous.lastPathComponent.utf8)
                && (try? String(contentsOf:report,encoding:.utf8))?.contains("Original teaching source") == true
        }
        guard choices.count == 1, let source = choices.first else {
            throw StartupError("Run --check-guide in a fresh test folder before --check-resume.")
        }
        return source
    }
    var checkedPixel = false
    var checkedHandout = false
    var demoCheckPending = false
    var log: FileHandle?
    var settingsURL: URL { dataDir.appendingPathComponent("workspace.json") }
    var logURL: URL { dataDir.appendingPathComponent("analysis.log") }

    // Only a prepared copy in a private UUID-named working directory is eligible.
    // There is no user-supplied pathname and no fallback to a real Studio library.
    private func catalogFixture() throws -> URL {
        let error = StartupError("Prepare an isolated copy of a paused catalog for this check.")
        guard CommandLine.arguments.count == 4, let key = CommandLine.arguments.last,
              UUID(uuidString:key)?.uuidString == key else { throw error }
        let root = URL(fileURLWithPath:files.currentDirectoryPath,isDirectory:true)
        let build = root.appendingPathComponent("build")
        let dir = build.appendingPathComponent("ui-" + key)
        let marker = dir.appendingPathComponent(".catalog-check")
        let deep = dir.appendingPathComponent("deep-v1")
        let db = deep.appendingPathComponent("index.sqlite3")
        let objects = deep.appendingPathComponent("objects")
        func privateItem(_ url: URL, directory: Bool) throws -> Int {
            let info = try files.attributesOfItem(atPath:url.path)
            guard url.resolvingSymlinksInPath().path == url.path,
                  (info[.ownerAccountID] as? NSNumber)?.uint32Value == getuid(),
                  let mode = info[.posixPermissions] as? NSNumber, mode.intValue & 0o077 == 0,
                  info[.type] as? FileAttributeType == (directory ? .typeDirectory : .typeRegular),
                  directory || (info[.referenceCount] as? NSNumber)?.intValue == 1,
                  let size = info[.size] as? NSNumber else { throw error }
            return size.intValue
        }
        func entries(_ url: URL) throws -> Set<String> {
            _ = try privateItem(url,directory:true)
            return Set(try files.contentsOfDirectory(atPath:url.path))
        }
        guard root.lastPathComponent == "catalog-" + key,
              try root.resourceValues(forKeys:[.volumeIsLocalKey]).volumeIsLocal == true,
              try entries(root) == ["build"], try entries(build) == [dir.lastPathComponent],
              try entries(dir) == [marker.lastPathComponent,"deep-v1"],
              try privateItem(marker,directory:false) <= 8192,
              try entries(deep) == ["index.sqlite3","objects"],
              try privateItem(db,directory:false) > 0 else { throw error }
        let plan = try JSONDecoder().decode(WindowChecks.Catalog.self, from:Data(contentsOf:marker))
        guard plan.id == key, plan.valid else { throw error }
        let names = try entries(objects)
        guard names.count == 1, let digest = names.first, digest.utf8.count == 64,
              digest.allSatisfy({ $0.isHexDigit && !$0.isUppercase }),
              try privateItem(objects.appendingPathComponent(digest),directory:false) > 0 else { throw error }

        // Check the immutable, fully checkpointed copy before starting any service.
        var connection: OpaquePointer?
        defer { if let connection { sqlite3_close(connection) } }
        let flags = SQLITE_OPEN_READONLY | SQLITE_OPEN_URI | SQLITE_OPEN_NOFOLLOW
        guard sqlite3_open_v2(db.absoluteString + "?immutable=1", &connection, flags, nil) == SQLITE_OK,
              sqlite3_exec(connection, "PRAGMA trusted_schema=OFF; PRAGMA query_only=ON", nil,nil,nil) == SQLITE_OK
        else { throw error }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        let query = """
            SELECT m.sha256 FROM projects p JOIN settings s ON s.key='active' AND s.value=p.id
            JOIN members b ON b.pid=p.id JOIN modules m ON m.mid=b.mid
            JOIN catalog_state c ON c.mid=m.mid JOIN range_state r ON r.cid=c.cid
            WHERE p.status='paused' AND p.ready=1 AND c.status='ready' AND r.status='indexed'
              AND (SELECT count(*) FROM projects)=1 AND (SELECT count(*) FROM members)=1
              AND NOT EXISTS(SELECT 1 FROM sqlite_master WHERE type IN ('view','trigger'))
            """
        guard sqlite3_prepare_v2(connection,query,-1,&statement,nil) == SQLITE_OK,
              sqlite3_step(statement) == SQLITE_ROW, sqlite3_column_bytes(statement,0) == 64,
              let bytes = sqlite3_column_text(statement,0), String(cString:bytes) == digest,
              sqlite3_step(statement) == SQLITE_DONE else { throw error }
        catalogSteps = plan.steps
        return dir
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            if CommandLine.arguments.contains("--check-catalog") {
                guard checkCatalog else { throw StartupError("Use --self-check --check-catalog with a test copy.") }
                dataDir = try catalogFixture()
            } else if isCheck {
                // Launch Services starts an application at /. A test launched
                // by open(1) must never write there or select a real library.
                let working = files.currentDirectoryPath
                var root = URL(fileURLWithPath:working, isDirectory:true)
                if working == "/" || !files.isWritableFile(atPath:working) {
                    root = files.temporaryDirectory.appendingPathComponent("ReverseMaxxing-QA-" + UUID().uuidString,
                                                                          isDirectory:true)
                    try files.createDirectory(at:root, withIntermediateDirectories:false,
                                              attributes:[.posixPermissions:0o700])
                }
                dataDir = root
                    .appendingPathComponent("build").appendingPathComponent("ui-" + UUID().uuidString)
                if checkResume { dataDir = try resumeGuide(in:dataDir.deletingLastPathComponent()) }
                print("Check folder", dataDir.path)
                if checkingLibrary {
                    let base = dataDir.deletingLastPathComponent().appendingPathComponent("copy-test")
                    let choices = try profiles(in:base)
                    let previous = choices.compactMap { $0.source }
                    guard previous.count == 1, files.fileExists(atPath:base.appendingPathComponent(".fixture").path) else {
                        throw StartupError("Ожидается временная учебная библиотека.")
                    }
                    guard try presentLibraries(choices, preferred:choices[0], checkQuit:true) == nil,
                          !files.fileExists(atPath:dataDir.path) else {
                        throw StartupError("Quitting the library picker must not start a transfer.")
                    }
                    print("Checked copy-picker-quit")
                    guard let chosen = try presentLibraries(choices, preferred:choices[0]),
                          let source = chosen.source, source == previous[0] else {
                        throw StartupError("The isolated library was not selected.")
                    }
                    print("Checked copy-picker-open")
                    let copied = try copyLibrary(from:source,to:dataDir)
                    if checkingLibraryCancel {
                        guard !copied && transferCancelled && !files.fileExists(atPath:dataDir.path) else {
                            throw StartupError("Отмена не сохранила исходное состояние.")
                        }
                        print("LIBRARY CANCEL CHECK OK")
                        checkDone = true
                        confirmed = true
                        NSApp.terminate(self)
                        return
                    }
                    guard copied else {
                        throw StartupError("Перенос учебной библиотеки не завершён.")
                    }
                }
            } else if try !chooseLibrary() {
                confirmed = true
                NSApp.terminate(self)
                return
            }
            try files.createDirectory(at:dataDir, withIntermediateDirectories:true,
                                      attributes:[.posixPermissions:0o700])
            if checkReopen { previousFixture = try priorPanelCopy() }
            if files.fileExists(atPath:settingsURL.path) {
                if let data = try? Data(contentsOf:settingsURL),
                   let saved = try? JSONDecoder().decode([String:String].self, from:data) {
                    settings = saved
                } else {
                    preserveOriginalSettings = true
                }
            }
            // The compatibility suite models an existing Russian profile.
            // Onboarding uses the real first-launch defaults with no preferences.
            if isCheck && !checkCatalog && !checkOnboarding && !checkWidth && !checkGuide && !checkResume &&
                !(checkTransfer && !CommandLine.arguments.contains("--ru")) && settings["rmx-display-v1"] == nil {
                settings["rmx-display-v1"] = #"{"navigation":"ru","intro":false}"#
            }
            localizeMenus()
            let visible = NSScreen.main?.visibleFrame ?? NSRect(x:0,y:0,width:1440,height:900)
            let rect = NSRect(x:0, y:0, width:min(1490,visible.width-30), height:min(960,visible.height-58))
            window = NSWindow(contentRect:rect,styleMask:[.titled,.closable,.resizable,.miniaturizable],
                              backing:.buffered,defer:false)
            window.title = "ReverseMaxxing 2.0 Next · " + libraryTitle
            window.titlebarAppearsTransparent = true
            window.titlebarSeparatorStyle = .none
            window.minSize = NSSize(width:900,height:610)
            if checkSmall {
                window.setContentSize(NSSize(width:900,height:610))
                print("Compact window 900 x 610")
            }
            window.isReleasedWhenClosed = false
            if checkCatalog { window.ignoresMouseEvents = true }
            window.delegate = self
            window.backgroundColor = NSColor(srgbRed:0.024,green:0.027,blue:0.024,alpha:1)
            window.appearance = NSAppearance(named:.darkAqua)
            window.center()
            if !isCheck { window.setFrameAutosaveName("RMStudio2Main") }
            let progress = NSProgressIndicator()
            progress.style = .spinning
            progress.controlSize = .regular
            progress.translatesAutoresizingMaskIntoConstraints = false
            let content = window.contentView!
            content.addSubview(progress)
            NSLayoutConstraint.activate([progress.centerXAnchor.constraint(equalTo:content.centerXAnchor),
                                         progress.centerYAnchor.constraint(equalTo:content.centerYAnchor)])
            progress.startAnimation(nil)
            if isCheck && !manualPanel {
                window.orderBack(nil)
            } else {
                window.makeKeyAndOrderFront(nil)
                NSApp.activate(ignoringOtherApps:true)
            }
            try launch()
        } catch { failure(error.localizedDescription) }
    }

    // Each profile owns a separate SQLite database. Selecting it again must
    // reopen the existing copy and must never refresh it from an older build.
    private struct Profile {
        let key: String
        let title: String
        let target: URL
        let source: URL?
        let ready: Bool
    }
    private var activeProfile = "current"
    private var russian = false
    private func tr(_ english:String, _ russianText:String) -> String {
        russian ? russianText : english
    }
    private func profileLabel(_ key:String) -> String {
        key == "Preview · Новая" ? tr("Preview · New","Preview · Новая") : key
    }
    private var libraryTitle: String {
        activeProfile == "current" ? tr("Library 2.0","Библиотека 2.0") :
            tr("Copy from ","Копия из ") + profileLabel(activeProfile)
    }
    private func localizeMenus() {
        let previous = russian
        if let data = settings["rmx-display-v1"]?.data(using:.utf8),
           let display = try? JSONSerialization.jsonObject(with:data) as? [String:Any] {
            russian = display["locale"] as? String != "en"
        } else {
            russian = false
        }
        if newMenu == nil || previous != russian {
            buildMenu()
            updateEditorMenu()
            window?.title = "ReverseMaxxing 2.0 Next · " + libraryTitle
        }
    }
    private let defaultProfile = "StudioRCLibrary"
    private let promptOnLaunch = "ChooseRCLibraryOnLaunch"
    private var checkingLibraryCancel: Bool {
        isCheck && CommandLine.arguments.dropFirst(2).first == "--check-library-cancel"
    }
    private var checkingLibrary: Bool {
        checkingLibraryCancel || (isCheck && CommandLine.arguments.dropFirst(2).first == "--check-library")
    }
    private func profiles(in base: URL) throws -> [Profile] {
        let root = base.appendingPathComponent("ReverseMaxxing Studio RC", isDirectory:true)
        func hasData(_ folder: URL) -> Bool {
            files.fileExists(atPath:folder.appendingPathComponent("library.sqlite3").path)
        }
        func safeDirectory(_ url: URL) throws {
            if (try? files.destinationOfSymbolicLink(atPath:url.path)) != nil {
                throw StartupError(self.tr("A library folder is a symbolic link. Its contents have been left in place.","Вместо папки библиотеки найдена ссылка. Данные оставлены на месте."))
            }
        }
        try safeDirectory(root)
        let fresh = root.appendingPathComponent("Library", isDirectory:true)
        try safeDirectory(fresh)
        var choices = [Profile(key:"current", title:self.tr("Library 2.0","Библиотека 2.0"), target:fresh,
                               source:nil, ready:hasData(fresh))]
        let preview = base.appendingPathComponent("ReverseMaxxing Studio 2",isDirectory:true)
        try safeDirectory(preview)
        let sources = [
            ("1.5",base.appendingPathComponent("ReverseMaxxing",isDirectory:true),"From 1.5"),
            ("1.6",base.appendingPathComponent("ReverseMaxxing Studio",isDirectory:true),"From 1.6"),
            ("Preview · Новая",preview.appendingPathComponent("Library",isDirectory:true),"From Preview Library"),
            ("Preview · 1.5",preview.appendingPathComponent("From 1.5",isDirectory:true),"From Preview 1.5"),
            ("Preview · 1.6",preview.appendingPathComponent("From 1.6",isDirectory:true),"From Preview 1.6")
        ]
        for (version,previous,folder) in sources {
            let target = root.appendingPathComponent(folder,isDirectory:true)
            try safeDirectory(target)
            let copied = hasData(target)
            if !copied { try safeDirectory(previous) }
            if copied || hasData(previous) {
                let title = (version.hasPrefix("Preview") ? self.tr("Copy of ","Копия ") : self.tr("Copy from ","Копия из ")) + profileLabel(version)
                choices.append(Profile(key:version,title:title,target:target,source:copied ? nil : previous,ready:copied))
            }
        }
        return choices
    }
    // Drive the real modal buttons only in --self-check using synthetic profiles.
    @objc private func checkLibraryButton(_ button:NSButton) {
        guard checkingLibrary, let window = button.window, window.isVisible,
              NSApp.modalWindow === window else {
            NSApp.abortModal()
            return
        }
        button.performClick(nil)
    }
    private func presentLibraries(_ list:[Profile], preferred:Profile,
                                  checkQuit:Bool = false) throws -> Profile? {
        let dialog = NSAlert()
        dialog.messageText = self.tr("Which library would you like to open?","Какую библиотеку открыть?")
        dialog.informativeText = self.tr("A copy keeps your files, notes, conversations and settings. Quit the earlier app before the first copy. Libraries are stored separately. Hold ⌥ at launch to choose another.","Копия сохраняет файлы, заметки, переписку и настройки. Закройте прежнее приложение перед первым копированием. Каждая библиотека хранится отдельно. При следующем запуске можно сменить её, удерживая ⌥.")
        let options = NSPopUpButton(frame:NSRect(x:0,y:0,width:360,height:30))
        options.setAccessibilityLabel(self.tr("Library","Библиотека"))
        for choice in list {
            let name = choice.ready ? choice.title : choice.source == nil ?
                self.tr("New 2.0 library","Новая библиотека 2.0") : (choice.key.hasPrefix("Preview") ? self.tr("Create a copy of ","Создать копию ") : self.tr("Create a copy from ","Создать копию из ")) + profileLabel(choice.key)
            options.addItem(withTitle:name)
        }
        options.selectItem(at:list.firstIndex(where:{ $0.key == preferred.key }) ?? 0)
        dialog.accessoryView = options
        let open = dialog.addButton(withTitle:self.tr("Open","Открыть"))
        let quit = dialog.addButton(withTitle:self.tr("Quit","Выйти"))
        quit.keyEquivalent = "\u{1b}"
        if checkingLibrary {
            guard list.count == 2, list[1].source != nil,
                  options.numberOfItems == list.count, options.indexOfSelectedItem == 0,
                  options.itemTitle(at:1).contains(profileLabel(list[1].key)) else {
                throw StartupError("Unexpected isolated library choices.")
            }
            if !checkQuit { options.selectItem(at:1) }
            perform(#selector(checkLibraryButton(_:)), with:checkQuit ? quit : open,
                    afterDelay:0.22, inModes:[.modalPanel])
        }
        let response = dialog.runModal()
        if checkingLibrary {
            let expected:NSApplication.ModalResponse = checkQuit ? .alertSecondButtonReturn : .alertFirstButtonReturn
            guard response == expected else { throw StartupError("The library panel did not finish.") }
        }
        guard response == .alertFirstButtonReturn, list.indices.contains(options.indexOfSelectedItem)
        else { return nil }
        return list[options.indexOfSelectedItem]
    }
    private func chooseLibrary() throws -> Bool {
        let base = try files.url(for:.applicationSupportDirectory, in:.userDomainMask,
                                 appropriateFor:nil, create:true)
        let list = try profiles(in:base)
        let defaults = UserDefaults.standard
        let current = list.first { $0.key == defaults.string(forKey:defaultProfile) && $0.ready }
        let prompt = defaults.bool(forKey:promptOnLaunch) ||
                     NSEvent.modifierFlags.contains(.option) ||
                     (current == nil && (list.count > 1 || defaults.string(forKey:defaultProfile) != nil))
        var selected = current ?? list[0]
        if prompt {
            guard let chosen = try presentLibraries(list, preferred:selected) else { return false }
            selected = chosen
        }
        dataDir = selected.target
        activeProfile = selected.key
        try files.createDirectory(at:dataDir.deletingLastPathComponent(),withIntermediateDirectories:true,
                                  attributes:[.posixPermissions:0o700])
        if let source = selected.source {
            defaults.set(true,forKey:promptOnLaunch)
            guard try copyLibrary(from:source, to:selected.target) else { return false }
        }
        defaults.set(selected.key,forKey:defaultProfile)
        defaults.set(false,forKey:promptOnLaunch)
        return true
    }
    @objc func chooseNextLibrary() {
        let dialog = NSAlert()
        dialog.messageText = libraryTitle
        dialog.informativeText = self.tr("Show the library picker at the next launch. Your current library will stay in its own folder.","Чтобы перейти в другую библиотеку, покажите выбор при следующем запуске. Текущие данные останутся в своей папке.")
        dialog.addButton(withTitle:self.tr("Choose at next launch","Выбрать при запуске"))
        dialog.addButton(withTitle:self.tr("Cancel","Отмена"))
        if dialog.runModal() == .alertFirstButtonReturn {
            UserDefaults.standard.set(true,forKey:promptOnLaunch)
        }
    }
    private var transferTask: Process?
    private var transferCancelled = false
    @objc private func cancelTransfer(_ sender:NSButton?) {
        guard let task = transferTask, task.isRunning, !transferCancelled else { return }
        transferCancelled = true
        sender?.title = self.tr("Stopping…","Останавливаем…")
        sender?.isEnabled = false
        task.terminate()
    }
    private func copyLibrary(from source: URL, to dest: URL) throws -> Bool {
        let task = Process()
        task.executableURL = resources.appendingPathComponent("python/bin/python3.12")
        task.arguments = ["-IBS", resources.appendingPathComponent("migrate.py").path, source.path, dest.path]
        task.environment = ["PATH":"/usr/bin:/bin","LANG":"en_US.UTF-8"]
        task.standardError = FileHandle.nullDevice
        transferCancelled = false
        transferTask = task
        defer { transferTask = nil }
        if !isCheck || checkingLibrary {
            let progress = NSAlert()
            progress.messageText = self.tr("Copying library","Копирование библиотеки")
            progress.informativeText = self.tr("Checking files and saving history in a new folder. The original library stays unchanged.","Сверяем файлы и сохраняем историю в новой папке. Исходная библиотека остаётся без изменений.")
            let spinner = NSProgressIndicator(frame:NSRect(x:0,y:0,width:280,height:18))
            spinner.style = .bar
            spinner.isIndeterminate = true
            progress.accessoryView = spinner
            let cancel = progress.addButton(withTitle:self.tr("Cancel transfer","Отменить перенос"))
            cancel.keyEquivalent = "\u{1b}"
            cancel.target = self
            cancel.action = #selector(cancelTransfer(_:))
            progress.window.standardWindowButton(.closeButton)?.isEnabled = false
            progress.window.center()
            if checkingLibrary { progress.window.orderBack(nil) }
            else { progress.window.orderFrontRegardless() }
            spinner.startAnimation(nil)
            defer {
                spinner.stopAnimation(nil)
                progress.window.orderOut(nil)
            }
            try task.run()
            let parent = dest.deletingLastPathComponent()
            while task.isRunning {
                RunLoop.current.run(until:Date(timeIntervalSinceNow:checkingLibraryCancel ? 0.005 : 0.08))
                if checkingLibraryCancel && !transferCancelled && cancel.isEnabled {
                    // Dispatch the real button action only while the test copy is in flight.
                    let children = (try? files.contentsOfDirectory(at:parent,includingPropertiesForKeys:nil)) ?? []
                    if children.contains(where:{ $0.lastPathComponent.hasPrefix(".rmx-copy-") &&
                        files.fileExists(atPath:$0.appendingPathComponent("snapshot/library.sqlite3").path) }) {
                        _ = cancel.sendAction(cancel.action,to:cancel.target)
                    }
                }
            }
        } else {
            try task.run()
        }
        task.waitUntilExit()
        if checkingLibraryCancel {
            guard task.terminationReason == .exit, task.terminationStatus == 130 else {
                throw StartupError(self.tr("The copy helper did not confirm cancellation.","Помощник не подтвердил отмену переноса."))
            }
        }
        // If the final rename won the race, the complete copy is safe to open.
        if transferCancelled && (task.terminationStatus == 130 || task.terminationReason == .uncaughtSignal)
            && !files.fileExists(atPath:dest.appendingPathComponent("library.sqlite3").path) { return false }
        guard task.terminationStatus == 0 else {
            throw StartupError(self.tr("Could not make a copy. Quit the old app and check available storage. The original is safe. Choose another library at the next launch.","Не удалось создать копию. Закройте старую версию и проверьте свободное место. Оригинал сохранён. При следующем запуске можно выбрать другую библиотеку."))
        }
        return true
    }

    private func launch() throws {
        if let info = try? files.attributesOfItem(atPath:logURL.path),
           let n = info[.size] as? NSNumber, n.intValue > 4_194_304 {
            try? files.moveItem(at:logURL, to:dataDir.appendingPathComponent("analysis-" + UUID().uuidString + ".log"))
        }
        if !files.fileExists(atPath:logURL.path) {
            files.createFile(atPath:logURL.path, contents:nil, attributes:[.posixPermissions:0o600])
        }
        log = try FileHandle(forWritingTo:logURL)
        try log?.seekToEnd()
        worker.executableURL = resources.appendingPathComponent("python/bin/python3.12")
        worker.arguments = ["-IBS", "-c", "import sys; sys.path.insert(0,sys.argv.pop(1)); import server; server.main()", resources.path, dataDir.path]
        worker.currentDirectoryURL = dataDir
        worker.environment = ["PATH":"/usr/bin:/bin","LANG":"en_US.UTF-8","HOME":dataDir.path,"RMX_USER_HOME":files.homeDirectoryForCurrentUser.path]
        if isCheck {
            worker.environment?["RMX_CHECK_ROUTES"] = "1"
            worker.environment?["RMX_USER_HOME"] = dataDir.path
        }
        worker.standardInput = control
        worker.standardOutput = bootstrap
        worker.standardError = log
        worker.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self, !self.closing else { return }
                self.failure(self.tr("The local service stopped. Log file · ","Локальная служба завершилась. Журнал находится в ") + self.logURL.path)
            }
        }
        try worker.run()
        // Prepare an empty, ephemeral view while the local service imports
        // modules. Only load a page after the loopback connection is ready.
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        if isCheck { config.preferences.inactiveSchedulingPolicy = .none }
        startingView = WKWebView(frame:window.contentView!.bounds, configuration:config)
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            guard let self else { return }
            let raw = self.bootstrap.fileHandleForReading.availableData
            let parts = String(decoding:raw,as:UTF8.self).split(whereSeparator:{ $0.isWhitespace })
            DispatchQueue.main.async {
                guard !self.closing && !self.failed else { return }
                guard parts.count == 2, let port = UInt16(parts[0]), port > 0,
                      parts[1].count == 64, parts[1].allSatisfy({ $0.isHexDigit }) else {
                    self.failure(self.tr("Could not reach the local service. Log file · ","Не удалось открыть локальную службу. Журнал находится в ") + self.logURL.path)
                    return
                }
                do { try self.loadPage(port:port, token:String(parts[1])) }
                catch { self.failure(error.localizedDescription) }
            }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+25) { [weak self] in
            guard let self, self.page == nil, !self.closing else { return }
            self.failure(self.tr("The local service took too long to start. Log file · ","Истекло время запуска службы. Журнал находится в ") + self.logURL.path)
        }
    }

    private func loadPage(port: UInt16, token: String) throws {
        if isCheck { print("Service ready ms",Int((ProcessInfo.processInfo.systemUptime - launchedAt) * 1000)) }
        origin = "http://127.0.0.1:\(port)"
        guard let url = URL(string:origin+"/") else { throw StartupError(self.tr("Invalid local address.","Недопустимый локальный адрес.")) }
        guard let view = startingView else { throw StartupError("Missing WebKit view.") }
        startingView = nil
        let ctl = view.configuration.userContentController
        ctl.addScriptMessageHandler(self, contentWorld:.page, name:"rmx")
        let bridge = try String(contentsOf:resources.appendingPathComponent("bridge.js"),encoding:.utf8)
            .replacingOccurrences(of:"__ORIGIN__",with:encoded(origin))
            .replacingOccurrences(of:"__TOKEN__",with:encoded(token))
            .replacingOccurrences(of:"__SETTINGS__",with:encoded(settings))
        ctl.addUserScript(WKUserScript(source:bridge,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        if isCheck {
            let script = """
              window.addEventListener('error',e=>{
                window.testError=String(e.message||e.target?.src||'Resource error')+' '+(e.filename||'')+' '+(e.lineno||0)
              },true)
              window.addEventListener('unhandledrejection',e=>{window.testError=String(e.reason)})
            """
            ctl.addUserScript(WKUserScript(source:script,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        }
        view.frame = window.contentView!.bounds
        page = view
        view.navigationDelegate = self
        view.uiDelegate = self
        view.underPageBackgroundColor = window.backgroundColor
        if checkWide {
            // Test a wider WebKit viewport without changing the display or
            // saving an oversized window frame in the user's preferences.
            let host = NSView(frame:window.contentView!.bounds)
            window.contentView = host
            view.frame = NSRect(x:0,y:0,width:1920,height:1080)
            view.autoresizingMask = []
            host.addSubview(view)
        } else {
            view.autoresizingMask = [.width,.height]
            window.contentView = view
        }
        window.makeFirstResponder(view)
        view.load(URLRequest(url:url))
    }

    private func updateEditorMenu() {
        saveMenu?.isHidden = !editorActive
        saveAsMenu?.isHidden = !editorActive
        newMenu?.title = editorActive ? tr("New Editor Tab","Новая вкладка редактора") : tr("New Project…","Новый проект…")
        openMenu?.title = editorActive ? tr("Open Text in Editor…","Открыть текст в редакторе…") : tr("Import File…","Импортировать файл…")
    }
    private func buildMenu() {
        let bar = NSMenu()
        func menu(_ name:String) -> NSMenu {
            let item = bar.addItem(withTitle:name,action:nil,keyEquivalent:"")
            let result = NSMenu(title:name)
            item.submenu = result
            return result
        }
        func add(_ menu:NSMenu,_ title:String,_ action:Selector,_ key:String = "",
                 _ flags:NSEvent.ModifierFlags = .command,_ target:AnyObject? = nil) {
            let item = menu.addItem(withTitle:title,action:action,keyEquivalent:key)
            item.keyEquivalentModifierMask = flags
            item.target = target
        }
        let app = menu("ReverseMaxxing")
        add(app,self.tr("About ReverseMaxxing","О программе ReverseMaxxing"),#selector(about),"",[],self)
        app.addItem(.separator())
        add(app,self.tr("Hide ReverseMaxxing","Скрыть ReverseMaxxing"),#selector(NSApplication.hide(_:)),"h")
        add(app,self.tr("Hide Others","Скрыть остальные"),#selector(NSApplication.hideOtherApplications(_:)),"h",[.option,.command])
        add(app,self.tr("Show All","Показать все"),#selector(NSApplication.unhideAllApplications(_:)))
        app.addItem(.separator())
        add(app,self.tr("Quit ReverseMaxxing","Завершить ReverseMaxxing"),#selector(NSApplication.terminate(_:)),"q")
        let file = menu(self.tr("File","Файл"))
        add(file,self.tr("New Project…","Новый проект…"),#selector(newProject),"n",.command,self)
        newMenu = file.items.last
        add(file,self.tr("Import File…","Импортировать файл…"),#selector(importFile),"o",.command,self)
        openMenu = file.items.last
        add(file,self.tr("Save","Сохранить"),#selector(saveFile),"s",.command,self)
        saveMenu = file.items.last
        saveMenu?.isHidden = true
        add(file,self.tr("Save As…","Сохранить как…"),#selector(saveFileAs),"s",[.command,.shift],self)
        saveAsMenu = file.items.last
        saveAsMenu?.isHidden = true
        add(file,"Byte map",#selector(byteMap),"o",[.command,.option],self)
        add(file,"Museum tickets",#selector(example),"t",[.command,.option],self)
        add(file,"Callers",#selector(callers),"l",[.command,.option],self)
        file.addItem(.separator())
        add(file,self.tr("Mac Demo","Пример для Mac"),#selector(nativeDemo),"m",[.command,.option],self)
        add(file,self.tr("Show Examples in Finder","Показать примеры в Finder"),#selector(examples),"",[],self)
        add(file,self.tr("Change Library…","Сменить библиотеку…"),#selector(chooseNextLibrary),"",[],self)
        add(file,self.tr("Show ReverseMaxxing Data in Finder","Показать данные ReverseMaxxing в Finder"),#selector(storage),"",[],self)
        file.addItem(.separator())
        add(file,self.tr("Close Window","Закрыть окно"),#selector(NSWindow.performClose(_:)),"w")
        let edit = menu(self.tr("Edit","Правка"))
        for (name,sel,key) in [(self.tr("Undo","Отменить"),"undo:","z"),(self.tr("Redo","Повторить"),"redo:","Z"),
                               (self.tr("Cut","Вырезать"),"cut:","x"),(self.tr("Copy","Скопировать"),"copy:","c"),
                               (self.tr("Paste","Вставить"),"paste:","v"),(self.tr("Select All","Выделить всё"),"selectAll:","a")] {
            add(edit,name,NSSelectorFromString(sel),key.lowercased(),key == "Z" ? [.command,.shift] : .command)
        }
        edit.addItem(.separator())
        add(edit,self.tr("Find or Run","Поиск и команды"),#selector(search),"k",.command,self)
        let view = menu(self.tr("View","Вид"))
        add(view,self.tr("Start","На главную"),#selector(home),"1",.command,self)
        add(view,self.tr("Playground","Учебные задачи"),#selector(playground),"2",.command,self)
        add(view,self.tr("Pixel Lab","Лаборатория цвета"),#selector(pixel),"3",.command,self)
        add(view,self.tr("Appearance…","Внешний вид…"),#selector(appearance),",",.command,self)
        add(view,self.tr("Zoom In","Увеличить"),#selector(zoomIn),"=",.command,self)
        add(view,self.tr("Zoom Out","Уменьшить"),#selector(zoomOut),"-",.command,self)
        add(view,self.tr("Actual Size","Исходный масштаб"),#selector(resetZoom),"0",.command,self)
        add(view,self.tr("Enter Full Screen","На весь экран"),#selector(NSWindow.toggleFullScreen(_:)),"f",[.command,.control])
        let win = menu(self.tr("Window","Окно"))
        add(win,self.tr("Minimize","Свернуть"),#selector(NSWindow.performMiniaturize(_:)),"m")
        add(win,self.tr("Zoom","Изменить размер"),#selector(NSWindow.performZoom(_:)))
        NSApp.windowsMenu = win
        let help = menu(self.tr("Help","Справка"))
        add(help,self.tr("Getting Started","Как начать работу"),#selector(helpGuide),"",[],self)
        NSApp.mainMenu = bar
    }
    @objc func about() {
        let engine = Bundle.main.resourceURL.flatMap { root -> String? in
            let url = root.appendingPathComponent("engines/ghidra/Ghidra/application.properties")
            let key = "application.version="
            guard let raw = try? String(contentsOf: url, encoding: .utf8),
                  let row = raw.split(whereSeparator: { $0.isNewline }).first(where: { $0.hasPrefix(key) })
            else { return nil }
            let value = String(row.dropFirst(key.count))
            return value.range(of: #"^[0-9]+(\.[0-9]+){1,3}$"#, options: .regularExpression) != nil ? value : nil
        }
        NSApp.orderFrontStandardAboutPanel(options:[.applicationName:"ReverseMaxxing Studio",
            .applicationVersion:"\(Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "2.0.1") Next Preview",.version:"\(Bundle.main.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "23") · macOS · Apple Silicon", .credits:NSAttributedString(string:"Author · Imransql212\nStudio · Codex · Ollama\nGhidra \(engine ?? "—") · LIEF 0.16.6")])
    }
    @objc func helpGuide() {
        let alert = NSAlert()
        alert.messageText = self.tr("ReverseMaxxing for Mac","ReverseMaxxing для Mac")
        alert.informativeText = tr(
            "Start with Pixel Lab (⌘3). Predict a gray value, check the C and compare it with recorded compiler output. Save your result as Markdown. No account or key is needed.\n\nOpen a Mac example (⌥⌘M) to read a function in Studio. Select Map to follow its connections. Use ⌘K to find commands, projects and functions. Press ⌘, for language and appearance.\n\nTo copy a project from 1.5, choose Open project and select its portable JSON file.",
            "Начните с лаборатории цвета (⌘3). Предскажите яркость, сверьте результат с кодом и снимком компилятора, сохраните отчёт Markdown. Учётная запись и ключ не нужны.\n\nОткройте пример для Mac (⌥⌘M). В Studio выберите функцию, затем карту связей. Нажмите ⌘K для поиска команд, проектов и функций. Нажмите ⌘, для выбора языка и оформления.\n\nДля переноса проекта 1.5 нажмите «Открыть проект» и выберите переносимый файл JSON.")
        alert.addButton(withTitle:self.tr("Close","Закрыть"))
        alert.addButton(withTitle:self.tr("Open Pixel Lab","Открыть пример"))
        if alert.runModal() == .alertSecondButtonReturn { pixel() }
    }
    @objc func pixel() { page?.evaluateJavaScript("window.rmMenu('pixel')") }
    @objc func appearance() { page?.evaluateJavaScript("window.rmMenu('appearance')") }
    @objc func playground() { page?.evaluateJavaScript("window.rmMenu('playground')") }
    @objc func home() { page?.evaluateJavaScript("window.rmMenu('home')") }
    @objc func newProject() { page?.evaluateJavaScript("window.rmMenu('project')") }
    @objc func importFile() { page?.evaluateJavaScript("window.rmMenu('import')") }
    @objc func saveFile() { if editorActive { page?.evaluateJavaScript("window.rmMenu('save')") } }
    @objc func saveFileAs() { if editorActive { page?.evaluateJavaScript("window.rmMenu('saveAs')") } }
    @objc func search() { page?.evaluateJavaScript("window.rmMenu('search')") }
    @objc func example() { openLesson("tickets", "false") }
    @objc func nativeDemo() { openLesson("add35-arm64", "true") }
    @objc func byteMap() { openLesson("byte-map", "'byte-map'") }
    @objc func callers() { openLesson("callers", "'callers'") }

    private func openLesson(_ file:String, _ kind:String) {
        do {
            let data = try Data(contentsOf:resources.appendingPathComponent("examples/" + file))
            page?.evaluateJavaScript("void window.rmExample('\(data.base64EncodedString())',\(kind))") { [weak self] _,err in
                if let err { self?.message(err.localizedDescription) }
            }
        } catch { message(error.localizedDescription) }
    }
    @objc func examples() { NSWorkspace.shared.open(resources.appendingPathComponent("examples")) }
    @objc func storage() { NSWorkspace.shared.open(dataDir) }
    @objc func zoomIn() { if let page { page.pageZoom = min(1.6,page.pageZoom+0.1) } }
    @objc func zoomOut() { if let page { page.pageZoom = max(0.65,page.pageZoom-0.1) } }
    @objc func resetZoom() { page?.pageZoom = 1 }

    private func message(_ text:String) {
        if checkCatalog {
            print("Catalog check failed", checkStep < catalogSteps.count ? catalogSteps[checkStep].0 : "fixture")
            return
        }
        if isCheck { print("Alert:",text); return }
        let alert = NSAlert()
        alert.messageText = "ReverseMaxxing"
        alert.informativeText = text
        alert.runModal()
    }
    func failure(_ text:String) {
        guard !failed && !closing else { return }
        failed = true
        message(text)
        confirmed = true
        NSApp.terminate(self)
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let inside = url?.absoluteString == origin+"/" && navigationAction.targetFrame?.isMainFrame == true
        decisionHandler(inside ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error:Error) {
        if (error as NSError).code != NSURLErrorCancelled { failure(error.localizedDescription) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        failure("Процесс WebKit завершился. Откройте ReverseMaxxing снова.")
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, window.attachedSheet == nil else { completionHandler(nil); return }
        if isCheck && (!checkPanels || openCancelled) {
            testedOpen = true
            if checkTransfer {
                let sample = dataDir.appendingPathComponent("Musée.json")
                do {
                    try Data(WindowChecks.transferJSON.utf8).write(to:sample,options:.withoutOverwriting)
                    completionHandler([sample])
                } catch {
                    completionHandler(nil)
                    failure("Could not stage the transfer fixture")
                }
                return
            }
            if let noteFixture, !editorActive && !parameters.allowsMultipleSelection {
                self.noteFixture = nil
                completionHandler([noteFixture])
                return
            }
            if editorActive && parameters.allowsMultipleSelection {
                if checkReopen, let previousFixture {
                    completionHandler([previousFixture])
                    return
                }
                let url = dataDir.appendingPathComponent(editorFixture)
                do {
                    let sample = Data("\u{feff}# Билет\r\nprint(380)\r\n".utf8)
                    try sample.write(to:url,options:.atomic)
                    completionHandler([url])
                } catch {
                    completionHandler(nil)
                    failure("Не удалось подготовить учебный текст")
                }
                return
            }
            completionHandler([resources.appendingPathComponent("examples/receipt.exe")])
            return
        }
        let panel = NSOpenPanel()
        // WebKit requests directory access only for the explicit folder input.
        // Leave the classic file, lesson and project pickers file-only.
        let folders = parameters.allowsDirectories
        panel.canChooseDirectories = folders
        panel.canChooseFiles = !folders
        panel.treatsFilePackagesAsDirectories = folders
        if folders { panel.resolvesAliases = false }
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        if checkPanels {
            panel.directoryURL = dataDir
        }
        panel.beginSheetModal(for:window) { answer in
            if self.checkPanels {
                self.openCancelled = answer == .cancel
                completionHandler(nil)
                if !self.openCancelled { self.failure("Ожидалась отмена выбора файла") }
                return
            }
            completionHandler(answer == .OK ? panel.urls : nil)
        }
        if checkPanels { driveTestSheet(panel) }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage text: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        if isCheck {
            // Only the separate, explicit smoke test of the bundled sample.
            let demo = checkMacDemo && demoCheckPending && frame.isMainFrame &&
                text.hasPrefix("Запустить Mac demo с вашими правами на этом Mac?")
            demoCheckPending = false
            completionHandler(demo)
            return
        }
        let alert = NSAlert()
        alert.messageText = "ReverseMaxxing"
        alert.informativeText = text
        alert.addButton(withTitle:"OK")
        alert.addButton(withTitle:self.tr("Cancel","Отмена"))
        alert.beginSheetModal(for:window) { answer in completionHandler(answer == .alertFirstButtonReturn) }
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage text: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        message(text)
        completionHandler()
    }
    private let documentWriter = DocumentWriter()
    private var documentBusy = false
    private var firstPanelSave = false
    private var repeatedSaves = 0
    private var changedOnDisk = false
    private var replacementAccepted = false

    // The native panel is the sole authority to select a destination. The
    // web document never sends a path. Unrelated exports always use Save As.
    private func saveDocument(bytes:Data, name:String, id:String?, saveAs:Bool,
                              completion:@escaping (Any?,String?)->Void) {
        guard !documentBusy, window.attachedSheet == nil else {
            completion(nil,self.tr("Close the other save dialog first.","Закройте другое окно сохранения.")); return
        }
        documentBusy = true
        let finish:(Any?,String?) -> Void = { [weak self] result, message in
            self?.documentBusy = false
            completion(result,message)
        }
        let previous = id.flatMap { documentWriter.savedURL(for:$0,name:name) }
        guard let previous, !saveAs else {
            chooseDocument(bytes:bytes,name:name,id:id,previous:previous,changed:false,replyHandler:finish)
            return
        }
        documentWriter.save(bytes,key:id,url:previous,confirmed:false) { outcome in
            switch outcome {
            case .saved:
                if self.checkPanels {
                    self.repeatedSaves += 1
                    print("Verified Save on confirmed destination",bytes.count)
                }
                finish(previous.lastPathComponent,nil)
            case .chooseAgain:
                self.chooseDocument(bytes:bytes,name:name,id:id,previous:previous,changed:true,replyHandler:finish)
            case .failed(let error):
                if self.checkPanels && (error as? CocoaError)?.code == .fileWriteNoPermission {
                    self.readOnlyRefused = true
                }
                finish(nil,error.localizedDescription)
            }
        }
    }
    private func chooseDocument(bytes:Data, name:String, id:String?, previous:URL?, changed:Bool,
                                replyHandler:@escaping (Any?,String?)->Void) {
        if isCheck && !checkPanels {
            // Exercise the same atomic write as the save panel without
            // opening Finder or reusing a user's file or directory.
            do {
                let folder = dataDir.appendingPathComponent("Exports",isDirectory:true)
                try files.createDirectory(at:folder,withIntermediateDirectories:true,
                                          attributes:[.posixPermissions:0o700])
                guard !name.isEmpty, (name as NSString).lastPathComponent == name, name != ".", name != ".." else {
                    throw StartupError("Неверное имя тестового документа")
                }
                let output = folder.appendingPathComponent(name)
                try bytes.write(to:output,options:.atomic)
                guard try Data(contentsOf:output) == bytes else {
                    throw StartupError("Содержимое экспорта изменилось при записи")
                }
                if checkTransfer && name == "rmx-project.json" {
                    guard String(decoding:bytes,as:UTF8.self).contains(WindowChecks.exactNumbers) else {
                        throw StartupError("Numeric metadata changed during export")
                    }
                    checkedTransfer = true
                }
                print("Verified export",name,bytes.count)
            } catch {
                replyHandler(nil,error.localizedDescription)
                failure("Не удалось проверить тестовый экспорт")
                return
            }
            if name == editorFixture {
                checkedEditorExport = bytes == Data("\u{feff}# Билет\r\nprint(500)\r\n".utf8)
                if !checkedEditorExport {
                    replyHandler(nil,"Text format changed")
                    failure("Потерян BOM или CRLF в копии вкладки")
                    return
                }
            }
            if name == "ReverseMaxxing-evidence.md" {
                let content = String(decoding:bytes,as:UTF8.self)
                checkedHandout = content.contains("# ReverseMaxxing") && content.contains("admission(")
                    && content.contains("MIT License") && content.contains("Pseudocode line")
                    && !content.contains("Local guide") && !content.contains("Explain simply")
            }
            if name == "rmx-lessons.json" {
                guard let record = try? JSONSerialization.jsonObject(with:bytes) as? [String:Any],
                      record["format"] as? String == "rmx-portable-project-v2",
                      (record["binaries"] as? [Any])?.isEmpty == true, record["pipeline"] is NSNull,
                      let layout = record["layout"] as? [String:Any],layout.count == 1,
                      let state = layout["rmxPlaygroundV1"] as? [String:Any],
                      let data = state["progress"] as? [String:Any],
                      (data["completed"] as? [Int])?.sorted() == Array(0..<18) else {
                    replyHandler(nil,"Invalid lesson file")
                    failure("Уроки перенесены не полностью или содержат посторонние данные")
                    return
                }
            }
            if name == "rmx-project.json",
               let record = try? JSONSerialization.jsonObject(with:bytes) as? [String:Any],
               let binaries = record["binaries"] as? [[String:Any]],
               binaries.first?["name"] as? String == "tickets" {
                testedExport = true
                if !checkingLibrary, let file = binaries.first,
                   var note = (file["annotations"] as? [[String:Any]])?.first,
                   let bytes = Data(base64Encoded:file["data"] as? String ?? ""),
                   let digest = file["sha256"] as? String {
                    note["comment"] = "Two tickets · 東京"
                    let item:[String:Any] = ["name":"tickets","sha256":digest,"size":bytes.count,"annotations":[note]]
                    let manifest:[String:Any] = ["format":"rmx-project-manifest-v1","name":"Reader","binaries":[item]]
                    let sample = dataDir.appendingPathComponent("Копия Reader · 東京.json")
                    do {
                        try JSONSerialization.data(withJSONObject:manifest).write(to:sample,options:.atomic)
                        noteFixture = sample
                    } catch { failure("Could not prepare synthetic notes"); return }
                }
            }
            if name == "ReverseMaxxing-pixel.md", let report = String(data:bytes,encoding:.utf8) {
                checkedPixel = ["157","pixel.c:4","Original source","LLVM IR","Generated outline"]
                    .allSatisfy(report.contains) && !report.contains("/Users/")
            }
            if name == "rmx-manifest-1.5.json",
               let record = try? JSONSerialization.jsonObject(with:bytes) as? [String:Any],
               record["format"] as? String == "rmx-project-manifest-v1",
               let project = record["project"] as? [String:Any],
               let binaries = project["binaries"] as? [[String:Any]],
               let info = binaries.first?["metadata"] as? [String:Any],
               info["strings"] != nil, project["annotations"] != nil, project["layout"] != nil,
               binaries.first?["name"] as? String == "tickets" {
                testedManifest = true
            }
            replyHandler(name,nil)
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = (name as NSString).lastPathComponent
        panel.canCreateDirectories = true
        if let previous { panel.directoryURL = previous.deletingLastPathComponent() }
        if changed {
            panel.message = self.tr("The file on disk changed or moved. Save under another name to keep both versions.","Файл на диске изменился или был перемещён. Сохраните копию под другим именем, чтобы оставить обе версии.")
        }
        if checkPanels {
            guard name == editorFixture, id != nil else {
                replyHandler(nil,"Unexpected file"); failure("Неверный документ редактора"); return
            }
            do {
                try files.createDirectory(at:panelFolder,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
                panel.directoryURL = panelFolder
            } catch { replyHandler(nil,"Test folder unavailable"); failure("Тестовая папка недоступна"); return }
        }
        let commit:(URL)->Void = { url in
            if self.checkPanels {
                let target = self.panelFolder.appendingPathComponent(self.editorFixture)
                guard target.standardizedFileURL.path == url.standardizedFileURL.path,
                      target.resolvingSymlinksInPath().path == url.resolvingSymlinksInPath().path,
                      (try? self.files.destinationOfSymbolicLink(atPath:target.path)) == nil,
                      self.files.fileExists(atPath:url.path) == self.firstPanelSave else {
                    replyHandler(nil,"Unexpected test path"); self.failure("Неожиданный адрес тестовой копии"); return
                }
            }
            self.documentWriter.save(bytes,key:id,url:url,confirmed:true) { outcome in
                switch outcome {
                case .saved:
                    if self.checkPanels {
                        let amount = self.firstPanelSave ? 800 : 500
                        let expected = Data("\u{feff}# Билет\r\nprint(\(amount))\r\n".utf8)
                        self.checkedEditorExport = (try? Data(contentsOf:url)) == expected
                        guard self.checkedEditorExport else {
                            replyHandler(nil,"Unexpected encoding"); self.failure("Формат изменён"); return
                        }
                        let step = self.firstPanelSave ? "Replace" : "Save As"
                        self.replacementAccepted = self.firstPanelSave
                        self.firstPanelSave = true
                        print(self.manualPanel ? "Confirmed in system sheet" : "Fixed test destination",step,bytes.count)
                    }
                    replyHandler(url.lastPathComponent,nil)
                case .failed(let error):
                    replyHandler(nil,error.localizedDescription)
                    if self.checkPanels { self.failure("Не удалось записать учебный текст") }
                case .chooseAgain:
                    replyHandler(nil,"Choose destination again")
                }
            }
        }
        // Normal self-check supplies only the destination. The explicit
        // confirmation test requires a real OK and the Replace confirmation.
        if checkPanels && saveCancelled && !manualPanel && !changed {
            commit(panelFolder.appendingPathComponent(editorFixture))
            return
        }
        panel.beginSheetModal(for:window) { answer in
            if self.checkPanels && (!self.saveCancelled || changed) {
                let cancelled = answer == .cancel
                if changed { self.changedOnDisk = cancelled } else { self.saveCancelled = cancelled }
                replyHandler(NSNull(),nil)
                if !cancelled { self.failure("Ожидалась отмена сохранения") }
                return
            }
            guard answer == .OK, let url = panel.url else {
                replyHandler(NSNull(),nil)
                if self.checkPanels { self.failure("Не получено подтверждение сохранения") }
                return
            }
            commit(url)
        }
        if checkPanels { driveTestSheet(panel,confirm:saveCancelled && !changed) }
    }

    func userContentController(_ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.request.url?.absoluteString == origin+"/",
              let body = message.body as? [String:Any], let op = body["op"] as? String else {
            replyHandler(nil,"Unknown source")
            return
        }
        switch op {
        case "editorMenu":
            guard let active = body["active"] as? Bool else {
                replyHandler(nil,"Invalid menu context"); return
            }
            editorActive = active
            updateEditorMenu()
            replyHandler(true,nil)
        case "setting":
            guard let key = body["key"] as? String, ["rmx-display-v1","rmx-workspace-v1","rmx-reading-v1","rmx-width-v1","rmx-reports-v1"].contains(key),
                  let value = body["value"] as? String, value.utf8.count < (key == "rmx-reports-v1" ? 262144 : 8192) else {
                replyHandler(nil,"Invalid preference"); return
            }
            if settings[key] != value {
                var updated = settings
                updated[key] = value
                do {
                    if preserveOriginalSettings {
                        let info = try settingsURL.resourceValues(forKeys:[.isRegularFileKey, .isSymbolicLinkKey])
                        guard info.isRegularFile == true, info.isSymbolicLink != true else {
                            replyHandler(nil,"Could not preserve the original settings"); return
                        }
                        let previous = dataDir.appendingPathComponent("workspace-original-\(UUID().uuidString).json")
                        try files.copyItem(at:settingsURL, to:previous)
                        preserveOriginalSettings = false
                    }
                    // The UI test writes once to a missing folder in its own
                    // temporary profile to exercise a genuine failed write.
                    let destination = isCheck && testWriteFailure ?
                        dataDir.appendingPathComponent("missing/workspace.json") : settingsURL
                    testWriteFailure = false
                    try JSONEncoder().encode(updated).write(to:destination,options:.atomic)
                    settings = updated
                    if key == "rmx-display-v1" { localizeMenus() }
                } catch { replyHandler(nil,error.localizedDescription); return }
            }
            replyHandler(true,nil)
        case "byteMap":
            replyHandler(true,nil)
            byteMap()
        case "callers":
            replyHandler(true,nil)
            callers()
        case "example":
            replyHandler(true,nil)
            example()
        case "macDemo":
            replyHandler(true,nil)
            nativeDemo()
        case "save":
            guard let name = body["name"] as? String, window.attachedSheet == nil else {
                replyHandler(nil,"Save panel is busy"); return
            }
            let bytes:Data
            if let text = body["content"] as? String { bytes = Data(text.utf8) }
            else if let list = body["content"] as? [UInt8] { bytes = Data(list) }
            else { replyHandler(nil,"Unknown document type"); return }
            let id = body["editorId"] as? String
            if let id, id.count != 32 || !id.allSatisfy({ $0.isHexDigit }) {
                replyHandler(nil,"Invalid editor document"); return
            }
            saveDocument(bytes:bytes,name:name,id:id,saveAs:body["saveAs"] as? Bool != false,completion:replyHandler)
        case "releaseDocument":
            if let id = body["editorId"] as? String { documentWriter.forget(id) }
            replyHandler(true,nil)
        case "quit","requestQuit":
            confirmed = op == "quit"
            replyHandler(true,nil)
            DispatchQueue.main.asyncAfter(deadline:.now()+0.12) { NSApp.terminate(self) }
        default: replyHandler(nil,"Unknown action")
        }
    }

    func windowShouldClose(_ sender:NSWindow) -> Bool {
        NSApp.terminate(self)
        return false
    }
    func applicationShouldTerminate(_ sender:NSApplication) -> NSApplication.TerminateReply {
        if documentBusy { return .terminateCancel }
        if transferTask?.isRunning == true {
            cancelTransfer(nil)
            return .terminateCancel
        }
        guard !closing, !confirmed, !failed, let page else { return .terminateNow }
        page.evaluateJavaScript("window.rmClose?.() || false") { result,error in
            if error != nil {
                let panel = NSAlert()
                panel.messageText = self.tr("Could not check for edits","Не удалось проверить изменения")
                panel.informativeText = self.tr("This window may contain unsaved work.","В окне могут оставаться несохранённые документы.")
                panel.addButton(withTitle:self.tr("Stay","Остаться"))
                panel.addButton(withTitle:self.tr("Quit Without Saving","Выйти без сохранения"))
                sender.reply(toApplicationShouldTerminate: panel.runModal() == .alertSecondButtonReturn)
            } else {
                let allowed = (result as? Bool) == false
                if self.checkPanels {
                    print(allowed ? "Native exit allowed" : "Native exit interrupted for edits")
                    if self.checkDone && !allowed {
                        self.checkDone = false
                        sender.reply(toApplicationShouldTerminate:true)
                        return
                    }
                }
                sender.reply(toApplicationShouldTerminate:allowed)
            }
        }
        return .terminateLater
    }
    func applicationWillTerminate(_ notification: Notification) {
        closing = true
        try? control.fileHandleForWriting.close()
        if worker.isRunning {
            for _ in 0..<45 {
                if !worker.isRunning { break }
                Thread.sleep(forTimeInterval:0.1)
            }
            if worker.isRunning { worker.terminate() }
        }
        try? log?.close()
        if isCheck {
            print(checkDone ? "GUI CHECK OK" : "GUI CHECK FAILED")
            if !checkDone { fflush(stdout); exit(1) }
        }
    }

    // Only the explicit self-check uses a temporary project and captures this web view.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if isCheck {
            print("Web view ready ms",Int((ProcessInfo.processInfo.systemUptime - launchedAt) * 1000))
            checkUI(0)
        }
    }
    var checkStep = 0
    func checkUI(_ attempt:Int) {
        guard let page, !closing else { return }
        var checks: [(String,String,String)] = [
            ("home", "q('.rm-atlas-demo') && !q('.rm-start')", "q('.rm-nav .rm-display').click()"),
            ("receipt", "map?.textContent.includes('857¢')", "map.querySelector('[data-action=\"qty-\"]').click()"),
            ("quantity", "map?.textContent.includes('729¢')", "q('.rmx-atlas').dispatchEvent(new Event('cancel')); q('[data-example=elf]').click()"),
            ("events", "document.documentElement.dataset.eventStream==='connected' && document.documentElement.dataset.wasi==='ready'", ""),
            ("studio", "q('.rms-code') && q('.rms-list')?.textContent.includes('admission') && q('.rms-layout[data-view-state=ready]')", "q('.rms-splitter').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));q('.rms-side').click()"),
            ("workspace-view", "q('.rms-layout[data-side=right][data-view-state=ready]')?.dataset.width==='180' && Number(q('.rms-layout').dataset.revision)>0", "q('.rms-dock-button').click()"),
            ("dock", "q('.rms-dock-dialog[open]')", "q('[data-dock-pin=Info]').click();q('[data-dock=close]').click()"),
            ("pinned", "q('.rms-docked[data-pinned=Info] .rms-file-details') && q('.rms-layout[data-view-state=ready]') && q('.rms-pin-divider')?.getAttribute('aria-valuenow')==='42'", "q('.rms-pin-divider').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))"),
            ("unpin", "q('.rms-dock-dialog[open]')", "q('[data-dock-pin=Info]').click();q('[data-dock=close]').click()"),
            ("single-view", "q('.rms-docked[hidden]') && q('.rms-layout[data-view-state=ready]')", "q('.rms-dock-button').click()"),
            ("to-instruction", "q('.rms-highlight .rms-source-jump')", "q('.rms-highlight .rms-source-jump').click()"),
            ("to-source", "q('.rms-line.rms-highlight')", "q('.rms-tab[aria-label=Search]').click()"),
            ("find", "q('.rms-lookup-form input')", "q('.rms-lookup-form input').value='ret';q('.rms-lookup-form').requestSubmit()"),
            ("matches", "q('.rms-hit')", "q('.rms-hit').click()"),
            ("listing", "q('.rms-highlight .rms-link')", "q('.rms-highlight .rms-link').click()"),
            ("position", "q('.rms-hex-byte[aria-pressed=true]')", "q('.rms-tab[aria-label=Strings]').click()"),
            ("strings", "q('.rms-string .rms-link') && q('.rms-bucket')", "q('.rms-string .rms-link').click()"),
            ("string-offset", "q('.rms-hex-byte[aria-pressed=true]')", "q('.rms-tab[aria-label=Info]').click()"),
            ("file-info", "q('.rms-file-details')?.textContent.includes('LIEF') && q('[data-group=blocks] summary')", "q('[data-group=profile] summary').click()"),
            ("profile", "q('[data-group=profile][data-state=ready]')?.textContent.includes('Ghidra HighFunction')", "q('[data-group=blocks] summary').click();q('.rms-records[data-group=symbols] summary').click()"),
            ("symbols", "q('.rms-record-list') && q('[data-group=blocks][open] .rms-field')", "q('[aria-label=\"Открыть таблицу секций\"]').click()"),
            ("sections", "q('.rms-section-filter')", "const f=q('.rms-section-filter');f.value='.text';f.dispatchEvent(new Event('input',{bubbles:true}))"),
            ("section-filter", "q('.rms-section-stat') && q('.rms-section-flags') && q('.rms-section-offset')", "q('.rms-section-offset').click()"),
            ("section-bytes", "q('.rms-hex')", "q('.rms-tab[aria-label=Graph]').click()"),
            ("graph", "q('.rms-switch button:nth-child(2)')", "q('.rms-switch button:nth-child(2)').click()"),
            ("callers", "q('.rms-board .rms-links') && q('[aria-label=Заметка]')", "q('[aria-label=Заметка]').click()"),
            ("help-options", "q('[data-copilot=provider]') && q('[data-copilot=local-review] summary')", "q('[data-copilot=local-review] summary').click()"),
            ("context-15", "q('[data-copilot=local-data]')?.textContent.includes('pcode') && q('[data-copilot=local-data]')?.textContent.includes('bytes')", "q('[data-copilot=local-review] summary').click();q('[data-copilot=provider]').click()"),
            ("help-select", "q('[data-copilot=select] option[value=offline]')", "const p=q('[data-copilot=select]');p.value='offline';p.dispatchEvent(new Event('change',{bubbles:true}))"),
            ("help-settings", "q('[data-copilot=offline-info]')", "q('[data-copilot=save]').click()"),
            ("help-ready", "q('[data-copilot=offline-ask]:not(:disabled)')", "q('[data-copilot=offline-ask]').click()"),
            ("help-answer", "q('[data-copilot=offline-answer]')?.textContent.includes('Локальная справка')", "q('.vg-current-answer [data-copilot=evidence-source]').scrollIntoView({block:'center'})"),
            ("program-mode", "q('[data-copilot=program-mode]')", "const p=q('[data-copilot=program-mode]');p.value='offline';p.dispatchEvent(new Event('change',{bubbles:true}))"),
            ("program-query", "q('[data-copilot=program-overview]:not(:disabled)')", "q('[data-copilot=program-overview]').click()"),
            ("program-answer", "q('[data-copilot=program-answer]')?.textContent.includes('Локальная справка') && q('[data-copilot=program-answer] .vg-chip')", "q('[aria-label=Studio]').click()"),
            ("return-studio", "q('.rms-code') && q('.rms-layout[data-side=right][data-view-state=ready]')?.dataset.width==='180'", "q('[data-manifest=open]').click()"),
            ("manifest-options", "q('[data-manifest=classic]') && q('[data-manifest=compact]')", "q('[data-manifest=classic]').click()"),
            ("manifest", "!q('dialog.sheet')", "q('.save-project').click()"),
            ("export", "true", "q('.rm-atlas-open').click()"),
            ("map", "map?.querySelector('.trace') && map.querySelector('.edges g')", "q('.rmx-atlas').dispatchEvent(new Event('cancel')); q('[data-page=projects]').click()"),
            ("library", "q('.rm-records')?.textContent.includes('tickets') && q('[data-review=start]')", "q('[data-review=start]').click()"),
            ("search", "q('.results')?.textContent.includes('admission')", "q('dialog.sheet').dispatchEvent(new Event('cancel')); tool('Playground')"),
            ("editor", "q('.rme-source')?.value.includes('subtotal')", "q('.rme-run').click()"),
            ("output", "document.documentElement.dataset.lastRun==='py-ok' && q('.rme-stdout')?.textContent.trim()==='850'", "example('js')"),
            ("javascript", "document.documentElement.dataset.lastRun==='js-ok' && q('.rme-stdout')?.textContent.trim()==='100'", "example('lua')"),
            ("lua", "document.documentElement.dataset.lastRun==='lua-ok' && q('.rme-stdout')?.textContent.trim()==='100'", "example('c')"),
            ("c", "document.documentElement.dataset.lastRun==='c-ok' && q('.rme-stdout')?.textContent.trim()==='100'", "example('cpp')"),
            ("cpp", "document.documentElement.dataset.lastRun==='cpp-ok' && q('.rme-stdout')?.textContent.trim()==='100'", "example('java')"),
            ("java", "document.documentElement.dataset.lastRun==='java-ok' && q('.rme-stdout')?.textContent.trim()==='100'", "example('rust')"),
            ("rust", "document.documentElement.dataset.lastRun==='rust-ok' && q('.rme-stdout')?.textContent.trim()==='100'", "example('py')"),
            ("python", "document.documentElement.dataset.lastRun==='py-ok' && q('.rme-stdout')?.textContent.trim()==='100'", "const source=q('.rme-source');source.value='print(12345, flush=True)\\nfor i in range(25000000):\\n    value = i + 1';source.dispatchEvent(new Event('input',{bubbles:true}));q('.rme-run').click()"),
            ("running", "q('.rme-stdout')?.textContent.trim()==='12345'", "q('.rme-run').click()"),
            ("stopped", "document.documentElement.dataset.lastRun==='py-stopped' && q('.rme-stderr')?.textContent.includes('остановлено')", "if(!window.rmClose())throw Error('Unsaved script dismissed')"),
            ("pipeline", "q('.rfp-output') && q('.rfp-top .rfp-primary:not(:disabled)')", "q('.rfp-top .rfp-primary').click()"),
            ("saved", "q('.rfp-status')?.textContent.includes('Версия 1')", "q('[data-pipeline=document]').click()"),
            ("document", "q('.rfp-document[open]')", "q('[data-pipeline=tables]').click()"),
            ("tables", "q('[data-pipeline=table-text]')", "const field=q('[data-pipeline=table-text]');field.value='Строка 1';field.dispatchEvent(new Event('input',{bubbles:true}));q('[data-pipeline=apply]').click()"),
            ("changed", "q('.rfp-status')?.textContent.includes('Есть изменения')", "q('[data-pipeline=view]').click()"),
            ("view", "q('.rfp-view[open]') && !q('[data-pipeline=save-view]').disabled", "q('[data-pipeline=wrap]').click();q('[data-pipeline=save-view]').click()"),
            ("view-save", "q('[data-pipeline=view-status]')?.textContent.includes('Версия 1')", "q('[data-pipeline=close-view]').click();q('.rfp-top .rfp-primary').click()"),
            ("document-save", "q('.rfp-status')?.textContent.includes('Версия 2')", "q('[data-pipeline=clear-steps]').click();q('.rfp-exchange summary').click()"),
            ("draft-write", "q('[data-pipeline=store-15]:not(:disabled)') && q('[data-pipeline=clear-steps]:disabled')", "q('[data-pipeline=store-15]').click()"),
            ("draft-read", "q('.rfp-status')?.textContent.includes('Версия 3')", "q('[data-pipeline=read-15]').click()"),
            ("draft-checked", "q('[data-pipeline=check-15]')?.textContent.includes('доступна для 1.5')", "q('[data-pipeline=versions]').click()"),
            ("translate", "q('.ar-result')?.textContent==='100' && q('[data-action=quick-save]:not(:disabled)')", "lesson('sum')"),
            ("two-prices", "q('[data-action=c15]')", "q('[data-action=c15]').click()"),
            ("translated-c", "q('[data-action=c15][aria-pressed=true]') && q('.ar-root')?.textContent.includes('compute(')", "q('[data-action=c15]').click();q('[data-action=classic]').click()"),
            ("classic-run", "q('[data-action=classic-run]:not(:disabled)')", "q('[data-action=classic-run]').click()"),
            ("classic-code", "q('.ar-classic-code')?.textContent.includes('compute(')", "const values=document.querySelectorAll('.ar-classic-number[data-input]');values.forEach((el,i)=>{el.value=i?'12':'30';el.dispatchEvent(new Event('input',{bubbles:true}))})"),
            ("numbers", "q('[data-action=classic-calculate]:not(:disabled)')", "q('[data-action=classic-calculate]').click()"),
            ("sum", "q('.ar-classic-result')?.dataset.value==='42'", "q('[data-action=translate]').click();lesson('0')"),
            ("save-listing", "q('.ar-result')?.textContent==='100' && q('[data-action=quick-save]:not(:disabled)')", "q('[data-action=quick-save]').click()"),
            ("assembly", "q('.ar-root')?.textContent.includes('Версия 1')", "tool('Emulation & analysis')"),
            ("emulate", "q('.ar-root [data-action=finish]')", "q('.ar-root [data-action=finish]').click()"),
            ("result", "q('.ar-root [data-action=step]')?.disabled", "tool('Components')"),
            ("components", "document.querySelectorAll('[data-language][data-ready=true]').length===7 && q('[data-component=ghidra] summary') && q('[data-component=lldb]') && q('[data-component=copilot]')", "q('[data-component=ghidra] summary').click()"),
            ("capabilities", "q('[data-component=ghidra][open]')?.textContent.includes('cfg')", "q('[data-runtime=check]').click()"),
            ("runtime-results", "document.querySelectorAll('[data-result=ok]').length===7", "q('[data-kit=check]').scrollIntoView({block:'center'});q('[data-kit=check]').click()"),
            ("debug", "q('.rm-debug [data-debug=demo]')", "q('.rm-debug [data-debug=demo]').click()"),
            ("lldb-load", "q('.rd-state[data-phase=loaded]')", "q('.rm-debug [data-debug=library-events]').click()"),
            ("lldb-log", "q('.rd-library-events [data-kind=loaded]')", "window.rmMenu('home')"),
            ("examples", "q('[data-example=bytes]') && q('[data-example=calls]')", "q('[data-example=bytes]').click()"),
            ("byte-map", "q('.rmx-byte-demo button')", "q('.rmx-byte-demo button').click()"),
            ("palette", "q('.rmx-byte-demo strong')?.textContent==='RMAX!!' && document.querySelectorAll('.rmx-byte-demo li').length===6", "q('.rmx-byte-demo button').click()"),
            ("send", "q('.rfp-output')?.textContent.includes('52 4D 41 58 21 21')", "")
        ]
        if checkMacDemo, let slot = checks.firstIndex(where: { $0.0 == "lldb-load" }) {
            checks.replaceSubrange(slot...slot, with: [
                ("lldb-load", "q('.rd-state[data-phase=loaded]')", "q('[data-debug=location]').value='add35';q('[data-debug=add]').click()"),
                ("lldb-point", "q('.rd-chip')?.textContent.includes('add35') && q('.rd-point input:checked')", "q('.rd-point input').click()"),
                ("lldb-disabled", "q('.rd-point input:not(:checked):not(:disabled)')", "q('.rd-point input').click()"),
                ("lldb-run-demo", "q('.rd-point input:checked:not(:disabled)') && q('[data-debug=run]:not(:disabled)')", "q('[data-debug=run]').click()"),
                ("lldb-stop", "q('.rd-state[data-phase=stopped]') && q('.rd-stack')?.textContent.includes('add35') && q('.rd-point small')?.textContent==='1'", "q('[data-debug=resume]').click()"),
                ("lldb-exit", "q('.rd-state[data-phase=exited]') && q('.rd-console')?.textContent.includes('100')", "q('.rm-debug [data-debug=library-events]').click()")
            ])
        }
        if checkPanels {
            checks = WindowChecks.panels
        } else if checkReopen {
            checks = WindowChecks.reopenPanelCopy
        } else if checkTransfer {
            checks = WindowChecks.transfer
        } else if checkWidth {
            checks = WindowChecks.width
        } else if checkCatalog {
            checks = catalogSteps
        } else if checkOnboarding {
            checks = WindowChecks.onboarding
        } else if checkGuide {
            checks = WindowChecks.englishGuide
        } else if checkResume {
            checks = WindowChecks.resumeGuide
        } else if checkWorksheets {
            checks = WindowChecks.worksheets
        } else if checkingLibrary {
            checks = WindowChecks.migration
        } else {
            if let slot = checks.firstIndex(where: { $0.0 == "unpin" }) {
                checks.insert(contentsOf:WindowChecks.splitPanels, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "to-instruction" }) {
                checks.insert(contentsOf:WindowChecks.nested, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "translate" }) {
                checks.insert(contentsOf:WindowChecks.draftHistory, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "program-mode" }) {
                checks.insert(contentsOf:WindowChecks.proof, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "debug" }) {
                checks.insert(contentsOf:WindowChecks.kit, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "receipt" }) {
                checks.insert(contentsOf:WindowChecks.navigation, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "search" }) {
                checks.insert(contentsOf:WindowChecks.noteExchange, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "pipeline" }) {
                checks.insert(contentsOf:WindowChecks.closeGuard + WindowChecks.worksheet + WindowChecks.editorFiles, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "help-options" }) {
                checks.insert(contentsOf:WindowChecks.note, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "editor" }) {
                checks.insert(contentsOf:WindowChecks.playground + WindowChecks.remainingCourse + WindowChecks.progressTransfer, at:slot)
            }
            if let slot = checks.firstIndex(where: { $0.0 == "debug" }) {
                checks.insert(contentsOf:WindowChecks.returnToFile, at:slot)
            }
        }
        if checkStep == checks.count {
            let panelsPassed = checkPanels && openCancelled && saveCancelled && checkedEditorExport &&
                changedOnDisk && readOnlyRefused && repeatedSaves == 1 && replacementAccepted
            let reopened = checkReopen && testedOpen && (try? priorPanelCopy()) == previousFixture && previousFixture != nil
            guard panelsPassed || reopened || (!checkPanels && checkWorksheets) ||
                (checkCatalog && !catalogSteps.isEmpty && checkStep == catalogSteps.count) ||
                (checkTransfer && testedOpen && checkedTransfer) ||
                (checkWidth && checkStep == WindowChecks.width.count) || (checkOnboarding && checkedPixel) || (checkGuide && checkedHandout) || checkResume || (testedExport && testedManifest) else {
                failure("Document, export or manifest checks incomplete"); return
            }
            if checkGuide {
                do {
                    try Data(dataDir.lastPathComponent.utf8).write(to:dataDir.appendingPathComponent(".guide-check"),
                                                               options:.withoutOverwriting)
                } catch { failure("Could not mark the disposable guide profile."); return }
            }
            checkDone = true
            confirmed = !checkPanels
            NSApp.terminate(self)
            return
        }
        let (name, condition, action) = checks[checkStep]
        let context = "const q=s=>document.querySelector(s), lesson=id=>{const picker=q('.ar-root option[value=sum]').parentElement;picker.value=id;picker.dispatchEvent(new Event('change',{bubbles:true}))}, map=q('#atlas')?.shadowRoot, tool=label=>{const box=q('.rm-tools');if(!box.open)box.querySelector('summary').click();const b=Array.from(box.querySelectorAll('button')).find(b=>b.dataset.command===label);b.scrollIntoView({block:'nearest'});if(!b.getClientRects().length||b.disabled)throw Error(label+' unavailable');b.click()}, example=lang=>{const picker=q('.rme-editor select[aria-label=Язык]');picker.value=lang;picker.dispatchEvent(new Event('change',{bubbles:true}));q('.rme-editor button[aria-label=Пример]').click();q('.rme-run').click()};"
        let script = "(()=>{ \(context) return window.testError || (!['stopped','quit-warning','quit-cancelled'].includes('\(name)') && q('.rme-stderr')?.textContent) || !!(\(condition)) })()"
        page.evaluateJavaScript(script) { [weak self] result,error in
            guard let self else { return }
            if let error { self.failure(String(describing:error)); return }
            if let issue = result as? String { self.failure(issue); return }
            let editorReady = name != "menu-new" ||
                (self.editorActive && self.newMenu?.title == "Новая вкладка редактора" &&
                 self.openMenu?.title == "Открыть текст в редакторе…")
            if name == "display-en", (result as? Bool) == true {
                guard let data = try? Data(contentsOf:self.settingsURL),
                      let values = try? JSONDecoder().decode([String:String].self, from:data),
                      let prefs = values["rmx-display-v1"]?.data(using:.utf8),
                      let record = try? JSONSerialization.jsonObject(with:prefs) as? [String:Any],
                      record["navigation"] as? String == "en" else {
                    self.failure("Настройки не записаны при повторе"); return
                }
            }
            let saved = (name != "open-cancelled" || (self.openCancelled && self.window.attachedSheet == nil)) &&
                (name != "transfer-saved" || self.checkedTransfer) &&
                (name != "save-cancelled" || (self.saveCancelled && self.window.attachedSheet == nil)) &&
                (name != "saved-again" || self.repeatedSaves == 1) &&
                (name != "readonly-refused" || (self.readOnlyRefused && !self.documentBusy)) &&
                (name != "external-cancelled" || (self.changedOnDisk && self.window.attachedSheet == nil && !self.documentBusy)) &&
                (name != "replace-done" || self.replacementAccepted) &&
                (name != "export" || self.testedExport) &&
                (name != "menu-exported" || (self.testedOpen && self.checkedEditorExport))
            let libraryReady = name != "pipeline" ||
                (!self.editorActive && self.newMenu?.title == "Новый проект…")
            guard (result as? Bool) == true && saved && editorReady && libraryReady else {
                let retries = self.manualPanel && ["menu-exported","replace-done"].contains(name) ? 340 : (name == "home" || self.checkPanels || self.checkOnboarding ? 35 : 300)
                if attempt >= retries {
                    if self.checkCatalog { self.failure("Catalog check timed out"); return }
                    page.evaluateJavaScript("document.body.innerText.slice(0,700) + (document.querySelector('#atlas')?.shadowRoot?.textContent.slice(-400)||'')") { output,_ in
                        self.snapshot("failed") { self.failure("Timeout \(name) · \(output ?? "")") }
                    }
                    return
                }
                DispatchQueue.main.asyncAfter(deadline:.now()+0.3){ self.checkUI(attempt+1) }
                return
            }
            if self.checkStep == 0 {
                let size = page.bounds.size
                print("WebKit viewport",Int(size.width),"x",Int(size.height))
                if self.checkWide && (size.width != 1920 || size.height != 1080) {
                    self.failure("Wide WebKit view unavailable on this host")
                    return
                }
            }
            self.snapshot(name) {
                if self.checkPanels {
                    do { try self.exercisePanel(name) }
                    catch { self.failure(error.localizedDescription); return }
                }
                if self.checkOnboarding {
                    switch name {
                    case "home-return":
                        guard self.newMenu?.title == "New Project…" else { self.failure("Wrong menu locale"); return }
                        self.appearance()
                    case "home-ru":
                        guard self.newMenu?.title == "Новый проект…" else { self.failure("Menu did not switch"); return }
                        self.pixel()
                    case "learn-ru":
                        self.zoomIn()
                        self.zoomIn()
                    case "menu-zoom": self.resetZoom()
                    default: break
                    }
                }
                if name == "display-ru" { self.testWriteFailure = true }
                self.demoCheckPending = self.checkMacDemo && name == "lldb-run-demo"
                print("Checked",name)
                if (self.checkGuide || self.checkOnboarding || self.checkWidth || self.checkCatalog) {
                    let ms = Int(1000 * (ProcessInfo.processInfo.systemUptime - self.launchedAt))
                    print("Automated elapsed ms", ms, name)
                }
                fflush(stdout)
                page.evaluateJavaScript("(()=>{ \(context) \(action) })()") { _,error in
                    if let error { self.failure(String(describing:error)); return }
                    self.checkStep += 1
                    let delay = self.checkWorksheets ? 0.12 : 0.45
                    DispatchQueue.main.asyncAfter(deadline:.now()+delay){ self.checkUI(0) }
                }
            }
        }
    }

    private func exercisePanel(_ name:String) throws {
        let output = panelFolder.appendingPathComponent(editorFixture)
        func verify(_ url:URL,_ amount:Int) throws {
            let bytes = Data("\u{feff}# Билет\r\nprint(\(amount))\r\n".utf8)
            guard try Data(contentsOf:url) == bytes else { throw StartupError("Не совпали данные · \(name)") }
        }
        let menu:NSMenuItem?
        switch name {
        case "menu-new": menu = newMenu
        case "menu-open","open-cancelled": menu = openMenu
        case "save-cancelled":
            guard !files.fileExists(atPath:output.path) else { throw StartupError("Создан файл после отмены") }
            menu = saveAsMenu
        case "repeat-save","readonly-save","external-change": menu = saveMenu
        case "saved-again":
            try verify(output,650)
            try files.setAttributes([.posixPermissions:0o444],ofItemAtPath:output.path)
            return
        case "readonly-refused":
            try verify(output,650)
            try files.setAttributes([.posixPermissions:0o600],ofItemAtPath:output.path)
            print("Read-only save refused, original bytes and edit preserved")
            // Another text editor wrote to the same disposable file.
            // The changed bytes have the same length as the old version.
            try Data("\u{feff}# Билет\r\nprint(700)\r\n".utf8).write(to:output,options:.atomic)
            return
        case "external-cancelled":
            try verify(output,700)
            NSApp.terminate(self)
            return
        case "replace-request": menu = saveAsMenu
        case "replace-done":
            try verify(output,800)
            try verify(dataDir.appendingPathComponent(editorFixture),380)
            print("Confirmed bytes of original and replacement, UTF-8 BOM and CRLF")
            return
        default: return
        }
        guard let item = menu, !item.isHidden, let action = item.action,
              NSApp.sendAction(action,to:item.target,from:item) else {
            throw StartupError("Не сработало меню файла · \(name)")
        }
    }

    func snapshot(_ name:String, then:@escaping () -> Void) {
        guard isCheck, let page else { then(); return }
        if checkCatalog && !["catalog-outgoing","catalog-incoming","catalog-back",
                             "catalog-saved","catalog-restored"].contains(name) {
            then()
            return
        }
        if checkWorksheets && name != "failed" && !name.hasPrefix("match-format-1-") && name != "worksheet-finish" {
            then()
            return
        }
        let config = WKSnapshotConfiguration()
        config.snapshotWidth = NSNumber(value: min(page.bounds.width,checkWide ? 1920 : 1360) / (window?.backingScaleFactor ?? 1))
        page.takeSnapshot(with:config) { image,error in
            if let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data:tiff),
               let data = rep.representation(using:.png,properties:[:]) {
                try? data.write(to:self.dataDir.appendingPathComponent(name+".png"))
            }
            if let error { print(error) }
            then()
        }
    }
}

let app = NSApplication.shared
let delegate = ReverseMaxxing()
app.setActivationPolicy(delegate.isCheck && !delegate.manualPanel ? .accessory : .regular)
app.delegate = delegate
app.run()
if delegate.isCheck && !delegate.checkDone { exit(1) }
