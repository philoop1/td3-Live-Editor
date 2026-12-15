#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_extra/juce_gui_extra.h>

class TD3Processor;

// The web page in WebView2 plus a native status line at the bottom (it works even when the
// page does not load, e.g. without the WebView2 runtime).
class TD3Editor : public juce::AudioProcessorEditor
{
public:
    explicit TD3Editor(TD3Processor&);
    ~TD3Editor() override;

    void paint(juce::Graphics&) override;
    void resized() override;

private:
    struct Browser : juce::WebBrowserComponent
    {
        Browser(const Options& o, TD3Editor& e) : WebBrowserComponent(o), owner(e) {}
        void pageFinishedLoading(const juce::String& url) override;
        TD3Editor& owner;
    };

    TD3Processor& proc;
    std::unique_ptr<Browser> web;
    juce::Label status;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(TD3Editor)
};
