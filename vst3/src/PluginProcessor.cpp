#include "PluginProcessor.h"
#include "PluginEditor.h"
#include "Log.h"
#include <cmath>
#include <cstring>
#include <limits>

TD3Processor::TD3Processor()
    : AudioProcessor(BusesProperties().withOutput("Output", juce::AudioChannelSet::stereo(), true))
{
    td3::log(juce::String("instance created (") + juce::PluginHostType().getHostDescription()
             + ", build " + __DATE__ + " " + __TIME__ + ")");
    port.onReceive = [this](std::vector<TD3Port::Msg>& batch) { fromTd3(batch); };
    port.onStatus = [this] {
        if (auto* ed = dynamic_cast<TD3Editor*>(getActiveEditor())) ed->showPortStatus();
    };
    startTimer(20);
}

void TD3Processor::prepareToPlay(double sampleRate, int) { sr = sampleRate > 0 ? sampleRate : 44100.0; }

void TD3Processor::releaseResources()
{
    const double now = juce::Time::getMillisecondCounterHiRes();
    allNotesOff(now);
    makeClock({}, now, 1.0, 0);   // stop the clock
}

// note-offs for every note this plugin turned on and did not turn off (transport stop, plugin off)
void TD3Processor::allNotesOff(double dueMs)
{
    for (int ch = 0; ch < 16; ++ch)
    {
        if (held[(size_t)ch].none()) continue;
        for (int n = 0; n < 128; ++n)
            if (held[(size_t)ch][(size_t)n])
            {
                const juce::uint8 off[3] = { (juce::uint8)(0x80 | ch), (juce::uint8)n, 0 };
                sender.pushFromAudio(dueMs, off, 3);
            }
        held[(size_t)ch].reset();
    }
}

void TD3Processor::fromTd3(std::vector<TD3Port::Msg>& batch)
{
    for (auto& m : batch)
    {
        const auto& b = m.b;
        // the reply the plugin asked for itself (12 / 16 with the window closed): not for the page
        if (job.waiting && b.size() == 123 && b[0] == 0xF0 && b[7] == 0x78 && b[8] == job.g && b[9] == job.p)
        {
            finishNativeLength(b);
            continue;
        }
        // the page gets Live's clock: the TD-3's own clock would count twice
        if (clockToPage.load() && !b.empty() && (b[0] == 0xF8 || b[0] == 0xFA || b[0] == 0xFB || b[0] == 0xFC || b[0] == 0xF2))
            continue;
        pending.push_back(std::move(m));
    }
    deliver();
}

double TD3Processor::sixteenthAt(double ms) const
{
    const int top = stampIdx.load();
    for (int i = 0; i < 256; ++i)
    {
        const auto& st = stamps[(size_t)((top - i) & 255)];
        if (st.ms.load() > ms) continue;
        if (!st.playing.load() || ms - st.ms.load() > 200.0) break;
        return (st.ppq.load() + (ms - st.ms.load()) * st.bpm.load() / 60000.0) * 4.0;
    }
    return std::numeric_limits<double>::quiet_NaN();
}

// The TD-3 plays step pos (0 = its step 1) at time t; Live is at 16th x then. Its step 1 then
// falls on Live's 16th (x - pos) mod len of the bar: 0 = on the one. The note comes back from the
// TD-3 a bit after Live played that 16th (audio + USB): rounded to the nearest 16th. Shown once it
// is the same three times in a row.
void TD3Processor::tdPosition(double t, int pos, int len, bool known)
{
    juce::String text;
    const double x = sixteenthAt(t);
    if (pos < 0 || len < 1 || !known || std::isnan(x)) { offsetLast = -999; offsetSame = 0; offsetText = {}; stepOnOne = -1; return; }
    const int d = (int)((((juce::int64)std::llround(x) - pos) % len + len) % len);
    if (d == offsetLast) ++offsetSame; else { offsetLast = d; offsetSame = 1; }
    if (offsetSame < 3) return;
    stepOnOne = d;
    const auto where = juce::String(d / 4 + 1) + "." + juce::String(d % 4 + 1);   // beat.16th in the bar
    text = d == 0 ? juce::String("TD-3 step 1 = Live 1.1")
                  : "TD-3 step 1 = Live " + where + " (" + juce::String(d) + " 16ths off)";
    if (text != offsetText) td3::log("offset: " + text + juce::String::formatted(" [len %d]", len));
    offsetText = text;
}

void TD3Processor::setSlot(int g, int p)
{
    if (g < 0 || g > 15 || p < 0 || p > 127) return;
    if (slotG.load() == g && slotP.load() == p) return;
    slotG = g; slotP = p;
    td3::log(juce::String::formatted("running slot (from the page): %02X %02X", g, p));
}

void TD3Processor::timerCallback()
{
    if (learned.exchange(false))
    {
        td3::log("length CC learned: CC " + juce::String(lenCC.load()));
        if (onSettingsChanged) onSettingsChanged();
    }
    if (const int len = lenRequest.exchange(0))
    {
        waitingLen = len;
        waitingTrip = tripFlag.load();
        td3::log("length CC " + juce::String(lenCC.load()) + " -> " + juce::String(len) + " steps"
                 + (waitingTrip ? " + triplet flag" : ""));
    }
    if (waitingLen) applyLength();
    if (job.waiting && juce::Time::getMillisecondCounterHiRes() > job.deadline)
    {
        job.waiting = false;
        td3::log(juce::String::formatted("length %d: no answer from the TD-3 for slot %02X %02X", job.len, job.g, job.p));
    }

    // Live's clock for the page: into the queue to the page at its time (so the page sees the real gaps)
    const auto scope = pageFifo.read(pageFifo.getNumReady());
    auto take = [&](int start, int n) {
        for (int i = 0; i < n; ++i)
        {
            const auto& c = pageData[(size_t)(start + i)];
            pageHold.push_back({ c.due, TD3Port::Bytes(c.b, c.b + c.n) });
        }
    };
    take(scope.startIndex1, scope.blockSize1);
    take(scope.startIndex2, scope.blockSize2);
    if (!pageHold.empty())
    {
        const double now = juce::Time::getMillisecondCounterHiRes();
        size_t k = 0;
        while (k < pageHold.size() && pageHold[k].t <= now) pending.push_back(std::move(pageHold[k++]));
        pageHold.erase(pageHold.begin(), pageHold.begin() + (long)k);
        if (k) deliver();
    }

    if (const int ev = clockEvent.exchange(0))
        td3::log(ev == 1 ? juce::String("clock from Live: start") + (clockTd3 ? " -> TD-3" : "") + (clockPage ? " -> page" : "")
                         : juce::String::formatted("clock from Live: stop (%d ticks to the TD-3, %d to the page)", ticksTd3.load(), ticksPage.load()));
}

// the page when it is there (it also updates its editor and its copy of the slot), else the plugin
void TD3Processor::applyLength()
{
    if (!waitingLen) return;
    auto* ed = dynamic_cast<TD3Editor*>(getActiveEditor());
    if (ed != nullptr && ed->canReceive())
    {
        ed->setLength(waitingLen, waitingTrip);
        waitingLen = 0;
        return;
    }
    if (job.waiting) return;   // the one before is still on its way
    const int len = waitingLen;
    waitingLen = 0;
    startNativeLength(len, waitingTrip);
}

void TD3Processor::startNativeLength(int len, bool trip)
{
    const int g = slotG.load(), p = slotP.load();
    if (g < 0 || p < 0) { td3::log("length " + juce::String(len) + ": the running slot is not known yet (open the window, Take)"); return; }
    if (port.getState() != TD3Port::State::connected) { td3::log("length " + juce::String(len) + ": TD-3 not connected"); return; }
    job = { len, trip, g, p, juce::Time::getMillisecondCounterHiRes() + 2000.0, true };
    sender.push(0, { 0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x0A, 0x77, (juce::uint8)g, (juce::uint8)p, 0xF7 });
}

// same as setLength in the page: only bytes 110-111 (and 108-109 with the triplet flag)
void TD3Processor::finishNativeLength(TD3Port::Bytes d)
{
    job.waiting = false;
    const int len = job.len;
    const int was = ((d[110] & 15) << 4) | (d[111] & 15);
    const int tripWas = ((d[108] & 15) << 4) | (d[109] & 15);
    d[110] = (juce::uint8)(len >> 4); d[111] = (juce::uint8)(len & 15);
    if (job.trip) { d[108] = 0; d[109] = len == 12 ? 1 : 0; }
    const int tripNow = ((d[108] & 15) << 4) | (d[109] & 15);
    const auto slot = juce::String::formatted("%02X %02X", job.g, job.p);
    if (was == len && tripWas == tripNow) { td3::log("length " + juce::String(len) + ": slot " + slot + " has it already"); return; }
    sender.push(0, std::move(d));
    td3::log("length " + juce::String(len) + (job.trip ? " + triplet flag" : "") + ": slot " + slot + " written by the plugin (window closed)");
}

TD3Processor::~TD3Processor()
{
    stopTimer();
    port.onReceive = nullptr;
    port.onStatus = nullptr;
    td3_seq_free(seq);
    td3::log("instance deleted");
}

void TD3Processor::deliver()
{
    if (pending.empty()) return;
    auto* ed = dynamic_cast<TD3Editor*>(getActiveEditor());
    // what is older than 10 s is no use to the page any more (its capture needs the last loops)
    const double oldest = juce::Time::getMillisecondCounterHiRes() - 10000.0;
    while (!pending.empty() && (pending.front().t < oldest || pending.size() > 20000)) pending.pop_front();
    if (ed == nullptr || !ed->canReceive() || pending.empty()) return;   // window closed / hidden / page not ready: keep
    std::vector<TD3Port::Msg> batch(std::make_move_iterator(pending.begin()), std::make_move_iterator(pending.end()));
    pending.clear();
    ed->toPage(batch);
}

bool TD3Processor::isBusesLayoutSupported(const BusesLayout& layouts) const
{
    const auto out = layouts.getMainOutputChannelSet();
    return out == juce::AudioChannelSet::stereo() || out == juce::AudioChannelSet::mono();
}

// Live's notes / CCs on this track -> the TD-3, each at its time in the block (the sender thread
// sends it then; Live's audio latency stays, it can be evened out with the track delay).
void TD3Processor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    buffer.clear();   // no sound: the TD-3 makes it
    const double blockStart = blockTime(buffer.getNumSamples());
    const double msPerSample = 1000.0 / sr;

    for (const auto meta : midi)
    {
        const auto* d = meta.data;
        const int n = meta.numBytes;
        if (n < 1 || n > 3 || d[0] < 0x80 || d[0] >= 0xF0) continue;   // no SysEx / system messages from the track
        const int hi = d[0] & 0xF0, ch = d[0] & 0x0F;
        const double due = blockStart + meta.samplePosition * msPerSample;

        if (hi == 0xB0 && n == 3)
        {
            if (learning.exchange(false)) { lenCC = d[1]; learned = true; }
            if (d[1] == lenCC.load())
            {
                // the length CC: not to the TD-3; only a change counts (>= 64 -> 12 steps, < 64 -> 16)
                const int st = d[2] >= 64 ? 1 : 0;
                if (st != lastLenState) { lastLenState = st; lenRequest = st ? 12 : 16; }
                continue;
            }
            if (d[1] == 123) held[(size_t)ch].reset();   // all notes off from Live
        }
        if (hi == 0x90 && n == 3 && d[2] > 0) held[(size_t)ch].set(d[1]);
        else if ((hi == 0x80 || hi == 0x90) && n == 3) held[(size_t)ch].reset(d[1]);
        sender.pushFromAudio(due, d, n);
    }
    midi.clear();

    // transport stopped: no hanging notes on the TD-3
    bool playing = false;
    juce::Optional<juce::AudioPlayHead::PositionInfo> pos;
    if (auto* ph = getPlayHead()) pos = ph->getPosition();
    if (pos) playing = pos->getIsPlaying();
    if (pos && pos->getBpm().hasValue()) liveBpm = *pos->getBpm();
    {
        const int k = (stampIdx.load() + 1) & 255;
        auto& st = stamps[(size_t)k];
        st.ms = blockStart;
        st.ppq = pos && pos->getPpqPosition().hasValue() ? *pos->getPpqPosition() : 0.0;
        st.bpm = pos && pos->getBpm().hasValue() ? *pos->getBpm() : 120.0;
        st.playing = playing && pos->getPpqPosition().hasValue();
        stampIdx = k;
    }
    if (wasPlaying && !playing) allNotesOff(blockStart + buffer.getNumSamples() * msPerSample);
    wasPlaying = playing;

    // the sequencer: its notes go to the host
    const bool hasBeat = pos && pos->getPpqPosition().hasValue();
    TD3SeqHost host {};
    host.moving = playing;
    host.hasTempo = pos && pos->getBpm().hasValue();
    host.tempo = host.hasTempo ? *pos->getBpm() : 120.0;
    host.hasBeat = hasBeat;
    host.beat = hasBeat ? *pos->getPpqPosition() : 0.0;
    const int n = td3_seq_render(seq, host, sr, buffer.getNumSamples(), blockStart, seqOut.data(), (int)seqOut.size());
    for (int i = 0; i < n; ++i) midi.addEvent(seqOut[(size_t)i].b, 3, seqOut[(size_t)i].frame);

    // the clock: along with Live, or with the sequencer while Live stands still
    double tick = 0;
    const int runs = td3_seq_runs(seq, &tick);
    Beat at;
    at.bpm = host.tempo > 1.0 ? host.tempo : 120.0;
    if (runs == 1 && playing && hasBeat) { at.playing = true; at.ppq = host.beat; }
    else if (runs == 2) { at.playing = true; at.ppq = tick / 24.0 - buffer.getNumSamples() * msPerSample * at.bpm / 60000.0; }
    at.source = runs;
    makeClock(at, blockStart, msPerSample, buffer.getNumSamples());
}

// The host calls for its blocks a little early or late. The clock and the notes to the TD-3 must not
// shake along: the time runs on by the length of the blocks and follows the real one slowly.
double TD3Processor::blockTime(int numSamples)
{
    const double now = juce::Time::getMillisecondCounterHiRes();
    const double off = now - blockClock;
    if (std::abs(off) > 30.0) blockClock = now; else blockClock += off * 0.02;
    const double t = blockClock;
    blockClock += numSamples * 1000.0 / sr;
    return t + 3.0;                       // room for blocks that come late
}

void TD3Processor::takePage(const juce::var& o)
{
    td3_seq_mute(seq, (bool)o["mute"]);
    const auto* list = o["notes"].getArray();
    if (list == nullptr) return;
    std::vector<TD3SeqNote> notes;
    for (const auto& e : *list)
        if (e.size() == 4 || e.size() == 5)     // five: a range of velocities
            notes.push_back({ (int32_t)(int)e[0], { (uint8_t)(int)e[1], (uint8_t)((int)e[2] & 127), (uint8_t)((int)e[3] & 127) }, (uint8_t)(e.size() == 5 ? (int)e[4] & 127 : 0) });
    const double sw = o.hasProperty("swing") ? (double)o["swing"] : 0.5;
    td3_seq_pattern(seq, (int)o["ticks"], sw, notes.data(), (int32_t)notes.size());
    swing = sw > 0.5 && sw <= 0.75 ? sw : 0.5;
    auto* keep = new juce::DynamicObject();
    for (auto* k : { "ticks", "swing", "notes", "page" }) keep->setProperty(k, o[k]);
    const auto text = juce::JSON::toString(juce::var(keep), true);
    const juce::SpinLock::ScopedLockType l(projectLock);
    pageState = text;
}

void TD3Processor::emitClock(double dueMs, const juce::uint8* b, int n, bool toTd3, bool toPage)
{
    if (toTd3) sender.pushFromAudio(dueMs, b, n);
    if (toPage)
    {
        const auto scope = pageFifo.write(1);
        if (scope.blockSize1 + scope.blockSize2 < 1) return;
        auto& c = pageData[(size_t)(scope.blockSize1 > 0 ? scope.startIndex1 : scope.startIndex2)];
        c.due = dueMs; c.n = n;
        std::memcpy(c.b, b, (size_t)n);
    }
}

// MIDI clock: 24 ticks per quarter at Live's song position. The TD-3 begins with step 1 at a Start, so the
// Start (FA) comes on a 1: at once from the beginning of a bar, else on the next one. Stop = FC.
// Loop jumps: the ticks go on from the new position (no new start, the TD-3 keeps counting).
// Swing: the ticks are shifted (swingDelay in td3sync.js), so the TD-3 swings with the notes.
void TD3Processor::makeClock(const Beat& at, double blockStart, double msPerSample, int numSamples)
{
    const bool wantTd3 = clockToTd3.load(), wantPage = clockToPage.load();
    static const juce::uint8 fa[1] = { 0xFA }, fc[1] = { 0xFC }, f8[1] = { 0xF8 };

    // stopped, or the targets changed while running: stop for the old targets (a change starts anew)
    if (clockRunning && (!at.playing || at.source != clockSource || wantTd3 != clockTd3 || wantPage != clockPage))
    {
        emitClock(blockStart, fc, 1, clockTd3, clockPage);
        clockRunning = false;
        clockEvent = 2;
    }
    clockTd3Runs = at.playing && wantTd3;
    if (!at.playing || (!wantTd3 && !wantPage)) return;

    const double ppqPerMs = at.bpm / 60000.0;
    const double ppqEnd = at.ppq + numSamples * msPerSample * ppqPerMs;
    const double sw = swing.load();
    auto dueOf = [&](double ppq) { return blockStart + (ppq - at.ppq) / ppqPerMs; };
    auto swung = [sw](juce::int64 tick) {
        const auto k = (double)(((tick % 12) + 12) % 12);
        return ((double)tick - k + 12.0 * (k < 6.0 ? k / 6.0 * sw : sw + (k - 6.0) / 6.0 * (1.0 - sw))) / 24.0;
    };

    if (!clockRunning)
    {
        const double bar = juce::jmax(0.0, std::ceil(at.ppq / 4.0 - 1.0e-6) * 4.0);
        if (bar >= ppqEnd) return;   // not there yet
        clockTd3 = wantTd3; clockPage = wantPage; clockSource = at.source;
        ticksTd3 = 0; ticksPage = 0;
        emitClock(dueOf(bar), fa, 1, clockTd3, clockPage);
        nextTick = (juce::int64)std::llround(bar * 24.0);
        clockRunning = true;
        clockEvent = 1;
    }
    else if (std::abs(at.ppq - lastPpqEnd) > 1.0 / 48.0)
    {
        nextTick = (juce::int64)std::ceil(at.ppq * 24.0 - 1.0e-9);   // loop jump / relocate while playing
    }
    lastPpqEnd = ppqEnd;

    for (double t; (t = swung(nextTick)) < ppqEnd; ++nextTick)
    {
        emitClock(dueOf(t), f8, 1, clockTd3, clockPage);
        if (clockTd3) ++ticksTd3;
        if (clockPage) ++ticksPage;
    }
}

juce::AudioProcessorEditor* TD3Processor::createEditor() { return new TD3Editor(*this); }

void TD3Processor::getStateInformation(juce::MemoryBlock& dest)
{
    juce::XmlElement x("TD3LivePattern");
    x.setAttribute("version", 1);
    x.setAttribute("lenCC", lenCC.load());
    x.setAttribute("tripFlag", tripFlag.load());
    x.setAttribute("timing", timingName(getTiming()));
    x.setAttribute("editorW", editorW.load());
    x.setAttribute("editorH", editorH.load());
    x.setAttribute("editorUser", editorUserSized.load());
    x.setAttribute("project", getProject());
    x.setAttribute("port", port.getPreferred());        // "" = Auto (first free TD-3)
    x.setAttribute("td3", port.isEnabled());
    x.setAttribute("slotG", slotG.load());
    x.setAttribute("slotP", slotP.load());
    x.setAttribute("page", getPage());                  // the pattern and the settings of the page
    x.setAttribute("activePort", port.getPortName());   // only for information / tests
    copyXmlToBinary(x, dest);
}

void TD3Processor::setStateInformation(const void* data, int size)
{
    const auto x = getXmlFromBinary(data, size);
    if (x == nullptr || !x->hasTagName("TD3LivePattern")) return;
    lenCC = juce::jlimit(0, 127, x->getIntAttribute("lenCC", 85));
    tripFlag = x->getBoolAttribute("tripFlag", false);
    if (x->hasAttribute("timing")) setTiming(timingFromName(x->getStringAttribute("timing")));
    else setTiming(x->getBoolAttribute("clockToTd3", false) ? timingAbleton : timingTrigger);   // M4 test builds
    editorW = x->getIntAttribute("editorW", 0);
    editorH = x->getIntAttribute("editorH", 0);
    editorUserSized = x->getBoolAttribute("editorUser", false);
    if (!editorUserSized) editorW = editorH = 0;                    // our own default size: take the current default
    if (editorW > 0) { editorW = juce::jlimit(600, 3000, editorW.load()); editorH = juce::jlimit(400, 2000, editorH.load()); }
    if (x->hasAttribute("slotG")) { slotG = juce::jlimit(-1, 15, x->getIntAttribute("slotG", -1)); slotP = juce::jlimit(-1, 127, x->getIntAttribute("slotP", -1)); }
    port.setPreferred(x->getStringAttribute("port"));
    port.setEnabled(x->getBoolAttribute("td3", true));   // sets from before the switch: on, as they were
    if (const auto text = x->getStringAttribute("page"); text.isNotEmpty() && text != getPage())
        if (const auto o = juce::JSON::parse(text); o.isObject())
        {
            takePage(o);
            // the state may come from any thread, the page belongs to the message thread
            juce::MessageManager::callAsync([w = juce::WeakReference<TD3Processor>(this)] { if (w && w->onPageLoaded) w->onPageLoaded(); });
        }
    const auto proj = x->getStringAttribute("project");
    setProject(proj.isNotEmpty() ? proj : juce::String("Default"));
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new TD3Processor(); }
