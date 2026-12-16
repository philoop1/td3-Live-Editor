#include "PluginEditor.h"
#include "PluginProcessor.h"
#include "Log.h"
#include "BinaryData.h"
#include "Projects.h"

namespace
{
const juce::Colour bg { 0xff111418 };
constexpr int newProjectId = 10000;

// the size the window had last (any instance, any Live set): the start size of a window whose
// Live set has none of its own. %APPDATA%\TD3LivePattern\window.txt ("w h"); tests: TD3VST_WINDOW_FILE
// the app's switches Auto, Auto-write and Backup: one choice for all instances and projects
// (%APPDATA%\TD3LivePattern\prefs.json), given to every page when it is ready
juce::File prefsFile() { return td3::dataFolder().getChildFile("prefs.json"); }

juce::File lastSizeFile()
{
    const auto test = juce::SystemStats::getEnvironmentVariable("TD3VST_WINDOW_FILE", {});
    return test.isNotEmpty() ? juce::File(test) : td3::dataFolder().getChildFile("window.txt");
}   // "New project ..." in the project menu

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
    const auto userData = td3proj::webData(proc.getProject());   // one per project
    userData.createDirectory();
    juce::Component::SafePointer<TD3Editor> safe(this);
    return O{}
#if JUCE_WINDOWS
        .withBackend(O::Backend::webview2)
#endif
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
        .withEventListener("help", [safe](juce::var v) {
            if (!safe) return;
            if ((bool)v["on"]) { if (!safe->tips) safe->tips = std::make_unique<juce::TooltipWindow>(safe.getComponent(), 250); }
            else safe->tips.reset();
        })
        .withEventListener("status", [safe](juce::var v) {   // the page's status (written, saved, read ...)
            if (!safe) return;
            safe->pageStatus = v["text"].toString().trim();
            safe->showPortStatus();
        })
        .withEventListener("backupAsk", [safe](juce::var) { if (safe) safe->backupAsk(); })
        .withEventListener("backupDone", [safe](juce::var v) { if (safe) safe->backupDone(v); })
        .withEventListener("prefs", [](juce::var v) {   // a switch changed in the page: keep it
            td3::dataFolder().createDirectory();
            prefsFile().replaceWithText(juce::JSON::toString(v, true));
        })
        .withEventListener("config", [safe](juce::var v) { if (safe) safe->applyConfig(v); })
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
    status.setTooltip("Messages sent to / received from the TD-3. While Live plays: where the TD-3's step 1 lies in Live's bar");
    // the TD-3 port, timing and length CC are set in the page (Config); see sendConfig / applyConfig
    folderBtn.setButtonText("Folder");
    folderBtn.setTooltip("Opens this project's folder (Documents\\TD-3 Live Pattern\\<project>)");
    folderBtn.onClick = [this] { filesFolder().startAsProcess(); };
    projectBox.setTooltip("The project of this instance: its folder in Documents\\TD-3 Live Pattern and its own app data "
                          "(slot copies, song). One project per machine / TD-3.");
    projectBox.onChange = [this] {
        const int id = projectBox.getSelectedId();
        if (id == newProjectId) { refreshProjectBox(); newProject(); return; }
        if (id > 0) switchProject(projectBox.getItemText(projectBox.getSelectedItemIndex()).fromFirstOccurrenceOf("Project: ", false, false));
    };
    addAndMakeVisible(projectBox);
    refreshProjectBox();
    addAndMakeVisible(folderBtn);
    proc.onSettingsChanged = [this] { sendConfig(); };

    createBrowser();
    showPortStatus();

    setResizable(true, true);
    setResizeLimits(600, 400, 3000, 2000);
    // unless the user dragged a size: as big as fits well (95 % of the screen's free area,
    // minus Live's title bar; 2400 x 1500 at most)
    // the size the user dragged last (window.txt) comes first, before a size in the Live set
    // (an older set may hold the minimum a closing window was given)
    const auto last = juce::StringArray::fromTokens(lastSizeFile().loadFileAsString(), " ", "");
    int w = last.size() == 2 ? last[0].getIntValue() : 0;
    int h = last.size() == 2 ? last[1].getIntValue() : 0;
    if (w <= 600 && h <= 400 && proc.editorUserSized) { w = proc.editorW.load(); h = proc.editorH.load(); }
    if (w <= 600 && h <= 400) w = h = 0;   // the minimum is never the user's size: take our default
    if (w < 600 || h < 400)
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
    wantedW = w; wantedH = h;
    constructed = true;
    openedAt = juce::Time::getMillisecondCounter();
    td3::log("window opens at " + juce::String(w) + " x " + juce::String(h));
    startTimer(200);
}

TD3Editor::~TD3Editor()
{
    // nothing about the size here: a host may change it while closing; only a size the user
    // dragged and held is kept (timerCallback)
    proc.onSettingsChanged = nullptr;
    proc.learning = false;
}

// plugin -> page 'cfg': the settings shown in Config (TD-3 port and the ports there are, timing,
// length CC, learning). Sent when something changed, or always with force.
void TD3Editor::sendConfig(bool force)
{
    if (!canReceive()) return;
    auto ports = proc.port.getCandidates();
    const auto pref = proc.port.getPreferred();
    if (pref.isNotEmpty() && !ports.contains(pref)) ports.add(pref);   // a chosen port that is not there stays listed
    juce::Array<juce::var> list;
    for (auto& n : ports) list.add(n);
    auto* o = new juce::DynamicObject();
    o->setProperty("ports", list);
    o->setProperty("port", pref);
    o->setProperty("active", proc.port.getPortName());
    o->setProperty("timing", TD3Processor::timingName(proc.getTiming()));
    o->setProperty("cc", proc.lenCC.load());
    o->setProperty("trip", proc.tripFlag.load());
    o->setProperty("learning", proc.learning.load());
    const juce::var v(o);
    const auto key = juce::JSON::toString(v, true);
    if (!force && key == sentCfg) return;
    sentCfg = key;
    web->emitEventIfBrowserIsVisible("cfg", v);
}

// page -> plugin 'config' {port?, timing?, cc?, trip?, learn?}: a setting changed in Config
void TD3Editor::applyConfig(const juce::var& v)
{
    if (v.hasProperty("port")) proc.port.setPreferred(v["port"].toString());
    if (v.hasProperty("timing"))
    {
        proc.setTiming(TD3Processor::timingFromName(v["timing"].toString()));
        td3::log("timing: " + TD3Processor::timingName(proc.getTiming()));
        sendTiming();
    }
    if (v.hasProperty("cc")) proc.lenCC = juce::jlimit(0, 127, (int)v["cc"]);
    if (v.hasProperty("trip")) proc.tripFlag = (bool)v["trip"];
    if (v.hasProperty("learn")) proc.learning = (bool)v["learn"];
    sendConfig(true);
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
    folderBtn.setBounds(bar.removeFromLeft(70).reduced(2, 1));
    projectBox.setBounds(bar.removeFromLeft(190).reduced(2, 1));
    status.setBounds(bar.reduced(6, 0));
    if (web) web->setBounds(r);
    if (sizingByUs || !constructed) { proc.editorW = getWidth(); proc.editorH = getHeight(); }   // our own size
    if (!sizingByUs && constructed)
    {
        // the first moment after opening: the host (Live, Windows scaling) may set a size of its
        // own. That is not the user's: it is logged, not kept, and our size is asked for again.
        if (juce::Time::getMillisecondCounter() - openedAt < 1500)
        {
            if (hostResizes++ < 4)
                td3::log("window: the host set " + juce::String(getWidth()) + " x " + juce::String(getHeight()) + " while opening");
            if (getWidth() != wantedW || getHeight() != wantedH) reapplySize = true;
        }
        else { sizeDirty = true; sizeChangedAt = juce::Time::getMillisecondCounter(); }   // kept once it holds (timerCallback)
    }
}

void TD3Editor::showPortStatus()
{
    const bool on = proc.port.getState() == TD3Port::State::connected;
    sendConfig();
    juce::String text = web ? proc.port.getStatusText()
                            : "WebView2 not available - install the Microsoft Edge WebView2 Runtime. " + proc.port.getStatusText();
    // connected: the page shows it in its MIDI pill, here only the counters
    const auto off = proc.getOffsetText();
    // "sent 12 · received 849 · IV / 4 / A written 21:31:30 · TD-3 step 1 = Live 1.1"
    const auto dot = juce::String(juce::CharPointer_UTF8("  \xc2\xb7  "));
    juce::String line = "sent " + juce::String(nOut) + dot + "received " + juce::String(nIn);
    if (pageStatus.isNotEmpty()) line += dot + pageStatus;
    if (off.isNotEmpty()) line += dot + off;
    status.setText(on ? line : text, juce::dontSendNotification);
    status.setColour(juce::Label::textColourId, on ? juce::Colour(0xff8fd19e) : juce::Colour(0xffe0a060));
    if (web && bridgeReady)
    {
        auto* o = new juce::DynamicObject();
        o->setProperty("state", on ? "connected" : "disconnected");
        o->setProperty("text", proc.port.getStatusText());
        web->emitEventIfBrowserIsVisible("port", juce::var(o));
        if (const int one = proc.getStepOnOne(); one != sentStepOnOne)   // the shift in 16ths: that number is marked
        {
            sentStepOnOne = one;
            auto* s = new juce::DynamicObject();
            s->setProperty("step", one);
            web->emitEventIfBrowserIsVisible("liveOne", juce::var(s));
        }
    }
}

void TD3Editor::pageReady(const juce::var& info)
{
    bridgeReady = true;
    td3::log("page: bridge ready, Web MIDI stand-in used " + info["calls"].toString() + "x, app "
             + (static_cast<bool>(info["app"]) ? "loaded" : "missing"));
    showPortStatus();
    sendConfig(true);
    if (const auto prefs = juce::JSON::parse(prefsFile()); prefs.isObject())
        web->emitEventIfBrowserIsVisible("prefs", prefs);
    sendTiming();
    if (seedDumps.isArray())   // after Backup all into another project: its slot copies
    {
        auto* o = new juce::DynamicObject();
        o->setProperty("dumps", seedDumps);
        web->emitEventIfBrowserIsVisible("seed", juce::var(o));
        seedDumps = juce::var();
    }
    proc.deliver();
}

// Files the app saves (patterns, songs, backups, ...): instead of the browser's download into the
// project's folder, sorted into its subfolders by name; never over an existing file.
juce::File TD3Editor::filesFolder() const { return td3proj::folder(proc.getProject()); }

void TD3Editor::createBrowser()
{
    bridgeReady = false;
    web.reset();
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
    resized();
}

void TD3Editor::refreshProjectBox()
{
    projectBox.clear(juce::dontSendNotification);
    const auto names = td3proj::list();
    auto cur = td3proj::legalName(proc.getProject());
    if (cur.isEmpty()) cur = td3proj::defaultName;
    int id = 1, sel = 0;
    for (const auto& n : names) { projectBox.addItem("Project: " + n, id); if (n == cur) sel = id; ++id; }
    if (sel == 0) { projectBox.addItem("Project: " + cur, id); sel = id; }
    projectBox.addSeparator();
    projectBox.addItem("New project ...", newProjectId);
    projectBox.setSelectedId(sel, juce::dontSendNotification);
}

void TD3Editor::switchProject(const juce::String& name)
{
    const auto n = td3proj::legalName(name);
    if (n.isEmpty() || n == td3proj::legalName(proc.getProject())) { refreshProjectBox(); return; }
    proc.setProject(n);
    filesFolder();   // create it with its subfolders
    td3::log("project: " + n);
    refreshProjectBox();
    createBrowser();   // the page again, with this project's data
}

void TD3Editor::newProject()
{
    auto* w = new juce::AlertWindow("New project", "Name of the project (for example the machine it is for):",
                                    juce::MessageBoxIconType::NoIcon, this);
    w->addTextEditor("name", "", "Name:");
    w->addButton("Create", 1, juce::KeyPress(juce::KeyPress::returnKey));
    w->addButton("Cancel", 0, juce::KeyPress(juce::KeyPress::escapeKey));
    juce::Component::SafePointer<TD3Editor> safe(this);
    w->enterModalState(true, juce::ModalCallbackFunction::create([safe, w](int r) {
        const auto name = w->getTextEditorContents("name");
        if (safe && r == 1 && td3proj::legalName(name).isNotEmpty()) safe->switchProject(name);
    }), true);
}

// Backup all (plugin): 'backupAsk' from the page -> this dialog (which project) -> 'backupGo'
// {project, stamp} -> the page reads all 64 and saves All 64 (.syx + .sqs), the 64 single
// patterns and the song into that project -> 'backupDone' {project, dumps}: a different project
// becomes this instance's project, and its new page gets the dumps as its slot copies.
void TD3Editor::backupAsk()
{
    auto names = td3proj::list();
    auto cur = td3proj::legalName(proc.getProject());
    if (cur.isEmpty()) cur = td3proj::defaultName;
    if (!names.contains(cur)) names.add(cur);
    auto* w = new juce::AlertWindow("Backup all to a project",
                                    "Reads all 64 patterns from the TD-3 and saves them (all in one file and one by one) "
                                    "and the song into the project's folder.",
                                    juce::MessageBoxIconType::NoIcon, this);
    w->addComboBox("project", names, "Project:");
    if (auto* c = w->getComboBoxComponent("project")) c->setSelectedItemIndex(names.indexOf(cur), juce::dontSendNotification);
    w->addTextEditor("new", "", "or a new project:");
    w->addButton("Backup", 1, juce::KeyPress(juce::KeyPress::returnKey));
    w->addButton("Cancel", 0, juce::KeyPress(juce::KeyPress::escapeKey));
    juce::Component::SafePointer<TD3Editor> safe(this);
    w->enterModalState(true, juce::ModalCallbackFunction::create([safe, w](int r) {
        if (!safe || r != 1 || !safe->canReceive()) return;
        auto name = td3proj::legalName(w->getTextEditorContents("new"));
        if (name.isEmpty())
            if (auto* c = w->getComboBoxComponent("project")) name = c->getText();
        if (name.isEmpty()) return;
        td3proj::folder(name);   // create it
        auto* o = new juce::DynamicObject();
        o->setProperty("project", name);
        o->setProperty("stamp", juce::Time::getCurrentTime().formatted("%Y-%m-%d %H-%M"));
        td3::log("backup all to project " + name);
        safe->web->emitEventIfBrowserIsVisible("backupGo", juce::var(o));
    }), true);
}

void TD3Editor::backupDone(const juce::var& v)
{
    const auto name = td3proj::legalName(v["project"].toString());
    if (name.isEmpty() || name == td3proj::legalName(proc.getProject())) return;
    seedDumps = v["dumps"];   // the new project's page starts with these as its slot copies
    switchProject(name);
}

void TD3Editor::saveFile(const juce::var& v)
{
    // {name, b64, project?, dir?, quiet?}: project = another project's folder (Backup all),
    // dir = a subfolder path ("Patterns/2026-12-16 21-31") instead of the one by name
    const auto name = juce::File::createLegalFileName(v["name"].toString().trim());
    juce::MemoryBlock data;
    if (name.isEmpty() || !data.fromBase64Encoding(v["b64"].toString())) return;
    const auto proj = v["project"].toString();
    auto dir = proj.isNotEmpty() ? td3proj::folder(proj) : filesFolder();
    if (v.hasProperty("dir"))
    {
        for (auto part : juce::StringArray::fromTokens(v["dir"].toString(), "/\\", ""))
            if ((part = juce::File::createLegalFileName(part.trim())).isNotEmpty() && part != "." && part != "..")
                dir = dir.getChildFile(part);
        dir.createDirectory();
    }
    else if (const auto sub = td3proj::subfolderFor(name); sub.isNotEmpty()) dir = dir.getChildFile(sub);
    auto f = dir.getChildFile(name);
    if (f.exists()) f = f.getNonexistentSibling(true);
    const bool ok = f.replaceWithData(data.getData(), data.getSize());
    td3::log((ok ? "saved " : "could not save ") + f.getFullPathName() + " (" + juce::String((int)data.getSize()) + " bytes)");
    if (!canReceive() || (bool)v["quiet"]) return;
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
    o->setProperty("mode", proc.getTiming() == TD3Processor::timingTrigger ? "notes" : "clock");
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
    if (reapplySize && !sizeDirty)   // once: the size we wanted, after the host changed it while opening
    {
        reapplySize = false;
        sizingByUs = true;
        setSize(wantedW, wantedH);
        sizingByUs = false;
        td3::log("window: size " + juce::String(wantedW) + " x " + juce::String(wantedH) + " asked for again -> "
                 + juce::String(getWidth()) + " x " + juce::String(getHeight()));
    }
    // a size dragged by the user, held for a moment while the window is on screen: kept (also the start
    // size of new windows). A size the host gives a closing window never holds that long, and the
    // minimum (what a shrunk window is clamped to) is never kept.
    if (sizeDirty && juce::Time::getMillisecondCounter() - sizeChangedAt > 700)
    {
        sizeDirty = false;
        if (!isShowing() || (getWidth() <= 600 && getHeight() <= 400))
            td3::log("window: " + juce::String(getWidth()) + " x " + juce::String(getHeight()) + " not kept (not the user's size)");
        else
        {
            proc.editorW = getWidth(); proc.editorH = getHeight(); proc.editorUserSized = true;
            td3::log("window: the user's size " + juce::String(getWidth()) + " x " + juce::String(getHeight()) + " kept");
            lastSizeFile().replaceWithText(juce::String(getWidth()) + " " + juce::String(getHeight()));
        }
    }
    if (canReceive()) { proc.deliver(); proc.applyLength(); }
    if (canReceive() && std::abs(proc.liveBpm.load() - sentBpm) >= 0.5) sendTiming();   // Live's tempo changed
    sendConfig();   // ports appearing / going, learning done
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
