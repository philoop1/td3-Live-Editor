#include "PluginProcessor.h"
#include "PluginEditor.h"
#include "Log.h"

TD3Processor::TD3Processor()
    : AudioProcessor(BusesProperties().withOutput("Output", juce::AudioChannelSet::stereo(), true))
{
    td3::log(juce::String("instance created (") + juce::PluginHostType().getHostDescription() + ")");
    port.onReceive = [this](std::vector<TD3Port::Msg>& batch) {
        for (auto& m : batch) pending.push_back(std::move(m));
        deliver();
    };
    port.onStatus = [this] {
        if (auto* ed = dynamic_cast<TD3Editor*>(getActiveEditor())) ed->showPortStatus();
    };
    startTimer(20);
}

void TD3Processor::prepareToPlay(double sampleRate, int) { sr = sampleRate > 0 ? sampleRate : 44100.0; }

void TD3Processor::releaseResources() { allNotesOff(juce::Time::getMillisecondCounterHiRes()); }

// note-offs for every note this plugin turned on and did not turn off (transport stop, plugin off)
void TD3Processor::allNotesOff(double dueMs)
{
    for (int ch = 0; ch < 16; ++ch)
    {
        if (held[(size_t)ch].none()) continue;
        for (int n = 0; n < 128; ++n)
            if (held[(size_t)ch][(size_t)n])
            {
                const juce::uint8 off[3] = { (juce::uint8)(0x80 | ch), (juce::uint8)n, 0 };
                sender.pushFromAudio(dueMs, off, 3);
            }
        held[(size_t)ch].reset();
    }
}

void TD3Processor::timerCallback()
{
    if (learned.exchange(false))
    {
        td3::log("length CC learned: CC " + juce::String(lenCC.load()));
        if (onSettingsChanged) onSettingsChanged();
    }
    if (const int len = lenRequest.exchange(0))
    {
        waitingLen = len;
        td3::log("length CC " + juce::String(lenCC.load()) + " -> " + juce::String(len) + " steps"
                 + (tripFlag ? " + triplet flag" : ""));
    }
    if (waitingLen) applyLength();
}

void TD3Processor::applyLength()
{
    if (!waitingLen) return;
    auto* ed = dynamic_cast<TD3Editor*>(getActiveEditor());
    if (ed == nullptr || !ed->canReceive()) return;   // done when the page is there
    ed->setLength(waitingLen, tripFlag.load());
    waitingLen = 0;
}

TD3Processor::~TD3Processor()
{
    port.onReceive = nullptr;
    port.onStatus = nullptr;
    td3::log("instance deleted");
}

void TD3Processor::deliver()
{
    if (pending.empty()) return;
    auto* ed = dynamic_cast<TD3Editor*>(getActiveEditor());
    // what is older than 10 s is no use to the page any more (its capture needs the last loops)
    const double oldest = juce::Time::getMillisecondCounterHiRes() - 10000.0;
    while (!pending.empty() && (pending.front().t < oldest || pending.size() > 20000)) pending.pop_front();
    if (ed == nullptr || !ed->canReceive() || pending.empty()) return;   // window closed / hidden / page not ready: keep
    std::vector<TD3Port::Msg> batch(std::make_move_iterator(pending.begin()), std::make_move_iterator(pending.end()));
    pending.clear();
    ed->toPage(batch);
}

bool TD3Processor::isBusesLayoutSupported(const BusesLayout& layouts) const
{
    const auto out = layouts.getMainOutputChannelSet();
    return out == juce::AudioChannelSet::stereo() || out == juce::AudioChannelSet::mono();
}

// Live's notes / CCs on this track -> the TD-3, each at its time in the block (the sender thread
// sends it then; Live's audio latency stays, it can be evened out with the track delay).
void TD3Processor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    buffer.clear();   // no sound: the TD-3 makes it
    const double blockStart = juce::Time::getMillisecondCounterHiRes();
    const double msPerSample = 1000.0 / sr;

    for (const auto meta : midi)
    {
        const auto* d = meta.data;
        const int n = meta.numBytes;
        if (n < 1 || n > 3 || d[0] < 0x80 || d[0] >= 0xF0) continue;   // no SysEx / system messages from the track
        const int hi = d[0] & 0xF0, ch = d[0] & 0x0F;
        const double due = blockStart + meta.samplePosition * msPerSample;

        if (hi == 0xB0 && n == 3)
        {
            if (learning.exchange(false)) { lenCC = d[1]; learned = true; }
            if (d[1] == lenCC.load())
            {
                // the length CC: not to the TD-3; only a change counts (>= 64 -> 12 steps, < 64 -> 16)
                const int st = d[2] >= 64 ? 1 : 0;
                if (st != lastLenState) { lastLenState = st; lenRequest = st ? 12 : 16; }
                continue;
            }
            if (d[1] == 123) held[(size_t)ch].reset();   // all notes off from Live
        }
        if (hi == 0x90 && n == 3 && d[2] > 0) held[(size_t)ch].set(d[1]);
        else if ((hi == 0x80 || hi == 0x90) && n == 3) held[(size_t)ch].reset(d[1]);
        sender.pushFromAudio(due, d, n);
    }
    midi.clear();

    // transport stopped: no hanging notes on the TD-3
    bool playing = false;
    if (auto* ph = getPlayHead())
        if (const auto pos = ph->getPosition()) playing = pos->getIsPlaying();
    if (wasPlaying && !playing) allNotesOff(blockStart + buffer.getNumSamples() * msPerSample);
    wasPlaying = playing;
}

juce::AudioProcessorEditor* TD3Processor::createEditor() { return new TD3Editor(*this); }

void TD3Processor::getStateInformation(juce::MemoryBlock& dest)
{
    juce::XmlElement x("TD3LivePattern");
    x.setAttribute("version", 1);
    x.setAttribute("lenCC", lenCC.load());
    x.setAttribute("tripFlag", tripFlag.load());
    x.setAttribute("clockToPage", clockToPage.load());
    x.setAttribute("clockToTd3", clockToTd3.load());
    x.setAttribute("editorW", editorW.load());
    x.setAttribute("editorH", editorH.load());
    x.setAttribute("port", port.getPreferred());        // "" = Auto (first free TD-3)
    x.setAttribute("activePort", port.getPortName());   // only for information / tests
    copyXmlToBinary(x, dest);
}

void TD3Processor::setStateInformation(const void* data, int size)
{
    const auto x = getXmlFromBinary(data, size);
    if (x == nullptr || !x->hasTagName("TD3LivePattern")) return;
    lenCC = juce::jlimit(0, 127, x->getIntAttribute("lenCC", 85));
    tripFlag = x->getBoolAttribute("tripFlag", false);
    clockToPage = x->getBoolAttribute("clockToPage", false);
    clockToTd3 = x->getBoolAttribute("clockToTd3", false);
    editorW = juce::jlimit(600, 3000, x->getIntAttribute("editorW", 1100));
    editorH = juce::jlimit(400, 2000, x->getIntAttribute("editorH", 720));
    port.setPreferred(x->getStringAttribute("port"));
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new TD3Processor(); }
