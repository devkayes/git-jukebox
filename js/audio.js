// A small, cozy Web Audio synth: soft voices, a quiet pad, a little reverb,
// and gentle percussion. Nothing buzzy, nothing sharp.
import { midiToFreq } from './music.js';

// Each voice: harmonics as [frequency ratio, level, decay seconds], plus envelope and tone.
const VOICES = {
  // Electric piano: a sine with a short, bright bell on top that fades fast.
  epiano: { partials: [[1, 1, 0], [2, 0.25, 0.25], [3, 0.06, 0.12]], attack: 0.012, release: 1.1, cutoff: 2400, level: 0.2 },
  // Music box bell: clear and sparkly, but rounded off.
  bell: { partials: [[1, 0.9, 0], [3, 0.12, 0.5], [4.2, 0.04, 0.3]], attack: 0.008, release: 1.6, cutoff: 3200, level: 0.15 },
  // Soft pad: slow fade in, warm and smooth.
  pad: { partials: [[1, 0.8, 0], [2, 0.2, 0], [0.5, 0.2, 0]], attack: 0.09, release: 1.3, cutoff: 1300, level: 0.17, wave: 'triangle' },
  // Gentle pluck, like a nylon guitar.
  pluck: { partials: [[1, 1, 0], [2, 0.3, 0.18]], attack: 0.006, release: 0.7, cutoff: 1800, level: 0.2, wave: 'triangle' },
};

export class Synth {
  // With no arguments this plays through the speakers. The MP3 export passes its own
  // OfflineAudioContext, plus the shared room and noise so every chunk sounds the same.
  constructor({ ctx: given, room, noise } = {}) {
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    this.ctx = given || new Ctx();
    const { ctx } = this;

    // mix -> warm low-pass -> (dry + reverb) -> limiter -> volume -> analyser -> speakers
    this.mix = ctx.createGain();
    this.warmth = ctx.createBiquadFilter();
    this.warmth.type = 'lowpass';
    this.warmth.frequency.value = 3800;
    this.warmth.Q.value = 0.3;
    this.dry = ctx.createGain();
    this.dry.gain.value = 0.8;
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.32;
    this.reverb = ctx.createConvolver();
    this.room = room || this.makeRoom(2.6);
    this.reverb.buffer = this.room;
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -18;
    this.limiter.knee.value = 12;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.005;
    this.limiter.release.value = 0.3;
    this.volume = ctx.createGain();
    this.volume.gain.value = 0.6;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;

    this.mix.connect(this.warmth);
    this.warmth.connect(this.dry).connect(this.limiter);
    this.warmth.connect(this.reverb).connect(this.wet).connect(this.limiter);
    this.limiter.connect(this.volume).connect(this.analyser).connect(ctx.destination);

    this.noise = noise || this.makeNoise();
    this.newBus();
  }

  get now() {
    return this.ctx.currentTime;
  }

  // Everything is scheduled into a bus. Dropping the bus silences what's queued.
  newBus() {
    if (this.bus) {
      const old = this.bus;
      // A quick fade instead of a hard cut, so stopping doesn't click.
      old.gain.setTargetAtTime(0, this.now, 0.03);
      setTimeout(() => old.disconnect(), 200);
    }
    this.bus = this.ctx.createGain();
    this.bus.connect(this.mix);
  }

  setVolume(v) {
    this.volume.gain.setTargetAtTime(v, this.now, 0.03);
  }

  // A soft room: fading stereo noise as the reverb's impulse.
  makeRoom(seconds) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  makeNoise() {
    const len = Math.floor(this.ctx.sampleRate * 0.5);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  note(time, midi, dur, voiceName, vel) {
    const { ctx } = this;
    const v = VOICES[voiceName] || VOICES.epiano;
    const freq = midiToFreq(midi);
    const end = time + dur + v.release;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.setValueAtTime(v.cutoff, time);
    tone.frequency.exponentialRampToValueAtTime(Math.max(400, v.cutoff * 0.4), end);
    const amp = ctx.createGain();
    const peak = v.level * vel;
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.exponentialRampToValueAtTime(peak, time + v.attack);
    amp.gain.setTargetAtTime(peak * 0.55, time + v.attack, dur * 0.6 + 0.05);
    amp.gain.setTargetAtTime(0.0001, time + dur, v.release / 4);
    tone.connect(amp).connect(this.bus);

    for (const [ratio, level, decay] of v.partials) {
      const osc = ctx.createOscillator();
      osc.type = ratio === 1 && v.wave ? v.wave : 'sine';
      osc.frequency.value = freq * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(level, time);
      if (decay) g.gain.setTargetAtTime(0.0001, time, decay / 3);
      osc.connect(g).connect(tone);
      osc.start(time);
      osc.stop(end + 0.05);
    }
  }

  // A very quiet chord held under the melody, for warmth.
  padChord(time, notes, dur) {
    const { ctx } = this;
    const amp = ctx.createGain();
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 900;
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.exponentialRampToValueAtTime(0.035, time + Math.min(0.25, dur / 3));
    amp.gain.setTargetAtTime(0.0001, time + dur * 0.85, 0.25);
    tone.connect(amp).connect(this.bus);
    for (const midi of notes) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = midiToFreq(midi);
      osc.detune.value = (midi % 3) * 4 - 4; // a touch of chorus
      osc.connect(tone);
      osc.start(time);
      osc.stop(time + dur + 1.2);
    }
  }

  // Soft percussion: a muted heartbeat thump and a light brush.
  drum(time, type) {
    const { ctx } = this;
    const amp = ctx.createGain();
    amp.connect(this.bus);
    if (type === 'heart') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(90, time);
      osc.frequency.exponentialRampToValueAtTime(48, time + 0.18);
      amp.gain.setValueAtTime(0.0001, time);
      amp.gain.exponentialRampToValueAtTime(0.12, time + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.3);
      osc.connect(amp);
      osc.start(time);
      osc.stop(time + 0.32);
      return;
    }
    if (type === 'brush') {
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      src.buffer = this.noise;
      filter.type = 'bandpass';
      filter.frequency.value = 2500;
      filter.Q.value = 0.7;
      amp.gain.setValueAtTime(0.0001, time);
      amp.gain.exponentialRampToValueAtTime(0.035, time + 0.03);
      amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.28);
      src.connect(filter).connect(amp);
      src.start(time);
      src.stop(time + 0.3);
    }
  }

  playMotif(motif, start, stepDur) {
    const length = motif.steps * stepDur;
    if (motif.pad) this.padChord(start, motif.pad, length);
    for (const n of motif.notes) this.note(start + n.step * stepDur, n.midi, n.len * stepDur * 0.95, motif.wave, n.vel);
    for (const d of motif.drums) this.drum(start + d.step * stepDur, d.type);
    return length;
  }
}
