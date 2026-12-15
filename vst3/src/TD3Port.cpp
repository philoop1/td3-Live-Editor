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

static const juce::MidiDeviceInfo* findTd3(const juce::Array<juce::MidiDeviceInfo>& list)
{
    for (auto& d : list)
        if (TD3Port::nameMatches(d.name)) return &d;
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
    const auto* di = findTd3(ins);
    const auto* dout = findTd3(outs);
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
    return true;
}

void TD3Port::handleIncomingMidiMessage(juce::MidiInput*, const juce::MidiMessage& m)
{
    {
        std::lock_guard<std::mutex> lock(inboxLock);
        if (inbox.size() > 20000) return;   // nobody drains: drop
        const auto* d = m.getRawData();
        inbox.emplace_back(d, d + m.getRawDataSize());
    }
    triggerAsyncUpdate();
}

void TD3Port::handleAsyncUpdate()
{
    std::vector<Bytes> batch;
    {
        std::lock_guard<std::mutex> lock(inboxLock);
        batch.swap(inbox);
    }
    if (!batch.empty() && onReceive) onReceive(batch);
}
