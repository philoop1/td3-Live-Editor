#!/bin/bash
# Starts the simulator build with a made-up TD-3 and checks what the page reports (ios/selftest.js).
set -euo pipefail
cd "$(dirname "$0")"
ID=com.philoop.td3editor
DEV="$(xcrun simctl list devices available -j | python3 -c "
import json, sys
all = [d for r, l in json.load(sys.stdin)['devices'].items() if 'iOS' in r for d in l if 'iPad' in d['name']]
print(all[0]['udid'])")"
xcrun simctl boot "$DEV" || true
xcrun simctl bootstatus "$DEV" -b >/dev/null
xcrun simctl install "$DEV" build/simulator/TD3Editor.app
xcrun simctl launch "$DEV" $ID -selftest
DOCS="$(xcrun simctl get_app_container "$DEV" $ID data)/Documents"
for _ in $(seq 180); do [ -f "$DOCS/selftest.json" ] && break; sleep 2; done
xcrun simctl io "$DEV" screenshot build/selftest.png || true
# Why the app crashed, from the reports macOS has written since the last look: the test goes on, but ends red.
CRASHED=0; SEEN=""; REPORTS=~/Library/Logs/DiagnosticReports
crashes() {
  local f
  for f in "$REPORTS"/TD3*.ips; do
    [ -f "$f" ] || continue
    case "$SEEN" in *"|$f|"*) continue;; esac
    SEEN="$SEEN|$f|"; CRASHED=1
    echo "::error title=Crash ($1)::$(python3 - "$f" <<'PY' || true
import json, sys
t = open(sys.argv[1]).read().split('\n', 1)[1]
try:
    r = json.loads(t); th = r['threads'][r.get('faultingThread', 0)]; im = r.get('usedImages', [])
    name = lambda f: '%s %s' % (im[f['imageIndex']].get('name', '?') if f.get('imageIndex', -1) < len(im) else '?', f.get('symbol', hex(f.get('imageOffset', 0))))
    print(json.dumps([r.get('exception'), r.get('termination'), r.get('asi'), th.get('queue'), [name(f) for f in th['frames'][:14]]]))
except Exception as e: print('%s: %s' % (e, t[:900].replace('\n', ' ')))
PY
)"
  done
}
# Another app in front for a minute: do the notes go on? Each run ends with the notes of its last 30 seconds.
# A line every 10 s: notes, seconds the app lived, its state (2 = background), the sound of StayAwake, answers of the page, clock, zoom.
background() {
  local name="$1" a=0 b=0 line all="" i
  sleep 3; line="$(cat "$DOCS/sent.txt" 2>/dev/null || echo none)"; all="front: $line"
  xcrun simctl launch "$DEV" com.apple.Preferences >/dev/null
  for i in 1 2 3 4 5 6; do
    sleep 10; line="$(cat "$DOCS/sent.txt" 2>/dev/null || echo 0)"; all="$all | ${i}0 s: $line"
    [ $i = 3 ] && a="${line%% *}"; b="${line%% *}"
  done
  NOTES=$((b - a))
  echo "::notice title=Background $name::$NOTES of 300 notes. $all. Crashes: $(ls ~/Library/Logs/DiagnosticReports 2>/dev/null | grep -c TD3 || true)"
  crashes "$name"
}
again() {
  xcrun simctl terminate "$DEV" $ID || true
  rm -f "$DOCS/again.json"; [ ! -f "$DOCS/selftest.json" ] || mv "$DOCS/selftest.json" "$DOCS/again.json"     # none after a crash
  rm -f "$DOCS/sent.txt"
  xcrun simctl launch "$DEV" $ID -selftest "$1"
  for _ in $(seq 180); do [ -f "$DOCS/selftest.json" ] && break; sleep 2; done
}
# The first start on a cold simulator: if the test broke off (not: found something wrong), once more. The reason is shown either way.
BROKE="$(python3 -c "
import json, sys
try: r = json.load(open(sys.argv[1]))
except Exception as e: print('no report from the app (%s)' % e); sys.exit()
if r.get('at') != 'end': print('; '.join(r.get('errors') or ['stopped']))" "$DOCS/selftest.json")"
if [ -n "$BROKE" ]; then
  echo "::warning title=First start::the test broke off and is repeated once: $BROKE"
  crashes "first start"; again -again
fi
background "as it is"; KEPT=$NOTES
# The page, zoomed in on the way out, must be as it was before iPadOS takes its picture, and back in front (selftest.js left the editor at 1.2)
AWAY="$(cat "$DOCS/sent.txt" 2>/dev/null || echo none)"
xcrun simctl launch "$DEV" $ID >/dev/null; sleep 5
PULLED="$(cat "$DOCS/zoom.txt" 2>/dev/null || echo none none)"
BACK="$(cat "$DOCS/sent.txt" 2>/dev/null || echo none)"
echo "::notice title=Zoom::on the way out ${PULLED% *} -> ${PULLED#* }, behind another app ${AWAY##* }, in front again ${BACK##* }"
cp "$DOCS/selftest.json" "$DOCS/first.json"
again -soundonly; background "sound only"
again -asleep; background "without StayAwake"
# Nothing wakes the page: the app has to play the pattern on by itself (keeper.js), as much as it does in front
# What counts is the rate by the app's own clock: 120 BPM on two outputs = 96 clock ticks and 8 notes a second.
counted() { awk '{ print $1, $(NF - 1) }' "$DOCS/sent.txt"; }
rate() { echo "$1 $2 $3 $4" | awk '{ printf "%d", ($3 - $1) / ($4 - $2) + 0.5 }'; }
again -sleepy; sleep 3
A="$(counted)"; sleep 10; B="$(counted)"; background "page asleep, the app plays"; C="$(counted)"
xcrun simctl launch "$DEV" $ID >/dev/null; sleep 20; D="$(counted)"; sleep 25; E="$(counted)"
FRONT=$(rate $A $B); ASLEEP=$(rate $B $C); AGAIN=$(rate $D $E)
# The app sends a whole round (208 events) at a time, so a count can be one round early or late. From before to
# after the other app that hardly matters: nothing may be missing and nothing may have been played twice.
ALL=$(rate $B $D)
echo "::notice title=Keeper::a second in front $FRONT, behind another app $ASLEEP, in front again $AGAIN, all of it $ALL. $(tail -1 "$DOCS/background.txt" 2>/dev/null)"
mv "$DOCS/first.json" "$DOCS/selftest.json"
python3 -c "
import json, sys
r = json.load(open(sys.argv[1]))
print('::notice title=Views::zoom %s, visible jump %s (in a standstill %s), out of sight for at most %s ms, rounds %s, standstills %s, ok %s' % (r.get('zooms'), r.get('jump'), r.get('jumpStood'), r.get('dark'), r.get('rounds'), r.get('stood'), r.get('zoomOk')))" "$DOCS/selftest.json" || true
# The app as a host of its own plug-in: does it play to the host's beat, with the window closed and open?
xcrun simctl terminate "$DEV" $ID || true
xcrun simctl launch "$DEV" $ID -selftest -plugin
for _ in $(seq 90); do [ -f "$DOCS/plugin.json" ] && break; sleep 2; done
xcrun simctl io "$DEV" screenshot build/plugin.png || true
PLUG="$(cat "$DOCS/plugin.json" 2>/dev/null || echo '{}')"
PLUGOK="$(PLUG="$PLUG" python3 - <<'PY'
import json, os
r = json.loads(os.environ['PLUG']); c, o, s = (r.get(k, {}) for k in ('closed', 'open', 'stopped'))
# 8 s at 126 BPM: 17 beats with a note each
print(int(not r.get('error') and all(16 <= x.get('on', 0) <= 18 and x.get('beside', 9) <= 1.01 and x.get('keys') == [40, 41, 42, 43] for x in (c, o)) and s.get('on') == 0 and r.get('pageNotes') == 4))
PY
)"
echo "::$([ "$PLUGOK" = 1 ] && echo notice || echo error) title=Plug-in::$PLUG"
xcrun simctl shutdown "$DEV" || true
# The report first: a failure below must not hide it
SELFOK=1
DOCS="$DOCS" python3 - <<'PY' || SELFOK=0
import json, os, sys
docs = os.environ['DOCS']
try: r = json.load(open(docs + '/selftest.json'))
except Exception as e: print(f'::error title=Self-test::no report from the app ({e})'); sys.exit(1)
r['saved'] = os.path.exists(docs + '/selftest.syx') and open(docs + '/selftest.syx', 'rb').read() == b'\xf0\x01\x02\xf7'
ok = (not r['errors'] and r.get('input') == 'TD-3' and r.get('output') == 'TD-3' and r.get('dumps') == 16
      and r.get('storage') and r.get('syncPorts') and r.get('syncOnly') and r.get('running') and abs((r.get('bpm') or 0) - 120) < 2 and r.get('linkPeers') == 1 and abs(r.get('linkBpm') - 133) < 0.2 and (r.get('linkOff') is not None and r['linkOff'] < 5) and r.get('dialogs') and r.get('firmwareTabHidden') and r.get('long') and r.get('zoomOk') and r['saved'])
print(('::notice' if ok else '::error') + ' title=Self-test::' + ('OK ' if ok else 'FAILED ') + json.dumps(r))
sys.exit(0 if ok else 1)
PY
even() { [ "$1" -ge 98 ] && [ "$1" -le 110 ]; }
even "$FRONT" && even "$ASLEEP" && even "$AGAIN" && even "$ALL" || { echo "::error title=Keeper::the pattern does not go on evenly while the page is asleep"; exit 1; }
[ "$PLUGOK" = 1 ] || exit 1
[ "$KEPT" -gt 270 ] || { echo "::error title=Background::the notes stop behind another app"; exit 1; }
echo "$PULLED ${AWAY##* } ${BACK##* }" | awk 'function ok(z) { return z > 1.15 && z < 1.25 } { exit !($1 == 1.5 && ok($2) && ok($3) && ok($4)) }' || { echo "::error title=Zoom::the page does not come back with its zoom"; exit 1; }
[ "$SELFOK" = 1 ] && [ "$CRASHED" = 0 ]
