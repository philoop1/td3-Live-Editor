#include "seq.h"
#include <atomic>
#include <cmath>
#include <cstring>

namespace {
constexpr int kNotes = 2048, kAhead = 2048;
struct Pattern { int32_t ticks = 0, n = 0; double swing = 0.5; TD3SeqNote note[kNotes]; };
struct Ahead { double host; uint8_t b[3]; };
// Swing: ticks 0-5 of a pair of 16ths fill the first part of it, 6-11 the rest. The same as swingDelay in td3sync.js.
double warp(double t, double s) {
    const double base = std::floor(t / 12) * 12, k = t - base;
    return base + 12 * (k < 6 ? k / 6 * s : s + (k - 6) / 6 * (1 - s));
}
double unwarp(double t, double s) {
    const double base = std::floor(t / 12) * 12, k = (t - base) / 12;
    return base + (k < s ? k / s * 6 : 6 + (k - s) / (1 - s) * 6);
}
}

struct TD3Seq {
    // main thread -> audio thread
    std::atomic_flag busy = ATOMIC_FLAG_INIT;           // guards next and state; the audio thread never waits for it
    Pattern next; bool fresh = false;
    TD3SeqState state{};
    std::atomic<int> presses{0}, clears{0};
    std::atomic<bool> mute{false};
    Ahead ring[kAhead]; std::atomic<uint32_t> head{0}, tail{0};
    // audio thread only
    Pattern now;
    Ahead wait[kAhead]; int waiting = 0;
    int pressed = 0, cleared = 0;
    bool moved = false, silent = false, free = false, playing = false;
    double pos = 0, seenBeat = -1e9;                    // pos: up to here (ticks, as heard) it has played
    uint32_t dice = 0;
    bool on[16][128] = {}, orphan[16][128] = {}; int orphans = 0; double orphanAt = 0;
};

TD3Seq *td3_seq_new(void) {
    TD3Seq *s = new TD3Seq();
    s->dice = uint32_t(reinterpret_cast<uintptr_t>(s) >> 4) | 1;       // two plug-ins do not play the same velocities
    return s;
}
void td3_seq_free(TD3Seq *s) { delete s; }

void td3_seq_pattern(TD3Seq *s, int32_t ticks, double swing, const TD3SeqNote *notes, int32_t n) {
    if (n < 0 || n > kNotes || ticks < 0) return;
    while (s->busy.test_and_set(std::memory_order_acquire)) {}
    s->next.ticks = ticks; s->next.n = n; s->next.swing = swing > 0.5 && swing <= 0.75 ? swing : 0.5;
    if (n) std::memcpy(s->next.note, notes, sizeof(TD3SeqNote) * size_t(n));
    s->fresh = true;
    s->busy.clear(std::memory_order_release);
}
void td3_seq_mute(TD3Seq *s, bool on) { s->mute = on; }
void td3_seq_press(TD3Seq *s) { ++s->presses; }
void td3_seq_clear(TD3Seq *s) { ++s->clears; }
void td3_seq_put(TD3Seq *s, const uint8_t b[3], double host) {
    const uint32_t h = s->head.load(std::memory_order_relaxed);
    if (h - s->tail.load(std::memory_order_acquire) >= kAhead) return;
    Ahead &a = s->ring[h % kAhead]; a.host = host; std::memcpy(a.b, b, 3);
    s->head.store(h + 1, std::memory_order_release);
}
TD3SeqState td3_seq_state(TD3Seq *s) {
    while (s->busy.test_and_set(std::memory_order_acquire)) {}
    const TD3SeqState r = s->state;
    s->busy.clear(std::memory_order_release);
    return r;
}

int32_t td3_seq_runs(TD3Seq *s, double *tick) {
    *tick = s->pos;
    return s->moved ? !s->silent : s->free && s->playing ? 2 : 0;
}

int32_t td3_seq_render(TD3Seq *s, TD3SeqHost h, double rate, int32_t frames, double hostMs, TD3SeqOut *out, int32_t max) {
    int32_t n = 0;
    auto put = [&](const uint8_t *b, double frame) {
        const uint8_t st = b[0] & 0xF0, c = b[0] & 15, k = b[1] & 127;
        const bool isOn = st == 0x90 && b[2] > 0;
        if (st != 0x90 && st != 0x80) return;
        if (!isOn && !s->on[c][k]) return;              // nothing to end
        if (n >= max) return;
        s->on[c][k] = isOn;
        if (s->orphan[c][k]) { s->orphan[c][k] = false; --s->orphans; }
        const int32_t f = int32_t(frame < 0 ? 0 : frame > frames - 1 ? frames - 1 : frame);
        out[n++] = {f, {b[0], b[1], b[2]}};
    };
    auto off = [&](bool orphansOnly, double frame) {
        for (int c = 0; c < 16; ++c) for (int k = 0; k < 128; ++k)
            if (s->on[c][k] && (!orphansOnly || s->orphan[c][k])) { const uint8_t b[3] = {uint8_t(0x80 | c), uint8_t(k), 0}; put(b, frame); }
    };
    if (frames <= 0 || rate <= 0) return 0;
    const double tempo = h.hasTempo && h.tempo > 1 && h.tempo < 2000 ? h.tempo : 120;
    const double perFrame = tempo * 24 / 60 / rate;

    // the host runs, stops, or somebody pressed Play
    const bool started = h.moving && !s->moved, stopped = !h.moving && s->moved;
    s->moved = h.moving;
    if (started) s->silent = false;
    if (started || stopped) s->free = false;
    for (const int p = s->presses.load(); s->pressed != p; ++s->pressed) {
        if (h.moving) s->silent = !s->silent;
        else { s->free = !s->free; s->pos = 0; }
    }
    const bool mute = s->mute.load();
    const bool play = !mute && (h.moving ? !s->silent : s->free);

    if (!s->busy.test_and_set(std::memory_order_acquire)) {
        if (s->fresh) {
            s->now.ticks = s->next.ticks; s->now.n = s->next.n; s->now.swing = s->next.swing;
            std::memcpy(s->now.note, s->next.note, sizeof(TD3SeqNote) * size_t(s->next.n));
            s->fresh = false;
            // the new pattern may not end what sounds: that ends with its next note, or after a 16th
            for (int c = 0; c < 16; ++c) for (int k = 0; k < 128; ++k)
                if (s->on[c][k] && !s->orphan[c][k]) { s->orphan[c][k] = true; ++s->orphans; }
            s->orphanAt = s->pos + 6;
        }
        s->busy.clear(std::memory_order_release);
    }

    if (s->playing && !play) off(false, 0);
    double from = s->pos, to = s->pos;
    if (play) {
        // Where are we? The host's beat, unless it is only a rounding error away from where the last buffer ended.
        const double beat = h.moving && h.hasBeat ? h.beat * 24 : s->pos;
        const bool jump = !s->playing || std::fabs(beat - s->pos) > 1;
        if (jump) {
            if (s->playing) off(false, 0);
            from = h.moving && !h.hasBeat && !s->playing ? 0 : beat;
            from -= 0.05;                               // a beat of 4.0000001 is the 1
        }
        to = (h.moving && h.hasBeat ? beat : jump ? from + 0.05 : from) + frames * perFrame;
        const Pattern &p = s->now;
        if (p.ticks > 0 && to > from) {
            const double base = h.moving && h.hasBeat ? beat : jump ? from + 0.05 : from;
            const double a = unwarp(from, p.swing), z = unwarp(to, p.swing);
            // rounds that touch this buffer; before the first beat (count-in) nothing plays
            for (long long r = (long long)std::floor(a / p.ticks); r * double(p.ticks) < z; ++r) {
                if (r < 0) continue;
                for (int i = 0; i < p.n; ++i) {
                    const double t = double(r) * p.ticks + p.note[i].tick;
                    if (t < a || t >= z) continue;
                    const double f = std::floor((warp(t, p.swing) - base) / perFrame + 1e-6);
                    if (s->orphans && (p.note[i].b[0] & 0xF0) == 0x90) off(true, f);
                    const TD3SeqNote &e = p.note[i];
                    uint8_t b[3] = {e.b[0], e.b[1], e.b[2]};
                    if (e.hi > b[2] && e.hi < 128 && (b[0] & 0xF0) == 0x90) {
                        s->dice ^= s->dice << 13; s->dice ^= s->dice >> 17; s->dice ^= s->dice << 5;
                        b[2] = uint8_t(b[2] + s->dice % uint32_t(e.hi - b[2] + 1));
                    }
                    put(b, f);
                }
            }
        }
        if (s->orphans && (to >= s->orphanAt || to < s->orphanAt - 24)) off(true, frames - 1);
        if (to > from || jump) s->pos = to;
    }
    s->playing = play;

    // what the page sends itself, each at its time
    if (const int c = s->clears.load(); c != s->cleared) { s->cleared = c; s->waiting = 0; s->tail.store(s->head.load(std::memory_order_acquire), std::memory_order_release); }
    for (uint32_t t = s->tail.load(std::memory_order_relaxed); t != s->head.load(std::memory_order_acquire) && s->waiting < kAhead; s->tail.store(++t, std::memory_order_release)) {
        int i = s->waiting++;                           // in order of time, equal ones as they came
        for (; i && s->wait[i - 1].host > s->ring[t % kAhead].host; --i) s->wait[i] = s->wait[i - 1];
        s->wait[i] = s->ring[t % kAhead];
    }
    int gone = 0;
    const double end = hostMs + frames * 1000.0 / rate;
    while (gone < s->waiting && s->wait[gone].host < end && n < max) { put(s->wait[gone].b, (s->wait[gone].host - hostMs) * rate / 1000); ++gone; }
    if (gone) { s->waiting -= gone; std::memmove(s->wait, s->wait + gone, sizeof(Ahead) * size_t(s->waiting)); }

    // the host wants them in order
    for (int i = 1; i < n; ++i) { const TD3SeqOut x = out[i]; int j = i; for (; j && out[j - 1].frame > x.frame; --j) out[j] = out[j - 1]; out[j] = x; }

    if (!s->busy.test_and_set(std::memory_order_acquire)) {
        s->state = {play, h.moving, tempo, h.hasBeat ? h.beat + frames * perFrame / 24 : 0, unwarp(play ? s->pos : 0, s->now.swing), end};
        s->busy.clear(std::memory_order_release);
    }
    return n;
}
