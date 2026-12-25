// Turns a commit into a tiny tune. Pure functions, no browser APIs,
// so the same commit always sounds the same everywhere.

export const STEPS_PER_COMMIT = 8; // one commit = half a bar of 16th notes

export const KINDS = {
  feat:   { label: 'feature',  emoji: '✨', scale: [0, 2, 4, 7, 9] },        // major pentatonic
  fix:    { label: 'bug fix',  emoji: '🐛', scale: [0, 3, 5, 7, 10] },       // minor pentatonic
  docs:   { label: 'docs',     emoji: '📚', scale: [0, 2, 4, 6, 7, 9, 11] }, // lydian, dreamy
  chore:  { label: 'chore',    emoji: '🧹', scale: [0, 2, 3, 5, 7, 9, 10] }, // dorian
  merge:  { label: 'merge',    emoji: '🔀', scale: [0, 4, 7] },              // big major chord
  revert: { label: 'revert',   emoji: '⏪', scale: [0, 3, 5, 6, 7, 10] },    // blues
  other:  { label: 'commit',   emoji: '🎲', scale: [0, 2, 4, 5, 7, 9, 10] }, // mixolydian
};

const WAVES = ['triangle', 'square', 'sawtooth', 'sine'];

const WORDS = {
  feat: ['feat', 'feature', 'add', 'adds', 'added', 'new', 'init', 'initial', 'create', 'implement', 'introduce'],
  fix: ['fix', 'fixes', 'fixed', 'bug', 'bugfix', 'hotfix', 'patch', 'resolve', 'resolves'],
  docs: ['docs', 'doc', 'readme', 'documentation', 'comment', 'comments', 'typo'],
  chore: ['chore', 'refactor', 'style', 'perf', 'build', 'ci', 'test', 'tests', 'bump', 'update', 'upgrade',
    'release', 'deps', 'cleanup', 'clean', 'lint', 'format', 'rename', 'remove', 'move', 'tweak'],
  revert: ['revert', 'reverts', 'reverted', 'rollback', 'undo'],
};

export function commitKind(message = '', parentCount = 1) {
  const msg = message.trim().toLowerCase();
  if (parentCount > 1 || msg.startsWith('merge ')) return 'merge';
  const first = (msg.match(/^[a-z]+/) || [''])[0];
  for (const [kind, words] of Object.entries(WORDS)) {
    if (words.includes(first)) return kind;
  }
  return 'other';
}

// Small, stable string hash (djb2).
export function hashString(str = '') {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h;
}

// 40-char hex SHA -> 20 bytes. Falls back to a hash for odd input.
export function shaBytes(sha = '') {
  const clean = sha.toLowerCase().replace(/[^0-9a-f]/g, '');
  const hex = clean.length >= 16 ? clean : hashString(sha).toString(16).padStart(8, '0').repeat(5);
  const bytes = [];
  for (let i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return bytes;
}

export function authorStyle(author = 'someone') {
  const h = hashString(author);
  return { wave: WAVES[h % WAVES.length], hue: h % 360 };
}

// commit: { sha, message, author, parents }
// returns { kind, wave, hue, steps, notes: [{ step, midi, len, vel }], drums: [{ step, type }] }
export function commitToMotif(commit) {
  const kind = commitKind(commit.message, commit.parents);
  const { wave, hue } = authorStyle(commit.author);
  const b = shaBytes(commit.sha);
  const scale = KINDS[kind].scale;
  const root = 48 + (b[0] % 12); // C3..B3
  const vel = 0.55 + Math.min(0.35, (commit.message || '').length / 220);
  const notes = [];
  const drums = [{ step: 0, type: 'kick' }];

  if (kind === 'merge') {
    // A chord stab, then a little rising arpeggio.
    for (const iv of scale) notes.push({ step: 0, midi: root + 12 + iv, len: 4, vel: vel * 0.6 });
    [5, 6, 7].forEach((step, k) => notes.push({ step, midi: root + 24 + scale[k], len: 1, vel }));
    drums.push({ step: 4, type: 'snare' }, { step: 6, type: 'kick' });
  } else {
    let step = 0;
    let i = 1;
    while (step < STEPS_PER_COMMIT) {
      const byte = b[i % b.length];
      const next = b[(i + 7) % b.length];
      const len = byte & 1 ? 2 : 1;
      const rest = step > 0 && (next & 7) === 0; // the odd gap keeps it groovy
      if (!rest) {
        const degree = byte % scale.length;
        const octave = (byte >> 4) & 1 ? 12 : 0;
        notes.push({ step, midi: root + 12 + scale[degree] + octave, len, vel });
      }
      step += len;
      i++;
    }
    if (kind === 'revert') {
      // Same rhythm, pitches played backwards. Undo!
      const pitches = notes.map((n) => n.midi).reverse();
      notes.forEach((n, k) => { n.midi = pitches[k]; });
    }
    for (let s = 2; s < STEPS_PER_COMMIT; s += 2) drums.push({ step: s, type: 'hat' });
    if (kind === 'fix' || kind === 'revert') drums.push({ step: 4, type: 'snare' });
  }

  return { kind, wave, hue, steps: STEPS_PER_COMMIT, notes: notes.filter((n) => n.step < STEPS_PER_COMMIT), drums };
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
