// TD-3 Editor as an AUv3 MIDI plug-in: the same page in the window of a host (Audiobus, AUM, Loopy Pro, Cubasis …).
// The app plays the editor's pattern itself (seq.cpp), to the host's beat and in the host's audio thread, so it also
// plays while the window is closed and the page sleeps.
import AudioToolbox
import AVFoundation
import CoreAudioKit
import CoreMIDI
import UIKit

final class PluginUnit: AUAudioUnit, PageHost {
    /// What the audio thread needs. Filled before it starts.
    private final class Wires {
        let seq = td3_seq_new()!
        let out = UnsafeMutablePointer<TD3SeqOut>.allocate(capacity: 1024)
        var music: AUHostMusicalContextBlock?
        var transport: AUHostTransportStateBlock?
        var midi: AUMIDIOutputEventBlock?
        var rate = 44100.0
        var lastBeat = -1.0
        var spare: [UnsafeMutablePointer<Float>] = []
        var spareFrames = 0
        deinit { td3_seq_free(seq); out.deallocate(); spare.forEach { $0.deallocate() } }
    }
    private let wires = Wires()
    private var outBus: AUAudioUnitBus!
    private var outs: AUAudioUnitBusArray!
    private var saved: [String: Any] = [:]           // the page's last {ticks, swing, notes, page}
    var onState: (() -> Void)?                       // the host has loaded another project or preset

    override init(componentDescription d: AudioComponentDescription, options: AudioComponentInstantiationOptions = []) throws {
        try super.init(componentDescription: d, options: options)
        outBus = try AUAudioUnitBus(format: AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 2)!)
        outs = AUAudioUnitBusArray(audioUnit: self, busType: .output, busses: [outBus])
        maximumFramesToRender = 4096
    }

    override var outputBusses: AUAudioUnitBusArray { outs }
    override var midiOutputNames: [String] { ["TD-3 Editor"] }
    override var supportsUserPresets: Bool { true }

    // MARK: audio thread

    override func allocateRenderResources() throws {
        try super.allocateRenderResources()
        let w = wires
        w.music = musicalContextBlock; w.transport = transportStateBlock; w.midi = midiOutputEventBlock
        w.rate = outBus.format.sampleRate; w.lastBeat = -1
        w.spare.forEach { $0.deallocate() }
        w.spareFrames = Int(maximumFramesToRender)
        w.spare = (0..<2).map { _ in let p = UnsafeMutablePointer<Float>.allocate(capacity: w.spareFrames); p.initialize(repeating: 0, count: w.spareFrames); return p }
    }

    override var internalRenderBlock: AUInternalRenderBlock {
        let w = wires
        return { _, time, frames, _, output, _, _ in
            // no sound, only notes
            let buffers = UnsafeMutableAudioBufferListPointer(output)
            for i in 0..<buffers.count {
                if buffers[i].mData == nil {
                    guard i < w.spare.count, Int(frames) <= w.spareFrames else { return kAudioUnitErr_TooManyFramesToProcess }
                    buffers[i].mData = UnsafeMutableRawPointer(w.spare[i]); buffers[i].mDataByteSize = frames * 4
                }
                memset(buffers[i].mData!, 0, Int(buffers[i].mDataByteSize))
            }
            var host = TD3SeqHost()
            var tempo = 0.0, beat = 0.0
            if let music = w.music, music(&tempo, nil, nil, &beat, nil, nil) {
                host.hasTempo = tempo > 0; host.tempo = tempo; host.hasBeat = true; host.beat = beat
            }
            var flags = AUHostTransportStateFlags()
            if let transport = w.transport, transport(&flags, nil, nil, nil) { host.moving = flags.contains(.moving) }
            else { host.moving = host.hasBeat && w.lastBeat >= 0 && beat != w.lastBeat }      // it only tells the beat
            w.lastBeat = beat
            let t = time.pointee
            let ms = t.mFlags.contains(.hostTimeValid) ? Double(t.mHostTime) / Midi.ticksPerMs : Midi.nowMs()
            let n = Int(td3_seq_render(w.seq, host, w.rate, Int32(frames), ms, w.out, 1024))
            if let midi = w.midi {
                for i in 0..<n {
                    var e = w.out[i]
                    let at = AUEventSampleTime(t.mSampleTime) + AUEventSampleTime(e.frame)
                    withUnsafePointer(to: &e.b) { p in
                        p.withMemoryRebound(to: UInt8.self, capacity: 3) { _ = midi(at, 0, 3, $0) }
                    }
                }
            }
            return noErr
        }
    }

    // MARK: what the host keeps in its project

    override var fullState: [String: Any]? {
        get {
            var s = super.fullState ?? [:]
            if let d = try? JSONSerialization.data(withJSONObject: saved), let text = String(data: d, encoding: .utf8) { s["td3"] = text }
            return s
        }
        set {
            super.fullState = newValue
            guard let text = newValue?["td3"] as? String, let o = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            DispatchQueue.main.async {
                self.take(o)
                self.onState?()
            }
        }
    }

    // MARK: PageHost, main thread

    var pageState: [String: String] { saved["page"] as? [String: String] ?? [:] }
    func pattern(_ o: [String: Any]) {
        td3_seq_mute(wires.seq, o["mute"] as? Bool ?? false)
        take(o)
    }
    private func take(_ o: [String: Any]) {
        guard let ticks = o["ticks"] as? Int, let list = o["notes"] as? [[Int]] else { return }
        var notes: [TD3SeqNote] = []
        for e in list where e.count == 4 || e.count == 5 {
            let status = UInt8(truncatingIfNeeded: e[1]), key = UInt8(truncatingIfNeeded: e[2]), velocity = UInt8(truncatingIfNeeded: e[3])
            notes.append(TD3SeqNote(tick: Int32(truncatingIfNeeded: e[0]), b: (status, key, velocity), hi: e.count == 5 ? UInt8(truncatingIfNeeded: e[4]) : 0))
        }
        let swing = (o["swing"] as? NSNumber)?.doubleValue ?? 0.5
        td3_seq_pattern(wires.seq, Int32(truncatingIfNeeded: ticks), swing, notes, Int32(notes.count))
        saved = ["ticks": ticks, "swing": swing, "notes": list, "page": o["page"] as? [String: String] ?? [:]]
    }
    func press() { td3_seq_press(wires.seq) }
    func note(_ bytes: [UInt8], at host: Double) {
        guard bytes.count == 3, bytes[0] < 0xA0 else { return }      // start, stop and clock are the host's
        td3_seq_put(wires.seq, bytes, host)
    }
    func clearNotes() { td3_seq_clear(wires.seq) }
    var beat: TD3SeqState { td3_seq_state(wires.seq) }
}

/// The window. The host makes this first and asks it for the audio unit, not always on the main thread.
@objc(TD3PluginController)
public final class PluginController: AUViewController, AUAudioUnitFactory {
    private var unit: PluginUnit?
    private var page: PageController?

    public func createAudioUnit(with description: AudioComponentDescription) throws -> AUAudioUnit {
        let u = try PluginUnit(componentDescription: description, options: [])
        DispatchQueue.main.async {
            self.unit = u
            u.onState = { [weak self] in self?.page?.loadPage() }
            self.connect()
        }
        return u
    }
    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x11 / 255, green: 0x14 / 255, blue: 0x1B / 255, alpha: 1)
        preferredContentSize = CGSize(width: 1024, height: 700)
        connect()
    }
    private func connect() {
        guard isViewLoaded, page == nil, let unit = unit else { return }
        let p = PageController(host: unit)
        page = p
        addChild(p)
        p.view.frame = view.bounds
        p.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(p.view)
        p.didMove(toParent: self)
    }
}
