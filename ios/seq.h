// The sequencer of the plug-in, in plain C for App.swift: plays the editor's pattern to the beat of the host.
// td3_seq_render runs in the host's audio thread; everything else comes from the main thread.
#pragma once
#include <stdbool.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct TD3Seq TD3Seq;
typedef struct { int32_t tick; uint8_t b[3], hi; } TD3SeqNote;              // tick: 24 to a beat, from the start of the round; hi above b[2]: a velocity in between, a new one each time
typedef struct { bool moving, hasTempo, hasBeat; double tempo, beat; } TD3SeqHost;
typedef struct { int32_t frame; uint8_t b[3]; } TD3SeqOut;
typedef struct { bool playing, moving; double tempo, beat, tick, host; } TD3SeqState;   // the host's beat and the pattern's tick at host time (ms)

TD3Seq *td3_seq_new(void);
void td3_seq_free(TD3Seq *s);
void td3_seq_pattern(TD3Seq *s, int32_t ticks, double swing, const TD3SeqNote *notes, int32_t n);   // swing: 0.5 = straight
void td3_seq_mute(TD3Seq *s, bool on);                 // the page plays a song: the pattern keeps quiet
void td3_seq_press(TD3Seq *s);                         // the Play button
void td3_seq_put(TD3Seq *s, const uint8_t b[3], double host);     // a note of the page's own (songs), host time in ms
void td3_seq_clear(TD3Seq *s);                         // drops what the page sent ahead
int32_t td3_seq_render(TD3Seq *s, TD3SeqHost host, double rate, int32_t frames, double hostMs, TD3SeqOut *out, int32_t max);
TD3SeqState td3_seq_state(TD3Seq *s);
int32_t td3_seq_runs(TD3Seq *s, double *tick);         // audio thread, after render: 0 = stopped, 1 = with the host, 2 = by itself, up to tick (24 to a beat)
#ifdef __cplusplus
}
#endif
