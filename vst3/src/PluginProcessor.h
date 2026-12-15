#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include <atomic>
#include <deque>
#include "TD3Port.h"

// A silent instrument: the web app in a WebView2 editor, the TD-3 port owned here (so it stays
// open while the editor is closed). Forwarding of Live's MIDI and the clock come in M3/M4.
class TD3Processor : public juce::AudioProcessor
{
public:
    TD3Processor();
    ~TD3Processor() override;

    void prepareToPlay(double, int) override {}
    void releaseResources() override {}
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

    TD3Port port;   // message thread only

    // messages from the TD-3 not yet at the page (window closed or hidden, page loading);
    // the last 10 s are kept and handed over when the page can take them. Message thread.
    void deliver();

private:
    std::deque<TD3Port::Msg> pending;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(TD3Processor)
};
