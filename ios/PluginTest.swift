// Only with the launch arguments -selftest -plugin: the app is the host of its own plug-in and writes down what comes.
import AudioToolbox
import AVFoundation
import CoreAudioKit
import UIKit

final class PluginTest: UIViewController {
    private var unit: AUAudioUnit?
    private var report: [String: Any] = [:]
    private let lock = NSLock()
    private var notes: [(sample: Int64, bytes: [UInt8])] = []
    private var sample = 0.0, beat = 0.0, bpm = 126.0, moving = true
    private static let four = { (s: String) in s.utf8.reduce(UInt32(0)) { $0 << 8 | UInt32($1) } }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .darkGray
        let d = AudioComponentDescription(componentType: PluginTest.four("aumi"), componentSubType: PluginTest.four("td3e"),
                                          componentManufacturer: PluginTest.four("BrHz"), componentFlags: 0, componentFlagsMask: 0)
        find(d, 30)
    }
    /// Just after installing it takes a while until the system knows the plug-in.
    private func find(_ d: AudioComponentDescription, _ tries: Int) {
        let l = AVAudioUnitComponentManager.shared().components(matching: d)
        if l.isEmpty, tries > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.find(d, tries - 1) }; return }
        report["found"] = l.map { "\($0.manufacturerName): \($0.name)" }
        AUAudioUnit.instantiate(with: d, options: []) { unit, error in
            DispatchQueue.main.async {
                if let unit = unit { self.unit = unit; self.start(unit) } else { self.end("instantiate: \(error?.localizedDescription ?? "-")") }
            }
        }
    }
    private func render(_ unit: AUAudioUnit, seconds: Double) -> [(sample: Int64, bytes: [UInt8])] {
        lock.lock(); notes = []; lock.unlock()
        let frames: AUAudioFrameCount = 512, block = unit.renderBlock
        let buffer = AVAudioPCMBuffer(pcmFormat: unit.outputBusses[0].format, frameCapacity: frames)!
        buffer.frameLength = frames
        let begin = mach_absolute_time(), first = sample
        while sample - first < seconds * 48000 {
            var flags = AudioUnitRenderActionFlags(), t = AudioTimeStamp()
            t.mSampleTime = sample; t.mHostTime = begin + UInt64((sample - first) / 48 * Midi.ticksPerMs); t.mFlags = [.sampleTimeValid, .hostTimeValid]
            let status = block(&flags, &t, frames, 0, buffer.mutableAudioBufferList, nil)
            if status != noErr { report["status"] = Int(status); break }
            sample += Double(frames)
            if moving { beat += Double(frames) / 48000 * bpm / 60 }
        }
        Thread.sleep(forTimeInterval: 0.3)
        lock.lock(); defer { lock.unlock() }
        return notes
    }
    private func start(_ unit: AUAudioUnit) {
        do {
            unit.musicalContextBlock = { [weak self] tempo, up, down, beat, offset, bar in
                guard let self = self else { return false }
                tempo?.pointee = self.bpm; up?.pointee = 4; down?.pointee = 4; beat?.pointee = self.beat; offset?.pointee = 0; bar?.pointee = (self.beat / 4).rounded(.down) * 4
                return true
            }
            unit.transportStateBlock = { [weak self] flags, position, _, _ in
                flags?.pointee = self?.moving == true ? [.moving] : []; position?.pointee = self?.sample ?? 0
                return true
            }
            unit.midiOutputEventBlock = { [weak self] time, _, length, bytes in
                guard let self = self else { return noErr }
                self.lock.lock(); self.notes.append((time, Array(UnsafeBufferPointer(start: bytes, count: length)))); self.lock.unlock()
                return noErr
            }
            report["outputs"] = unit.midiOutputNames
            try unit.outputBusses[0].setFormat(AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!)
            unit.maximumFramesToRender = 512
            // a project from before, the window was never open: a note on every beat
            let list = (0..<4).flatMap { [[$0 * 24, 0x90, 40 + $0, 100], [$0 * 24 + 12, 0x80, 40 + $0, 0]] }
            let steps = (0..<16).map { ["mode": $0 % 4 == 0 ? "note" : "rest", "note": 40 + $0 / 4, "accent": false, "slide": false] as [String: Any] }
            let edit = String(data: try JSONSerialization.data(withJSONObject: ["length": 16, "triplet": false, "steps": steps]), encoding: .utf8)!
            let state = try JSONSerialization.data(withJSONObject: ["ticks": 96, "swing": 0.5, "notes": list, "page": ["td3.edit": edit, "td3.swing": "50"]])
            var full = unit.fullState ?? [:]
            full["td3"] = String(data: state, encoding: .utf8)!
            unit.fullState = full
            try unit.allocateRenderResources()
        } catch { end("start: \(error.localizedDescription)"); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            DispatchQueue.global(qos: .userInitiated).async {
                let first = self.render(unit, seconds: 8)
                DispatchQueue.main.async { self.report["closed"] = self.judge(first); self.open(unit) }
            }
        }
    }
    /// How many notes there are and how far from the beat the worst one is, in samples.
    private func judge(_ l: [(sample: Int64, bytes: [UInt8])]) -> [String: Any] {
        let on = l.filter { $0.bytes[0] & 0xF0 == 0x90 }, perBeat = 48000 * 60 / bpm
        let off = on.map { e -> Double in let b = Double(e.sample) / perBeat; return abs(b - b.rounded()) * perBeat }.max() ?? -1
        return ["on": on.count, "off": l.count - on.count, "beside": off, "keys": Array(Set(on.map { Int($0.bytes[1]) })).sorted()]
    }
    private func open(_ unit: AUAudioUnit) {
        unit.requestViewController { c in
            DispatchQueue.main.async {
                guard let c = c else { self.end("no window"); return }
                self.addChild(c)
                c.view.frame = self.view.bounds.insetBy(dx: 20, dy: 40)
                self.view.addSubview(c.view)
                c.didMove(toParent: self)
                self.wait(unit, 60)
            }
        }
    }
    /// The page writes its own notes as soon as it runs: from the pattern above, but with its own velocity.
    private func wait(_ unit: AUAudioUnit, _ tries: Int) {
        let text = unit.fullState?["td3"] as? String ?? ""
        let o = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
        let own = (o?["notes"] as? [[Int]] ?? []).filter { $0.count == 4 && $0[3] == 80 }.count
        if own == 0, tries > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.wait(unit, tries - 1) }
            return
        }
        report["pageNotes"] = own
        report["pageAfter"] = 60 - tries
        DispatchQueue.global(qos: .userInitiated).async {
            let open = self.render(unit, seconds: 8)
            self.moving = false
            let stopped = self.render(unit, seconds: 2)
            DispatchQueue.main.async {
                self.report["open"] = self.judge(open); self.report["stopped"] = self.judge(stopped)
                self.moving = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.end(nil) }
            }
        }
    }
    private func end(_ error: String?) {
        if let error = error { report["error"] = error }
        let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("plugin.json")
        try? JSONSerialization.data(withJSONObject: report, options: [.sortedKeys]).write(to: file)
    }
}
