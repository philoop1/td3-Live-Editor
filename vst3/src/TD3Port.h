#pragma once
#include <juce_audio_devices/juce_audio_devices.h>
#include <atomic>
#include <functional>
#include <mutex>
#include <vector>
#include "WinMidiIn.h"

// One TD-3 USB MIDI port, owned by this plugin instance (Live must have it off: Windows 10 MME is
// single-client). Several TD-3s: one instance per TD-3, each with its own port; a port is held by
// at most one instance in the process (lock per port). "Auto" takes the first free TD-3.
// Opening, closing and the device check run on an own thread (a hanging driver must not freeze
// the host's UI); results come back to the message thread.
// Input: straight WinMM (WinMidiIn); output: juce::MidiOutput.
class TD3Port : private juce::AsyncUpdater, private juce::Timer
{
public:
    enum class State { off, searching, notFound, busy, otherInstance, connected };
    using Bytes = std::vector<juce::uint8>;
    // one message from the TD-3 with its arrival time from the MIDI driver
    // (ms, juce::Time::getMillisecondCounterHiRes() clock)
    struct Msg { double t; Bytes b; };

    TD3Port();
    ~TD3Port() override;

    // to the TD-3 (complete messages: one short message or one SysEx F0 .. F7). Any thread.
    bool send(const juce::uint8* data, int size);

    // message thread
    State getState() const { return state; }
    juce::String getStatusText() const { return statusText; }
    juce::String getPortName() const { return portName; }   // the input in use, "" if none
    void setPreferred(const juce::String& inputName);       // "" = auto (first free TD-3)
    juce::String getPreferred() const;
    void setEnabled(bool on);                               // off: no search, the port is free for others
    bool isEnabled() const { return enabled; }
    juce::StringArray getCandidates() const;                 // TD-3 ports seen at the last check

    std::function<void(std::vector<Msg>&)> onReceive;     // batch of messages from the TD-3
    std::function<void()> onStatus;                        // state / text / port changed

    // TD-3 ports by name; for tests other ports through TD3VST_PORT (input names, ';'-separated)
    // and TD3VST_PORT_OUT (the outputs that go with them, same order)
    static juce::StringArray testInputs();
    static juce::StringArray testOutputs();

private:
    struct Candidate { juce::String in; int inId = -1; juce::String outName, outIdent; };
    static std::vector<Candidate> findCandidates();   // io thread

    class IoThread : public juce::Thread
    {
    public:
        explicit IoThread(TD3Port& p) : Thread("TD-3 port"), owner(p) {}
        void run() override;
        TD3Port& owner;
    };

    void step();                                    // io thread: check / open / close
    bool openCandidate(const Candidate& c, juce::String& why);   // io thread
    void closeIo();                                 // io thread
    void report(State s, const juce::String& text, const juce::String& port);   // io thread -> message thread
    void incoming(const juce::uint8* d, int n, double agoMs);   // driver / buffer thread
    void handleAsyncUpdate() override;
    void timerCallback() override;
    void logTraffic();

    static bool tryLock(const juce::String& port, TD3Port* who);
    static void unlock(const juce::String& port, TD3Port* who);

    // io thread only
    WinMidiIn in;
    juce::String curIn;
    juce::String lastReport;

    std::mutex outLock;                       // out: opened on the io thread, used by send()
    std::unique_ptr<juce::MidiOutput> out;

    mutable std::mutex shared;                // between the io thread and the message thread
    std::atomic<bool> enabled { false };      // a new plugin is a sequencer only, until "Search for TD-3"
    juce::String preferred, candidatesNames;  // candidates as one '\n' string
    bool hasResult = false;
    State resState = State::off;
    juce::String resText, resPort;

    // message thread
    State state = State::off;
    juce::String statusText { "Sequencer only (Config: Search for TD-3)" }, portName;
    juce::MidiDeviceListConnection deviceWatch;

    std::mutex inboxLock;
    std::vector<Msg> inbox;
    std::atomic<bool> firstIn { true };
    std::atomic<double> openedAt { 0.0 };

    // traffic for the log (MIDI thread counts, the timer writes a line every 10 s)
    struct Counts { std::atomic<int> notes { 0 }, cc { 0 }, clock { 0 }, start { 0 }, cont { 0 }, stop { 0 }, sysex { 0 }, other { 0 }, noStamp { 0 }; };
    Counts rx;
    std::atomic<int> txCount { 0 };
    double lagSum = 0, lagMax = 0; int lagN = 0;   // driver time -> message thread (ms), message thread only
    int ticks = 0, quietRuns = 0;

    IoThread io { *this };   // last member: started in the constructor, stopped first in the destructor

    JUCE_DECLARE_WEAK_REFERENCEABLE(TD3Port)
};
