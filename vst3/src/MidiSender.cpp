#include "MidiSender.h"
#include "TD3Port.h"
#include <cstring>

#ifdef _WIN32
#pragma comment(lib, "winmm.lib")
extern "C" __declspec(dllimport) unsigned int __stdcall timeBeginPeriod(unsigned int);
extern "C" __declspec(dllimport) unsigned int __stdcall timeEndPeriod(unsigned int);
#else
static unsigned int timeBeginPeriod(unsigned int) { return 0; }   // macOS sleeps are fine-grained already
static unsigned int timeEndPeriod(unsigned int) { return 0; }
#endif

MidiSender::MidiSender(TD3Port& p) : Thread("TD-3 sender"), port(p)
{
    startThread(juce::Thread::Priority::highest);
}

MidiSender::~MidiSender()
{
    signalThreadShouldExit();
    notify();
    stopThread(2000);
}

void MidiSender::pushFromAudio(double dueMs, const juce::uint8* data, int size)
{
    if (size < 1 || size > 3) return;
    const auto scope = fifo.write(1);
    if (scope.blockSize1 + scope.blockSize2 < 1) return;   // full: drop
    auto& s = fifoData[(size_t)(scope.blockSize1 > 0 ? scope.startIndex1 : scope.startIndex2)];
    s.due = dueMs;
    s.n = size;
    std::memcpy(s.b, data, (size_t)size);
}

void MidiSender::push(double dueMs, std::vector<juce::uint8> bytes)
{
    if (bytes.empty()) return;
    {
        std::lock_guard<std::mutex> l(uiLock);
        if (uiQueue.size() > 20000) return;
        uiQueue.emplace_back(dueMs, std::move(bytes));
    }
    notify();
}

void MidiSender::run()
{
    timeBeginPeriod(1);   // 1 ms sleeps
    std::multimap<double, std::vector<juce::uint8>> queue;   // equal times keep their order
    std::vector<std::pair<double, std::vector<juce::uint8>>> fromUi;

    while (!threadShouldExit())
    {
        // collect
        const auto scope = fifo.read(fifo.getNumReady());
        auto take = [&](int start, int n) {
            for (int i = 0; i < n; ++i)
            {
                const auto& s = fifoData[(size_t)(start + i)];
                queue.emplace(s.due, std::vector<juce::uint8>(s.b, s.b + s.n));
            }
        };
        take(scope.startIndex1, scope.blockSize1);
        take(scope.startIndex2, scope.blockSize2);
        {
            std::lock_guard<std::mutex> l(uiLock);
            fromUi.swap(uiQueue);
        }
        for (auto& [t, b] : fromUi) queue.emplace(t, std::move(b));
        fromUi.clear();
        while (queue.size() > 20000) queue.erase(std::prev(queue.end()));

        // send what is due
        const double now = juce::Time::getMillisecondCounterHiRes();
        while (!queue.empty() && queue.begin()->first <= now + 0.5)
        {
            auto& b = queue.begin()->second;
            port.send(b.data(), (int)b.size());
            queue.erase(queue.begin());
        }

        // sleep until the next one (at most 1 ms: Live's events come in without a wake-up)
        wait(1);
    }
    timeEndPeriod(1);
}
