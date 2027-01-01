// c++ -std=c++17 ios/seq.cpp ios/seq.test.cpp -o seqtest && ./seqtest ; reads rounds made by the page's code: node ios/seq.test.js runs both.
#include "seq.h"
#include <cmath>
#include <cstdio>
#include <vector>
#include <map>
#include <random>
static int bad = 0;
#define CHECK(c, ...) do { if (!(c)) { ++bad; if (bad < 20) { printf("FAIL " __VA_ARGS__); printf("\n"); } } } while (0)
struct Got { double t; int st, k, v; };
int main() {
    std::mt19937 rnd(3); int cases, played = 0; double worst = 0;
    if (scanf("%d", &cases) != 1) return 2;
    for (int c = 0; c < cases; ++c) {
        // a pattern, then what the page's own player sends for it: beats and notes
        int ticks, n, m; double swing;
        if (scanf("%d %lf %d", &ticks, &swing, &n) != 3) return 2;
        std::vector<TD3SeqNote> ev(n); for (auto &e : ev) { int t, a, b, v; if (scanf("%d %d %d %d", &t, &a, &b, &v) != 4) return 2; e = {t, {uint8_t(a), uint8_t(b), uint8_t(v)}, 0}; }
        if (scanf("%d", &m) != 1) return 2;
        std::vector<Got> want(m); for (auto &w : want) if (scanf("%lf %d %d %d", &w.t, &w.st, &w.k, &w.v) != 4) return 2;
        TD3Seq *s = td3_seq_new(); td3_seq_pattern(s, ticks, swing, ev.data(), n);
        const double rate = c % 2 ? 44100 : 48000, bpm = 50 + rnd() % 200; TD3SeqOut out[512]; std::vector<Got> got;
        double at = 0; const double last = 6.0 * ticks / 24;
        while (at < last) {
            const int f = 32 << rnd() % 6;
            const int k = td3_seq_render(s, {true, true, true, bpm, at + (rnd() % 3 - 1.0) * 1e-7}, rate, f, 0, out, 512);
            for (int i = 0; i < k; ++i) got.push_back({at + out[i].frame / rate * bpm / 60, out[i].b[0], out[i].b[1], out[i].b[2]});
            at += f / rate * bpm / 60;
        }
        // the first round starts from silence, so compare from the second on
        std::map<int, std::vector<double>> a, b; const double lo = ticks / 24.0 - 0.001, hi = last - ticks / 24.0 - 0.001;
        for (auto &g : got) if (g.t >= lo && g.t < hi) a[g.st << 16 | g.k << 8 | g.v].push_back(g.t);
        for (auto &g : want) if (g.t >= lo && g.t < hi) b[g.st << 16 | g.k << 8 | g.v].push_back(g.t);
        CHECK(a.size() == b.size(), "case %d: other notes, %zu and %zu", c, a.size(), b.size());
        for (auto &[k, l] : b) {
            CHECK(a[k].size() == l.size(), "case %d: note %x %zu times, wanted %zu", c, k, a[k].size(), l.size());
            for (size_t i = 0; i < l.size() && i < a[k].size(); ++i) { const double ms = std::fabs(a[k][i] - l[i]) * 60000 / bpm; worst = std::fmax(worst, ms); CHECK(ms < 0.05, "case %d: %.3f ms off", c, ms); ++played; }
        }
        td3_seq_free(s);
    }
    // stop, jump, new pattern, Play without the host, notes of the page: nothing hangs
    for (int c = 0; c < 300; ++c) {
        TD3Seq *s = td3_seq_new(); std::map<int, int> on; TD3SeqOut out[512]; double beat = 0, ms = 1000; bool moving = false; int ons = 0;
        auto fresh = [&] { std::vector<TD3SeqNote> ev; for (int i = 0; i < 16; ++i) if (rnd() % 3) { uint8_t k = uint8_t(36 + rnd() % 12); ev.push_back({i * 6, {0x90, k, 100}, 0}); if (i < 15 || rnd() % 2) ev.push_back({(i * 6 + 3 + int(rnd() % 8)) % 96, {0x80, k, 0}, 0}); }
            td3_seq_pattern(s, 96, 0.5 + (rnd() % 20) / 100.0, ev.data(), int(ev.size())); };
        std::map<int, double> since;
        auto go = [&](int blocks) { for (int i = 0; i < blocks; ++i) {
            const int k = td3_seq_render(s, {moving, true, true, 130, beat}, 48000, 512, ms, out, 512); int f = 0;
            for (int j = 0; j < k; ++j) { CHECK(out[j].frame >= f && out[j].frame < 512, "order"); f = out[j].frame; int key = out[j].b[1]; if ((out[j].b[0] & 0xF0) == 0x90) { on[key] = 1; since[key] = ms; ++ons; } else on.erase(key); }
            if (moving) beat += 512 / 48000.0 * 130 / 60; ms += 512 / 48.0; } };
        fresh(); go(10); CHECK(!ons, "plays without a start");
        moving = true; go(200); CHECK(ons, "silent although the host runs"); fresh(); go(100); beat = rnd() % 64 / 4.0; go(100);
        td3_seq_press(s); go(2); CHECK(on.empty(), "Stop in a running host: %zu notes hang", on.size()); ons = 0; go(100); CHECK(!ons, "plays after Stop");
        td3_seq_press(s); go(100); CHECK(ons, "Play does not bring it back"); moving = false; go(2); CHECK(on.empty(), "the host stops: %zu notes hang", on.size());
        ons = 0; td3_seq_press(s); go(200); CHECK(ons, "Play alone"); CHECK(td3_seq_state(s).playing, "state"); td3_seq_mute(s, true); go(2); CHECK(on.empty(), "a song starts"); ons = 0;
        for (int i = 0; i < 40; ++i) { const uint8_t a[3] = {0x90, 50, 90}, b[3] = {0x80, 50, 0}; td3_seq_put(s, b, ms + 60 + i * 30); td3_seq_put(s, a, ms + 40 + i * 30); }
        go(60); CHECK(ons >= 18, "notes of the page: %d", ons); td3_seq_clear(s); { const uint8_t b[3] = {0x80, 50, 0}; td3_seq_put(s, b, 0); } go(2); const int then = ons; go(50); CHECK(ons == then && on.empty(), "clear");
        td3_seq_free(s);
    }
    // a range of velocities: all of them come, nothing beside them, and a fixed one stays
    {
        TD3Seq *s = td3_seq_new(); TD3SeqOut out[64]; std::map<int, int> soft, hard;
        const TD3SeqNote ev[] = {{0, {0x90, 40, 20}, 29}, {3, {0x80, 40, 0}, 0}, {6, {0x90, 41, 77}, 0}, {9, {0x80, 41, 0}, 0}};
        td3_seq_pattern(s, 12, 0.5, ev, 4); double beat = 0; int ons = 0;
        for (int i = 0; i < 40000; ++i) { const int k = td3_seq_render(s, {true, true, true, 240, beat}, 48000, 512, 0, out, 64); beat += 512 / 48000.0 * 4;
            for (int j = 0; j < k; ++j) if (out[j].b[0] == 0x90) { ++(out[j].b[1] == 40 ? soft : hard)[out[j].b[2]]; ++ons; } }
        CHECK(soft.size() == 10 && soft.begin()->first == 20 && soft.rbegin()->first == 29, "random velocity: %zu values", soft.size());
        for (auto &[v, n] : soft) CHECK(n > ons / 2 / 10 * 0.7 && n < ons / 2 / 10 * 1.3, "velocity %d came %d of %d times", v, n, ons / 2);
        CHECK(hard.size() == 1 && hard.begin()->first == 77, "the fixed velocity changes"); td3_seq_free(s);
    }
    printf("seq: %d patterns, %d notes, never more than %.3f ms off, %d failures\n", cases, played, worst, bad);
    return bad ? 1 : 0;
}
