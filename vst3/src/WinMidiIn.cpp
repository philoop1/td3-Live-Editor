#include "WinMidiIn.h"

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <mmsystem.h>
#include <mutex>
#include <thread>
#pragma comment(lib, "winmm.lib")

namespace
{
double nowMs()
{
    static const double freq = [] { LARGE_INTEGER f; QueryPerformanceFrequency(&f); return (double)f.QuadPart; }();
    LARGE_INTEGER c;
    QueryPerformanceCounter(&c);
    return (double)c.QuadPart * 1000.0 / freq;
}

std::string utf8(const wchar_t* w)
{
    const int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr);
    if (n <= 1) return {};
    std::string s((size_t)n - 1, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w, -1, s.data(), n, nullptr, nullptr);
    return s;
}

int shortLength(unsigned char st)
{
    if (st >= 0xF8) return 1;                    // real time
    switch (st & 0xF0)
    {
        case 0xC0: case 0xD0: return 2;
        case 0xF0:
            if (st == 0xF1 || st == 0xF3) return 2;
            if (st == 0xF2) return 3;
            return 1;                            // F6, F7 ...
        default: return 3;
    }
}

constexpr int numBuffers = 8;
constexpr int bufferSize = 1024;   // a TD-3 dump is 123 bytes
}

struct WinMidiIn::Impl
{
    HMIDIIN handle = nullptr;
    Callback cb;
    double startMs = 0;
    MIDIHDR headers[numBuffers] {};
    std::vector<char> memory = std::vector<char>((size_t)numBuffers * bufferSize);
    std::vector<unsigned char> sysex;   // SysEx can come in several buffers
    std::atomic<bool> closing { false }, closedByDriver { false };
    HANDLE bufferEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    std::thread bufferThread;
    std::mutex sysexLock;

    ~Impl() { if (bufferEvent) CloseHandle(bufferEvent); }

    double ago(DWORD_PTR driverMs) const
    {
        // the driver counts whole ms since midiInStart: a little below 0 is rounding
        const double a = nowMs() - (startMs + (double)driverMs);
        if (a >= -5.0 && a < 2000.0) return a > 0.0 ? a : 0.0;
        return -1.0;   // implausible: unknown
    }

    static void CALLBACK callback(HMIDIIN, UINT msg, DWORD_PTR inst, DWORD_PTR p1, DWORD_PTR p2)
    {
        auto* self = reinterpret_cast<Impl*>(inst);
        if (self == nullptr) return;
        if (msg == MIM_DATA)
        {
            unsigned char b[3] = { (unsigned char)(p1 & 0xFF), (unsigned char)((p1 >> 8) & 0xFF), (unsigned char)((p1 >> 16) & 0xFF) };
            if (b[0] < 0x80) return;   // WinMM always gives the status byte
            if (self->cb && !self->closing) self->cb(b, shortLength(b[0]), self->ago(p2));
        }
        else if (msg == MIM_LONGDATA)
        {
            SetEvent(self->bufferEvent);   // SysEx is read on the buffer thread (no WinMM calls in here)
        }
        else if (msg == MIM_CLOSE)
        {
            if (!self->closing) self->closedByDriver = true;
        }
    }

    // takes finished buffers, hands over whole SysEx messages, gives the buffers back to the driver
    void bufferLoop()
    {
        while (!closing)
        {
            WaitForSingleObject(bufferEvent, 200);
            for (auto& h : headers)
            {
                if ((h.dwFlags & MHDR_DONE) == 0) continue;
                if (closing) return;
                const auto* d = reinterpret_cast<const unsigned char*>(h.lpData);
                for (DWORD i = 0; i < h.dwBytesRecorded; ++i)
                {
                    const unsigned char v = d[i];
                    if (v == 0xF0) sysex.assign(1, v);
                    else if (!sysex.empty())
                    {
                        sysex.push_back(v);
                        if (v == 0xF7)
                        {
                            if (cb) cb(sysex.data(), (int)sysex.size(), 0.0);   // SysEx: time it is read here (fine for dumps)
                            sysex.clear();
                        }
                        else if (sysex.size() > 65536) sysex.clear();
                    }
                }
                h.dwBytesRecorded = 0;
                h.dwFlags &= ~MHDR_DONE;
                midiInAddBuffer(handle, &h, sizeof(MIDIHDR));
            }
        }
    }
};

WinMidiIn::WinMidiIn() = default;
WinMidiIn::~WinMidiIn() { close(); }

std::vector<std::string> WinMidiIn::listInputs()
{
    std::vector<std::string> names;
    const UINT n = midiInGetNumDevs();
    for (UINT i = 0; i < n; ++i)
    {
        MIDIINCAPSW caps {};
        names.push_back(midiInGetDevCapsW(i, &caps, sizeof(caps)) == MMSYSERR_NOERROR ? utf8(caps.szPname) : std::string());
    }
    return names;
}

std::string WinMidiIn::errorText(unsigned int r)
{
    wchar_t buf[MAXERRORLENGTH] {};
    if (midiInGetErrorTextW(r, buf, MAXERRORLENGTH) == MMSYSERR_NOERROR) return std::to_string(r) + " (" + utf8(buf) + ")";
    return std::to_string(r);
}

unsigned int WinMidiIn::open(int deviceId, Callback cb, std::string& step)
{
    close();
    auto p = std::make_unique<Impl>();
    p->cb = std::move(cb);

    step = "midiInOpen";
    MMRESULT r = midiInOpen(&p->handle, (UINT)deviceId, (DWORD_PTR)&Impl::callback, (DWORD_PTR)p.get(), CALLBACK_FUNCTION);
    if (r != MMSYSERR_NOERROR) { p->handle = nullptr; return r; }

    step = "midiInPrepareHeader / midiInAddBuffer";
    for (int i = 0; i < numBuffers; ++i)
    {
        auto& h = p->headers[i];
        h.lpData = p->memory.data() + (size_t)i * bufferSize;
        h.dwBufferLength = bufferSize;
        if ((r = midiInPrepareHeader(p->handle, &h, sizeof(MIDIHDR))) != MMSYSERR_NOERROR
            || (r = midiInAddBuffer(p->handle, &h, sizeof(MIDIHDR))) != MMSYSERR_NOERROR)
        {
            impl = std::move(p);
            close();
            return r;
        }
    }

    p->bufferThread = std::thread([raw = p.get()] { raw->bufferLoop(); });
    impl = std::move(p);

    step = "midiInStart";
    impl->startMs = nowMs();
    if ((r = midiInStart(impl->handle)) != MMSYSERR_NOERROR) { close(); return r; }
    step = "ok";
    return MMSYSERR_NOERROR;
}

void WinMidiIn::close()
{
    if (!impl) return;
    impl->closing = true;
    if (impl->bufferEvent) SetEvent(impl->bufferEvent);
    if (impl->bufferThread.joinable()) impl->bufferThread.join();
    if (impl->handle != nullptr)
    {
        midiInStop(impl->handle);
        midiInReset(impl->handle);   // returns all buffers
        for (auto& h : impl->headers)
            if (h.dwFlags & MHDR_PREPARED) midiInUnprepareHeader(impl->handle, &h, sizeof(MIDIHDR));
        midiInClose(impl->handle);
        impl->handle = nullptr;
    }
    impl.reset();
}

bool WinMidiIn::isOpen() const { return impl && impl->handle != nullptr; }
bool WinMidiIn::deviceClosed() const { return impl && impl->closedByDriver; }
