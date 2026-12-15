// td3_read: reads one pattern slot from the TD-3 over its USB MIDI port, without Live.
// usage: td3_read [group 0-3] [pattern 0-15]      (default 0 0)
// Sends only the dump request F0 00 20 32 00 01 0A 77 gg pp F7 and prints the 0x78 reply
// (123 bytes; length at bytes 110-111, triplet flag at 108-109). Nothing is written.
// The port must be free: Live (MIDI preferences) and Chrome must not have the TD-3 open.
#include <juce_audio_devices/juce_audio_devices.h>
#include <cstdio>
#include <mutex>
#include <vector>

struct Catch : juce::MidiInputCallback
{
    std::mutex m;
    std::vector<juce::uint8> dump;
    int others = 0;
    juce::WaitableEvent got;
    void handleIncomingMidiMessage(juce::MidiInput*, const juce::MidiMessage& msg) override
    {
        const auto* d = msg.getRawData();
        const int n = msg.getRawDataSize();
        std::lock_guard<std::mutex> l(m);
        if (n > 8 && d[0] == 0xF0 && d[7] == 0x78) { dump.assign(d, d + n); got.signal(); }
        else ++others;
    }
};

int main(int argc, char** argv)
{
    const int g = argc > 1 ? juce::jlimit(0, 3, juce::String(argv[1]).getIntValue()) : 0;
    const int p = argc > 2 ? juce::jlimit(0, 15, juce::String(argv[2]).getIntValue()) : 0;
    juce::ScopedJuceInitialiser_GUI init;

    auto find = [](const juce::Array<juce::MidiDeviceInfo>& list) -> juce::MidiDeviceInfo {
        for (auto& d : list) if (d.name.containsIgnoreCase("TD-3") || d.name.containsIgnoreCase("TD3")) return d;
        return {};
    };
    std::printf("MIDI in:  "); for (auto& d : juce::MidiInput::getAvailableDevices()) std::printf("[%s] ", d.name.toRawUTF8()); std::printf("\n");
    std::printf("MIDI out: "); for (auto& d : juce::MidiOutput::getAvailableDevices()) std::printf("[%s] ", d.name.toRawUTF8()); std::printf("\n");
    const auto di = find(juce::MidiInput::getAvailableDevices());
    const auto dout = find(juce::MidiOutput::getAvailableDevices());
    if (di.identifier.isEmpty() || dout.identifier.isEmpty()) { std::printf("TD-3 not found\n"); return 1; }

    Catch c;
    auto in = juce::MidiInput::openDevice(di.identifier, &c);
    auto out = juce::MidiOutput::openDevice(dout.identifier);
    if (!in || !out) { std::printf("TD-3 port busy (Live / Chrome has it open?)\n"); return 1; }
    in->start();

    const juce::uint8 req[] = { 0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A, 0x77, (juce::uint8)g, (juce::uint8)p, 0xF7 };
    std::printf("request group %d pattern %d\n", g, p);
    out->sendMessageNow(juce::MidiMessage(req, (int)sizeof(req)));
    const bool ok = c.got.wait(2000);
    in->stop();
    std::lock_guard<std::mutex> l(c.m);
    if (!ok) { std::printf("no reply in 2 s (other messages: %d)\n", c.others); return 1; }

    std::printf("reply %d bytes:", (int)c.dump.size());
    for (size_t i = 0; i < c.dump.size(); ++i) std::printf("%s%02X", i % 16 ? " " : "\n  ", c.dump[i]);
    std::printf("\n");
    if (c.dump.size() == 123)
    {
        const int len = ((c.dump[110] & 15) << 4) | (c.dump[111] & 15);
        const int trip = ((c.dump[108] & 15) << 4) | (c.dump[109] & 15);
        std::printf("length %d steps, triplet flag %d\n", len, trip);
    }
    return c.dump.size() == 123 ? 0 : 1;
}
