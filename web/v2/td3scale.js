// Scales for the editor: mother scales, their modes, and pulling notes onto a scale.
// Pure logic, no DOM (tests/test_scale.js).
(function (root) {
  // steps: the mother scale in semitones from its first note; modes: one name per degree
  const FAMILIES = [
    { key: 'dia', name: 'Diatonic', groups: [{ steps: [0, 2, 4, 5, 7, 9, 11],
      modes: ['Ionian (major)', 'Dorian', 'Phrygian', 'Lydian', 'Mixolydian', 'Aeolian (minor)', 'Locrian'] }] },
    { key: 'harm', name: 'Harmonic minor', groups: [{ steps: [0, 2, 3, 5, 7, 8, 11],
      modes: ['Harmonic minor', 'Locrian ♮6', 'Ionian ♯5', 'Dorian ♯4', 'Phrygian dominant', 'Lydian ♯2', 'Ultralocrian'] }] },
    { key: 'mel', name: 'Melodic minor', groups: [{ steps: [0, 2, 3, 5, 7, 9, 11],
      modes: ['Melodic minor', 'Dorian ♭2', 'Lydian augmented', 'Lydian dominant', 'Mixolydian ♭6', 'Locrian ♮2', 'Altered'] }] },
    { key: 'dbl', name: 'Double harmonic', groups: [{ steps: [0, 1, 4, 5, 7, 8, 11],
      modes: ['Double harmonic', 'Lydian ♯2 ♯6', 'Ultraphrygian', 'Hungarian minor', 'Oriental', 'Ionian ♯2 ♯5', 'Locrian ♭♭3 ♭♭7'] }] },
    { key: 'pent', name: 'Pentatonic', groups: [
      { name: 'Major / minor', steps: [0, 2, 4, 7, 9], modes: ['Major pentatonic', 'Egyptian', 'Man Gong', 'Ritusen', 'Minor pentatonic'] },
      { name: 'Hirajoshi', steps: [0, 2, 3, 7, 8], modes: ['Hirajoshi', 'Iwato', 'Mode 3', 'In (Sakura)', 'Chinese'] }] },
  ];
  // the mode on a degree (0-based), counted from its own first note
  function modeSteps(steps, degree) { return steps.map((_, k) => (steps[(degree + k) % steps.length] - steps[degree] + 12) % 12); }
  function inScale(note, tonic, steps) { return steps.includes((((note - tonic) % 12) + 12) % 12); }
  // the nearest note of the scale inside lo..hi; as near above as below: the lower one
  function snap(note, tonic, steps, lo, hi) {
    for (let d = 0; d < 12; d++) for (const n of [note - d, note + d]) if (n >= lo && n <= hi && inScale(n, tonic, steps)) return n;
    return note;
  }
  root.TD3SCALE = { FAMILIES, modeSteps, inScale, snap };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3SCALE;
})(typeof window !== 'undefined' ? window : globalThis);
