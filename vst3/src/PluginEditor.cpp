#include "PluginEditor.h"
#include "PluginProcessor.h"
#include "Log.h"
#include "BinaryData.h"

namespace
{
const juce::Colour bg { 0xff111418 };

const char* mimeFor(const juce::String& name)
{
    if (name.endsWithIgnoreCase(".html")) return "text/html";
    if (name.endsWithIgnoreCase(".js")) return "text/javascript";
    if (name.endsWithIgnoreCase(".css")) return "text/css";
    if (name.endsWithIgnoreCase(".json")) return "application/json";
    if (name.endsWithIgnoreCase(".svg")) return "image/svg+xml";
    if (name.endsWithIgnoreCase(".png")) return "image/png";
    return "application/octet-stream";
}

juce::String embeddedText(const char* filename)
{
    for (int i = 0; i < TD3UI::namedResourceListSize; ++i)
        if (juce::String(TD3UI::originalFilenames[i]) == filename)
        {
            int size = 0;
            const char* data = TD3UI::getNamedResource(TD3UI::namedResourceList[i], size);
            return juce::String::fromUTF8(data, size);
        }
    return {};
}

// "/" or "/index.html?vst" -> the file of that name: from TD3VST_WEB_DIR when set (development:
// reload without rebuilding), else the copy of web/ embedded at build time.
std::optional<juce::WebBrowserComponent::Resource> resource(const juce::String& url)
{
    auto path = url.upToFirstOccurrenceOf("?", false, false).upToFirstOccurrenceOf("#", false, false);
    path = path.fromLastOccurrenceOf("/", false, false);
    if (path.isEmpty()) path = "index.html";

    juce::WebBrowserComponent::Resource r;
    r.mimeType = mimeFor(path);

    const auto devDir = juce::SystemStats::getEnvironmentVariable("TD3VST_WEB_DIR", {});
    if (devDir.isNotEmpty())
    {
        const auto f = juce::File(devDir).getChildFile(path);
        juce::MemoryBlock mb;
        if (f.existsAsFile() && f.loadFileAsData(mb))
        {
            r.data.resize(mb.getSize());
            std::memcpy(r.data.data(), mb.getData(), mb.getSize());
            return r;
        }
    }

    for (int i = 0; i < TD3UI::namedResourceListSize; ++i)
    {
        if (path != TD3UI::originalFilenames[i]) continue;
        int size = 0;
        const char* data = TD3UI::getNamedResource(TD3UI::namedResourceList[i], size);
        if (data == nullptr) break;
        r.data.resize((size_t)size);
        std::memcpy(r.data.data(), data, (size_t)size);
        return r;
    }
    if (path != "favicon.ico") td3::log("page asked for unknown resource " + url);
    return std::nullopt;
}
}

juce::WebBrowserComponent::Options TD3Editor::browserOptions()
{
    using O = juce::WebBrowserComponent::Options;
    // own data folder: WebView2 would else try to write next to the host's exe (Program Files)
    const auto userData = td3::dataFolder().getChildFile("WebView2");
    userData.createDirectory();
    juce::Component::SafePointer<TD3Editor> safe(this);
    return O{}
        .withBackend(O::Backend::webview2)
        .withWinWebView2Options(O::WinWebView2{}
                                    .withUserDataFolder(userData)
                                    .withStatusBarDisabled()
                                    .withBackgroundColour(bg))
        .withNativeIntegrationEnabled()
        .withKeepPageLoadedWhenBrowserIsHidden()
        .withUserScript(embeddedText("vstmidi.js"))
        .withEventListener("ready", [safe](juce::var v) { if (safe) safe->pageReady(v); })
        .withEventListener("midi", [safe](juce::var v) { if (safe) safe->fromPage(v); })
        .withResourceProvider(resource);
}

void TD3Editor::Browser::pageFinishedLoading(const juce::String& url)
{
    td3::log("page loaded: " + url);
}

TD3Editor::TD3Editor(TD3Processor& p) : AudioProcessorEditor(&p), proc(p)
{
    status.setColour(juce::Label::textColourId, juce::Colour(0xffaab4c0));
    status.setFont(juce::FontOptions(13.0f));
    addAndMakeVisible(status);
    portBox.setTooltip("TD-3 dieser Instanz (fuer zwei TD-3: zwei Instanzen auf zwei Spuren)");
    portBox.onChange = [this] {
        const int id = portBox.getSelectedId();
        if (id <= 0) return;
        proc.port.setPreferred(id == 1 ? juce::String() : portBox.getItemText(portBox.getSelectedItemIndex()));
    };
    addAndMakeVisible(portBox);
    refreshPortBox();

    const auto opts = browserOptions();
    if (juce::WebBrowserComponent::areOptionsSupported(opts))
    {
        web = std::make_unique<Browser>(opts, *this);
        addAndMakeVisible(*web);
        web->goToURL(juce::WebBrowserComponent::getResourceProviderRoot() + "index.html?vst");
    }
    else
    {
        td3::log("WebView2 not available");
    }
    showPortStatus();

    setResizable(true, true);
    setResizeLimits(600, 400, 3000, 2000);
    setSize(proc.editorW.load(), proc.editorH.load());
    startTimer(200);
}

TD3Editor::~TD3Editor() = default;

void TD3Editor::paint(juce::Graphics& g) { g.fillAll(bg); }

void TD3Editor::resized()
{
    auto r = getLocalBounds();
    auto bar = r.removeFromBottom(24);
    portBox.setBounds(bar.removeFromLeft(200).reduced(2, 1));
    status.setBounds(bar.reduced(6, 0));
    if (web) web->setBounds(r);
    proc.editorW = getWidth();
    proc.editorH = getHeight();
}

void TD3Editor::showPortStatus()
{
    const bool on = proc.port.getState() == TD3Port::State::connected;
    refreshPortBox();
    juce::String text = web ? proc.port.getStatusText()
                            : "WebView2 nicht verfuegbar - Microsoft Edge WebView2 Runtime installieren. " + proc.port.getStatusText();
    status.setText(text + (on ? "   ·   gesendet " + juce::String(nOut) + " · empfangen " + juce::String(nIn) : juce::String()),
                   juce::dontSendNotification);
    status.setColour(juce::Label::textColourId, on ? juce::Colour(0xff8fd19e) : juce::Colour(0xffe0a060));
    if (web && bridgeReady)
    {
        auto* o = new juce::DynamicObject();
        o->setProperty("state", on ? "connected" : "disconnected");
        o->setProperty("text", proc.port.getStatusText());
        web->emitEventIfBrowserIsVisible("port", juce::var(o));
    }
}

void TD3Editor::pageReady(const juce::var& info)
{
    bridgeReady = true;
    td3::log("page: bridge ready, Web MIDI stand-in used " + info["calls"].toString() + "x, app "
             + (static_cast<bool>(info["app"]) ? "loaded" : "missing"));
    showPortStatus();
    proc.deliver();
}

// 'rx' {now, m: [[t, b0, b1, ...], ...]}: t = the driver's arrival time, now = when sent, both
// in ms on the plugin's clock; the page turns t into its own performance.now() time.
void TD3Editor::toPage(const std::vector<TD3Port::Msg>& batch)
{
    if (!canReceive()) return;
    juce::Array<juce::var> msgs;
    for (auto& m : batch)
    {
        juce::Array<juce::var> a;
        a.add(m.t);
        for (auto b : m.b) a.add((int)b);
        msgs.add(a);
        if (m.b.empty() || m.b[0] != 0xF8) ++nIn;   // clock is not counted
    }
    auto* o = new juce::DynamicObject();
    o->setProperty("now", juce::Time::getMillisecondCounterHiRes());
    o->setProperty("m", msgs);
    web->emitEventIfBrowserIsVisible("rx", juce::var(o));
    showPortStatus();
}

void TD3Editor::timerCallback()
{
    if (canReceive()) proc.deliver();
    refreshPortBox();
}

// "Auto (erster freier TD-3)" + every TD-3 port seen; a chosen port that is not there stays listed
void TD3Editor::refreshPortBox()
{
    auto ports = proc.port.getCandidates();
    const auto pref = proc.port.getPreferred();
    if (pref.isNotEmpty() && !ports.contains(pref)) ports.add(pref);
    if (ports == shownPorts && pref == shownPreferred) return;
    shownPorts = ports;
    shownPreferred = pref;
    portBox.clear(juce::dontSendNotification);
    portBox.addItem("Auto (erster freier TD-3)", 1);
    for (int i = 0; i < ports.size(); ++i) portBox.addItem(ports[i], i + 2);
    portBox.setSelectedId(pref.isEmpty() ? 1 : ports.indexOf(pref) + 2, juce::dontSendNotification);
}

void TD3Editor::fromPage(const juce::var& msg)
{
    const auto* arr = msg["d"].getArray();
    if (arr == nullptr || arr->isEmpty()) return;
    std::vector<juce::uint8> bytes;
    for (auto& v : *arr) bytes.push_back((juce::uint8)juce::jlimit(0, 255, (int)v));
    if (bytes[0] < 0x80) return;
    ++nOut;
    const int delay = (int)msg["delay"];
    if (delay <= 1)
        proc.port.send(bytes.data(), (int)bytes.size());
    else
    {
        // M1: message-thread timer (~10 ms jitter); M2 moves this to a sender thread with a time queue
        juce::WeakReference<TD3Port> port(&proc.port);
        juce::Timer::callAfterDelay(delay, [port, bytes] { if (auto* p = port.get()) p->send(bytes.data(), (int)bytes.size()); });
    }
    if (bytes[0] != 0xF8) showPortStatus();
}
