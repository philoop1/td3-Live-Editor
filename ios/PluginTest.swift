// Only with the launch arguments -selftest -plugin: the app is the host of its own plug-in and writes down what comes.
import AudioToolbox
import AVFoundation
import CoreAudioKit
import UIKit

final class PluginTest: UIViewController {
    private var unit: AUAudioUnit?, other: AUAudioUnit?, about: AudioComponentDescription?
    private var report: [String: Any] = [:]
    private let lock = NSLock()
    private var notes: [(sample: Int64, bytes: [UInt8])] = []
    private var failed = 0, lastError = 0
    private var sample = 0.0, beat = 0.0, bpm = 126.0, moving = true
    private static func four(_ s: String) -> UInt32 {
        var n: UInt32 = 0
        for b in s.utf8 { n = n << 8 | UInt32(b) }
        return n
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .darkGray
        let d = AudioComponentDescription(componentType: PluginTest.four("aumi"), componentSubType: PluginTest.four("td3e"),
                                          componentManufacturer: PluginTest.four("BrHz"), componentFlags: 0, componentFlagsMask: 0)
        find(d, 30)
    }
    /// Just after installing it takes a while until the system knows the plug-in.
    private func find(_ d: AudioComponentDescription, _ tries: Int) {
        about = d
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
            let gone: Double = (sample - first) / 48.0 * Midi.ticksPerMs
            t.mSampleTime = sample; t.mHostTime = begin + UInt64(gone); t.mFlags = [.sampleTimeValid, .hostTimeValid]
            let status = block(&flags, &t, frames, 0, buffer.mutableAudioBufferList, nil)
            // the simulator can be too slow for the time limit of a plug-in in another process: the same buffer again
            if status != noErr {
                failed += 1; lastError = Int(status)
                if failed > 40 { break }
                Thread.sleep(forTimeInterval: 0.25); continue
            }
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
                tempo?.pointee = self.bpm; up?.pointee = 4; down?.pointee = 4; beat?.pointee = self.beat; offset?.pointee = 0
                bar?.pointee = (self.beat / 4).rounded(.down) * 4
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
            var list: [[Int]] = [], steps: [[String: Any]] = []
            for i in 0..<4 {
                let key: Int = 40 + i, at: Int = i * 24
                list.append([at, 0x90, key, 100])
                list.append([at + 12, 0x80, key, 0])
            }
            for i in 0..<16 {
                let mode: String = i % 4 == 0 ? "note" : "rest", key: Int = 40 + i / 4
                steps.append(["mode": mode, "note": key, "accent": false, "slide": false])
            }
            let pattern: [String: Any] = ["length": 16, "triplet": false, "steps": steps]
            let edit = String(data: try JSONSerialization.data(withJSONObject: pattern), encoding: .utf8)!
            let page: [String: String] = ["td3.edit": edit, "td3.swing": "50"]
            let whole: [String: Any] = ["ticks": 96, "swing": 0.5, "notes": list, "page": page]
            let state = try JSONSerialization.data(withJSONObject: whole)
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
        let perBeat: Double = 48000.0 * 60.0 / bpm
        var on = 0, beside = -1.0, keys = Set<Int>()
        for e in l where e.bytes.count == 3 && e.bytes[0] & 0xF0 == 0x90 {
            let b = Double(e.sample) / perBeat
            on += 1; beside = max(beside, abs(b - b.rounded()) * perBeat); keys.insert(Int(e.bytes[1]))
        }
        return ["on": on, "off": l.count - on, "beside": beside, "keys": keys.sorted()]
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
                self.second()
            }
        }
    }
    /// A second one beside the first: its window opens and closes again, the picture then has to show the first.
    private func second() {
        guard let d = about else { end(nil); return }
        AUAudioUnit.instantiate(with: d, options: []) { unit, error in
            DispatchQueue.main.async {
                guard let unit = unit else { self.report["second"] = error?.localizedDescription ?? "-"; self.end(nil); return }
                self.other = unit
                unit.requestViewController { c in
                    DispatchQueue.main.async {
                        guard let c = c else { self.report["second"] = "no window"; self.end(nil); return }
                        self.addChild(c)
                        c.view.frame = self.view.bounds.insetBy(dx: 60, dy: 120)
                        self.view.addSubview(c.view)
                        c.didMove(toParent: self)
                        self.waitSecond(unit, c, 40)
                    }
                }
            }
        }
    }
    private func waitSecond(_ unit: AUAudioUnit, _ window: UIViewController, _ tries: Int) {
        let there = unit.fullState?["td3"] is String
        if !there, tries > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.waitSecond(unit, window, tries - 1) }; return }
        report["second"] = there ? "page runs" : "page does not run"
        window.willMove(toParent: nil); window.view.removeFromSuperview(); window.removeFromParent()
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { self.end(nil) }
    }
    private func end(_ error: String?) {
        if let error = error { report["error"] = error }
        report["late"] = failed; report["status"] = lastError
        let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("plugin.json")
        try? JSONSerialization.data(withJSONObject: report, options: [.sortedKeys]).write(to: file)
    }
}
