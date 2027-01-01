// TD-3 Editor for the iPad: the web app (web/v2) in a web view, with CoreMIDI behind the page's
// Web MIDI calls (bridge.js) and downloads saved to the app's folder in the Files app.
import AVFoundation
import CoreMIDI
import JavaScriptCore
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

/// Runs blocks at an exact host time, in order (a virtual source sends at once, whatever the time stamp says).
final class Later {
    private let queue = DispatchQueue(label: "td3.later", qos: .userInteractive)
    private var items: [(time: UInt64, run: () -> Void)] = []
    private var timer: DispatchSourceTimer?

    func at(_ time: UInt64, _ run: @escaping () -> Void) {
        queue.async {
            let i = self.items.lastIndex(where: { $0.time <= time }).map { $0 + 1 } ?? 0
            self.items.insert((time, run), at: i)
            if i == 0 { self.arm() }
        }
    }
    func clear() { queue.async { self.items = [] } }

    private func arm() {
        timer?.cancel(); timer = nil
        guard let first = items.first else { return }
        let t = DispatchSource.makeTimerSource(flags: .strict, queue: queue)
        let now = mach_absolute_time()
        let wait = first.time > now ? Double(first.time - now) / Midi.ticksPerMs * 1_000_000 : 0
        t.schedule(deadline: .now() + .nanoseconds(Int(wait)), leeway: .nanoseconds(0))
        t.setEventHandler { [weak self] in self?.fire() }
        timer = t
        t.resume()
    }
    private func fire() {
        while let first = items.first, first.time <= mach_absolute_time() { items.removeFirst(); first.run() }
        arm()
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
    // the app's own ports: other iPad apps (Link to MIDI, AUM) see "TD-3 Editor" and send to it or listen to it
    private var appsIn = MIDIEndpointRef()
    private var appsOut = MIDIEndpointRef()
    private var appsSync = MIDIEndpointRef()                  // "TD-3 Editor Sync": the clock alone, for a drum machine
    private static let appsInID: Int32 = 0x5444_3301, appsOutID: Int32 = 0x5444_3302, appsSyncID: Int32 = 0x5444_3303
    private static let appsName = "Other iPad apps"          // for the page, which takes any "TD-3" for the device
    private let later = Later()
    static let hostID: Int32 = 0x5444_3310                     // plug-in: notes to the host
    var toHost: ((Int32, [UInt8], Double) -> Void)?           // instead of ports for other apps; host time in ms
    private(set) var pageOffset: Double?                          // host time minus the page's clock, ms

    deinit { if client != 0 { MIDIClientDispose(client) } }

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
        if toHost == nil { createAppPorts() }
        if selftest { fake = FakeTD3(client: client) }
        refresh(force: true)
    }

    /// Needs "audio" in UIBackgroundModes, else iPadOS refuses. The fixed ids let other apps find the ports again.
    private func createAppPorts() {
        let parser = MidiParser(), id = Midi.appsInID
        let a = MIDIDestinationCreateWithBlock(client, "TD-3 Editor" as CFString, &appsIn) { [weak self] list, _ in
            Midi.each(list) { time, bytes in parser.feed(bytes) { self?.onMessage?(id, time, $0) } }
        }
        let b = MIDISourceCreate(client, "TD-3 Editor" as CFString, &appsOut)
        if a == noErr { MIDIObjectSetIntegerProperty(appsIn, kMIDIPropertyUniqueID, Midi.appsInID) } else { appsIn = 0 }
        if b == noErr { MIDIObjectSetIntegerProperty(appsOut, kMIDIPropertyUniqueID, Midi.appsOutID) } else { appsOut = 0 }
        let c = MIDISourceCreate(client, "TD-3 Editor Sync" as CFString, &appsSync)
        if c == noErr { MIDIObjectSetIntegerProperty(appsSync, kMIDIPropertyUniqueID, Midi.appsSyncID) } else { appsSync = 0 }
        if a != noErr || b != noErr || c != noErr { NSLog("app ports: destination %d, source %d, sync %d", a, b, c) }
    }

    static func nowMs() -> Double { Double(mach_absolute_time()) / ticksPerMs }

    /// Self-test: 4 s of clock at 120 BPM into the app's own port, as another app would send it.
    func testClock() {
        let start = mach_absolute_time()
        Midi.withPacket([0xFA], time: start) { _ = MIDISend(outPort, appsIn, $0) }
        for k in 0..<192 {
            later.at(start + UInt64(Double(k) * 2500 / 120 * Midi.ticksPerMs)) { [weak self] in
                guard let self = self else { return }
                Midi.withPacket([0xF8], time: mach_absolute_time()) { _ = MIDISend(self.outPort, self.appsIn, $0) }
            }
        }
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
        // the own ports are not devices: the page gets them the other way round, as one input and one output
        var ins = (0..<MIDIGetNumberOfSources()).map { MIDIGetSource($0) }.filter { $0 != appsOut && $0 != appsSync }.compactMap { Midi.port($0) }
        var outs = (0..<MIDIGetNumberOfDestinations()).map { MIDIGetDestination($0) }.filter { $0 != appsIn }.compactMap { Midi.port($0) }
        for p in ins where !inputs.contains(where: { $0.uid == p.uid && $0.ref == p.ref }) {
            lock.lock(); parsers[p.uid] = MidiParser(); lock.unlock()
            MIDIPortConnectSource(inPort, p.ref, UnsafeMutableRawPointer(bitPattern: UInt(UInt32(bitPattern: p.uid))))
        }
        if appsIn != 0 { ins.append(Port(uid: Midi.appsInID, name: Midi.appsName, ref: appsIn)) }
        if appsOut != 0 { outs.append(Port(uid: Midi.appsOutID, name: Midi.appsName, ref: appsOut)) }
        if appsSync != 0 { outs.append(Port(uid: Midi.appsSyncID, name: Midi.appsName + ": sync", ref: appsSync)) }
        if toHost != nil { outs.append(Port(uid: Midi.hostID, name: "Host", ref: 0)) }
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

    /// at: when to send, now: when the page called, both on the page's clock (ms); at nil = at once.
    func send(_ uid: Int32, _ bytes: [UInt8], at: Double?, now: Double?) {
        guard !bytes.isEmpty, let p = outputs.first(where: { $0.uid == uid }) else { return }
        var time: UInt64 = 0
        if let at = at, let now = now {
            // the way from the page to here takes a varying time: the shortest one seen tells how the clocks relate
            let host = Midi.nowMs(), due = at + heard(now, host)
            if due > host { time = UInt64(due * Midi.ticksPerMs) }
        }
        if uid == Midi.hostID { toHost?(uid, bytes, time == 0 ? Midi.nowMs() : Double(time) / Midi.ticksPerMs); return }
        if uid == Midi.appsOutID || uid == Midi.appsSyncID {
            let source = p.ref
            let go = { Midi.withPacket(bytes, time: mach_absolute_time()) { _ = MIDIReceived(source, $0) } }
            later.at(time, go)
            return
        }
        Midi.withPacket(bytes, time: time) { _ = MIDISend(outPort, p.ref, $0) }
    }

    /// The page's clock says now and the host's says host: the offset between them.
    @discardableResult func heard(_ now: Double, _ host: Double = Midi.nowMs()) -> Double {
        let seen = host - now
        if let o = pageOffset, abs(seen - o) < 1000 { pageOffset = min(seen, o + 0.0005 * (seen - o)) } else { pageOffset = seen }
        return pageOffset!
    }

    func clear(_ uid: Int32) {
        if uid == Midi.hostID { return }
        if uid == Midi.appsOutID || uid == Midi.appsSyncID { later.clear(); return }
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

// MARK: - Background

/// iPadOS stops an app in the background unless it plays sound, and the sequencer with it. So the app plays
/// something inaudible while it sends notes or a clock, mixed with the sound of the other apps.
final class StayAwake {
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private var buffer: AVAudioPCMBuffer?
    private var lastUse = Date.distantPast
    private var lastTry = Date.distantPast
    private var timer: Timer?
    private(set) var on = false
    private(set) var trouble = "-"
    var state: String { "\(on ? "on" : "off") \(engine.isRunning ? "running" : "stopped") \(trouble)" }

    init() {
        let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
        if let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 44100), let x = b.floatChannelData?[0] {
            b.frameLength = 44100
            for i in 0..<44100 { x[i] = i & 1 == 0 ? 0.00001 : -0.00001 }     // -100 dB
            buffer = b
        }
        let center = NotificationCenter.default
        for name in [AVAudioSession.interruptionNotification, .AVAudioEngineConfigurationChange,
                     AVAudioSession.mediaServicesWereResetNotification] {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                // a little later, and only if it really stopped: starting can itself change the configuration
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    guard let self = self, self.on, !self.engine.isRunning else { return }
                    self.start()
                }
            }
        }
    }

    /// With every note and clock that goes out (main thread).
    func use() {
        lastUse = Date()
        if !on || !engine.isRunning { start() }
    }

    private func start() {
        guard let buffer = buffer, Date().timeIntervalSince(lastTry) > 1 else { return }
        lastTry = Date()
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, options: [.mixWithOthers])
            try session.setActive(true)
            try engine.start()
            player.stop()
            player.scheduleBuffer(buffer, at: nil, options: .loops)
            player.play()
            on = true
        } catch { trouble = "error \((error as NSError).code)"; NSLog("stay awake: %@", error.localizedDescription) }
        if timer == nil {
            timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.check() }
        }
    }

    private func check() {
        if Date().timeIntervalSince(lastUse) < 30 {
            if !engine.isRunning { start() }
            return
        }
        timer?.invalidate(); timer = nil
        player.stop(); engine.stop(); on = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

/// The app plays the pattern on by itself while the page is asleep: keeper.js, outside the page. Main thread only.
final class Keeper {
    private let js: JSValue?
    private let context = JSContext()
    init() {
        if let url = Bundle.main.url(forResource: "keeper", withExtension: "js"), let code = try? String(contentsOf: url, encoding: .utf8) {
            context?.evaluateScript(code)
        }
        js = context?.evaluateScript("keeper")
    }
    private func call(_ name: String, _ arguments: [Any] = []) -> JSValue? { js?.invokeMethod(name, withArguments: arguments) }
    private func list(_ value: JSValue?) -> [(uid: Int32, bytes: [UInt8], at: Double?)] {
        (value?.toArray() ?? []).compactMap { item in
            guard let e = item as? [Any], e.count > 1, let id = Int32(e[0] as? String ?? ""), let b = e[1] as? [NSNumber] else { return nil }
            return (id, b.map { UInt8(truncating: $0) }, e.count > 2 ? (e[2] as? NSNumber)?.doubleValue : nil)
        }
    }
    /// False: the app has played it already.
    func page(_ uid: Int32, _ bytes: [UInt8], at: Double?, first: Bool, now: Double, mute: Bool, vel: [Int]?) -> Bool {
        guard let r = call("page", [String(uid), bytes.map { Int($0) }, at.map { $0 as Any } ?? NSNull(), first, now, mute, vel.map { $0 as Any } ?? NSNull()]), r.isBoolean else { return true }
        return r.toBool()
    }
    func tick(_ now: Double) -> [(uid: Int32, bytes: [UInt8], at: Double?)] { list(call("tick", [now])) }
    func end() -> [(uid: Int32, bytes: [UInt8], at: Double?)] { list(call("end")) }
    func clear() { _ = call("clear") }
    var filled: Double { call("filled")?.toDouble() ?? -1 }
    var rounds: Int { Int(call("rounds")?.toInt32() ?? 0) }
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

/// Each view of the page (Editor, Patterns, Config, Librarian) keeps the zoom it was left with, also after a restart.
/// The four- or five-finger gesture that changes apps can reach the page as a pinch and zoom it on the way out. So a
/// zoom counts only once it has stayed for a second in front, and back in front the last one that counts returns.
final class Zooms: NSObject {
    private struct Spot { var scale = 1.0, x = 0.0, y = 0.0 }
    private let scroll: UIScrollView
    private var spots: [String: [Double]] = UserDefaults.standard.dictionary(forKey: "zooms") as? [String: [Double]] ?? [:]
    private var view = "", seen = Spot(), since = Date(), quiet = Date()
    private var active = true, settled = false
    private var touched = false, shownAt = Date()       // has the user zoomed since the view came

    init(_ scroll: UIScrollView) {
        self.scroll = scroll
        super.init()
        scroll.pinchGestureRecognizer?.addTarget(self, action: #selector(byHand))
        Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.look() }
    }
    @objc func byHand() { touched = true }

    func show(_ name: String) {
        if name == view { return }
        if active, Date() > quiet, !view.isEmpty { keep(seen) }     // left at once after zooming: a tap on a tab is no gesture
        let started = view.isEmpty        // the page has only just loaded and needs longer
        view = name
        settled = false; touched = false; shownAt = Date()
        if started { restore(after: 1.5) } else { quiet = Date().addingTimeInterval(1); later(0.4) }
    }
    /// The page has hidden the old view, so nobody sees the change. Returns the zoom the page waits for, and
    /// whether it was there already: a picture the page made before it knew the new zoom puts the old one back.
    func settle() -> (Double, Bool) {
        settled = true
        let before = scroll.zoomScale
        if active { apply() }
        return (Double(scroll.zoomScale), abs(scroll.zoomScale - before) < 0.01)
    }
    /// On the way out: no pinch any more, and the right zoom before iPadOS takes the picture it shows on the way back.
    func away() { active = false; scroll.pinchGestureRecognizer?.isEnabled = false; apply() }
    func hidden() { apply() }
    func back() { active = true; settled = false; touched = false; shownAt = Date(); scroll.pinchGestureRecognizer?.isEnabled = true; restore() }

    private func look() {
        guard active, Date() > quiet, !view.isEmpty, !scroll.isZooming, !scroll.isZoomBouncing, !scroll.isTracking else { return }
        let now = Spot(scale: Double(scroll.zoomScale), x: Double(scroll.contentOffset.x), y: Double(scroll.contentOffset.y))
        // WebKit can put a new view back to normal size while it still lays it out. That is nobody's wish: not kept, undone.
        if !touched, now.scale < 1.01, seen.scale > 1.01, Date().timeIntervalSince(shownAt) < 3 { apply(); return }
        if abs(now.scale - seen.scale) > 0.01 { since = Date() }
        seen = now
        if Date().timeIntervalSince(since) >= 1 { keep(now) }
    }
    private func keep(_ s: Spot) {
        let new = s.scale > 1.01 ? [s.scale, s.x, s.y] : [1, 0, 0]
        if let old = spots[view], zip(old, new).allSatisfy({ abs($0 - $1) < 0.01 }) { return }
        spots[view] = new
        UserDefaults.standard.set(spots, forKey: "zooms")
    }
    private func restore(after wait: Double = 0.4) {
        quiet = Date().addingTimeInterval(wait + 0.6)
        apply()
        later(wait)
    }
    private func later(_ wait: Double) {
        let name = view
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in      // the page may still settle in its window
            guard let self = self, self.view == name, self.active, !self.settled, !self.scroll.isZooming else { return }
            self.apply()
        }
    }
    private func apply() {
        guard !view.isEmpty else { return }
        let s = spots[view] ?? [1, 0, 0]
        guard s.count == 3 else { return }
        let scale = min(max(CGFloat(s[0]), scroll.minimumZoomScale), max(scroll.maximumZoomScale, 1))
        if abs(scroll.zoomScale - scale) > 0.001 { scroll.setZoomScale(scale, animated: false) }
        if s[0] > 1 {
            let x = min(max(CGFloat(s[1]), 0), max(scroll.contentSize.width - scroll.bounds.width, 0))
            let y = min(max(CGFloat(s[2]), 0), max(scroll.contentSize.height - scroll.bounds.height, 0))
            scroll.setContentOffset(CGPoint(x: x, y: y), animated: false)
        }
        seen = Spot(scale: Double(scale), x: s[1], y: s[2]); since = Date()
    }
}

/// The web view keeps its handler for good, so it gets this instead of the controller itself.
final class Mailbox: NSObject, WKScriptMessageHandler {
    private weak var to: WKScriptMessageHandler?
    init(_ to: WKScriptMessageHandler) { self.to = to }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        to?.userContentController(controller, didReceive: message)
    }
}

/// The plug-in as the page sees it, see Plugin.swift.
protocol PageHost: AnyObject {
    var pageState: [String: String] { get }                  // what the page has to find again
    func pattern(_ o: [String: Any])
    func press()
    func note(_ bytes: [UInt8], at host: Double)
    func clearNotes()
    var beat: TD3SeqState { get }
}

final class PageController: UIViewController, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate, UIDocumentPickerDelegate {
    private weak var host: PageHost?
    private let hosted: Bool
    init(host: PageHost? = nil) { self.host = host; hosted = host != nil; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError("not from a storyboard") }
    private let midi = Midi()
    private let selftest = ProcessInfo.processInfo.arguments.contains("-selftest")
    private let awake = StayAwake()
    private let mayStayAwake = !ProcessInfo.processInfo.arguments.contains("-asleep")     // self-test: how it was before
    private var sent = 0, beats = 0, answers = 0
    private var pulse: DispatchSourceTimer?
    private var waitingSince: Date?
    private let keeper = Keeper()
    private let sleepy = ProcessInfo.processInfo.arguments.contains("-sleepy")            // self-test: nothing wakes the page
    private var pageEnded = false
    private var away: (since: Date, last: Date, gap: Double, rounds: Int, answers: Int)?   // for background.txt
    private var web: WKWebView!
    private lazy var zooms = Zooms(web.scrollView)
    private var linkTimer: Timer?, linkCount = 0, linkInside = 0, linkAsked = Date.distantPast, linkAsking = false
    private var beat = Date(), stood = 0.0       // self-test: the longest time between two beats of the app, one a second
    private let lock = NSLock()
    private var queue: [(Int32, UInt64, [UInt8])] = []
    private var scheduled = false
    private var shown = false, asked: Date?, lastAsked = Date.distantPast, silent = 0, loaded = Date()     // see watch()
    private let start = URL(string: "td3app://local/v2/index.html")!

    override var prefersStatusBarHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x11 / 255, green: 0x14 / 255, blue: 0x1B / 255, alpha: 1)
        let config = WKWebViewConfiguration()
        // Sound keeps the app alive, but the page runs in a process of its own that has to go on too.
        // There is no public setting for that.
        if mayStayAwake, !sleepy, !ProcessInfo.processInfo.arguments.contains("-soundonly"), config.responds(to: NSSelectorFromString("_setAlwaysRunsAtForegroundPriority:")) {
            config.setValue(true, forKey: "alwaysRunsAtForegroundPriority")
        }
        config.setURLSchemeHandler(PageFiles(), forURLScheme: "td3app")
        config.userContentController.add(Mailbox(self), name: "td3")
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
        if hosted {
            midi.toHost = { [weak self] _, bytes, time in self?.host?.note(bytes, at: time) }
            linkTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] t in
                if let self = self { self.watch(); self.hostState() } else { t.invalidate() }
            }
        }
        loadPage()
        if hosted { return }                                  // the host looks after the rest
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.background(true) }
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in self?.background(false) }
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.zooms.back()
        }
        center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in self?.zooms.away() }
        if selftest {
            // whether the app itself goes on, and whether the page does
            Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                guard let self = self else { return }
                self.beats += 1
                self.stood = max(self.stood, Date().timeIntervalSince(self.beat)); self.beat = Date()
                try? "\(self.sent) \(self.beats) \(self.front) \(self.awake.state) \(self.answers) \(ProcessInfo.processInfo.systemUptime) \(self.web.scrollView.zoomScale)"
                    .write(to: self.documents.appendingPathComponent("sent.txt"), atomically: true, encoding: .utf8)
            }
        }
    }

    /// With several of these plug-ins open the system may end the page of a hidden window, and the window stays empty.
    /// So the page of a visible window has to answer; when it does not, it is loaded again. The host has its pattern.
    private func watch() {
        let now = view.window != nil
        if now != shown {
            shown = now; asked = nil; silent = 0; lastAsked = .distantPast
            if now { web.setNeedsLayout() }
        }
        guard now else { return }
        if presentedViewController != nil { asked = nil; return }           // a dialog holds the page up
        if let since = asked {
            if Date().timeIntervalSince(since) > 8 { asked = nil; revive() }      // longer than ask() waits for its turn
            return
        }
        guard Date().timeIntervalSince(lastAsked) > 1 else { return }
        let mine = Date()
        asked = mine; lastAsked = mine
        web.evaluateJavaScript("!!(window.__td3 && document.body && document.body.childElementCount)") { [weak self] answer, _ in
            guard let self = self, self.asked == mine else { return }
            self.asked = nil
            if answer as? Bool == true { self.silent = 0; return }
            self.silent += 1
            if self.silent > 1 { self.revive() }
        }
    }
    private func revive() {
        guard Date().timeIntervalSince(loaded) > 10 else { return }         // it may still be loading
        silent = 0
        loadPage()
    }

    func loadPage() {
        guard isViewLoaded else { return }
        loaded = Date()
        let scripts = web.configuration.userContentController
        let add = { (js: String) in scripts.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
        scripts.removeAllUserScripts()
        if hosted, let host = host {
            let o: [String: Any] = ["port": String(Midi.hostID), "state": host.pageState]
            if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { add("window.__host = " + s) }
        }
        if sleepy { add("window.__play = true") }
        for name in selftest && !hosted ? ["bridge", "selftest"] : ["bridge"] {
            if let url = Bundle.main.url(forResource: name, withExtension: "js"), let js = try? String(contentsOf: url, encoding: .utf8) { add(js) }
        }
        web.load(URLRequest(url: start))
    }

    private func hostState() {
        guard let host = host, let offset = midi.pageOffset, view.window != nil else { return }
        let s = host.beat
        call("link", [["on": true, "peers": 1, "bpm": s.tempo > 1 ? s.tempo : 120, "beat": s.beat, "t": s.host - offset, "n": 0, "blocked": 0,
                       "tick": s.tick, "playing": s.playing, "moving": s.moving] as [String: Any]])
    }

    /// Behind another app the page is put to sleep although the app itself goes on. Every call into it wakes it
    /// for as long as the call takes, so while it plays it gets one after the other.
    /// Where that does not help the keeper plays on.
    private func background(_ on: Bool) {
        if !on {
            zooms.hidden()
            note()
            if pageEnded { for e in keeper.end() { midi.send(e.uid, e.bytes, at: nil, now: nil) } }
            pageEnded = false
            let old = pulse           // the page needs a moment to wake up
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                guard let self = self, let old = old, self.pulse === old else { return }
                old.cancel(); self.pulse = nil; self.waitingSince = nil
            }
            return
        }
        pulse?.cancel(); pulse = nil; waitingSince = nil
        away = (Date(), Date(), 0, keeper.rounds, answers)
        if selftest { web.scrollView.setZoomScale(1.5, animated: false) }       // must be gone before the picture is taken
        let pulled = web.scrollView.zoomScale
        zooms.hidden()
        if selftest { try? "\(pulled) \(web.scrollView.zoomScale)".write(to: documents.appendingPathComponent("zoom.txt"), atomically: true, encoding: .utf8) }
        guard mayStayAwake else { return }
        let t = DispatchSource.makeTimerSource(flags: .strict, queue: .main)
        t.schedule(deadline: .now(), repeating: .milliseconds(20), leeway: .milliseconds(2))
        t.setEventHandler { [weak self] in
            guard let self = self else { return }
            self.keep()
            guard self.awake.on, !self.sleepy else { return }
            if let since = self.waitingSince, Date().timeIntervalSince(since) < 1 { return }
            self.waitingSince = Date()
            self.web.evaluateJavaScript("window.__td3 ? __td3.tick(\(self.keeper.filled)) : 0") { [weak self] _, _ in
                self?.waitingSince = nil
                self?.answers += 1
            }
        }
        pulse = t
        t.resume()
    }

    private func keep() {
        if let a = away { away!.gap = max(a.gap, Date().timeIntervalSince(a.last)); away!.last = Date() }
        guard let offset = midi.pageOffset else { return }
        let now = Midi.nowMs() - offset
        for e in keeper.tick(now) {
            if let b = e.bytes.first, (0x90...0x9F).contains(b) || b == 0xF8 { awake.use(); sent += 1 }
            midi.send(e.uid, e.bytes, at: e.at, now: now)
        }
    }

    /// background.txt in the app's folder: how it went behind the other app, one line each time.
    private func note() {
        guard let a = away else { return }
        away = nil
        let seconds = Date().timeIntervalSince(a.since)
        if seconds < 5 { return }
        let file = documents.appendingPathComponent("background.txt")
        var lines = ((try? String(contentsOf: file, encoding: .utf8)) ?? "").split(separator: "\n").map(String.init)
        let gap = String(format: "%.1f", max(a.gap, Date().timeIntervalSince(a.last)))
        lines.append("\(ISO8601DateFormatter().string(from: Date())) away \(Int(seconds)) s, page answered \(answers - a.answers) times, "
            + "app played \(keeper.rounds - a.rounds) rounds itself, longest pause of the app \(gap) s, sound \(awake.state)\(pageEnded ? ", page ended" : "")")
        try? lines.suffix(100).joined(separator: "\n").write(to: file, atomically: true, encoding: .utf8)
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
            // below zero: an app sent it ahead of its time
            let ago = (Double(now) - Double(time)) / Midi.ticksPerMs
            var m: [Any] = [String(uid), ago]
            for b in bytes { m.append(Int(b)) }
            return m
        }
        call("rx", [out, Double(now) / Midi.ticksPerMs])
    }

    // MARK: Ableton Link

    /// The page keeps its own copy of the beat: it gets one on every command and four times a second.
    /// n counts the page's commands, so that it can tell an answer from before its last one.
    private func linkCommand(_ o: [String: Any]) {
        let number = { (k: String) in (o[k] as? NSNumber)?.doubleValue }
        if let now = number("now") { midi.heard(now) }
        linkCount = o["n"] as? Int ?? linkCount
        if let on = o["on"] as? Bool {
            td3_link_enable(on, number("bpm") ?? 120)
            linkTimer?.invalidate(); linkTimer = nil
            if on { linkTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.linkState() } }
        } else if let bpm = number("bpm") { td3_link_tempo(bpm) }
        if let zero = number("zero"), let offset = midi.pageOffset { td3_link_zero(zero + offset) }
        linkState()
    }
    private func linkState() {
        guard let offset = midi.pageOffset else { return }
        let host = Midi.nowMs(), s = td3_link_at(host)
        // Nobody there: does this device let apps find each other at all?
        if s.on, s.peers == 0, !linkAsking, Date().timeIntervalSince(linkAsked) > 3 {
            linkAsking = true
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let answer = Int(td3_link_inside())
                DispatchQueue.main.async { self?.linkInside = answer; self?.linkAsked = Date(); self?.linkAsking = false }
            }
        }
        call("link", [["on": s.on, "peers": Int(s.peers), "bpm": s.bpm, "beat": s.beat, "t": host - offset, "n": linkCount, "blocked": linkInside] as [String: Any]])
    }

    // MARK: page -> app

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let o = message.body as? [String: Any], let cmd = o["cmd"] as? String else { return }
        let uid = Int32(o["id"] as? String ?? "") ?? 0
        switch cmd {
        case "start": midi.start(selftest: selftest)
        case "send":
            let bytes = (o["d"] as? [NSNumber] ?? []).map { UInt8(truncating: $0) }
            let at = (o["at"] as? NSNumber)?.doubleValue, now = (o["now"] as? NSNumber)?.doubleValue
            let mute = o["mute"] as? Bool ?? false      // only the beat for the keeper, nothing goes out
            if hosted { midi.send(uid, bytes, at: at, now: now); break }
            guard !bytes.isEmpty, keeper.page(uid, bytes, at: at, first: o["first"] as? Bool ?? false, now: now ?? 0, mute: mute, vel: (o["vel"] as? [NSNumber])?.map { $0.intValue }), !mute else { break }
            if let b = bytes.first, (0x90...0x9F).contains(b) || b == 0xF8 {
                if mayStayAwake { awake.use() }
                sent += 1
            }
            midi.send(uid, bytes, at: at, now: now)
        case "clear": if uid == Midi.hostID { host?.clearNotes() }; keeper.clear(); midi.clear(uid)
        case "host":
            if let now = (o["now"] as? NSNumber)?.doubleValue { midi.heard(now) }
            host?.pattern(o)
        case "press": host?.press()
        case "link": if !hosted { linkCommand(o) }
        case "copy": UIPasteboard.general.string = o["text"] as? String
        case "save": save(o["name"] as? String ?? "", Data(base64Encoded: o["b64"] as? String ?? "") ?? Data())
        case "view": zooms.show(o["name"] as? String ?? "")
        case "settle":
            let (zoom, kept) = zooms.settle()
            call("zoomed", [zoom, kept] as [Any])
        case "testzoom":        // self-test: v = zoom like two fingers do, without it: how far is it zoomed
            if selftest {
                if let v = o["v"] as? NSNumber { zooms.byHand(); web.scrollView.setZoomScale(CGFloat(v.doubleValue), animated: false) }
                call("testzoomed", [Double(web.scrollView.zoomScale), max(stood, Date().timeIntervalSince(beat))])
                stood = 0
            }
        case "testlink": if selftest { td3_link_test((o["bpm"] as? NSNumber)?.doubleValue ?? 0) }
        case "testclock": if selftest { midi.testClock() }
        case "selftest":
            if selftest, let json = o["json"] as? String {
                try? json.write(to: documents.appendingPathComponent("selftest.json"), atomically: true, encoding: .utf8)
            }
        default: break
        }
    }

#if PLUGIN
    private let front = 0
#else
    private var front: Int { UIApplication.shared.applicationState.rawValue }
#endif
    private var documents: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }

    /// The plug-in's own folder cannot be seen in the Files app: the user says where the file goes.
    private func hand(_ name: String, _ data: Data) {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do { try data.write(to: file, options: .atomic) } catch { call("saved", [false, error.localizedDescription]); return }
        let p = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        p.delegate = self
        present(p, animated: true)
    }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        call("saved", [true, urls.first?.lastPathComponent ?? ""])
    }

    private func save(_ wanted: String, _ data: Data) {
        var name = wanted.components(separatedBy: CharacterSet(charactersIn: "/\\:")).joined(separator: "-")
        if name.isEmpty || name.hasPrefix(".") { name = "TD-3" + name }
        if hosted { hand(name, data); return }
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
        if let url = action.request.url { open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let scheme = action.request.url?.scheme ?? ""
        if scheme == "http" || scheme == "https" {
            open(action.request.url!)
            decisionHandler(.cancel)
        } else { decisionHandler(.allow) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageEnded = pulse != nil && away != nil
        loadPage()
    }

    private func open(_ url: URL) {
#if PLUGIN
        extensionContext?.open(url)
#else
        UIApplication.shared.open(url)
#endif
    }
}

#if !PLUGIN
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        application.isIdleTimerDisabled = true      // the screen stays on while you play
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = ProcessInfo.processInfo.arguments.contains("-plugin") ? PluginTest() : PageController()
        window?.makeKeyAndVisible()
        return true
    }
}
#endif
