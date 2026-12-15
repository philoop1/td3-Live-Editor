#include "TD3Port.h"
#include "Log.h"

std::atomic<TD3Port*> TD3Port::owner { nullptr };

TD3Port::TD3Port()
{
    // the port is opened on the message thread, whatever thread the host creates the plugin on
    const bool onMsg = juce::MessageManager::existsAndIsCurrentThread();
    td3::log(juce::String("port: created on ") + (onMsg ? "the message thread" : "another thread (opening deferred to the message thread)"));
    if (onMsg) init();
    else
    {
        juce::WeakReference<TD3Port> self(this);
        juce::MessageManager::callAsync([self] { if (auto* p = self.get()) p->init(); });
    }
}

void TD3Port::init()
{
    deviceWatch = juce::MidiDeviceListConnection::make([this] { check(); });
    check();
    startTimer(2000);
}

TD3Port::~TD3Port()
{
    stopTimer();
    close();
    cancelPendingUpdate();
}

void TD3Port::setStatus(State s, const juce::String& text)
{
    if (s == state && text == statusText) return;
    state = s;
    statusText = text;
    td3::log("port: " + text);
    if (onStatus) onStatus();
}

static const juce::MidiDeviceInfo* findTd3(const juce::Array<juce::MidiDeviceInfo>& list, bool output)
{
    for (auto& d : list)
        if (TD3Port::nameMatches(d.name, output)) return &d;
    return nullptr;
}

void TD3Port::check()
{
    if (in.isOpen())
    {
        // still plugged in?
        bool there = !in.deviceClosed();
        if (there)
        {
            there = false;
            for (auto& n : WinMidiIn::listInputs())
                if (juce::String::fromUTF8(n.c_str()) == inName) there = true;
        }
        if (there) return;
        close();
        setStatus(State::notFound, "TD-3 getrennt (USB?) - suche weiter ...");
    }
    tryOpen();
}

bool TD3Port::tryOpen()
{
    auto* cur = owner.load();
    if (cur != nullptr && cur != this)
    {
        setStatus(State::otherInstance, "TD-3 wird von einer anderen Instanz dieses Plugins benutzt");
        return false;
    }

    const auto ins = WinMidiIn::listInputs();
    int inIdx = -1;
    for (size_t i = 0; i < ins.size() && inIdx < 0; ++i)
        if (nameMatches(juce::String::fromUTF8(ins[i].c_str()), false)) inIdx = (int)i;
    const auto outs = juce::MidiOutput::getAvailableDevices();
    const auto* dout = findTd3(outs, true);
    if (inIdx < 0 || dout == nullptr)
    {
        setStatus(State::notFound, "TD-3 nicht gefunden (USB eingesteckt? an?) - suche weiter ...");
        return false;
    }

    TD3Port* expected = nullptr;
    if (!owner.compare_exchange_strong(expected, this) && expected != this)
    {
        setStatus(State::otherInstance, "TD-3 wird von einer anderen Instanz dieses Plugins benutzt");
        return false;
    }

    const auto name = juce::String::fromUTF8(ins[(size_t)inIdx].c_str());
    std::string step;
    const auto r = in.open(inIdx, [this](const unsigned char* d, int n, double ago) { incoming(d, n, ago); }, step);
    out = juce::MidiOutput::openDevice(dout->identifier);
    const bool changed = state != State::busy;   // log the details once per busy phase
    if (r != 0 || out == nullptr)
    {
        if (changed)
            td3::log("port: open failed - input '" + name + "' (WinMM id " + juce::String(inIdx) + "): "
                     + (r == 0 ? juce::String("ok") : juce::String(step) + " -> " + juce::String::fromUTF8(WinMidiIn::errorText(r).c_str()))
                     + "; output '" + dout->name + "': " + (out ? "ok" : "failed"));
        close();
        setStatus(State::busy, "TD-3 belegt - in Live (Einstellungen > MIDI: TD-3 Ein- und Ausgang aus) "
                               "oder Chrome/Web-App schliessen. Neuer Versuch alle 2 s ...");
        return false;
    }
    inName = name;
    outId = dout->identifier;
    portName = name;
    firstIn = true;
    openedAt = juce::Time::getMillisecondCounterHiRes();
    td3::log("port: input '" + name + "' (WinMM id " + juce::String(inIdx) + ", own WinMM input) and output '"
             + dout->name + "' [" + dout->identifier + "] open");
    setStatus(State::connected, "TD-3 verbunden (" + name + " / " + dout->name + ")");
    return true;
}

void TD3Port::close()
{
    in.close();
    out.reset();
    inName = outId = {};
    TD3Port* expected = this;
    owner.compare_exchange_strong(expected, nullptr);
}

bool TD3Port::send(const juce::uint8* data, int size)
{
    if (out == nullptr || size <= 0) return false;
    if (data[0] == 0xF0 && data[size - 1] != 0xF7) return false;   // only complete SysEx
    out->sendMessageNow(juce::MidiMessage(data, size));
    ++txCount;
    return true;
}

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

void TD3Port::timerCallback()
{
    check();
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
        if (state == State::connected && ++quietRuns % 6 == 0) td3::log("midi: nothing in or out for 60 s");
        return;
    }
    quietRuns = 0;
    td3::log(juce::String::formatted("midi 10 s: in notes %d, cc %d, clock %d, start/cont/stop %d/%d/%d, sysex %d, other %d; out %d; "
                                     "delay driver->plugin avg %.1f ms, max %.1f ms, without driver time %d",
                                     notes, cc, clock, start, cont, stop, sysex, other, tx,
                                     lagN ? lagSum / lagN : 0.0, lagMax, noStamp));
    lagSum = lagMax = 0; lagN = 0;
}

void TD3Port::handleAsyncUpdate()
{
    std::vector<Msg> batch;
    {
        std::lock_guard<std::mutex> lock(inboxLock);
        batch.swap(inbox);
    }
    const double now = juce::Time::getMillisecondCounterHiRes();
    if (!batch.empty() && firstIn.exchange(false))
        td3::log(juce::String::formatted("port: first message from the TD-3 %.1f s after opening (%02X ...)",
                                         (batch.front().t - openedAt) / 1000.0, batch.front().b.empty() ? 0 : batch.front().b[0]));
    for (auto& m : batch)
    {
        const double lag = now - m.t;
        lagSum += lag; ++lagN; lagMax = juce::jmax(lagMax, lag);
    }
    if (!batch.empty() && onReceive) onReceive(batch);
}
