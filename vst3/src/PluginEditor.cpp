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

// "/" or "/index.html?vst" -> the embedded file of that name ("/" = placeholder.html in M0)
std::optional<juce::WebBrowserComponent::Resource> resource(const juce::String& url)
{
    auto path = url.upToFirstOccurrenceOf("?", false, false).upToFirstOccurrenceOf("#", false, false);
    path = path.fromLastOccurrenceOf("/", false, false);
    if (path.isEmpty()) path = "placeholder.html";

    for (int i = 0; i < TD3UI::namedResourceListSize; ++i)
    {
        if (path != TD3UI::originalFilenames[i]) continue;
        int size = 0;
        const char* data = TD3UI::getNamedResource(TD3UI::namedResourceList[i], size);
        if (data == nullptr) break;
        juce::WebBrowserComponent::Resource r;
        r.data.resize((size_t)size);
        std::memcpy(r.data.data(), data, (size_t)size);
        r.mimeType = mimeFor(path);
        return r;
    }
    if (path != "favicon.ico") td3::log("page asked for unknown resource " + url);
    return std::nullopt;
}

juce::WebBrowserComponent::Options browserOptions()
{
    using O = juce::WebBrowserComponent::Options;
    // own data folder: WebView2 would else try to write next to the host's exe (Program Files)
    const auto userData = td3::dataFolder().getChildFile("WebView2");
    userData.createDirectory();
    return O{}
        .withBackend(O::Backend::webview2)
        .withWinWebView2Options(O::WinWebView2{}
                                    .withUserDataFolder(userData)
                                    .withStatusBarDisabled()
                                    .withBackgroundColour(bg))
        .withNativeIntegrationEnabled()
        .withKeepPageLoadedWhenBrowserIsHidden()
        .withEventListener("ready", [](juce::var) { td3::log("page: bridge ready"); })
        .withResourceProvider(resource);
}
}

void TD3Editor::Browser::pageFinishedLoading(const juce::String& url)
{
    td3::log("page loaded: " + url);
    owner.status.setText("Seite geladen. MIDI-Port: kommt in M1", juce::dontSendNotification);
}

TD3Editor::TD3Editor(TD3Processor& p) : AudioProcessorEditor(&p), proc(p)
{
    status.setColour(juce::Label::textColourId, juce::Colour(0xffaab4c0));
    status.setFont(juce::FontOptions(13.0f));
    addAndMakeVisible(status);

    if (juce::WebBrowserComponent::areOptionsSupported(browserOptions()))
    {
        web = std::make_unique<Browser>(browserOptions(), *this);
        addAndMakeVisible(*web);
        web->goToURL(juce::WebBrowserComponent::getResourceProviderRoot());
        status.setText("Seite lädt ...", juce::dontSendNotification);
    }
    else
    {
        td3::log("WebView2 not available");
        status.setText("WebView2 nicht verfügbar - Microsoft Edge WebView2 Runtime installieren", juce::dontSendNotification);
    }

    setResizable(true, true);
    setResizeLimits(600, 400, 3000, 2000);
    setSize(proc.editorW.load(), proc.editorH.load());
}

TD3Editor::~TD3Editor() = default;

void TD3Editor::paint(juce::Graphics& g) { g.fillAll(bg); }

void TD3Editor::resized()
{
    auto r = getLocalBounds();
    status.setBounds(r.removeFromBottom(22).reduced(6, 0));
    if (web) web->setBounds(r);
    proc.editorW = getWidth();
    proc.editorH = getHeight();
}
