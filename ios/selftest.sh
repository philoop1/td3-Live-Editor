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
for _ in $(seq 60); do [ -f "$DOCS/selftest.json" ] && break; sleep 2; done
xcrun simctl io "$DEV" screenshot build/selftest.png || true
# Another app in front for 75 s: do the notes go on? The second run is without StayAwake, for comparison.
count() { cut -d' ' -f1 "$DOCS/sent.txt" 2>/dev/null || echo 0; }
background() {
  sleep 3
  xcrun simctl launch "$DEV" com.apple.Preferences >/dev/null
  sleep 45; local a; a=$(count)
  sleep 30; echo $(( $(count) - a ))
}
KEPT=$(background); echo "state: $(cat "$DOCS/sent.txt")"
xcrun simctl terminate "$DEV" $ID || true
rm -f "$DOCS/selftest.json.old"; mv "$DOCS/selftest.json" "$DOCS/selftest.json.old"; rm -f "$DOCS/sent.txt"
xcrun simctl launch "$DEV" $ID -selftest -asleep
for _ in $(seq 60); do [ -f "$DOCS/selftest.json" ] && break; sleep 2; done
BEFORE=$(background)
mv "$DOCS/selftest.json.old" "$DOCS/selftest.json"
echo "::notice title=Background::notes in 30 s behind another app: $KEPT of 300, without StayAwake $BEFORE"
xcrun simctl shutdown "$DEV" || true
[ "$KEPT" -gt 270 ] || { echo "::error title=Background::the notes stop behind another app"; exit 1; }
DOCS="$DOCS" python3 - <<'PY'
import json, os, sys
docs = os.environ['DOCS']
try: r = json.load(open(docs + '/selftest.json'))
except Exception as e: print(f'::error title=Self-test::no report from the app ({e})'); sys.exit(1)
r['saved'] = os.path.exists(docs + '/selftest.syx') and open(docs + '/selftest.syx', 'rb').read() == b'\xf0\x01\x02\xf7'
ok = (not r['errors'] and r.get('input') == 'TD-3' and r.get('output') == 'TD-3' and r.get('dumps') == 16
      and r.get('storage') and r.get('syncPorts') and r.get('running') and abs((r.get('bpm') or 0) - 120) < 2 and r.get('dialogs') and r.get('firmwareTabHidden') and r['saved'])
print(('::notice' if ok else '::error') + ' title=Self-test::' + ('OK ' if ok else 'FAILED ') + json.dumps(r))
sys.exit(0 if ok else 1)
PY
