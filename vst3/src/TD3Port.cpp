#include "TD3Port.h"
#include "Log.h"
#include <map>

// ---------- lock per port (all instances in the process) ------------------------------------
static std::mutex& lockTableMutex() { static std::mutex m; return m; }
static std::map<juce::String, TD3Port*>& lockTable() { static std::map<juce::String, TD3Port*> t; return t; }
// ports chosen explicitly by an instance: an instance on Auto leaves them to it
static std::map<TD3Port*, juce::String>& wantTable() { static std::map<TD3Port*, juce::String> t; return t; }

static void setWant(TD3Port* who, const juce::String& port)
{
    std::lock_guard<std::mutex> l(lockTableMutex());
    if (port.isEmpty()) wantTable().erase(who); else wantTable()[who] = port;
}

static bool wantedByOther(const juce::String& port, TD3Port* who)
{
    std::lock_guard<std::mutex> l(lockTableMutex());
    for (auto& [p, name] : wantTable())
        if (p != who && name == port) return true;
    return false;
}

bool TD3Port::tryLock(const juce::String& port, TD3Port* who)
{
    std::lock_guard<std::mutex> l(lockTableMutex());
    auto& t = lockTable();
    auto it = t.find(port);
    if (it != t.end() && it->second != who) return false;
    t[port] = who;
    return true;
}

void TD3Port::unlock(const juce::String& port, TD3Port* who)
{
    std::lock_guard<std::mutex> l(lockTableMutex());
    auto& t = lockTable();
    auto it = t.find(port);
    if (it != t.end() && it->second == who) t.erase(it);
}

// ---------- which ports are TD-3s ---------------------------------------------------------
static juce::StringArray envList(const char* name)
{
    juce::StringArray a;
    a.addTokens(juce::SystemStats::getEnvironmentVariable(name, {}), ";", "");
    a.trim();
    a.removeEmptyStrings();
    return a;
}
juce::StringArray TD3Port::testInputs() { return envList("TD3VST_PORT"); }
juce::StringArray TD3Port::testOutputs() { return envList("TD3VST_PORT_OUT"); }

static bool isTd3Name(const juce::String& n) { return n.containsIgnoreCase("TD-3") || n.containsIgnoreCase("TD3"); }

std::vector<TD3Port::Candidate> TD3Port::findCandidates()
{
    const auto ins = WinMidiIn::listInputs();
    const auto outs = juce::MidiOutput::getAvailableDevices();
    const auto testIn = testInputs(), testOut = testOutputs();
    std::vector<Candidate> result;

    auto outByName = [&](const juce::String& name, Candidate& c) {
        for (auto& d : outs)
            if (d.name == name) { c.outName = d.name; c.outIdent = d.identifier; return true; }
        return false;
    };

    if (!testIn.isEmpty())
    {
        for (int k = 0; k < testIn.size(); ++k)
            for (size_t i = 0; i < ins.size(); ++i)
                if (juce::String::fromUTF8(ins[i].c_str()) == testIn[k])
                {
                    Candidate c { testIn[k], (int)i, {}, {} };
                    if (outByName(k < testOut.size() ? testOut[k] : testIn[k], c)) result.push_back(c);
                }
        return result;
    }

    // TD-3 inputs in WinMM order; the output with the same name ("TD-3", "2- TD-3"), else the
    // k-th TD-3 output
    juce::StringArray td3Outs;
    for (auto& d : outs) if (isTd3Name(d.name)) td3Outs.add(d.name);
    int k = 0;
    for (size_t i = 0; i < ins.size(); ++i)
    {
        const auto n = juce::String::fromUTF8(ins[i].c_str());
        if (!isTd3Name(n)) continue;
        Candidate c { n, (int)i, {}, {} };
        if (outByName(n, c) || (k < td3Outs.size() && outByName(td3Outs[k], c))) result.push_back(c);
        ++k;
    }
    return result;
}

// ---------- life ------------------------------------------------------------------------
TD3Port::TD3Port()
{
    td3::log(juce::String("port: created on ") + (juce::MessageManager::existsAndIsCurrentThread() ? "the message thread" : "another thread"));
    deviceWatch = juce::MidiDeviceListConnection::make([this] { io.notify(); });
    io.startThread();
    startTimer(2000);
}

TD3Port::~TD3Port()
{
    stopTimer();
    io.signalThreadShouldExit();
    io.notify();
    // the io thread closes the port on its way out; a driver that hangs there is left behind
    if (!io.stopThread(4000)) td3::log("port: the TD-3 driver did not return - port left open");
    setWant(this, {});
    cancelPendingUpdate();
}

void TD3Port::IoThread::run()
{
    wait(300);   // the host restores the plugin's state (chosen port) right after creating it
    while (!threadShouldExit())
    {
        owner.step();
        wait(owner.enabled ? 2000 : -1);   // or sooner: device list changed / port chosen / switched on
    }
    owner.closeIo();
}

void TD3Port::setPreferred(const juce::String& name)
{
    {
        std::lock_guard<std::mutex> l(shared);
        if (preferred == name) return;
        preferred = name;
    }
    if (enabled) setWant(this, name);
    td3::log("port: chosen " + (name.isEmpty() ? juce::String("Auto (first free TD-3)") : "'" + name + "'"));
    io.notify();
}

void TD3Port::setEnabled(bool on)
{
    if (enabled.exchange(on) == on) return;
    setWant(this, on ? getPreferred() : juce::String());   // off: the chosen port is free for other instances
    td3::log(on ? "port: search for a TD-3 on" : "port: search for a TD-3 off");
    io.notify();
}

juce::String TD3Port::getPreferred() const { std::lock_guard<std::mutex> l(shared); return preferred; }

juce::StringArray TD3Port::getCandidates() const
{
    std::lock_guard<std::mutex> l(shared);
    return juce::StringArray::fromLines(candidatesNames);
}

// ---------- io thread -------------------------------------------------------------------
void TD3Port::report(State s, const juce::String& text, const juce::String& port)
{
    {
        std::lock_guard<std::mutex> l(shared);
        hasResult = true; resState = s; resText = text; resPort = port;
    }
    triggerAsyncUpdate();
}

void TD3Port::closeIo()
{
    in.close();
    std::unique_ptr<juce::MidiOutput> o;
    {
        std::lock_guard<std::mutex> l(outLock);
        o = std::move(out);
    }
    o.reset();
    if (curIn.isNotEmpty()) unlock(curIn, this);
    curIn = {};
}

bool TD3Port::openCandidate(const Candidate& c, juce::String& why)
{
    std::string step;
    const auto r = in.open(c.inId, [this](const unsigned char* d, int n, double ago) { incoming(d, n, ago); }, step);
    auto o = juce::MidiOutput::openDevice(c.outIdent);
    if (r != 0 || o == nullptr)
    {
        in.close();
        why = "input '" + c.in + "' (WinMM id " + juce::String(c.inId) + "): "
            + (r == 0 ? juce::String("ok") : juce::String(step) + " -> " + juce::String::fromUTF8(WinMidiIn::errorText(r).c_str()))
            + "; output '" + c.outName + "': " + (o ? "ok" : "failed");
        return false;
    }
    {
        std::lock_guard<std::mutex> l(outLock);
        out = std::move(o);
    }
    curIn = c.in;
    firstIn = true;
    openedAt = juce::Time::getMillisecondCounterHiRes();
    td3::log("port: input '" + c.in + "' (WinMM id " + juce::String(c.inId) + ", own WinMM input) and output '"
             + c.outName + "' [" + c.outIdent + "] open");
    return true;
}

void TD3Port::step()
{
    if (!enabled)
    {
        if (in.isOpen())
        {
            const auto was = curIn;
            closeIo();
            td3::log("port: '" + was + "' closed (switched off)");
        }
        const juce::String text = "Sequencer only (Config: Search for TD-3)";
        if (text != lastReport) { lastReport = text; report(State::off, text, {}); }
        return;
    }

    const auto cands = findCandidates();
    juce::String pref;
    {
        juce::StringArray names;
        for (auto& c : cands) names.add(c.in);
        std::lock_guard<std::mutex> l(shared);
        candidatesNames = names.joinIntoString("\n");
        pref = preferred;
    }

    if (in.isOpen())
    {
        bool present = !in.deviceClosed();
        if (present)
        {
            present = false;
            for (auto& c : cands) if (c.in == curIn) present = true;
        }
        // keep it: the chosen port, or on Auto one that no other instance has chosen
        const bool wanted = pref.isEmpty() ? !wantedByOther(curIn, this) : pref == curIn;
        if (present && wanted) return;
        const auto was = curIn;
        closeIo();
        if (!present) td3::log("port: '" + was + "' gone (unplugged?)");
        else td3::log("port: '" + was + "' closed (another port chosen here, or this one chosen by another instance)");
    }

    std::vector<Candidate> order;
    for (auto& c : cands)
        if (pref.isEmpty() ? !wantedByOther(c.in, this) : c.in == pref) order.push_back(c);

    bool busy = false;
    juce::String other, details;
    for (auto& c : order)
    {
        if (!tryLock(c.in, this)) { other = c.in; continue; }
        juce::String why;
        if (openCandidate(c, why))
        {
            lastReport = {};
            report(State::connected, "TD-3 connected (" + c.in + " / " + c.outName + ")", c.in);
            return;
        }
        unlock(c.in, this);
        busy = true;
        details = why;
    }

    State s; juce::String text;
    if (busy)
    {
        s = State::busy;
        text = "TD-3 busy - in Live (Settings > Link, Tempo & MIDI: TD-3 input and output off) or close Chrome / the web app. Retrying every 2 s ...";
    }
    else if (other.isNotEmpty())
    {
        s = State::otherInstance;
        text = pref.isNotEmpty() ? "'" + pref + "' is used by another instance of this plugin - choose another port"
                                 : "all TD-3s are used by other instances of this plugin";
    }
    else
    {
        s = State::notFound;
        text = pref.isNotEmpty() ? "'" + pref + "' not found (USB plugged in? switched on?) - still looking ..."
                                 : "TD-3 not found (USB plugged in? switched on?) - still looking ...";
    }
    if (text != lastReport)
    {
        if (busy) td3::log("port: open failed - " + details);
        lastReport = text;
        report(s, text, {});
    }
}

bool TD3Port::send(const juce::uint8* data, int size)
{
    if (size <= 0) return false;
    if (data[0] == 0xF0 && data[size - 1] != 0xF7) return false;   // only complete SysEx
    std::lock_guard<std::mutex> l(outLock);
    if (out == nullptr) return false;
    out->sendMessageNow(juce::MidiMessage(data, size));
    ++txCount;
    return true;
}

// ---------- receiving ---------------------------------------------------------------------
void TD3Port::incoming(const juce::uint8* d, int n, double agoMs)
{
    // arrival time from the driver, on the plugin's clock (getMillisecondCounterHiRes)
    if (agoMs < 0.0) { ++rx.noStamp; agoMs = 0.0; }
    const double t = juce::Time::getMillisecondCounterHiRes() - agoMs;

    if (n > 0)
    {
        const int st = d[0], hi = st & 0xF0;
        if (hi == 0x80 || hi == 0x90) ++rx.notes;
        else if (hi == 0xB0) ++rx.cc;
        else if (st == 0xF8) ++rx.clock;
        else if (st == 0xFA) ++rx.start;
        else if (st == 0xFB) ++rx.cont;
        else if (st == 0xFC) ++rx.stop;
        else if (st == 0xF0) ++rx.sysex;
        else ++rx.other;
    }
    {
        std::lock_guard<std::mutex> lock(inboxLock);
        if (inbox.size() > 20000) return;   // nobody drains: drop
        inbox.push_back({ t, Bytes(d, d + n) });
    }
    triggerAsyncUpdate();
}

void TD3Port::handleAsyncUpdate()
{
    // status from the io thread
    bool changed = false;
    {
        std::lock_guard<std::mutex> l(shared);
        if (hasResult)
        {
            hasResult = false;
            changed = resState != state || resText != statusText || resPort != portName;
            state = resState; statusText = resText; portName = resPort;
        }
    }
    if (changed)
    {
        td3::log("port: " + statusText);
        if (onStatus) onStatus();
    }

    // messages from the TD-3
    std::vector<Msg> batch;
    {
        std::lock_guard<std::mutex> lock(inboxLock);
        batch.swap(inbox);
    }
    const double now = juce::Time::getMillisecondCounterHiRes();
    if (!batch.empty() && firstIn.exchange(false))
        td3::log(juce::String::formatted("port: first message from the TD-3 %.1f s after opening (%02X ...)",
                                         (batch.front().t - openedAt.load()) / 1000.0, batch.front().b.empty() ? 0 : batch.front().b[0]));
    for (auto& m : batch)
    {
        const double lag = now - m.t;
        lagSum += lag; ++lagN; lagMax = juce::jmax(lagMax, lag);
    }
    if (!batch.empty() && onReceive) onReceive(batch);
}

void TD3Port::timerCallback()
{
    if (++ticks % 5 == 0) logTraffic();   // every 10 s
}

void TD3Port::logTraffic()
{
    const int notes = rx.notes.exchange(0), cc = rx.cc.exchange(0), clock = rx.clock.exchange(0),
              start = rx.start.exchange(0), cont = rx.cont.exchange(0), stop = rx.stop.exchange(0),
              sysex = rx.sysex.exchange(0), other = rx.other.exchange(0), tx = txCount.exchange(0),
              noStamp = rx.noStamp.exchange(0);
    if (notes + cc + clock + start + cont + stop + sysex + other + tx == 0)
    {
        // quiet: say so once a minute while the port is open (shows that the input is alive but empty)
        if (state == State::connected && ++quietRuns % 6 == 0) td3::log("midi: nothing in or out for 60 s (" + portName + ")");
        return;
    }
    quietRuns = 0;
    td3::log(juce::String::formatted("midi 10 s: in notes %d, cc %d, clock %d, start/cont/stop %d/%d/%d, sysex %d, other %d; out %d; "
                                     "delay driver->plugin avg %.1f ms, max %.1f ms, without driver time %d",
                                     notes, cc, clock, start, cont, stop, sysex, other, tx,
                                     lagN ? lagSum / lagN : 0.0, lagMax, noStamp)
             + " (" + portName + ")");
    lagSum = lagMax = 0; lagN = 0;
}
