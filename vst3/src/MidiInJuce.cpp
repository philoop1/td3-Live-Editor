// The TD-3 input on macOS (and other non-Windows systems): the same interface as the WinMM input
// (WinMidiIn.h), on JUCE's MidiInput - on the Mac that is CoreMIDI, which several programs can
// share. Windows keeps its own WinMM input (WinMidiIn.cpp).
#include "WinMidiIn.h"
#include <juce_audio_devices/juce_audio_devices.h>
#include <mutex>

struct WinMidiIn::Impl : juce::MidiInputCallback
{
    std::unique_ptr<juce::MidiInput> input;
    juce::String identifier;
    Callback cb;
    std::mutex lock;

    void handleIncomingMidiMessage(juce::MidiInput*, const juce::MidiMessage& m) override
    {
        Callback f;
        {
            std::lock_guard<std::mutex> l(lock);
            f = cb;
        }
        if (!f) return;
        // JUCE's time stamp: seconds on Time::getMillisecondCounterHiRes()
        const double ts = m.getTimeStamp();
        double ago = ts > 0 ? juce::Time::getMillisecondCounterHiRes() - ts * 1000.0 : -1.0;
        if (ago < -5.0 || ago > 2000.0) ago = -1.0;
        if (m.isSysEx()) ago = 0.0;
        f(m.getRawData(), m.getRawDataSize(), ago);
    }
};

WinMidiIn::WinMidiIn() : impl(std::make_unique<Impl>()) {}
WinMidiIn::~WinMidiIn() { close(); }

std::vector<std::string> WinMidiIn::listInputs()
{
    std::vector<std::string> names;
    for (auto& d : juce::MidiInput::getAvailableDevices())
        names.push_back(d.name.toStdString());
    return names;
}

std::string WinMidiIn::errorText(unsigned int r)
{
    switch (r)
    {
        case 0:  return "ok";
        case 2:  return "no such input";
        case 4:  return "could not open the input (busy?)";
        default: return "error " + std::to_string(r);
    }
}

unsigned int WinMidiIn::open(int deviceId, Callback cb, std::string& stepOut)
{
    close();
    stepOut = "list inputs";
    const auto devs = juce::MidiInput::getAvailableDevices();
    if (deviceId < 0 || deviceId >= devs.size()) return 2;
    stepOut = "MidiInput::openDevice";
    {
        std::lock_guard<std::mutex> l(impl->lock);
        impl->cb = std::move(cb);
    }
    auto in = juce::MidiInput::openDevice(devs[deviceId].identifier, impl.get());
    if (in == nullptr)
    {
        std::lock_guard<std::mutex> l(impl->lock);
        impl->cb = nullptr;
        return 4;
    }
    stepOut = "start";
    in->start();
    impl->identifier = devs[deviceId].identifier;
    impl->input = std::move(in);
    stepOut = "open";
    return 0;
}

void WinMidiIn::close()
{
    if (impl->input) { impl->input->stop(); impl->input.reset(); }
    std::lock_guard<std::mutex> l(impl->lock);
    impl->cb = nullptr;
    impl->identifier = {};
}

bool WinMidiIn::isOpen() const { return impl->input != nullptr; }

bool WinMidiIn::deviceClosed() const
{
    if (!impl->input) return false;
    for (auto& d : juce::MidiInput::getAvailableDevices())
        if (d.identifier == impl->identifier) return false;
    return true;   // unplugged
}
