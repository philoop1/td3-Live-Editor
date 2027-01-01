// plugin_smoke: loads the built VST3 the way a host does and exercises it.
// usage: plugin_smoke "path/to/TD-3 Live Pattern.vst3" [loopback port, e.g. "loopMIDI Port 2"]
// With a loopback port the plugin uses it instead of the TD-3 (TD3VST_PORT); the test sends
// notes into it and checks in the plugin's log that they arrived with the driver's time stamps.
// Checks: registered as instrument, two instances, 44.1/48/96 kHz and odd block sizes stay
// silent and finite, MIDI in does not crash, state save/restore, editor opens and the page in
// WebView2 loads: the web app on the Web MIDI stand-in, with the JUCE bridge (seen in the log).
#include <set>
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_devices/juce_audio_devices.h>
#include <juce_events/juce_events.h>
#include <cstdio>
#include <cstdlib>
#include <thread>
#include <atomic>
#include <mutex>
#include <functional>

static int failures = 0;
static void check(bool ok, const char* what)
{
    std::printf("%s  %s\n", ok ? "ok  " : "FAIL", what);
    if (!ok) ++failures;
}

static double runBlocks(juce::AudioPluginInstance& p, double rate, int block, int blocks, bool& finite)
{
    p.setPlayConfigDetails(0, 2, rate, block);
    p.prepareToPlay(rate, block);
    juce::AudioBuffer<float> buf(2, block);
    double peak = 0;
    for (int b = 0; b < blocks; ++b)
    {
        juce::MidiBuffer midi;
        if (b % 40 == 0) midi.addEvent(juce::MidiMessage::noteOn(1, 36 + (b / 40) % 13, (juce::uint8)100), block / 3);
        if (b % 40 == 20) midi.addEvent(juce::MidiMessage::controllerEvent(1, 85, b % 80 < 40 ? 127 : 0), 0);
        buf.clear();
        p.processBlock(buf, midi);
        for (int ch = 0; ch < 2; ++ch)
            for (int i = 0; i < block; ++i)
            {
                const float s = buf.getSample(ch, i);
                if (!std::isfinite(s)) finite = false;
                peak = std::max(peak, (double)std::abs(s));
            }
    }
    p.releaseResources();
    return peak;
}

// The VST3 host wraps the plugin's own state: XML "VST3PluginState" with the component state
// (base64) in "IComponent"; the plugin's XML (JUCE binary, magic "VC2!") lies inside it.
static std::unique_ptr<juce::XmlElement> pluginXml(juce::AudioPluginInstance& p)
{
    juce::MemoryBlock st;
    p.getStateInformation(st);
    const auto head = juce::AudioProcessor::getXmlFromBinary(st.getData(), (int)st.getSize());
    if (!head) return {};
    juce::MemoryBlock comp;
    if (auto* c = head->getChildByName("IComponent")) comp.fromBase64Encoding(c->getAllSubText());
    const auto* d = static_cast<const char*>(comp.getData());
    for (size_t i = 0; i + 8 <= comp.getSize(); ++i)
        if (d[i] == 'V' && d[i + 1] == 'C' && d[i + 2] == '2' && d[i + 3] == '!')
            return juce::AudioProcessor::getXmlFromBinary(d + i, (int)(comp.getSize() - i));
    return {};
}

static void setComponentState(juce::AudioPluginInstance& p, const juce::MemoryBlock& comp)
{
    juce::XmlElement head("VST3PluginState");
    head.createNewChildElement("IComponent")->addTextElement(comp.toBase64Encoding());
    juce::MemoryBlock st;
    juce::AudioProcessor::copyXmlToBinary(head, st);
    p.setStateInformation(st.getData(), (int)st.getSize());
}

static juce::String strAttr(juce::AudioPluginInstance& p, const char* name)
{
    const auto x = pluginXml(p);
    return x ? x->getStringAttribute(name) : juce::String("?");
}

static void choosePort(juce::AudioPluginInstance& p, const juce::String& port)
{
    juce::XmlElement x("TD3LivePattern");
    x.setAttribute("version", 1);
    x.setAttribute("port", port);
    juce::MemoryBlock st;
    juce::AudioProcessor::copyXmlToBinary(x, st);
    setComponentState(p, st);
}

// changes some attributes of the plugin's state, keeps the rest
static void setAttrs(juce::AudioPluginInstance& p, std::function<void(juce::XmlElement&)> change)
{
    auto x = pluginXml(p);
    if (!x) return;
    change(*x);
    juce::MemoryBlock st;
    juce::AudioProcessor::copyXmlToBinary(*x, st);
    setComponentState(p, st);
}

struct TestPlayHead : juce::AudioPlayHead
{
    PositionInfo info;
    juce::Optional<PositionInfo> getPosition() const override { return info; }
};

// runs the message loop until both instances use the expected ports (the port thread checks every 2 s)
static bool waitPorts(juce::AudioPluginInstance& a, const juce::String& pa, juce::AudioPluginInstance& b, const juce::String& pb)
{
    for (int i = 0; i < 100; ++i)
    {
        juce::MessageManager::getInstance()->runDispatchLoopUntil(100);
        if (strAttr(a, "activePort") == pa && strAttr(b, "activePort") == pb) return true;
    }
    std::printf("      ports now: a '%s', b '%s'\n", strAttr(a, "activePort").toRawUTF8(), strAttr(b, "activePort").toRawUTF8());
    return false;
}

static int intAttr(juce::AudioPluginInstance& p, const char* name)
{
    const auto x = pluginXml(p);
    return x ? x->getIntAttribute(name, -1) : -1;
}

int main(int argc, char** argv)
{
    if (argc < 2) { std::printf("usage: plugin_smoke <plugin.vst3> [loopback port]\n"); return 2; }
    const juce::String loopPort = argc > 2 ? juce::String(argv[2]) : juce::String();
    // never touch the real TD-3 here (Live may be using it): without a loopback port the plugin
    // looks for a port that does not exist
    if (loopPort.isEmpty()) _putenv_s("TD3VST_PORT", "(no port - plugin_smoke)");
    if (loopPort.isNotEmpty())
    {
        // two "TD-3s" for two instances: <secondPort> (in + out) and loopPort (in; its out goes to
        // <thirdPort>, because the test itself sends into loopPort's output)
        const juce::String second = argc > 3 ? juce::String(argv[3]) : juce::String("loopMIDI Port 1");
        const juce::String third = argc > 4 ? juce::String(argv[4]) : juce::String("loopMIDI Port");
        _putenv_s("TD3VST_PORT", (second + ";" + loopPort).toRawUTF8());
        _putenv_s("TD3VST_PORT_OUT", (second + ";" + third).toRawUTF8());
    }
    juce::ScopedJuceInitialiser_GUI gui;
    // projects: a files folder of its own, laid out like an earlier version (moved to Default)
    const auto files = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("td3smoke-files");
    files.deleteRecursively();
    for (auto* d : { "Alle 64", "Gruppen", "Backups" }) files.getChildFile(d).createDirectory();
    files.getChildFile("Alle 64").getChildFile("a.syx").replaceWithText("a");
    files.getChildFile("Gruppen").getChildFile("g.syx").replaceWithText("g");
    files.getChildFile("Backups").getChildFile("b.syx").replaceWithText("b");
    files.getChildFile("td3-pattern.json").replaceWithText("{}");
    // app data and log of its own: nothing of the user's is touched
    const auto data = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("td3smoke-data");
    data.deleteRecursively();
    _putenv_s("TD3VST_DATA_DIR", data.getFullPathName().toRawUTF8());
    _putenv_s("TD3VST_FILES_DIR", files.getFullPathName().toRawUTF8());
    const auto winFile = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("td3smoke-window.txt");
    winFile.deleteFile();
    _putenv_s("TD3VST_WINDOW_FILE", winFile.getFullPathName().toRawUTF8());

    juce::VST3PluginFormat format;
    juce::OwnedArray<juce::PluginDescription> found;
    format.findAllTypesForFile(found, juce::String(argv[1]));
    check(found.size() == 1, "plugin found in file");
    if (found.isEmpty()) return 1;
    const auto& desc = *found[0];
    std::printf("      name '%s', instrument %d, manufacturer '%s'\n", desc.name.toRawUTF8(), (int)desc.isInstrument, desc.manufacturerName.toRawUTF8());
    check(desc.isInstrument, "registered as instrument");

    juce::String err;
    auto a = format.createInstanceFromDescription(desc, 44100.0, 512, err);
    auto b = format.createInstanceFromDescription(desc, 48000.0, 256, err);
    check(a != nullptr && b != nullptr, "two instances created");
    if (!a || !b) return 1;
    check(a->acceptsMidi(), "accepts MIDI");

    bool finite = true;
    double peak = 0;
    peak = std::max(peak, runBlocks(*a, 44100.0, 512, 200, finite));
    peak = std::max(peak, runBlocks(*b, 48000.0, 333, 200, finite));
    peak = std::max(peak, runBlocks(*a, 96000.0, 1024, 100, finite));
    peak = std::max(peak, runBlocks(*b, 48000.0, 1, 5000, finite));
    check(finite, "no NaN/Inf");
    check(peak == 0.0, "silent at every rate and block size");

    // state: defaults, then a changed value carried from one instance to the other
    {
        check(intAttr(*a, "lenCC") == 85, "default length CC is 85");
        check(intAttr(*a, "td3") == 0, "a new plugin does not look for a TD-3");
        juce::XmlElement x("TD3LivePattern");
        x.setAttribute("version", 1);
        x.setAttribute("lenCC", 42);
        x.setAttribute("tripFlag", true);
        juce::MemoryBlock st;
        juce::AudioProcessor::copyXmlToBinary(x, st);
        setComponentState(*a, st);
        check(intAttr(*a, "lenCC") == 42, "state set through the host");
        check(intAttr(*a, "td3") == 1, "a set from before the switch looks for its TD-3");
        setAttrs(*a, [](juce::XmlElement& e) { e.setAttribute("td3", 0); });
        check(intAttr(*a, "td3") == 0, "switched off is kept in the set");
        setAttrs(*a, [](juce::XmlElement& e) { e.setAttribute("td3", 1); });
        juce::MemoryBlock st2;
        a->getStateInformation(st2);   // whole host state from a to b, as Live does
        b->setStateInformation(st2.getData(), (int)st2.getSize());
        check(intAttr(*b, "lenCC") == 42 && intAttr(*b, "tripFlag") == 1, "state save/restore");
        setComponentState(*b, juce::MemoryBlock("not a state", 11));
        check(intAttr(*b, "lenCC") == 42, "junk state ignored");
    }

    // the sequencer: the pattern in the state plays to the host's beat and goes out as MIDI, window closed
    {
        check(a->producesMidi(), "has a MIDI output");
        const char* page = "{\"ticks\":96,\"swing\":0.5,\"notes\":[[0,144,36,50],[3,128,36,0],[24,144,38,127],[27,128,38,0],[90,144,40,80],[102,128,40,0]],\"page\":{\"td3.vel\":\"{\\\"n\\\":33,\\\"a\\\":99}\"}}";
        setAttrs(*a, [&](juce::XmlElement& x) { x.setAttribute("page", page); x.setAttribute("timing", "ableton"); });
        const double rate = 48000.0; const int block = 480;
        TestPlayHead ph;
        ph.info.setBpm(120.0);
        a->setPlayHead(&ph);
        a->setPlayConfigDetails(0, 2, rate, block);
        a->prepareToPlay(rate, block);
        juce::AudioBuffer<float> buf(2, block);
        struct Note { int at; juce::MidiMessage m; };
        std::vector<Note> got;
        auto run = [&](bool play, double from, int blocks) {
            got.clear();
            for (int bl = 0; bl < blocks; ++bl)
            {
                ph.info.setIsPlaying(play);
                ph.info.setPpqPosition(from + (play ? bl * 0.02 : 0.0));
                juce::MidiBuffer mb;
                buf.clear();
                a->processBlock(buf, mb);
                for (const auto m : mb) got.push_back({ bl * block + m.samplePosition, m.getMessage() });
            }
        };
        run(false, 0.0, 20);
        check(got.empty(), "sequencer: quiet while the host stands still");
        run(true, 3.9, 60);   // 1.2 beats: the 1 at ppq 4 (sample 2400), the second note a beat later
        std::vector<Note> on;
        for (auto& n : got) if (n.m.isNoteOn()) on.push_back(n);
        for (auto& n : on) std::printf("      note %d velocity %d at sample %d\n", n.m.getNoteNumber(), n.m.getVelocity(), n.at);
        check(on.size() == 2 && on[0].m.getNoteNumber() == 36 && on[0].m.getVelocity() == 50 && std::abs(on[0].at - 2400) <= 1
                  && on[1].m.getNoteNumber() == 38 && on[1].m.getVelocity() == 127 && std::abs(on[1].at - 26400) <= 1,
              "sequencer: notes on the beat to the sample, with their velocities");
        // a range of velocities (RND in the editor)
        {
            const auto was = strAttr(*a, "page");
            setAttrs(*a, [&](juce::XmlElement& x) { x.setAttribute("page", juce::String(page).replace("[0,144,36,50]", "[0,144,36,20,29]")); });
            std::set<int> vels; bool fixedOk = true;
            for (int i = 0; i < 60; ++i)
            {
                run(true, 3.9 + 4 * i, 60);
                for (auto& n : got) if (n.m.isNoteOn()) { if (n.m.getNoteNumber() == 36) vels.insert(n.m.getVelocity()); else if (n.m.getNoteNumber() == 38) fixedOk = fixedOk && n.m.getVelocity() == 127; }
            }
            check(vels.size() >= 6 && *vels.begin() >= 20 && *vels.rbegin() <= 29 && fixedOk, "sequencer: random velocity inside its range, the fixed one stays");
            setAttrs(*a, [&](juce::XmlElement& x) { x.setAttribute("page", was); });
            run(false, 3.8, 5); run(true, 3.9, 60);
        }
        run(false, 5.1, 1);
        juce::MessageManager::getInstance()->runDispatchLoopUntil(150);
        check(data.getChildFile("log.txt").loadFileAsString().contains("clock from Live: stop (27 ticks to the TD-3"),
              "clock: from the middle of a bar it starts on the next 1 (27 ticks up to ppq 5.1)");
        run(true, 7.7, 5);    // the last note starts at ppq 7.75 and is held over the end of the round
        run(false, 7.8, 5);
        check(got.size() == 1 && got[0].m.isNoteOff() && got[0].m.getNoteNumber() == 40, "sequencer: a held note ends when the host stops");
        a->setPlayHead(nullptr);
        a->releaseResources();
        juce::MemoryBlock st;
        a->getStateInformation(st);
        b->setStateInformation(st.getData(), (int)st.getSize());
        check(strAttr(*b, "page").contains("td3.vel"), "sequencer: the pattern is kept in the Live set");
    }

    // two TD-3s: one instance per port, never two on the same port
    if (loopPort.isNotEmpty())
    {
        const juce::String second = argc > 3 ? juce::String(argv[3]) : juce::String("loopMIDI Port 1");
        choosePort(*a, {});
        choosePort(*b, {});
        // both on Auto: each gets one of the two
        bool twoAuto = false;
        for (int i = 0; i < 60 && !twoAuto; ++i)
        {
            juce::MessageManager::getInstance()->runDispatchLoopUntil(100);
            const auto pa = strAttr(*a, "activePort"), pb = strAttr(*b, "activePort");
            twoAuto = pa.isNotEmpty() && pb.isNotEmpty() && pa != pb;
        }
        check(twoAuto, "two instances on Auto take two different ports");
        choosePort(*a, loopPort);   // a chooses the port b may hold: b moves to the other one
        check(waitPorts(*a, loopPort, *b, second), "chosen port: the Auto instance gives it up and takes the other");
        choosePort(*b, loopPort);   // b chooses a's port: a keeps it, b gets none
        check(waitPorts(*a, loopPort, *b, ""), "a port chosen twice stays with the instance that has it");
        choosePort(*b, {});
        check(waitPorts(*a, loopPort, *b, second), "back on Auto: b takes the free port again");
        setAttrs(*a, [](juce::XmlElement& e) { e.setAttribute("td3", 0); });
        choosePort(*b, loopPort);
        check(waitPorts(*a, "", *b, loopPort), "switched off: a closes its port, b can have it");
        choosePort(*b, {});
        setAttrs(*a, [](juce::XmlElement& e) { e.setAttribute("td3", 1); });
        choosePort(*a, loopPort);
        check(waitPorts(*a, loopPort, *b, second), "switched on again: a has its port back");

        // Live's notes / CCs -> the TD-3 (here: a's output, the third loopMIDI port), each at its
        // time in the block; the length CC 85 is not passed on but switches 12 / 16
        const juce::String third = argc > 4 ? juce::String(argv[4]) : juce::String("loopMIDI Port");
        struct Rx : juce::MidiInputCallback
        {
            std::mutex m;
            std::vector<std::pair<double, juce::MidiMessage>> got;
            juce::MidiOutput* td3 = nullptr;   // plays the TD-3: answers a dump request
            juce::uint8 lenBytes[2] = { 0x01, 0x00 };
            void handleIncomingMidiMessage(juce::MidiInput*, const juce::MidiMessage& msg) override
            {
                {
                    std::lock_guard<std::mutex> l(m);
                    got.emplace_back(msg.getTimeStamp() * 1000.0, msg);
                }
                const auto* d = msg.getRawData();
                if (td3 && msg.isSysEx() && msg.getRawDataSize() == 11 && d[7] == 0x77)
                {
                    juce::uint8 r[123] = { 0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A, 0x78, d[8], d[9] };
                    for (int i = 10; i < 122; ++i) r[i] = (juce::uint8)(i % 16);
                    r[108] = 0; r[109] = 0; r[110] = lenBytes[0]; r[111] = lenBytes[1];
                    r[122] = 0xF7;
                    td3->sendMessageNow(juce::MidiMessage(r, 123));
                }
            }
        } rx;
        std::unique_ptr<juce::MidiInput> rin;
        for (auto& d : juce::MidiInput::getAvailableDevices())
            if (d.name == third) rin = juce::MidiInput::openDevice(d.identifier, &rx);
        check(rin != nullptr, "listening on the plugin's output");
        if (rin)
        {
            rin->start();
            const auto log = data.getChildFile("log.txt");
            const auto logBefore = log.getSize();
            const double rate = 48000.0; const int block = 480;   // 10 ms blocks, called in real time
            a->setPlayConfigDetails(0, 2, rate, block);
            a->prepareToPlay(rate, block);
            juce::AudioBuffer<float> buf(2, block);
            std::vector<double> due;   // when each note-on should go out
            const double t0 = juce::Time::getMillisecondCounterHiRes() + 20.0;
            for (int bl = 0; bl < 120; ++bl)
            {
                // like a host: the message thread keeps running between the audio blocks
                while (juce::Time::getMillisecondCounterHiRes() < t0 + bl * 10.0 - 3.0) juce::MessageManager::getInstance()->runDispatchLoopUntil(1);
                while (juce::Time::getMillisecondCounterHiRes() < t0 + bl * 10.0) juce::Thread::yield();
                const double callT = juce::Time::getMillisecondCounterHiRes();
                juce::MidiBuffer mb;
                if (bl % 3 == 0 && bl < 108)
                {
                    const int off = (bl * 97) % block;
                    mb.addEvent(juce::MidiMessage::noteOn(1, 36 + (bl / 3) % 24, (juce::uint8)100), off);
                    mb.addEvent(juce::MidiMessage::noteOff(1, 36 + (bl / 3) % 24), juce::jmin(block - 1, off + 200));
                    due.push_back(callT + off * 1000.0 / rate);
                }
                if (bl == 10) mb.addEvent(juce::MidiMessage::controllerEvent(1, 7, 99), 5);
                if (bl == 20) mb.addEvent(juce::MidiMessage::controllerEvent(1, 85, 127), 5);
                if (bl == 21) mb.addEvent(juce::MidiMessage::controllerEvent(1, 85, 127), 5);   // repeat: no new switch
                if (bl == 60) mb.addEvent(juce::MidiMessage::controllerEvent(1, 85, 0), 5);
                buf.clear();
                a->processBlock(buf, mb);
            }
            juce::MessageManager::getInstance()->runDispatchLoopUntil(300);
            a->releaseResources();
            rin->stop();

            std::vector<double> ons; int cc7 = 0, cc85 = 0, offs = 0;
            {
                std::lock_guard<std::mutex> l(rx.m);
                for (auto& [t, m] : rx.got)
                {
                    if (m.isNoteOn()) ons.push_back(t);
                    else if (m.isNoteOff()) ++offs;
                    else if (m.isControllerOfType(7)) ++cc7;
                    else if (m.isControllerOfType(85)) ++cc85;
                }
            }
            check(ons.size() == due.size() && offs == (int)due.size(), "every note-on / note-off arrives");
            double lo = 1e9, hi = -1e9;
            for (size_t i = 0; i < juce::jmin(ons.size(), due.size()); ++i) { lo = juce::jmin(lo, ons[i] - due[i]); hi = juce::jmax(hi, ons[i] - due[i]); }
            std::printf("      note-on arrival - due: %.1f .. %.1f ms (spread %.1f ms)\n", lo, hi, hi - lo);
            check(hi - lo < 4.0, "notes keep their timing within the block (jitter < 4 ms)");
            check(cc7 == 1, "other CCs are passed on");
            check(cc85 == 0, "the length CC is not passed on");
            juce::MessageManager::getInstance()->runDispatchLoopUntil(200);
            juce::FileInputStream in(log);
            juce::String text;
            if (in.openedOk() && in.setPosition(logBefore)) text = in.readEntireStreamAsString();
            const bool to12 = text.contains("length CC 85 -> 12 steps"), to16 = text.contains("length CC 85 -> 16 steps");
            check(to12 && to16 && text.indexOf("-> 12 steps") == text.lastIndexOf("-> 12 steps"), "CC 85: 127 -> 12 steps, 0 -> 16 steps, a repeat does nothing");

            // ---- M4: MIDI clock from Live's transport to the TD-3 ----
            std::unique_ptr<juce::MidiOutput> fake;
            for (auto& d : juce::MidiOutput::getAvailableDevices())
                if (d.name == loopPort) fake = juce::MidiOutput::openDevice(d.identifier);
            rx.td3 = fake.get();
            { std::lock_guard<std::mutex> l(rx.m); rx.got.clear(); }
            rin->start();
            setAttrs(*a, [](juce::XmlElement& x) { x.setAttribute("timing", "ableton"); });
            TestPlayHead ph;
            ph.info.setBpm(120.0);
            a->setPlayHead(&ph);
            a->prepareToPlay(rate, block);
            auto runTransport = [&](double fromPpq, int playBlocks, double& startT) {
                const double s0 = juce::Time::getMillisecondCounterHiRes() + 20.0;
                for (int bl = 0; bl < playBlocks + 5; ++bl)
                {
                    while (juce::Time::getMillisecondCounterHiRes() < s0 + bl * 10.0 - 3.0) juce::MessageManager::getInstance()->runDispatchLoopUntil(1);
                    while (juce::Time::getMillisecondCounterHiRes() < s0 + bl * 10.0) juce::Thread::yield();
                    if (bl == 0) startT = juce::Time::getMillisecondCounterHiRes();
                    const bool play = bl < playBlocks;
                    ph.info.setIsPlaying(play);
                    ph.info.setPpqPosition(fromPpq + bl * 0.02);   // 120 bpm, 10 ms blocks
                    juce::MidiBuffer mb;
                    buf.clear();
                    a->processBlock(buf, mb);
                }
                juce::MessageManager::getInstance()->runDispatchLoopUntil(200);
            };
            double startT = 0;
            runTransport(0.0, 120, startT);   // bar 1 .. ppq 2.4
            std::vector<double> ticks; int fa = 0, fbN = 0, fcN = 0, firstAfterStart = -1;
            {
                std::lock_guard<std::mutex> l(rx.m);
                for (auto& [t, m] : rx.got)
                {
                    const auto b = m.getRawData()[0];
                    if (b == 0xF8) { ticks.push_back(t); if (fa && firstAfterStart < 0) firstAfterStart = 1; }
                    else if (b == 0xFA) { fa++; if (!ticks.empty()) firstAfterStart = 0; }
                    else if (b == 0xFB) fbN++;
                    else if (b == 0xFC) fcN++;
                }
                rx.got.clear();
            }
            check(fa == 1 && firstAfterStart == 1 && fcN == 1 && fbN == 0, "clock: Start before the first tick, Stop at the end");
            check(ticks.size() == 58, "clock: 24 ticks per quarter (58 in 2.4 quarters)");
            if (ticks.size() > 2)
            {
                double lo = 1e9, hi = -1e9;
                for (size_t k = 0; k < ticks.size(); ++k) { const double e = ticks[k] - (startT + k * 500.0 / 24.0); lo = juce::jmin(lo, e); hi = juce::jmax(hi, e); }
                std::printf("      clock tick - due: %.1f .. %.1f ms (spread %.1f ms), %d ticks\n", lo, hi, hi - lo, (int)ticks.size());
                check(hi - lo < 4.0, "clock: ticks at 120 bpm within 4 ms");
            }
            runTransport(3.9, 20, startT);   // from the middle: Start on the next 1 (ppq 4)
            int sppVal = -1, fb2 = 0, ticks2 = 0, fa2 = 0;
            {
                std::lock_guard<std::mutex> l(rx.m);
                for (auto& [t, m] : rx.got)
                {
                    const auto* d = m.getRawData();
                    if (d[0] == 0xF2) sppVal = d[1] | (d[2] << 7);
                    else if (d[0] == 0xFB) fb2++;
                    else if (d[0] == 0xFA) fa2++;
                    else if (d[0] == 0xF8) ticks2++;
                }
                rx.got.clear();
            }
            check(sppVal == -1 && fb2 == 0 && fa2 == 1 && ticks2 == 8, "clock: start at ppq 3.9 -> Start on the next 1, 8 ticks up to ppq 4.3");
            setAttrs(*a, [](juce::XmlElement& x) { x.setAttribute("timing", "trigger"); });
            runTransport(0.0, 10, startT);
            {
                std::lock_guard<std::mutex> l(rx.m);
                int any = 0;
                for (auto& [t, m] : rx.got) if (m.getRawData()[0] >= 0xF8 || m.getRawData()[0] == 0xF2) ++any;
                check(any == 0, "clock: off -> nothing");
                rx.got.clear();
            }

            // ---- M5: 12 / 16 by the plugin itself (no page: the editor is closed) ----
            setAttrs(*a, [](juce::XmlElement& x) { x.setAttribute("slotG", 2); x.setAttribute("slotP", 5); x.setAttribute("tripFlag", true); });
            auto sendCC = [&](int v) {
                juce::MidiBuffer mb;
                mb.addEvent(juce::MidiMessage::controllerEvent(1, 85, v), 0);
                buf.clear();
                a->processBlock(buf, mb);
                for (int i = 0; i < 150; ++i) juce::MessageManager::getInstance()->runDispatchLoopUntil(10);
            };
            auto lastWrite = [&]() -> std::vector<juce::uint8> {
                std::lock_guard<std::mutex> l(rx.m);
                std::vector<juce::uint8> w; int req = 0;
                for (auto& [t, m] : rx.got)
                {
                    const auto* d = m.getRawData();
                    if (m.isSysEx() && m.getRawDataSize() == 11 && d[7] == 0x77 && d[8] == 2 && d[9] == 5) ++req;
                    if (m.isSysEx() && m.getRawDataSize() == 123 && d[7] == 0x78) w.assign(d, d + 123);
                }
                rx.got.clear();
                if (req != 1) w.clear();
                return w;
            };
            rx.lenBytes[0] = 0x01; rx.lenBytes[1] = 0x00;   // the TD-3 has 16
            sendCC(127);
            auto w = lastWrite();
            check(w.size() == 123 && w[8] == 2 && w[9] == 5 && w[110] == 0 && w[111] == 12 && w[108] == 0 && w[109] == 1 && w[50] == 50 % 16,
                  "12 / 16 without window: dump fetched, written back with length 12 + triplet flag, rest unchanged");
            rx.lenBytes[0] = 0x00; rx.lenBytes[1] = 0x0C;   // now it has 12
            sendCC(0);
            w = lastWrite();
            check(w.size() == 123 && w[110] == 1 && w[111] == 0 && w[109] == 0, "12 / 16 without window: back to 16");
            a->releaseResources();
            a->setPlayHead(nullptr);
            rin->stop();
            rx.td3 = nullptr;
        }
    }

    // editor + page in WebView2: the plugin logs "page loaded" and "bridge ready"
    {
        const auto log = data.getChildFile("log.txt");
        const auto before = log.getSize();
        std::unique_ptr<juce::AudioProcessorEditor> ed(a->createEditorIfNeeded());
        check(ed != nullptr && ed->getWidth() >= 600, "editor opens");
        {
            const auto def = files.getChildFile("Default");
            for (const auto& f : files.findChildFiles(juce::File::findFilesAndDirectories, true))
                std::printf("      files: %s\n", f.getRelativePathFrom(files).toRawUTF8());
            check(def.getChildFile("All 64").getChildFile("a.syx").existsAsFile() && def.getChildFile("Groups").getChildFile("g.syx").existsAsFile()
                      && def.getChildFile("Backups").getChildFile("b.syx").existsAsFile() && def.getChildFile("td3-pattern.json").existsAsFile(),
                  "files of earlier versions moved to the project Default (English folder names)");
            check(!files.getChildFile("Alle 64").exists() && !files.getChildFile("Gruppen").exists() && !files.getChildFile("Backups").exists()
                      && !files.getChildFile("td3-pattern.json").exists(),
                  "nothing of the old layout left at the top");
            const auto x = pluginXml(*a);
            check(x && x->getStringAttribute("project") == "Default", "project Default kept in the state");
        }
        if (ed) std::printf("      first size %d x %d\n", ed->getWidth(), ed->getHeight());
        check(intAttr(*a, "editorUser") == 0, "first size is our default, not marked as the user's");
        bool loaded = false, bridge = false, standIn = false, portLine = false;
        if (ed)
        {
            const auto opened = juce::Time::getMillisecondCounter();
            ed->addToDesktop(0);   // WebView2 needs a real window
            ed->setVisible(true);
            for (int i = 0; i < 100 && !(loaded && bridge); ++i)
            {
                juce::MessageManager::getInstance()->runDispatchLoopUntil(100);
                juce::FileInputStream in(log);
                if (in.openedOk() && in.setPosition(before))
                {
                    const auto text = in.readEntireStreamAsString();
                    loaded = text.contains("page loaded: https://juce.backend/index.html?vst");
                    bridge = text.contains("page: bridge ready");
                    standIn = text.contains("stand-in used 1x, app loaded");
                    portLine = log.loadFileAsString().contains("port: ");
                }
            }
            // the plugin takes a size in the first 1.5 s for the host's: a page that loads fast must not make us drag too early
            while (juce::Time::getMillisecondCounter() - opened < 2000) juce::MessageManager::getInstance()->runDispatchLoopUntil(50);
            ed->setSize(1200, 650);   // dragged by the user ...
            juce::MessageManager::getInstance()->runDispatchLoopUntil(1200);   // ... and held

            if (loopPort.isNotEmpty())
            {
                // 32 notes, 125 ms apart, into the loopback port the plugin listens on
                std::unique_ptr<juce::MidiOutput> lo;
                for (auto& d : juce::MidiOutput::getAvailableDevices())
                    if (d.name == loopPort) lo = juce::MidiOutput::openDevice(d.identifier);
                check(lo != nullptr, "loopback port opened");
                bool counted = false, stamped = false;
                if (lo)
                {
                    const auto before2 = log.getSize();
                    std::atomic<bool> done { false };
                    std::thread player([&] {
                        for (int k = 0; k < 32; ++k)
                        {
                            lo->sendMessageNow(juce::MidiMessage::noteOn(1, 36 + k % 12, (juce::uint8)100));
                            juce::Thread::sleep(60);
                            lo->sendMessageNow(juce::MidiMessage::noteOff(1, 36 + k % 12));
                            juce::Thread::sleep(65);
                        }
                        done = true;
                    });
                    for (int i = 0; i < 250 && !counted; ++i)   // the log line comes every 10 s
                    {
                        juce::MessageManager::getInstance()->runDispatchLoopUntil(100);
                        juce::FileInputStream in(log);
                        if (in.openedOk() && in.setPosition(before2))
                        {
                            juce::StringArray lines;
                            lines.addLines(in.readEntireStreamAsString());
                            int notes = 0; bool allStamped = true;
                            for (auto& l : lines)
                                if (l.contains("midi 10 s: in notes "))
                                {
                                    notes += l.fromFirstOccurrenceOf("in notes ", false, false).getIntValue();
                                    allStamped = allStamped && l.contains("without driver time 0");
                                }
                            if (done && notes >= 64)
                            {
                                counted = true; stamped = allStamped;
                                for (auto& l : lines)
                                    if (l.contains("midi 10 s:")) std::printf("      log: %s\n", l.fromFirstOccurrenceOf("midi 10 s:", true, false).toRawUTF8());
                            }
                        }
                    }
                    player.join();
                }
                check(counted, "notes from the port reach the plugin (traffic log)");
                check(stamped, "every message carries the MIDI driver's time stamp");
            }
        }
        check(loaded, "page loaded in WebView2");
        check(bridge, "JUCE bridge works (event from the page)");
        check(standIn, "web app runs on the VST Web MIDI stand-in");
        check(strAttr(*a, "page").contains("td3.edit"), "the page hands its pattern to the sequencer");
        check(strAttr(*a, "page").contains("33"), "the page finds again what the Live set keeps");
        check(portLine, "port status logged");
        if (ed) ed->setSize(100, 100);   // a host shrinking the closing window (clamped to the minimum)
        a->editorBeingDeleted(ed.get());
        ed.reset();
        check(intAttr(*a, "editorW") == 1200, "editor size kept in state (not the closing window's)");
        check(intAttr(*a, "editorUser") == 1, "a dragged size is marked as the user's");
        check(winFile.loadFileAsString().trim() == "1200 650", "the dragged size is remembered for new windows");
        {
            std::unique_ptr<juce::AudioProcessorEditor> eb(b->createEditorIfNeeded());   // instance b: no size of its own
            check(eb && eb->getWidth() == 1200 && eb->getHeight() == 650, "a new window starts with the size used last");
            if (eb) b->editorBeingDeleted(eb.get());
        }
    }

    a.reset(); b.reset();
    std::printf("%s\n", failures == 0 ? "ALL OK" : "FAILURES");
    return failures == 0 ? 0 : 1;
}
