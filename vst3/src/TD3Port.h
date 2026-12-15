#pragma once
#include <juce_audio_devices/juce_audio_devices.h>
#include <atomic>
#include <functional>
#include <mutex>
#include <vector>

// The TD-3 USB MIDI port, owned by the plugin (Live must have it off: Windows 10 MME is
// single-client). Finds the first in/out whose name contains "TD-3", opens both, retries every
// 2 s and on device changes. Only one TD3Port in the process holds the port at a time; the
// others report "otherInstance" and take over when it is free.
// Everything public is for the message thread, except that the MIDI thread fills the inbox.
class TD3Port : private juce::MidiInputCallback, private juce::AsyncUpdater, private juce::Timer
{
public:
    enum class State { searching, notFound, busy, otherInstance, connected };
    using Bytes = std::vector<juce::uint8>;

    TD3Port();
    ~TD3Port() override;

    // to the TD-3 (complete messages: one short message or one SysEx F0 .. F7)
    bool send(const juce::uint8* data, int size);

    State getState() const { return state; }
    juce::String getStatusText() const { return statusText; }
    juce::String getPortName() const { return portName; }

    std::function<void(std::vector<Bytes>&)> onReceive;   // batch of messages from the TD-3
    std::function<void()> onStatus;                        // state / text changed

    static bool nameMatches(const juce::String& name) { return name.containsIgnoreCase("TD-3") || name.containsIgnoreCase("TD3"); }

private:
    void handleIncomingMidiMessage(juce::MidiInput*, const juce::MidiMessage&) override;
    void handleAsyncUpdate() override;
    void timerCallback() override { check(); }
    void check();
    bool tryOpen();
    void close();
    void setStatus(State s, const juce::String& text);

    std::unique_ptr<juce::MidiInput> in;
    std::unique_ptr<juce::MidiOutput> out;
    juce::String inId, outId, portName;
    State state = State::searching;
    juce::String statusText;
    juce::MidiDeviceListConnection deviceWatch;

    std::mutex inboxLock;
    std::vector<Bytes> inbox;

    static std::atomic<TD3Port*> owner;   // the instance that holds the port

    JUCE_DECLARE_WEAK_REFERENCEABLE(TD3Port)
};
