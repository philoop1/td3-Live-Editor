#pragma once
#include <juce_core/juce_core.h>
#include <map>
#include <mutex>
#include <vector>

class TD3Port;

// Everything that goes to the TD-3 passes here: a thread with a time queue sends each message at
// its time (ms on juce::Time::getMillisecondCounterHiRes()), ~1 ms apart at most.
//  - from the audio thread (Live's notes / CCs): pushFromAudio, lock-free, no allocation
//  - from the message thread (the page; SysEx too): push
class MidiSender : private juce::Thread
{
public:
    explicit MidiSender(TD3Port& port);
    ~MidiSender() override;

    void pushFromAudio(double dueMs, const juce::uint8* data, int size);   // size 1..3
    void push(double dueMs, std::vector<juce::uint8> bytes);

private:
    void run() override;

    TD3Port& port;
    struct Short { double due; juce::uint8 b[3]; int n; };
    static constexpr int fifoSize = 4096;
    juce::AbstractFifo fifo { fifoSize };
    std::vector<Short> fifoData = std::vector<Short>(fifoSize);

    std::mutex uiLock;
    std::vector<std::pair<double, std::vector<juce::uint8>>> uiQueue;
};
