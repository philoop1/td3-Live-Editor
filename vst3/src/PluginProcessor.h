#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include <atomic>
#include <deque>
#include "TD3Port.h"
#include "MidiSender.h"
#include <array>
#include <bitset>

// A silent instrument: the web app in a WebView2 editor, the TD-3 port owned here (so it stays
// open while the editor is closed). Notes / CCs on the track go to the TD-3 at their time; the
// length CC (85) switches the running slot to 12 / 16 steps. The clock from Live comes in M4.
class TD3Processor : public juce::AudioProcessor, private juce::Timer
{
public:
    TD3Processor();
    ~TD3Processor() override;

    void prepareToPlay(double sampleRate, int) override;
    void releaseResources() override;
    bool isBusesLayoutSupported(const BusesLayout& layouts) const override;
    void processBlock(juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return JucePlugin_Name; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 0.0; }

    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}

    void getStateInformation(juce::MemoryBlock& dest) override;
    void setStateInformation(const void* data, int size) override;

    // settings kept in the Live project (used from M3 on)
    std::atomic<int> lenCC { 85 };          // CC that switches the running slot to 12 / 16 steps
    std::atomic<bool> tripFlag { false };   // also set / clear the triplet flag
    std::atomic<bool> clockToPage { false };  // clock from Live -> page
    std::atomic<bool> clockToTd3 { false };   // clock from Live -> TD-3
    std::atomic<int> editorW { 1100 }, editorH { 720 };
    std::atomic<bool> learning { false };   // the next CC on the track becomes the length CC

    TD3Port port;
    MidiSender sender { port };   // everything to the TD-3 goes through it

    // messages from the TD-3 not yet at the page (window closed or hidden, page loading);
    // the last 10 s are kept and handed over when the page can take them. Message thread.
    void deliver();

    // 12 / 16 from the length CC: to the page (its setLength: fresh dump, only the length bytes);
    // while the page is not there it waits and is done when the editor opens. Message thread.
    void applyLength();
    std::function<void()> onSettingsChanged;   // learn finished etc. (editor refreshes)

private:
    void timerCallback() override;
    void allNotesOff(double dueMs);

    std::deque<TD3Port::Msg> pending;
    double sr = 44100.0;
    std::atomic<int> lenRequest { 0 };     // audio -> message thread: 12 or 16 (0 = none)
    std::atomic<bool> learned { false };
    int lastLenState = -1;                 // audio thread: 1 = >= 64, 0 = < 64
    int waitingLen = 0;                    // message thread: 12 / 16 not done yet (no page)
    bool wasPlaying = false;               // audio thread
    std::array<std::bitset<128>, 16> held; // audio thread: notes on at the TD-3
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(TD3Processor)
};
