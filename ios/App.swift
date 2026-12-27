// TD-3 Editor for the iPad: the web app (web/v2) in a web view, with CoreMIDI behind the page's
// Web MIDI calls (bridge.js) and downloads saved to the app's folder in the Files app.
import CoreMIDI
import UIKit
import WebKit

// MARK: - MIDI

/// Cuts a byte stream into whole messages (SysEx can come in several packets).
final class MidiParser {
    private var sysex: [UInt8] = []
    private var inSysex = false
    private var status: UInt8 = 0
    private var data: [UInt8] = []

    func feed(_ bytes: UnsafeRawBufferPointer, _ emit: ([UInt8]) -> Void) {
        for b in bytes {
            if b >= 0xF8 { emit([b]); continue }            // realtime may sit inside a SysEx
            if inSysex {
                if b < 0x80 {
                    sysex.append(b)
                    if sysex.count > 65536 { inSysex = false; sysex = [] }
                    continue
                }
                inSysex = false
                if b == 0xF7 { sysex.append(b); emit(sysex); sysex = []; continue }
                sysex = []                                   // broken off by another message
            }
            if b == 0xF0 { inSysex = true; sysex = [b]; status = 0; data = []; continue }
            if b >= 0x80 {
                status = b; data = []
                if MidiParser.length(b) == 0 { if b != 0xF7 { emit([b]) }; status = 0 }
                continue
            }
            if status == 0 { continue }
            data.append(b)
            if data.count == MidiParser.length(status) {
                emit([status] + data)
                data = []
                if status >= 0xF0 { status = 0 }
            }
        }
    }

    private static func length(_ status: UInt8) -> Int {
        switch status {
        case 0xC0...0xDF, 0xF1, 0xF3: return 1
        case 0xF4...0xF7: return 0
        default: return 2
        }
    }
}

final class Midi {
    struct Port { let uid: Int32; let name: String; let ref: MIDIEndpointRef }

    private(set) var inputs: [Port] = []
    private(set) var outputs: [Port] = []
    var onPorts: (() -> Void)?                              // main thread
    var onMessage: ((Int32, UInt64, [UInt8]) -> Void)?      // CoreMIDI's thread

    private var client = MIDIClientRef()
    private var inPort = MIDIPortRef()
    private var outPort = MIDIPortRef()
    private var parsers: [Int32: MidiParser] = [:]
    private let lock = NSLock()
    private var fake: FakeTD3?

    static let ticksPerMs: Double = {
        var info = mach_timebase_info_data_t()
        mach_timebase_info(&info)
        return 1_000_000.0 * Double(info.denom) / Double(info.numer)
    }()

    func start(selftest: Bool) {
        if client != 0 { onPorts?(); return }
        MIDIClientCreateWithBlock("TD-3 Editor" as CFString, &client) { [weak self] note in
            if note.pointee.messageID == .msgSetupChanged {
                DispatchQueue.main.async { self?.refresh() }
            }
        }
        MIDIOutputPortCreate(client, "out" as CFString, &outPort)
        MIDIInputPortCreateWithBlock(client, "in" as CFString, &inPort) { [weak self] list, refCon in
            guard let self = self, let refCon = refCon else { return }
            let uid = Int32(truncatingIfNeeded: Int(bitPattern: refCon))
            self.lock.lock()
            let parser = self.parsers[uid] ?? MidiParser()
            self.parsers[uid] = parser
            self.lock.unlock()
            Midi.each(list) { time, bytes in
                parser.feed(bytes) { self.onMessage?(uid, time, $0) }
            }
        }
        if selftest { fake = FakeTD3(client: client) }
        refresh(force: true)
    }

    static func each(_ list: UnsafePointer<MIDIPacketList>, _ body: (UInt64, UnsafeRawBufferPointer) -> Void) {
        let offset = MemoryLayout<MIDIPacket>.offset(of: \MIDIPacket.data)!
        for packet in list.unsafeSequence() {
            let raw = UnsafeRawPointer(packet)
            body(packet.pointee.timeStamp,
                 UnsafeRawBufferPointer(start: raw.advanced(by: offset), count: Int(packet.pointee.length)))
        }
    }

    /// One packet with these bytes; time 0 = now.
    static func withPacket(_ bytes: [UInt8], time: UInt64, _ body: (UnsafePointer<MIDIPacketList>) -> Void) {
        let size = bytes.count + 256
        let raw = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: 8)
        defer { raw.deallocate() }
        let list = raw.bindMemory(to: MIDIPacketList.self, capacity: 1)
        let first = MIDIPacketListInit(list)
        _ = MIDIPacketListAdd(list, size, first, time, bytes.count, bytes)
        body(UnsafePointer(list))
    }

    private func refresh(force: Bool = false) {
        let ins = (0..<MIDIGetNumberOfSources()).compactMap { Midi.port(MIDIGetSource($0)) }
        let outs = (0..<MIDIGetNumberOfDestinations()).compactMap { Midi.port(MIDIGetDestination($0)) }
        for p in ins where !inputs.contains(where: { $0.uid == p.uid && $0.ref == p.ref }) {
            lock.lock(); parsers[p.uid] = MidiParser(); lock.unlock()
            MIDIPortConnectSource(inPort, p.ref, UnsafeMutableRawPointer(bitPattern: UInt(UInt32(bitPattern: p.uid))))
        }
        let changed = ins.map(\.uid) != inputs.map(\.uid) || outs.map(\.uid) != outputs.map(\.uid)
        inputs = ins; outputs = outs
        if changed || force { onPorts?() }
    }

    private static func port(_ ref: MIDIEndpointRef) -> Port? {
        var uid: Int32 = 0, offline: Int32 = 0
        guard ref != 0, MIDIObjectGetIntegerProperty(ref, kMIDIPropertyUniqueID, &uid) == noErr, uid != 0 else { return nil }
        MIDIObjectGetIntegerProperty(ref, kMIDIPropertyOffline, &offline)
        if offline != 0 { return nil }
        var name: Unmanaged<CFString>?
        MIDIObjectGetStringProperty(ref, kMIDIPropertyDisplayName, &name)
        return Port(uid: uid, name: name?.takeRetainedValue() as String? ?? "MIDI", ref: ref)
    }

    func send(_ uid: Int32, _ bytes: [UInt8], delayMs: Double) {
        guard !bytes.isEmpty, let p = outputs.first(where: { $0.uid == uid }) else { return }
        let time = delayMs > 0 ? mach_absolute_time() + UInt64(delayMs * Midi.ticksPerMs) : 0
        Midi.withPacket(bytes, time: time) { _ = MIDISend(outPort, p.ref, $0) }
    }

    func clear(_ uid: Int32) {
        if let p = outputs.first(where: { $0.uid == uid }) { MIDIFlushOutput(p.ref) }
    }
}

/// Self-test only: a virtual "TD-3" that answers the version and the pattern request.
final class FakeTD3 {
    private var source = MIDIEndpointRef()
    private var destination = MIDIEndpointRef()
    private let parser = MidiParser()

    init(client: MIDIClientRef) {
        let a = MIDISourceCreate(client, "TD-3" as CFString, &source)
        let b = MIDIDestinationCreateWithBlock(client, "TD-3" as CFString, &destination) { [weak self] list, _ in
            guard let self = self else { return }
            Midi.each(list) { _, bytes in self.parser.feed(bytes) { self.answer($0) } }
        }
        NSLog("fake TD-3: source %d, destination %d", a, b)
    }

    private func answer(_ m: [UInt8]) {
        let head: [UInt8] = [0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A]
        guard m.count > 8, Array(m.prefix(7)) == head else { return }
        var r: [UInt8]
        if m[7] == 0x77, m.count >= 11 {
            r = head + [0x78, m[8], m[9]]
            r += [UInt8](repeating: 0, count: 122 - r.count) + [0xF7]
        } else if m[7] == 0x08 {
            r = head + [0x09, 0x00, 1, 3, 7, 0xF7]
        } else { return }
        Midi.withPacket(r, time: mach_absolute_time()) { _ = MIDIReceived(source, $0) }
    }
}

// MARK: - Page

/// Serves the web folder of the app as td3app://local/… (a fixed address, so the page keeps its settings).
final class PageFiles: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.bundleURL.appendingPathComponent("web").standardizedFileURL
    private let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
                         "json": "application/json", "svg": "image/svg+xml"]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        let inside = file.path.hasPrefix(root.path + "/")
        let body = inside ? try? Data(contentsOf: file) : nil
        let headers = ["Content-Type": types[file.pathExtension] ?? "application/octet-stream", "Cache-Control": "no-store"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: body == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(body ?? Data())
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class PageController: UIViewController, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
    private let midi = Midi()
    private let selftest = ProcessInfo.processInfo.arguments.contains("-selftest")
    private var web: WKWebView!
    private let lock = NSLock()
    private var queue: [(Int32, UInt64, [UInt8])] = []
    private var scheduled = false
    private let start = URL(string: "td3app://local/v2/index.html")!

    override var prefersStatusBarHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x11 / 255, green: 0x14 / 255, blue: 0x1B / 255, alpha: 1)
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(PageFiles(), forURLScheme: "td3app")
        config.userContentController.add(self, name: "td3")
        for name in selftest ? ["bridge", "selftest"] : ["bridge"] {
            if let url = Bundle.main.url(forResource: name, withExtension: "js"),
               let js = try? String(contentsOf: url, encoding: .utf8) {
                config.userContentController.addUserScript(
                    WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            }
        }
        web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = view.backgroundColor
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor), web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor), web.trailingAnchor.constraint(equalTo: safe.trailingAnchor)
        ])
        midi.onPorts = { [weak self] in self?.sendPorts() }
        midi.onMessage = { [weak self] uid, time, bytes in self?.received(uid, time, bytes) }
        web.load(URLRequest(url: start))
    }

    // MARK: app -> page

    private func call(_ function: String, _ value: Any) {
        guard let d = try? JSONSerialization.data(withJSONObject: value), let s = String(data: d, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.__td3 && __td3.\(function)(...\(s))")
    }

    private func sendPorts() {
        let list = { (p: [Midi.Port]) in p.map { ["id": String($0.uid), "name": $0.name] } }
        call("ports", [["inputs": list(midi.inputs), "outputs": list(midi.outputs)]])
    }

    /// Messages that arrive while the main thread is busy go to the page together, each with its age.
    private func received(_ uid: Int32, _ time: UInt64, _ bytes: [UInt8]) {
        lock.lock()
        queue.append((uid, time == 0 ? mach_absolute_time() : time, bytes))
        let first = !scheduled
        scheduled = true
        lock.unlock()
        if first { DispatchQueue.main.async { self.deliver() } }
    }

    private func deliver() {
        lock.lock()
        let list = queue
        queue = []; scheduled = false
        lock.unlock()
        let now = mach_absolute_time()
        let out: [[Any]] = list.map { uid, time, bytes in
            let ago = now > time ? Double(now - time) / Midi.ticksPerMs : 0
            var m: [Any] = [String(uid), ago]
            for b in bytes { m.append(Int(b)) }
            return m
        }
        call("rx", [out])
    }

    // MARK: page -> app

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let o = message.body as? [String: Any], let cmd = o["cmd"] as? String else { return }
        let uid = Int32(o["id"] as? String ?? "") ?? 0
        switch cmd {
        case "start": midi.start(selftest: selftest)
        case "send":
            let bytes = (o["d"] as? [NSNumber] ?? []).map { UInt8(truncating: $0) }
            midi.send(uid, bytes, delayMs: (o["delay"] as? NSNumber)?.doubleValue ?? 0)
        case "clear": midi.clear(uid)
        case "copy": UIPasteboard.general.string = o["text"] as? String
        case "save": save(o["name"] as? String ?? "", Data(base64Encoded: o["b64"] as? String ?? "") ?? Data())
        case "selftest":
            if selftest, let json = o["json"] as? String {
                try? json.write(to: documents.appendingPathComponent("selftest.json"), atomically: true, encoding: .utf8)
            }
        default: break
        }
    }

    private var documents: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }

    private func save(_ wanted: String, _ data: Data) {
        var name = wanted.components(separatedBy: CharacterSet(charactersIn: "/\\:")).joined(separator: "-")
        if name.isEmpty || name.hasPrefix(".") { name = "TD-3" + name }
        let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
        var file = documents.appendingPathComponent(name), n = 2
        while FileManager.default.fileExists(atPath: file.path) {       // never over an older backup
            file = documents.appendingPathComponent("\(base) \(n)" + (ext.isEmpty ? "" : "." + ext))
            n += 1
        }
        do {
            try data.write(to: file, options: .atomic)
            call("saved", [true, "Files > On My iPad > TD-3 Editor > " + file.lastPathComponent])
        } catch { call("saved", [false, error.localizedDescription]) }
    }

    // MARK: dialogs and links

    private func ask(_ text: String, cancel: (() -> Void)?, field: String? = nil, tries: Int = 0,
                     ok: @escaping (String?) -> Void) {
        if selftest { ok(field); return }
        guard presentedViewController == nil, view.window != nil else {
            // e.g. the file picker is still closing; the page waits, so it always gets an answer
            if tries < 25 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                    self.ask(text, cancel: cancel, field: field, tries: tries + 1, ok: ok)
                }
            } else if let cancel = cancel { cancel() } else { ok(nil) }
            return
        }
        let a = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        if let field = field { a.addTextField { $0.text = field } }
        if let cancel = cancel { a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in cancel() }) }
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in ok(a?.textFields?.first?.text) })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        ask(message, cancel: nil) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        ask(message, cancel: { completionHandler(false) }) { _ in completionHandler(true) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (String?) -> Void) {
        ask(prompt, cancel: { completionHandler(nil) }, field: defaultText ?? "") { completionHandler($0) }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { UIApplication.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let scheme = action.request.url?.scheme ?? ""
        if scheme == "http" || scheme == "https" {
            UIApplication.shared.open(action.request.url!)
            decisionHandler(.cancel)
        } else { decisionHandler(.allow) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { web.load(URLRequest(url: start)) }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        application.isIdleTimerDisabled = true      // the screen stays on while you play
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = PageController()
        window?.makeKeyAndVisible()
        return true
    }
}
