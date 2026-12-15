#include "TD3Port.h"
#include "Log.h"

std::atomic<TD3Port*> TD3Port::owner { nullptr };

TD3Port::TD3Port()
{
    deviceWatch = juce::MidiDeviceListConnection::make([this] { check(); });
    check();
    startTimer(2000);
}

TD3Port::~TD3Port()
{
    stopTimer();
    cancelPendingUpdate();
    close();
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
    if (in != nullptr)
    {
        // still plugged in?
        bool there = false;
        for (auto& d : juce::MidiInput::getAvailableDevices())
            if (d.identifier == inId) there = true;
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

    const auto ins = juce::MidiInput::getAvailableDevices();
    const auto outs = juce::MidiOutput::getAvailableDevices();
    const auto* di = findTd3(ins, false);
    const auto* dout = findTd3(outs, true);
    if (di == nullptr || dout == nullptr)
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

    in = juce::MidiInput::openDevice(di->identifier, this);
    out = juce::MidiOutput::openDevice(dout->identifier);
    if (in == nullptr || out == nullptr)
    {
        close();
        setStatus(State::busy, "TD-3 belegt - in Live (Einstellungen > MIDI: TD-3 Ein- und Ausgang aus) "
                               "oder Chrome/Web-App schliessen. Neuer Versuch alle 2 s ...");
        return false;
    }
    inId = di->identifier;
    outId = dout->identifier;
    portName = di->name;
    in->start();
    setStatus(State::connected, "TD-3 verbunden (" + di->name + " / " + dout->name + ")");
    return true;
}

void TD3Port::close()
{
    if (in != nullptr) in->stop();
    in.reset();
    out.reset();
    inId = outId = {};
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

void TD3Port::handleIncomingMidiMessage(juce::MidiInput*, const juce::MidiMessage& m)
{
    // the driver's time stamp (JUCE: seconds on the getMillisecondCounterHiRes clock); if it
    // looks wrong, the time it reached us
    const double now = juce::Time::getMillisecondCounterHiRes();
    double t = m.getTimeStamp() * 1000.0;
    if (!(t > now - 2000.0 && t <= now + 1.0)) { t = now; ++rx.noStamp; }

    const auto* d = m.getRawData();
    const int n = m.getRawDataSize();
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
    if (notes + cc + clock + start + cont + stop + sysex + other + tx == 0) return;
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
    for (auto& m : batch)
    {
        const double lag = now - m.t;
        lagSum += lag; ++lagN; lagMax = juce::jmax(lagMax, lag);
    }
    if (!batch.empty() && onReceive) onReceive(batch);
}
