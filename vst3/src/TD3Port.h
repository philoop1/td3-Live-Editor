#pragma once
#include <juce_audio_devices/juce_audio_devices.h>
#include <atomic>
#include <functional>
#include <mutex>
#include <vector>
#include "WinMidiIn.h"

// The TD-3 USB MIDI port, owned by the plugin (Live must have it off: Windows 10 MME is
// single-client). Finds the first in/out whose name contains "TD-3", opens both, retries every
// 2 s and on device changes. Only one TD3Port in the process holds the port at a time; the
// others report "otherInstance" and take over when it is free.
// Input: straight WinMM (WinMidiIn); output: juce::MidiOutput.
// Everything public is for the message thread, except that the MIDI thread fills the inbox.
class TD3Port : private juce::AsyncUpdater, private juce::Timer
{
public:
    enum class State { searching, notFound, busy, otherInstance, connected };
    using Bytes = std::vector<juce::uint8>;
    // one message from the TD-3 with its arrival time from the MIDI driver
    // (ms, juce::Time::getMillisecondCounterHiRes() clock)
    struct Msg { double t; Bytes b; };

    TD3Port();
    ~TD3Port() override;

    // to the TD-3 (complete messages: one short message or one SysEx F0 .. F7)
    bool send(const juce::uint8* data, int size);

    State getState() const { return state; }
    juce::String getStatusText() const { return statusText; }
    juce::String getPortName() const { return portName; }

    std::function<void(std::vector<Msg>&)> onReceive;     // batch of messages from the TD-3
    std::function<void()> onStatus;                        // state / text changed

    // the TD-3's port; for tests other ports (e.g. loopMIDI) through TD3VST_PORT (input) and
    // TD3VST_PORT_OUT (output; a loopback port cannot be opened twice for output)
    static bool nameMatches(const juce::String& name, bool output = false)
    {
        auto test = juce::SystemStats::getEnvironmentVariable("TD3VST_PORT", {});
        if (output) test = juce::SystemStats::getEnvironmentVariable("TD3VST_PORT_OUT", test);
        if (test.isNotEmpty()) return name == test;
        return name.containsIgnoreCase("TD-3") || name.containsIgnoreCase("TD3");
    }

private:
    void init();
    void incoming(const juce::uint8* d, int n, double agoMs);   // driver / buffer thread
    void handleAsyncUpdate() override;
    void timerCallback() override;
    void check();
    bool tryOpen();
    void close();
    void setStatus(State s, const juce::String& text);

    WinMidiIn in;
    std::unique_ptr<juce::MidiOutput> out;
    juce::String inName, outId, portName;
    std::atomic<bool> firstIn { true };
    double openedAt = 0;
    State state = State::searching;
    juce::String statusText;
    juce::MidiDeviceListConnection deviceWatch;

    std::mutex inboxLock;
    std::vector<Msg> inbox;

    // traffic for the log (MIDI thread counts, the timer writes a line every 10 s)
    struct Counts { std::atomic<int> notes { 0 }, cc { 0 }, clock { 0 }, start { 0 }, cont { 0 }, stop { 0 }, sysex { 0 }, other { 0 }, noStamp { 0 }; };
    Counts rx;
    std::atomic<int> txCount { 0 };
    double lagSum = 0, lagMax = 0; int lagN = 0;   // driver time -> message thread (ms), message thread only
    int ticks = 0, quietRuns = 0;
    void logTraffic();

    static std::atomic<TD3Port*> owner;   // the instance that holds the port

    JUCE_DECLARE_WEAK_REFERENCEABLE(TD3Port)
};
