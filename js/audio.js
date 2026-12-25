// Tiny Web Audio synth: one voice per note, plus a homemade drum kit.
import { midiToFreq } from './music.js';

export class Synth {
  constructor() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx();
    this.out = this.ctx.createDynamicsCompressor();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.volume = this.ctx.createGain();
    this.volume.gain.value = 0.8;
    this.out.connect(this.volume).connect(this.analyser).connect(this.ctx.destination);
    this.noise = this.makeNoise();
    this.newBus();
  }

  get now() {
    return this.ctx.currentTime;
  }

  // Everything is scheduled into a bus. Dropping the bus silences what's queued.
  newBus() {
    if (this.bus) this.bus.disconnect();
    this.bus = this.ctx.createGain();
    this.bus.connect(this.out);
  }

  setVolume(v) {
    this.volume.gain.setTargetAtTime(v, this.now, 0.02);
  }

  makeNoise() {
    const len = this.ctx.sampleRate * 0.5;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  note(time, midi, dur, wave, vel) {
    const { ctx } = this;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    osc.type = wave;
    osc.frequency.value = midiToFreq(midi);
    filter.type = 'lowpass';
    filter.frequency.value = wave === 'sine' ? 6000 : 2600;
    const peak = (wave === 'square' || wave === 'sawtooth' ? 0.13 : 0.22) * vel;
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.exponentialRampToValueAtTime(peak, time + 0.01);
    amp.gain.exponentialRampToValueAtTime(peak * 0.6, time + dur * 0.5);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.08);
    osc.connect(filter).connect(amp).connect(this.bus);
    osc.start(time);
    osc.stop(time + dur + 0.1);
  }

  drum(time, type) {
    const { ctx } = this;
    const amp = ctx.createGain();
    amp.connect(this.bus);
    if (type === 'kick') {
      const osc = ctx.createOscillator();
      osc.frequency.setValueAtTime(150, time);
      osc.frequency.exponentialRampToValueAtTime(40, time + 0.12);
      amp.gain.setValueAtTime(0.55, time);
      amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.25);
      osc.connect(amp);
      osc.start(time);
      osc.stop(time + 0.26);
      return;
    }
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    src.buffer = this.noise;
    const hat = type === 'hat';
    filter.type = hat ? 'highpass' : 'bandpass';
    filter.frequency.value = hat ? 7000 : 1800;
    const len = hat ? 0.05 : 0.18;
    amp.gain.setValueAtTime(hat ? 0.12 : 0.3, time);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + len);
    src.connect(filter).connect(amp);
    src.start(time);
    src.stop(time + len + 0.01);
  }

  playMotif(motif, start, stepDur) {
    for (const n of motif.notes) this.note(start + n.step * stepDur, n.midi, n.len * stepDur * 0.95, motif.wave, n.vel);
    for (const d of motif.drums) this.drum(start + d.step * stepDur, d.type);
    return motif.steps * stepDur;
  }
}
