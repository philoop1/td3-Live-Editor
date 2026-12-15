// td3_read: reads one pattern slot from the TD-3 over its USB MIDI port, without Live, then
// listens a few seconds and counts what the TD-3 sends (notes / clock while it plays).
// usage: td3_read [group 0-3] [pattern 0-15] [--juce] [--listen seconds]
//   default input: own WinMM input (as the plugin uses it); --juce: JUCE's MidiInput (to compare)
// Sends only the dump request F0 00 20 32 00 01 0A 77 gg pp F7. Nothing is written.
// The port must be free: Live (MIDI preferences, or the plugin) and Chrome must not have it open.
// Prints every step at once; gives up after a time limit instead of hanging.
#include <juce_audio_devices/juce_audio_devices.h>
#include "../src/WinMidiIn.h"
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <mutex>
#include <thread>
#include <vector>

static std::atomic<const char*> step { "start" };
static std::atomic<int> watchdogSeconds { 10 };

struct Catch : juce::MidiInputCallback
{
    std::mutex m;
    std::vector<juce::uint8> dump;
    int notes = 0, clock = 0, other = 0;
    juce::WaitableEvent got;
    void add(const juce::uint8* d, int n)
    {
        std::lock_guard<std::mutex> l(m);
        if (n > 8 && d[0] == 0xF0 && d[7] == 0x78) { dump.assign(d, d + n); got.signal(); }
        else if (n > 0 && ((d[0] & 0xF0) == 0x80 || (d[0] & 0xF0) == 0x90)) ++notes;
        else if (n > 0 && d[0] == 0xF8) ++clock;
        else ++other;
    }
    void handleIncomingMidiMessage(juce::MidiInput*, const juce::MidiMessage& msg) override { add(msg.getRawData(), msg.getRawDataSize()); }
};

int main(int argc, char** argv)
{
    setvbuf(stdout, nullptr, _IONBF, 0);
    int g = 0, p = 0, listen = 3, pos = 0;
    bool useJuce = false;
    for (int i = 1; i < argc; ++i)
    {
        const juce::String a(argv[i]);
        if (a == "--juce") useJuce = true;
        else if (a == "--listen" && i + 1 < argc) listen = juce::jlimit(0, 60, juce::String(argv[++i]).getIntValue());
        else if (pos++ == 0) g = juce::jlimit(0, 3, a.getIntValue());
        else p = juce::jlimit(0, 15, a.getIntValue());
    }
    watchdogSeconds = 10 + listen;
    std::thread([] {
        std::this_thread::sleep_for(std::chrono::seconds(watchdogSeconds.load()));
        std::printf("\nTIMEOUT: hangs in step '%s'\n", step.load());
        std::_Exit(3);
    }).detach();

    step = "juce init";
    juce::ScopedJuceInitialiser_GUI init;

    step = "list WinMM inputs";
    const auto winIns = WinMidiIn::listInputs();
    int winIdx = -1;
    std::printf("MIDI in (WinMM):");
    for (size_t i = 0; i < winIns.size(); ++i)
    {
        std::printf(" [%d %s]", (int)i, winIns[i].c_str());
        const juce::String n = juce::String::fromUTF8(winIns[i].c_str());
        if (winIdx < 0 && (n.containsIgnoreCase("TD-3") || n.containsIgnoreCase("TD3"))) winIdx = (int)i;
    }
    std::printf("\n");

    auto find = [](const juce::Array<juce::MidiDeviceInfo>& list) -> juce::MidiDeviceInfo {
        for (auto& d : list) if (d.name.containsIgnoreCase("TD-3") || d.name.containsIgnoreCase("TD3")) return d;
        return {};
    };
    step = "list JUCE outputs";
    const auto outs = juce::MidiOutput::getAvailableDevices();
    std::printf("MIDI out (JUCE):"); for (auto& d : outs) std::printf(" [%s]", d.name.toRawUTF8()); std::printf("\n");
    const auto dout = find(outs);
    if (winIdx < 0 || dout.identifier.isEmpty()) { std::printf("TD-3 not found\n"); return 1; }

    Catch c;
    WinMidiIn win;
    std::unique_ptr<juce::MidiInput> jin;
    if (useJuce)
    {
        step = "JUCE MidiInput::openDevice";
        const auto di = find(juce::MidiInput::getAvailableDevices());
        std::printf("input: JUCE MidiInput '%s' [%s]\n", di.name.toRawUTF8(), di.identifier.toRawUTF8());
        jin = juce::MidiInput::openDevice(di.identifier, &c);
        if (!jin) { std::printf("input busy / failed (Live, the plugin or Chrome has it open?)\n"); return 1; }
        step = "JUCE MidiInput::start";
        jin->start();
    }
    else
    {
        step = "WinMM midiInOpen";
        std::printf("input: own WinMM input, id %d '%s'\n", winIdx, winIns[(size_t)winIdx].c_str());
        std::string st;
        const auto r = win.open(winIdx, [&c](const unsigned char* d, int n, double) { c.add(d, n); }, st);
        if (r != 0) { std::printf("input busy / failed: %s -> %s (Live, the plugin or Chrome has it open?)\n", st.c_str(), WinMidiIn::errorText(r).c_str()); return 1; }
    }

    step = "MidiOutput::openDevice";
    auto out = juce::MidiOutput::openDevice(dout.identifier);
    if (!out) { std::printf("output '%s' busy / failed\n", dout.name.toRawUTF8()); return 1; }

    const juce::uint8 req[] = { 0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A, 0x77, (juce::uint8)g, (juce::uint8)p, 0xF7 };
    std::printf("request group %d pattern %d\n", g, p);
    step = "send request";
    out->sendMessageNow(juce::MidiMessage(req, (int)sizeof(req)));
    step = "wait for the reply";
    const bool ok = c.got.wait(2000);
    if (ok)
    {
        std::lock_guard<std::mutex> l(c.m);
        std::printf("reply %d bytes:", (int)c.dump.size());
        for (size_t i = 0; i < c.dump.size(); ++i) std::printf("%s%02X", i % 16 ? " " : "\n  ", c.dump[i]);
        std::printf("\n");
        if (c.dump.size() == 123)
            std::printf("length %d steps, triplet flag %d\n", ((c.dump[110] & 15) << 4) | (c.dump[111] & 15), ((c.dump[108] & 15) << 4) | (c.dump[109] & 15));
    }
    else std::printf("no reply in 2 s\n");

    if (listen > 0)
    {
        step = "listen";
        std::printf("listening %d s (let the TD-3 play) ...\n", listen);
        juce::Thread::sleep(listen * 1000);
        std::lock_guard<std::mutex> l(c.m);
        std::printf("received: notes %d, clock %d, other %d\n", c.notes, c.clock, c.other);
    }

    step = "close";
    if (jin) jin->stop();
    jin.reset();
    win.close();
    out.reset();
    return ok && c.dump.size() == 123 ? 0 : 1;
}
