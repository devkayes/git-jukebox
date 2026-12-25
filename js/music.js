// Turns a commit into a tiny tune. Pure functions, no browser APIs,
// so the same commit always sounds the same everywhere.

export const STEPS_PER_COMMIT = 8; // one commit = half a bar of 16th notes

export const KINDS = {
  feat:   { label: 'feature',  emoji: '✨', scale: [0, 2, 4, 7, 9] },        // major pentatonic
  fix:    { label: 'bug fix',  emoji: '🐛', scale: [0, 3, 5, 7, 10] },       // minor pentatonic
  docs:   { label: 'docs',     emoji: '📚', scale: [0, 2, 4, 6, 7, 9, 11] }, // lydian, dreamy
  chore:  { label: 'chore',    emoji: '🧹', scale: [0, 2, 3, 5, 7, 9, 10] }, // dorian
  merge:  { label: 'merge',    emoji: '🔀', scale: [0, 4, 7, 11] },          // warm major 7th chord
  revert: { label: 'revert',   emoji: '⏪', scale: [0, 2, 3, 7, 10] },       // wistful minor
  other:  { label: 'commit',   emoji: '🎲', scale: [0, 2, 4, 7, 9, 11] },    // major with a soft 7th
};

// Soft voices only (see audio.js): no buzzy square or sawtooth waves.
const VOICES = ['epiano', 'bell', 'pad', 'pluck'];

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

// ---------- song identity ----------
// Every repo gets its own song settings from a hash of its name: key, mood, tempo,
// chord progression and a shift in instruments and colours. Two repos with the same
// number of commits still sound different, and the same repo always sounds the same.

const NOTE_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

const MOODS = [
  { name: 'cozy', progression: [0, 5, 9, 7] },     // I  IV vi V
  { name: 'dreamy', progression: [0, 9, 5, 7] },   // I  vi IV V
  { name: 'romantic', progression: [0, 7, 9, 5] }, // I  V  vi IV
  { name: 'mellow', progression: [0, 4, 9, 5] },   // I  iii vi IV
  { name: 'sunny', progression: [0, 2, 5, 7] },    // I  ii IV V
];

export function songStyle(repoFull = '') {
  const id = String(repoFull).toLowerCase();
  const h = hashString(id);
  const h2 = hashString(`${id}#jukebox`);
  const key = h % 12;
  const mood = MOODS[(h >>> 4) % MOODS.length];
  const bpm = 68 + ((h >>> 8) % 20); // 68 to 87, unhurried
  return {
    key,
    mood: mood.name,
    progression: mood.progression,
    bpm,
    voiceShift: (h2 >>> 3) % VOICES.length,
    hueShift: (h2 >>> 7) % 360,
    id: (h2 % 1679616).toString(36).toUpperCase().padStart(4, '0'), // 4 characters, 0-9 A-Z
    label: `${NOTE_NAMES[key]} major · ${mood.name} · ${bpm} bpm`,
  };
}

const DEFAULT_STYLE = songStyle('');

export function authorStyle(author = 'someone', style = DEFAULT_STYLE) {
  const h = hashString(author);
  return { wave: VOICES[(h + style.voiceShift) % VOICES.length], hue: (h + style.hueShift) % 360 };
}

// commit: { sha, message, author, parents }; style: songStyle(repo); index: position in the song
// returns { kind, wave, hue, steps, notes: [{ step, midi, len, vel }], pad: [midi], drums: [{ step, type }] }
// `wave` names a soft voice in audio.js; `pad` is a quiet chord held under the commit.
// The song's key and progression pick the chord; the commit's own SHA picks the melody and rhythm.
export function commitToMotif(commit, style = DEFAULT_STYLE, index = 0) {
  const kind = commitKind(commit.message, commit.parents);
  const { wave, hue } = authorStyle(commit.author, style);
  const b = shaBytes(commit.sha);
  const scale = KINDS[kind].scale;
  const chord = style.progression[((index % style.progression.length) + style.progression.length) % style.progression.length];
  const root = 48 + ((style.key + chord) % 12); // C3..B3
  const vel = 0.55 + Math.min(0.35, (commit.message || '').length / 220);
  const notes = [];
  const drums = [{ step: 0, type: 'heart' }];
  const minorish = kind === 'fix' || kind === 'revert';
  const pad = [0, minorish ? 3 : 4, 7].map((iv) => root + iv);

  if (kind === 'merge') {
    // A chord stab, then a little rising arpeggio.
    for (const iv of scale) notes.push({ step: 0, midi: root + 12 + iv, len: 4, vel: vel * 0.6 });
    [5, 6, 7].forEach((step, k) => notes.push({ step, midi: root + 24 + scale[k], len: 1, vel }));
    drums.push({ step: 4, type: 'brush' });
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
    if (minorish) drums.push({ step: 4, type: 'brush' });
  }

  return { kind, wave, hue, steps: STEPS_PER_COMMIT, notes: notes.filter((n) => n.step < STEPS_PER_COMMIT), pad, drums };
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
