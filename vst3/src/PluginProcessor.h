#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include <atomic>
#include <deque>
#include "TD3Port.h"
#include "MidiSender.h"
#include "seq.h"
#include <array>
#include <bitset>
#include <limits>

// A silent instrument with MIDI out: it plays the editor's pattern to Live's beat (ios/seq.cpp) and
// gives the notes to the host, also while the window is closed. The web app in a WebView2 editor, the TD-3 port owned here (so it stays
// open while the editor is closed). Notes / CCs on the track go to the TD-3 at their time; the
// length CC (85) switches the running slot to 12 / 16 steps. A MIDI clock made from Live's
// transport can go to the page and / or the TD-3.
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
    bool producesMidi() const override { return true; }
    bool isMidiEffect() const override { return false; }
    // never put to sleep: Play also works while the host stands still
    double getTailLengthSeconds() const override { return std::numeric_limits<double>::infinity(); }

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
    // timing ("Takt" menu): Trigger = the TD-3 runs from its triggers, the page follows its notes;
    // Ableton = Live's transport as MIDI clock to the TD-3 (MIDI sync) and to the page
    // timing: Trigger (the app follows the TD-3's notes), Clock from Live (Live's transport as MIDI
    // clock to the TD-3 and the app) or Clock from the TD-3 (it runs on its own, the app follows its clock)
    enum Timing { timingTrigger = 0, timingAbleton = 1, timingTd3 = 2 };
    void setTiming(int m) { timing = juce::jlimit(0, 2, m); clockToPage = clockToTd3 = (timing.load() == timingAbleton); }
    int getTiming() const { return timing.load(); }
    static juce::String timingName(int m) { return m == timingAbleton ? "ableton" : m == timingTd3 ? "td3" : "trigger"; }
    static int timingFromName(const juce::String& n) { return n == "ableton" ? timingAbleton : n == "td3" ? timingTd3 : timingTrigger; }
    bool isTimingAbleton() const { return timing.load() == timingAbleton; }
    std::atomic<int> timing { timingAbleton };
    std::atomic<bool> clockToPage { true };  // clock from Live -> page
    std::atomic<bool> clockToTd3 { true };   // clock from Live -> TD-3
    std::atomic<double> liveBpm { 0.0 };      // Live's tempo (start tempo for Trigger in the page)

    // Live's song position (in 16ths) at a time on the plugin clock, from the last blocks; NaN if
    // Live was not playing then. Message thread.
    double sixteenthAt(double ms) const;
    // where the TD-3's step 1 falls in Live's bar, from the page's position of the TD-3 (message thread)
    void tdPosition(double t, int pos, int len, bool known);
    juce::String getOffsetText() const { return offsetText; }
    // how many 16ths the TD-3's step 1 lies after Live's one (0 = on the one), -1 = not known
    int getStepOnOne() const { return stepOnOne.load(); }
    std::atomic<int> stepOnOne { -1 };
    std::atomic<int> editorW { 0 }, editorH { 0 };   // 0 = not set yet: the editor picks a size from the screen
    std::atomic<bool> editorUserSized { false };     // the size was dragged by the user (else: our default, may grow)
    std::atomic<bool> learning { false };   // the next CC on the track becomes the length CC
    // the project (Documents\TD-3 Live Pattern\<project>, own app data): kept in the Live set
    juce::String getProject() const { const juce::SpinLock::ScopedLockType l(projectLock); return project; }
    void setProject(const juce::String& p) { const juce::SpinLock::ScopedLockType l(projectLock); project = p; }
    std::atomic<int> slotG { -1 }, slotP { -1 };   // the running slot as the page last knew it (for 12 / 16)

    TD3Port port;
    MidiSender sender { port };   // everything to the TD-3 goes through it

    // messages from the TD-3 not yet at the page (window closed or hidden, page loading);
    // the last 10 s are kept and handed over when the page can take them. Message thread.
    void deliver();

    // 12 / 16 from the length CC: the page does it when it is there (its setLength: fresh dump,
    // only the length bytes); with the window closed the plugin does the same itself. Message thread.
    void applyLength();
    void setSlot(int g, int p);   // from the page
    // the sequencer. The page sends its pattern as notes, with what it needs to find again: {ticks, swing, notes, mute, page}
    void takePage(const juce::var& o);
    juce::String getPage() const { const juce::SpinLock::ScopedLockType l(projectLock); return pageState; }   // JSON of the last one
    void press() { td3_seq_press(seq); }                                      // the Play button
    void hostNote(const juce::uint8* b, double delayMs) { td3_seq_put(seq, b, juce::Time::getMillisecondCounterHiRes() + delayMs); }
    void hostClear() { td3_seq_clear(seq); }
    TD3SeqState seqState() const { return td3_seq_state(seq); }
    bool clocksTd3() const { return clockTd3Runs.load(); }                    // the TD-3 gets the clock from here right now
    std::function<void()> onPageLoaded;        // the host has given another state: the page has to start again
    std::function<void()> onSettingsChanged;   // learn finished etc. (editor refreshes)

private:
    juce::SpinLock projectLock;
    juce::String project { "Default" };
    void timerCallback() override;
    void allNotesOff(double dueMs);
    void fromTd3(std::vector<TD3Port::Msg>& batch);

    TD3Seq* const seq = td3_seq_new();
    std::vector<TD3SeqOut> seqOut = std::vector<TD3SeqOut>(1024);
    juce::String pageState;                    // under projectLock
    std::atomic<double> swing { 0.5 };
    std::atomic<bool> clockTd3Runs { false };
    double blockClock = 0;                     // audio thread: when this block starts, evened out
    double blockTime(int numSamples);

    // clock from Live or from the sequencer while Live stands still (audio thread)
    struct Beat { bool playing = false; double ppq = 0, bpm = 120; int source = 0; };   // source: 1 Live, 2 the sequencer
    void makeClock(const Beat& at, double blockStart, double msPerSample, int numSamples);
    void emitClock(double dueMs, const juce::uint8* b, int n, bool toTd3, bool toPage);
    bool clockRunning = false, clockTd3 = false, clockPage = false;
    juce::int64 nextTick = 0;
    double lastPpqEnd = 0.0;
    int clockSource = 0;
    std::atomic<int> ticksTd3 { 0 }, ticksPage { 0 };
    std::atomic<int> clockEvent { 0 };   // 1 started, 2 stopped (for the log)
    // clock for the page: audio thread -> timer, then into pending at its time
    struct Short { double due; juce::uint8 b[3]; int n; };
    juce::AbstractFifo pageFifo { 4096 };
    std::vector<Short> pageData = std::vector<Short>(4096);
    std::vector<TD3Port::Msg> pageHold;   // message thread: not due yet

    // 12 / 16 by the plugin itself (message thread)
    struct LenJob { int len = 0; bool trip = false; int g = -1, p = -1; double deadline = 0; bool waiting = false; } job;
    void startNativeLength(int len, bool trip);
    void finishNativeLength(TD3Port::Bytes d);

    std::deque<TD3Port::Msg> pending;
    struct Stamp { std::atomic<double> ms { 0 }, ppq { 0 }, bpm { 120 }; std::atomic<bool> playing { false }; };
    std::array<Stamp, 256> stamps;      // audio thread writes, message thread reads
    std::atomic<int> stampIdx { 0 };
    juce::String offsetText;
    int offsetLast = -999, offsetSame = 0;
    double sr = 44100.0;
    std::atomic<int> lenRequest { 0 };     // audio -> message thread: 12 or 16 (0 = none)
    std::atomic<bool> learned { false };
    int lastLenState = -1;                 // audio thread: 1 = >= 64, 0 = < 64
    int waitingLen = 0;                    // message thread: 12 / 16 not done yet
    bool waitingTrip = false;
    bool wasPlaying = false;               // audio thread
    std::array<std::bitset<128>, 16> held; // audio thread: notes on at the TD-3
    JUCE_DECLARE_WEAK_REFERENCEABLE(TD3Processor)
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(TD3Processor)
};
