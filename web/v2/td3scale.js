// Scales for the editor: mother scales, their modes, and pulling notes onto a scale.
// Pure logic, no DOM (tests/test_scale.js).
(function (root) {
  // steps: the mother scale in semitones from its first note; modes: one name per degree
  // a saved scale knows its family by the key and itself by its place there: new scales only at the end of a family.
  // show: in which order its buttons stand; label: the word left out on them
  const FAMILIES = [
    { key: 'dia', name: 'Diatonic', groups: [{ steps: [0, 2, 4, 5, 7, 9, 11],
      modes: ['Ionian (major)', 'Dorian', 'Phrygian', 'Lydian', 'Mixolydian', 'Aeolian (minor)', 'Locrian'] }] },
    { key: 'harm', name: 'Harmonic minor', groups: [{ steps: [0, 2, 3, 5, 7, 8, 11],
      modes: ['Harmonic minor', 'Locrian ♮6', 'Ionian ♯5', 'Dorian ♯4', 'Phrygian dominant', 'Lydian ♯2', 'Ultralocrian'] }] },
    { key: 'mel', name: 'Melodic minor', groups: [{ steps: [0, 2, 3, 5, 7, 9, 11],
      modes: ['Melodic minor', 'Dorian ♭2', 'Lydian augmented', 'Lydian dominant', 'Mixolydian ♭6', 'Locrian ♮2', 'Altered'] }] },
    { key: 'dbl', name: 'Double harmonic', groups: [{ steps: [0, 1, 4, 5, 7, 8, 11],
      modes: ['Double harmonic', 'Lydian ♯2 ♯6', 'Ultraphrygian', 'Hungarian minor', 'Oriental', 'Ionian ♯2 ♯5', 'Locrian ♭♭3 ♭♭7'] }] },
    { key: 'pent', name: 'Pentatonic', groups: [{ steps: [0, 3, 5, 7, 10],
      modes: ['Minor pentatonic', 'Major pentatonic', 'Suspended (Egyptian)', 'Blues minor', 'Scottish (blues major)'] }] },
    // its modes are named after the church mode that falls on the same degree (C mixolydian: E locrian, F ionian …)
    { key: 'mixp', name: 'Mixolydian pentatonic', groups: [{ steps: [0, 4, 5, 7, 10],
      modes: ['Mixolydian pentatonic', 'Locrian pentatonic', 'Ionian pentatonic', 'Dorian pentatonic', 'Lydian pentatonic'] }] },
    // the same with a major seventh; its second mode is the Balinese pelog
    { key: 'bali', name: 'Bali', groups: [{ steps: [0, 4, 5, 7, 11],
      modes: ['Bali (Bati major)', 'Pelog (Phrygian)', 'Bali Lydian', 'Bali Mixolydian', 'Bali Locrian'] }] },
    // no modes here: the kignit are single scales
    { key: 'eth', name: 'Ethiopian', groups: [{ scales: [
      ['Tizita major', [0, 2, 4, 7, 9]], ['Tizita minor', [0, 2, 3, 7, 8]],
      ['Bati major', [0, 4, 5, 7, 11]], ['Bati minor', [0, 3, 5, 7, 10]],
      ['Ambassel', [0, 1, 5, 7, 8]], ['Anchihoye', [0, 1, 5, 6, 9]]] }] },
    // ragas with five notes up and down (audava), notes as in their Wikipedia articles
    { key: 'ind', name: 'Indian', groups: [{ scales: [
      ['Hamsadhwani (cry of the swan)', [0, 2, 4, 7, 11]], ['Bhupali', [0, 2, 4, 7, 9]], ['Durga', [0, 2, 5, 7, 9]],
      ['Megh', [0, 2, 5, 7, 10]], ['Shivaranjani', [0, 2, 3, 7, 9]], ['Abhogi', [0, 2, 3, 5, 9]],
      ['Dhani', [0, 3, 5, 7, 10]], ['Malkauns', [0, 3, 5, 8, 10]], ['Chandrakauns', [0, 3, 5, 8, 11]],
      ['Bairagi', [0, 1, 5, 7, 10]], ['Gunakri', [0, 1, 5, 7, 8]], ['Bhupalam', [0, 1, 3, 7, 8]],
      ['Gambhiranata', [0, 4, 5, 7, 11]], ['Hindol', [0, 4, 6, 9, 11]]] }] },
    // six to nine notes, the blue notes beside the plain ones
    { key: 'blues', name: 'Blues', groups: [{ show: [0, 7, 1, 4, 2, 5, 3, 6], scales: [
      ['Minor blues', [0, 3, 5, 6, 7, 10]], ['Major blues', [0, 2, 3, 4, 7, 9]], ['Heptatonic blues', [0, 2, 3, 5, 6, 9, 10]],
      ['Dorian blues', [0, 2, 3, 5, 6, 7, 9, 10]], ['Major + minor blues', [0, 2, 3, 4, 5, 6, 7, 9, 10]],
      ['Nonatonic blues', [0, 2, 3, 4, 5, 7, 9, 10, 11]], ['Aeolian blues', [0, 2, 3, 5, 6, 7, 8, 10]], ['Minor blues ♮7', [0, 3, 5, 6, 7, 10, 11]]] }] },
    // seven notes and a passing note, so that the chord notes fall on the beat
    { key: 'bebop', name: 'Bebop', groups: [{ label: 'Bebop', show: [0, 1, 2, 6, 3, 4, 5, 7], scales: [
      ['Bebop dominant', [0, 2, 4, 5, 7, 9, 10, 11]], ['Bebop major', [0, 2, 4, 5, 7, 8, 9, 11]], ['Bebop Dorian', [0, 2, 3, 4, 5, 7, 9, 10]],
      ['Bebop melodic minor', [0, 2, 3, 5, 7, 8, 9, 11]], ['Bebop harmonic minor', [0, 2, 3, 5, 7, 8, 10, 11]],
      ['Bebop half-diminished', [0, 1, 3, 5, 6, 7, 8, 10]],
      ['Bebop Dorian ♮7', [0, 2, 3, 5, 7, 9, 10, 11]], ['Bebop 7♭5', [0, 2, 4, 5, 6, 8, 10, 11]]] }] },
    // the two dark thaats; their modes are the ancient Greek chromatic ones, Purvi has them as they are, Todi upside down
    { key: 'purvi', name: 'Purvi', groups: [{ label: 'Chromatic', steps: [0, 1, 4, 6, 7, 8, 11],
      modes: ['Purvi thaat', 'Chromatic Hypophrygian', 'Chromatic Hypodorian', 'Chromatic Mixolydian', 'Chromatic Lydian', 'Chromatic Phrygian', 'Chromatic Dorian'] }] },
    { key: 'todi', name: 'Todi', groups: [{ label: 'Chromatic', steps: [0, 1, 3, 6, 7, 8, 11],
      modes: ['Todi thaat', 'Chromatic Mixolydian inverse', 'Chromatic Hypodorian inverse', 'Chromatic Hypophrygian inverse', 'Chromatic Hypolydian inverse', 'Chromatic Dorian inverse', 'Chromatic Phrygian inverse'] }] },
    // five notes of harmonic minor from its fifth on; its modes are named after the harmonic minor mode on the same degree
    { key: 'goa', name: 'Manaranjani', groups: [{ label: 'Manaranjani', steps: [0, 1, 4, 7, 10],
      modes: ['Manaranjani Phrygian dominant', 'Manaranjani Lydian ♯2', 'Manaranjani Ultralocrian', 'Manaranjani Locrian ♮6', 'Manaranjani Dorian ♯4'] }] },
  ];
  // the families' buttons, line by line
  const ROWS = [['dia', 'harm', 'mel', 'dbl', 'purvi', 'todi', 'blues', 'bebop'], ['pent', 'mixp', 'bali', 'eth', 'goa', 'ind']];
  // the mode on a degree (0-based), counted from its own first note
  function modeSteps(steps, degree) { return steps.map((_, k) => (steps[(degree + k) % steps.length] - steps[degree] + 12) % 12); }
  // what one group offers: [{name, steps}], the modes of its mother scale or its single scales
  function choices(g) { return g.scales ? g.scales.map(([name, steps]) => ({ name, steps })) : g.modes.map((name, d) => ({ name, steps: modeSteps(g.steps, d) })); }
  // the same as buttons: [{d: place in choices, name, short}]
  function buttons(g) {
    const c = choices(g);
    return (g.show || c.map((_, d) => d)).map(d => ({ d, name: c[d].name, short: g.label && c[d].name.startsWith(g.label + ' ') ? c[d].name.slice(g.label.length + 1) : c[d].name }));
  }
  function inScale(note, tonic, steps) { return steps.includes((((note - tonic) % 12) + 12) % 12); }
  // the nearest note of the scale inside lo..hi; as near above as below: the lower one
  function snap(note, tonic, steps, lo, hi) {
    for (let d = 0; d < 12; d++) for (const n of [note - d, note + d]) if (n >= lo && n <= hi && inScale(n, tonic, steps)) return n;
    return note;
  }
  root.TD3SCALE = { FAMILIES, ROWS, modeSteps, choices, buttons, inScale, snap };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TD3SCALE;
})(typeof window !== 'undefined' ? window : globalThis);
