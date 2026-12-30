// Ableton Link for App.swift, in plain C. Times are host times in ms, like Midi.nowMs().
#pragma once
#include <stdbool.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct { bool on; int peers; double bpm, beat; } TD3Link;
void td3_link_enable(bool on, double bpm);
void td3_link_tempo(double bpm);
void td3_link_zero(double host);              // the 1 is here, if no other app is there that has one already
TD3Link td3_link_at(double host);
int td3_link_inside(void);                    // 0: messages between apps on this device arrive, else an error number. Takes up to 0.3 s
void td3_link_test(double bpm);               // self-test: a second Link in the same app; 0 ends it
#ifdef __cplusplus
}
#endif
