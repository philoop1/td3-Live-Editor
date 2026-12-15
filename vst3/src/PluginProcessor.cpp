#include "PluginProcessor.h"
#include "PluginEditor.h"
#include "Log.h"

TD3Processor::TD3Processor()
    : AudioProcessor(BusesProperties().withOutput("Output", juce::AudioChannelSet::stereo(), true))
{
    td3::log(juce::String("instance created (") + juce::PluginHostType().getHostDescription() + ")");
    port.onReceive = [this](std::vector<TD3Port::Bytes>& batch) {
        if (auto* ed = dynamic_cast<TD3Editor*>(getActiveEditor())) ed->toPage(batch);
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
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new TD3Processor(); }
