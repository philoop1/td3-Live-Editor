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
        .withEventListener("save", [safe](juce::var v) { if (safe) safe->saveFile(v); })
        .withEventListener("pos", [safe](juce::var v) {
            if (!safe) return;
            safe->proc.tdPosition((double)v["t"], (int)v["pos"], (int)v["len"], (bool)v["known"]);
            safe->showPortStatus();
        })
        .withEventListener("slot", [safe](juce::var v) { if (safe) safe->proc.setSlot((int)v["g"], (int)v["p"]); })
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

    // length 12 / 16 by a CC on this track (Groove Master: CC 85, 127 = 12 steps, 0 = 16)
    ccLabel.setText("12/16 per CC", juce::dontSendNotification);
    ccLabel.setColour(juce::Label::textColourId, juce::Colour(0xffaab4c0));
    ccLabel.setFont(juce::FontOptions(13.0f));
    addAndMakeVisible(ccLabel);
    ccNum.setEditable(true);
    ccNum.setJustificationType(juce::Justification::centred);
    ccNum.setColour(juce::Label::outlineColourId, juce::Colour(0xff3a4350));
    ccNum.setTooltip("CC-Nummer (0-127), die den laufenden Slot umschaltet: Wert >= 64 -> 12 Schritte, < 64 -> 16");
    ccNum.onTextChange = [this] {
        proc.lenCC = juce::jlimit(0, 127, ccNum.getText().getIntValue());
        refreshSettings();
    };
    addAndMakeVisible(ccNum);
    learnBtn.setButtonText("Learn");
    learnBtn.setClickingTogglesState(false);
    learnBtn.setTooltip("die naechste CC auf dieser Spur wird die Laengen-CC");
    learnBtn.onClick = [this] { proc.learning = !proc.learning.load(); refreshSettings(); };
    addAndMakeVisible(learnBtn);
    tripBtn.setButtonText("+ Triolen-Flag");
    tripBtn.setTooltip("setzt / loescht beim Umschalten auch das Triolen-Flag (fuer einen TD-3 an MIDI-Clock)");
    tripBtn.setColour(juce::ToggleButton::textColourId, juce::Colour(0xffaab4c0));
    tripBtn.onClick = [this] { proc.tripFlag = tripBtn.getToggleState(); };
    addAndMakeVisible(tripBtn);
    // timing: Trigger (the TD-3's notes) or Live's clock (TD-3 on MIDI sync)
    timingBox.addItem("Takt: Trigger", 1);
    timingBox.addItem("Takt: Clock aus Ableton", 2);
    timingBox.setTooltip("Trigger: der TD-3 laeuft ueber seine Trigger, die App folgt seinen Noten.\n"
                         "Clock aus Ableton: Lives Transport als MIDI-Clock an den TD-3 (auf MIDI-Sync stellen) und an die App.");
    timingBox.onChange = [this] {
        proc.setTimingAbleton(timingBox.getSelectedId() == 2);
        td3::log(juce::String("timing: ") + (proc.isTimingAbleton() ? "clock from Ableton" : "trigger"));
        sendTiming();
    };
    addAndMakeVisible(timingBox);
    folderBtn.setButtonText("Ordner");
    folderBtn.setTooltip("Dokumente\\TD-3 Live Pattern oeffnen (gespeicherte Patterns, Backups)");
    folderBtn.onClick = [] { filesFolder().startAsProcess(); };
    addAndMakeVisible(folderBtn);
    proc.onSettingsChanged = [this] { refreshSettings(); };
    refreshSettings();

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
    // unless the user dragged a size: as big as fits well (95 % of the screen's free area,
    // minus Live's title bar; 2400 x 1500 at most)
    int w = proc.editorW.load(), h = proc.editorH.load();
    if (!proc.editorUserSized || w <= 0 || h <= 0)
    {
        auto area = juce::Rectangle<int>(1600, 1000);
        if (auto* d = juce::Desktop::getInstance().getDisplays().getPrimaryDisplay())
            area = d->userBounds.toNearestInt();
        w = juce::jlimit(600, 2400, (int)(area.getWidth() * 0.95));
        h = juce::jlimit(400, 1500, (int)(area.getHeight() * 0.95) - 40);
    }
    sizingByUs = true;
    setSize(w, h);
    sizingByUs = false;
    startTimer(200);
}

TD3Editor::~TD3Editor() { proc.onSettingsChanged = nullptr; proc.learning = false; }

void TD3Editor::refreshSettings()
{
    ccNum.setText(juce::String(proc.lenCC.load()), juce::dontSendNotification);
    tripBtn.setToggleState(proc.tripFlag.load(), juce::dontSendNotification);
    timingBox.setSelectedId(proc.isTimingAbleton() ? 2 : 1, juce::dontSendNotification);
    const bool l = proc.learning.load();
    learnBtn.setButtonText(l ? "CC bewegen ..." : "Learn");
    learnBtn.setColour(juce::TextButton::buttonColourId, l ? juce::Colour(0xff7a5a1a) : juce::Colour(0xff2a313b));
}

void TD3Editor::setLength(int len, bool trip)
{
    if (!canReceive()) return;
    auto* o = new juce::DynamicObject();
    o->setProperty("len", len);
    o->setProperty("trip", trip ? 1 : 0);
    web->emitEventIfBrowserIsVisible("setlen", juce::var(o));
}

void TD3Editor::paint(juce::Graphics& g) { g.fillAll(bg); }

void TD3Editor::resized()
{
    auto r = getLocalBounds();
    auto bar = r.removeFromBottom(24);
    portBox.setBounds(bar.removeFromLeft(200).reduced(2, 1));
    ccLabel.setBounds(bar.removeFromLeft(84));
    ccNum.setBounds(bar.removeFromLeft(40).reduced(2, 2));
    learnBtn.setBounds(bar.removeFromLeft(92).reduced(2, 1));
    tripBtn.setBounds(bar.removeFromLeft(120));
    timingBox.setBounds(bar.removeFromLeft(190).reduced(2, 1));
    folderBtn.setBounds(bar.removeFromRight(80).reduced(2, 1));
    status.setBounds(bar.reduced(6, 0));
    if (web) web->setBounds(r);
    proc.editorW = getWidth();
    proc.editorH = getHeight();
    if (!sizingByUs && isShowing()) proc.editorUserSized = true;   // dragged by the user: keep it
}

void TD3Editor::showPortStatus()
{
    const bool on = proc.port.getState() == TD3Port::State::connected;
    refreshPortBox();
    juce::String text = web ? proc.port.getStatusText()
                            : "WebView2 nicht verfuegbar - Microsoft Edge WebView2 Runtime installieren. " + proc.port.getStatusText();
    // connected: the page shows it in its MIDI pill, here only the counters
    const auto off = proc.getOffsetText();
    status.setText(on ? "gesendet " + juce::String(nOut) + " · empfangen " + juce::String(nIn) + (off.isEmpty() ? juce::String() : "   ·   " + off) : text,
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
    sendTiming();
    proc.deliver();
}

// Files the app saves (pattern .json, backups .syx, diagnosis): instead of the browser's download
// to Documents\TD-3 Live Pattern (backups in Backups\), never over an existing file.
// Documents\TD-3 Live Pattern, created with its subfolders:
//   Alle 64   all 64 patterns (.syx / SynthTribe .sqs)
//   Gruppen   one group I-IV (16 patterns)
//   Patterns  single patterns (.syx / .json)
//   Import    for files from other devices or people (nothing is written there)
//   Backups   what a write overwrote (backup switch, song slot)
// Anything else (diagnosis) goes to the top folder.
juce::File TD3Editor::filesFolder()
{
    const auto dir = juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("TD-3 Live Pattern");
    for (auto* sub : { "Alle 64", "Gruppen", "Patterns", "Import", "Backups" })
        dir.getChildFile(sub).createDirectory();
    return dir;
}

// which subfolder a file from the web app goes to, by the name the app gives it
juce::String TD3Editor::subfolderFor(const juce::String& name)
{
    const auto n = name.toLowerCase();
    if (n.startsWith("td3-backup") || n.startsWith("td3-song-slot") || n.startsWith("backup")) return "Backups";
    if (n.startsWith("td3-all-patterns") || n.contains("alle 64")) return "Alle 64";
    if (n.startsWith("td3-group") || n.contains("gruppe")) return "Gruppen";
    if (n.startsWith("td3-pattern") || n.contains("pattern")) return "Patterns";
    return {};
}

void TD3Editor::saveFile(const juce::var& v)
{
    const auto name = juce::File::createLegalFileName(v["name"].toString().trim());
    juce::MemoryBlock data;
    if (name.isEmpty() || !data.fromBase64Encoding(v["b64"].toString())) return;
    auto dir = filesFolder();
    if (const auto sub = subfolderFor(name); sub.isNotEmpty()) dir = dir.getChildFile(sub);
    auto f = dir.getChildFile(name);
    if (f.exists()) f = f.getNonexistentSibling(true);
    const bool ok = f.replaceWithData(data.getData(), data.getSize());
    td3::log((ok ? "saved " : "could not save ") + f.getFullPathName() + " (" + juce::String((int)data.getSize()) + " bytes)");
    if (!canReceive()) return;
    auto* o = new juce::DynamicObject();
    o->setProperty("ok", ok);
    o->setProperty("path", f.getFullPathName());
    web->emitEventIfBrowserIsVisible("saved", juce::var(o));
}

// 'timing' {mode: 'notes'|'clock', bpm}: the app's Timing (song) follows the plugin's menu; in
// Trigger mode Live's tempo is the start tempo
void TD3Editor::sendTiming()
{
    if (!canReceive()) return;
    auto* o = new juce::DynamicObject();
    o->setProperty("mode", proc.isTimingAbleton() ? "clock" : "notes");
    const double bpm = proc.liveBpm.load();
    if (bpm > 1.0) o->setProperty("bpm", juce::roundToInt(bpm));
    sentBpm = bpm;
    web->emitEventIfBrowserIsVisible("timing", juce::var(o));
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
    if (canReceive()) { proc.deliver(); proc.applyLength(); }
    if (proc.learning.load() != (learnBtn.getButtonText() != "Learn")) refreshSettings();
    if (canReceive() && std::abs(proc.liveBpm.load() - sentBpm) >= 0.5) sendTiming();   // Live's tempo changed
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
    // the write log: every pattern dump the app sends, with slot and length
    if (bytes.size() == 123 && bytes[0] == 0xF0 && bytes[7] == 0x78)
        td3::log(juce::String::formatted("write %02X %02X from the app: length %d, triplet flag %d",
                                         bytes[8], bytes[9], ((bytes[110] & 15) << 4) | (bytes[111] & 15), ((bytes[108] & 15) << 4) | (bytes[109] & 15)));
    // at its time (send(data, timestamp) in the page), through the sender thread like Live's notes
    const double delay = juce::jlimit(0.0, 10000.0, (double)msg["delay"]);
    const bool clock = bytes[0] == 0xF8;
    proc.sender.push(juce::Time::getMillisecondCounterHiRes() + delay, std::move(bytes));
    if (!clock) showPortStatus();
}
