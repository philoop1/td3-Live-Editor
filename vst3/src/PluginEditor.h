#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_extra/juce_gui_extra.h>
#include "TD3Port.h"

class TD3Processor;

// The web app (web/index.html?vst) in WebView2 plus a native status line at the bottom (it
// works even when the page does not load, e.g. without the WebView2 runtime).
// Bridge: ui/vstmidi.js (injected) <-> events 'midi' / 'ready' in, 'rx' / 'port' / 'setlen' out.
class TD3Editor : public juce::AudioProcessorEditor, private juce::Timer
{
public:
    explicit TD3Editor(TD3Processor&);
    ~TD3Editor() override;

    void paint(juce::Graphics&) override;
    void resized() override;

    void toPage(const std::vector<TD3Port::Msg>& batch);   // from the TD-3
    bool canReceive() const { return web != nullptr && bridgeReady && isShowing(); }
    void setLength(int len, bool trip);   // 'setlen' -> window.td3SetLength in the page
    void showPortStatus();

private:
    bool sizingByUs = false;          // setSize from our own default, not a drag by the user
    bool constructed = false;         // later resizes come from the user (or Live) dragging
    bool sizeDirty = false;
    bool reapplySize = false;
    int sentStepOnOne = -2;
    juce::uint32 sizeChangedAt = 0;         // the host changed our size while opening: ask once more
    int wantedW = 0, wantedH = 0, hostResizes = 0;
    juce::uint32 openedAt = 0;           // the user's size, to be written to window.txt
    struct Browser : juce::WebBrowserComponent
    {
        Browser(const Options& o, TD3Editor& e) : WebBrowserComponent(o), owner(e) {}
        void pageFinishedLoading(const juce::String& url) override;
        TD3Editor& owner;
    };

    void timerCallback() override;   // hands over what was kept while the page could not take it
    juce::WebBrowserComponent::Options browserOptions();
    void createBrowser();                 // the page, with the project's own WebView2 data
    std::unique_ptr<juce::TooltipWindow> tips;   // the bar's explanations, while help (? in the page) is on
    juce::ComboBox projectBox;            // Project: <name> / New project ...
    void refreshProjectBox();
    void switchProject(const juce::String& name);
    void newProject();
    void fromPage(const juce::var& msg);   // 'midi' {d, delay}
    void pageReady(const juce::var& info);

    TD3Processor& proc;
    std::unique_ptr<Browser> web;
    juce::Label status;
    juce::String sentCfg;
    juce::String pageStatus;
    void backupAsk();                     // Backup all: which project (dialog)
    void backupDone(const juce::var& v);  // ... saved: switch to that project
    juce::var seedDumps;                  // slot copies for the next page (after Backup all)              // the page's last status (shown in the bar)                 // the last 'cfg' sent to the page
    void sendConfig(bool force = false);  // TD-3 port, timing, length CC -> Config in the page
    void applyConfig(const juce::var& v); // a change from Config
    void sendTiming();
    juce::TextButton folderBtn;
    juce::File filesFolder() const;       // this project's folder (Documents\TD-3 Live Pattern\<project>)
    void saveFile(const juce::var& v);
    double sentBpm = 0.0;
    bool bridgeReady = false;   // vstmidi.js has bound its listeners: events may be emitted
    int nIn = 0, nOut = 0;

    JUCE_DECLARE_WEAK_REFERENCEABLE(TD3Editor)
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(TD3Editor)
};
