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

void TD3Processor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    buffer.clear();   // no sound: the TD-3 makes it
    midi.clear();     // M3: notes / CCs go to the TD-3 port instead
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
