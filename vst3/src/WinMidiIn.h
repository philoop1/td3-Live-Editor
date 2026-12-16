#pragma once
#include <atomic>
#include <functional>
#include <memory>
#include <string>
#include <vector>

// A MIDI input straight on WinMM (midiInOpen / midiInAddBuffer), the way Chrome and Max read the
// TD-3, without JUCE's MIDI layer (JUCE 9's input delivered nothing from the TD-3 inside Live).
// No JUCE and no <windows.h> in this header. On macOS the same interface runs on JUCE's MidiInput
// (CoreMIDI): MidiInJuce.cpp.
class WinMidiIn
{
public:
    // one complete message (short message or whole SysEx F0..F7); agoMs = how long ago the driver
    // received it (-1 = the driver's time stamp was implausible; SysEx: 0). Called on the driver's thread (short messages) or the buffer thread (SysEx).
    using Callback = std::function<void(const unsigned char* data, int size, double agoMs)>;

    WinMidiIn();
    ~WinMidiIn();

    static std::vector<std::string> listInputs();   // UTF-8 names; index = WinMM device id
    static std::string errorText(unsigned int mmresult);

    // 0 = ok, else the MMRESULT of the failing step (4 = allocated, 7 = no memory: both mean "busy")
    unsigned int open(int deviceId, Callback cb, std::string& stepOut);
    void close();
    bool isOpen() const;
    bool deviceClosed() const;   // the driver closed it (unplugged)

private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
