// Saves a whole song as an MP3, right in the browser. The song is rendered faster than
// real time in short chunks, so even 300 commits don't need much memory.
import { Synth } from './audio.js';

export const RATE = 44100;
const CHUNK_SECONDS = 20;
const LEAD_SECONDS = 6; // replayed before each chunk and cut off, so echoes carry across the seam
const TAIL_SECONDS = 4; // lets the last notes fade out
const LEVEL = 0.8;

export function mp3Name(repo) {
  return `${repo.owner}-${repo.name}-git-jukebox.mp3`;
}

// When each commit starts, in seconds, and how long the whole song is.
export function timeline(motifs, stepDur) {
  let t = 0.05;
  const starts = motifs.map((m) => {
    const at = t;
    t += m.steps * stepDur;
    return at;
  });
  return { starts, seconds: t + TAIL_SECONDS };
}

// Splits the song into chunks, measured in samples so the seams line up exactly.
export function planChunks(seconds, rate = RATE) {
  const total = Math.ceil(seconds * rate);
  const chunks = [];
  for (let from = 0; from < total; from += CHUNK_SECONDS * rate) {
    chunks.push({ lead: Math.min(from, LEAD_SECONDS * rate), from, to: Math.min(total, from + CHUNK_SECONDS * rate) });
  }
  return chunks;
}

function render(ctx) {
  // Older Safari only has the callback style.
  return new Promise((resolve, reject) => {
    ctx.oncomplete = (e) => resolve(e.renderedBuffer);
    const p = ctx.startRendering();
    if (p && p.catch) p.catch(reject);
  });
}

function ask(worker, message, transfer) {
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => resolve(e.data);
    worker.onerror = () => reject(new Error('The MP3 encoder stopped.'));
    worker.postMessage(message, transfer);
  });
}

export async function songToMp3(motifs, stepDur, onProgress = () => {}) {
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const { starts, seconds } = timeline(motifs, stepDur);
  const chunks = planChunks(seconds);
  const worker = new Worker(new URL('./mp3-worker.js', import.meta.url));
  const parts = [];
  let shared = {};
  try {
    await ask(worker, { type: 'start', rate: RATE });
    for (const [n, { lead, from, to }] of chunks.entries()) {
      const zero = (from - lead) / RATE;
      const end = to / RATE;
      const ctx = new Offline(2, to - from + lead, RATE);
      const synth = new Synth({ ctx, ...shared });
      shared = { room: synth.room, noise: synth.noise };
      synth.volume.gain.value = LEVEL;
      motifs.forEach((m, i) => {
        if (starts[i] >= zero && starts[i] < end) synth.playMotif(m, starts[i] - zero, stepDur);
      });
      const audio = await render(ctx);
      const left = audio.getChannelData(0).slice(lead);
      const right = audio.getChannelData(1).slice(lead);
      parts.push(await ask(worker, { type: 'chunk', left, right }, [left.buffer, right.buffer]));
      onProgress((n + 1) / chunks.length);
    }
    parts.push(await ask(worker, { type: 'end' }));
  } finally {
    worker.terminate();
  }
  return new Blob(parts, { type: 'audio/mpeg' });
}
