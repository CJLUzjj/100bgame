let soundEnabled = true;

export function setSoundEnabled(on: boolean): void {
  soundEnabled = on;
}
import { mobileRender } from './art';

let AC: AudioContext | null = null;
let master: GainNode | null = null;
let verbIn: ConvolverNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let tearNodes: { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
let audioIdleTimer: ReturnType<typeof setTimeout> | 0 = 0;
let lastAudioEnd = 0;

function touchAudioIdle(): void {
  if (audioIdleTimer) clearTimeout(audioIdleTimer);
  audioIdleTimer = setTimeout(() => {
    audioIdleTimer = 0;
    if (!AC || AC.state !== 'running' || tearNodes) return;
    if (AC.currentTime < lastAudioEnd + 0.35) {
      touchAudioIdle();
      return;
    }
    AC.suspend().catch(() => {});
  }, 4000);
}

const iosAudio =
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

let audioRebuildAfterReturn = false;
const voiceEnds: number[] = [];

export function suspendAudioContext(): void {
  if (AC) AC.suspend().catch(() => {});
}

export function resetAudioContext(): void {
  const previous = AC;
  if (audioIdleTimer) {
    clearTimeout(audioIdleTimer);
    audioIdleTimer = 0;
  }
  lastAudioEnd = 0;
  if (tearNodes) {
    try {
      tearNodes.src.stop();
    } catch {}
    tearNodes = null;
  }
  AC = null;
  master = null;
  verbIn = null;
  noiseBuf = null;
  voiceEnds.length = 0;
  if (previous && previous.state !== 'closed') {
    try {
      previous.close().catch(() => {});
    } catch {}
  }
}

export function resumeAudioContext(): void {
  if (!soundEnabled || !AC || document.hidden || AC.state === 'closed' || AC.state === 'running') return;
  try {
    AC.resume().catch(() => {});
  } catch {}
}

export function audio(): AudioContext | null {
  if (!soundEnabled || document.hidden) return null;
  if (AC?.state === 'closed') resetAudioContext();
  try {
    if (!AC) {
      const A =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!A) return null;
      AC = new A();
      const comp = AC.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      master = AC.createGain();
      master.gain.value = 0.85;
      master.connect(comp);
      comp.connect(AC.destination);
      const irSec = mobileRender ? 0.9 : 2.6;
      const irChannels = mobileRender ? 1 : 2;
      const len = Math.floor(AC.sampleRate * irSec);
      const ir = AC.createBuffer(irChannels, len, AC.sampleRate);
      for (let c = 0; c < irChannels; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) {
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6) * (i < 400 ? i / 400 : 1);
        }
      }
      verbIn = AC.createConvolver();
      verbIn.buffer = ir;
      const wet = AC.createGain();
      wet.gain.value = 0.42;
      verbIn.connect(wet);
      wet.connect(master);
      const n = AC.sampleRate * 2;
      noiseBuf = AC.createBuffer(1, n, AC.sampleRate);
      const nd = noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) nd[i] = Math.random() * 2 - 1;
    }
    resumeAudioContext();
    return AC;
  } catch {
    return null;
  }
}

function route(node: AudioNode, wet: number): void {
  if (!AC || !master || !verbIn) return;
  node.connect(master);
  if (wet > 0) {
    const send = AC.createGain();
    send.gain.value = wet;
    node.connect(send);
    send.connect(verbIn);
  }
}

function shape(gain: GainNode, t: number, attack: number, decay: number, volume: number): void {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function voicesAt(t: number): number {
  while (voiceEnds.length && voiceEnds[0]! < t) voiceEnds.shift();
  return voiceEnds.length;
}

function addVoice(end: number): void {
  if (end > lastAudioEnd) lastAudioEnd = end;
  let i = voiceEnds.length;
  while (i && voiceEnds[i - 1]! > end) i--;
  voiceEnds.splice(i, 0, end);
}

function bell(freq: number, t: number, decay: number, volume: number, wet = 0.55): void {
  if (!AC) return;
  const busy = voicesAt(t);
  if (busy >= 110 && volume < 0.06) return;
  const partials: [number, number][] =
    busy >= 60
      ? [[1, 1]]
      : [
          [1, 1],
          [2.76, 0.26],
          [5.4, 0.1],
        ];
  for (const [ratio, level] of partials) {
    if (freq * ratio > 15000 || volume * level < 0.003) continue;
    addVoice(t + decay + 0.1);
    const osc = AC.createOscillator();
    const gain = AC.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq * ratio;
    shape(gain, t, 0.004, decay / Math.sqrt(ratio), volume * level);
    osc.connect(gain);
    route(gain, wet);
    osc.start(t);
    osc.stop(t + decay + 0.1);
  }
}

function pad(freqs: number[], t: number, duration: number, volume: number): void {
  if (!AC) return;
  const filter = AC.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1500;
  const gain = AC.createGain();
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + duration * 0.3);
  gain.gain.linearRampToValueAtTime(0, t + duration);
  filter.connect(gain);
  route(gain, 0.7);
  for (const f of freqs) {
    for (const cents of [-7, 7]) {
      const osc = AC.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = f;
      osc.detune.value = cents;
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + duration + 0.05);
    }
  }
}

interface HissOptions {
  type?: BiquadFilterType;
  f0?: number;
  f1?: number;
  q?: number;
  attack?: number;
  wet?: number;
}

function hiss(
  t: number,
  duration: number,
  volume: number,
  { type = 'bandpass', f0 = 2000, f1 = f0, q = 1, attack = 0.008, wet = 0.12 }: HissOptions = {},
): void {
  if (!AC || !noiseBuf) return;
  const src = AC.createBufferSource();
  const filter = AC.createBiquadFilter();
  const gain = AC.createGain();
  src.buffer = noiseBuf;
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(f0, t);
  filter.frequency.exponentialRampToValueAtTime(f1, t + duration);
  shape(gain, t, attack, Math.max(0.01, duration - attack), volume);
  src.connect(filter);
  filter.connect(gain);
  route(gain, wet);
  src.start(t, Math.random() * 1.2, duration + 0.1);
}

function thump(t: number, f0: number, f1: number, duration: number, volume: number): void {
  if (!AC || !master) return;
  const osc = AC.createOscillator();
  const gain = AC.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f1, t + duration);
  shape(gain, t, 0.006, duration, volume);
  osc.connect(gain);
  gain.connect(master);
  osc.start(t);
  osc.stop(t + duration + 0.1);
}

function tone(
  type: OscillatorType,
  f0: number,
  f1: number,
  t: number,
  duration: number,
  volume: number,
  wet = 0.2,
  attack = 0.01,
): void {
  if (!AC) return;
  const osc = AC.createOscillator();
  const gain = AC.createGain();
  const filter = AC.createBiquadFilter();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f1, t + duration);
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.max(f0, f1) * 3, t);
  shape(gain, t, attack, Math.max(0.02, duration - attack), volume);
  osc.connect(filter);
  filter.connect(gain);
  route(gain, wet);
  osc.start(t);
  osc.stop(t + duration + 0.1);
}

const NOTE: Record<string, number> = {
  D2: 73.42,
  A2: 110,
  D3: 146.83,
  A3: 220,
  D4: 293.66,
  E4: 329.63,
  Fs4: 369.99,
  A4: 440,
  Cs5: 554.37,
  D5: 587.33,
  E5: 659.25,
  Fs5: 739.99,
  A5: 880,
  Cs6: 1108.73,
  D6: 1174.66,
  E6: 1318.51,
  Fs6: 1479.98,
  A6: 1760,
  D7: 2349.32,
};

export type SfxKind =
  | 'tick'
  | 'fav'
  | 'claim'
  | 'cell'
  | 'levelParty'
  | 'levelUp'
  | 'unfav'
  | 'sheet'
  | 'nav'
  | 'tear'
  | 'burst'
  | 'flip'
  | 'pop'
  | 'rise'
  | 'charge'
  | 'impact'
  | 'bloop'
  | 'swell'
  | 'urIntro'
  | 'roll'
  | 'urBuild'
  | 'urDrop'
  | 'urShimmer'
  | 'urLand'
  | 'reveal';

export function sfx(kind: SfxKind, tier = 0): void {
  try {
    playSoundEffect(kind, tier);
  } catch (e) {
    console.warn('Sound effect interrupted', e);
  }
}

export function playSoundEffect(kind: SfxKind, tier = 0): void {
  const ctx = audio();
  if (!ctx) return;
  touchAudioIdle();
  try {
    const t = ctx.currentTime + 0.015;
    const arp = (notes: string[], step: number, volume: number, decay: number) =>
      notes.forEach((n, i) => bell(NOTE[n]!, t + i * step, decay, volume * (1 - i * 0.04)));

    if (kind === 'tick') {
      bell(1568, t, 0.07, 0.05, 0.2);
      hiss(t, 0.03, 0.03, { type: 'highpass', f0: 5000 });
    } else if (kind === 'fav') {
      bell(NOTE.D6!, t, 0.3, 0.07);
      bell(NOTE.A6!, t + 0.09, 0.45, 0.07);
    } else if (kind === 'claim') {
      thump(t, 170, 70, 0.22, 0.42);
      hiss(t, 0.2, 0.09, { f0: 900, f1: 5200, q: 0.8 });
      bell(NOTE.A5!, t + 0.05, 0.28, 0.11);
      bell(NOTE.D6!, t + 0.14, 0.34, 0.11);
      bell(NOTE.Fs6!, t + 0.23, 0.7, 0.12);
      bell(NOTE.A6!, t + 0.25, 0.9, 0.06);
    } else if (kind === 'cell') {
      const step = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21][tier % 10]!;
      bell(880 * Math.pow(2, step / 12), t, 0.22, 0.032);
      bell(1760 * Math.pow(2, step / 12), t, 0.12, 0.01);
    } else if (kind === 'levelParty') {
      thump(t, 140, 50, 0.4, 0.4);
      thump(t + 0.98, 150, 46, 0.6, 0.5);
      pad([NOTE.D4!, NOTE.A4!, NOTE.Fs5!], t, 1, 0.045);
      pad([NOTE.A3!, NOTE.E4!, NOTE.Cs5!], t + 0.5, 0.5, 0.04);
      pad([NOTE.D4!, NOTE.A4!, NOTE.D5!, NOTE.Fs5!], t + 0.98, 1.8, 0.055);
      (
        [
          ['A5', 0, 0.22],
          ['A5', 0.13, 0.22],
          ['D6', 0.26, 0.5],
          ['Fs6', 0.52, 0.24],
          ['E6', 0.65, 0.24],
          ['Fs6', 0.78, 0.3],
          ['A6', 0.98, 1.5],
          ['D7', 1.1, 1.6],
        ] as [string, number, number][]
      ).forEach(([n, at, len], i) => bell(NOTE[n]!, t + at, len, i >= 6 ? 0.1 : 0.085));
      hiss(t + 0.7, 0.4, 0.05, { type: 'highpass', f0: 2500, f1: 9000, attack: 0.25 });
      for (let i = 0; i < 12; i++) {
        bell(
          NOTE[['A6', 'D7', 'Fs6', 'E6'][i % 4]!]! * (i % 3 ? 1 : 2),
          t + 1.05 + i * 0.06 + Math.random() * 0.03,
          0.5,
          0.02,
        );
      }
    } else if (kind === 'levelUp') {
      thump(t, 150, 48, 0.5, 0.5);
      hiss(t, 0.5, 0.05, { type: 'highpass', f0: 1800, f1: 9000, attack: 0.3 });
      pad([NOTE.D4!, NOTE.A4!, NOTE.D5!, NOTE.Fs5!], t, 1.5, 0.05);
      ['D5', 'Fs5', 'A5', 'D6', 'Fs6', 'A6', 'D7'].forEach((n, i) =>
        bell(NOTE[n]!, t + i * 0.07, i === 6 ? 1.3 : 0.45, 0.085 - i * 0.004),
      );
      bell(NOTE.D6!, t + 0.62, 1.4, 0.07);
      bell(NOTE.A6!, t + 0.62, 1.4, 0.06);
    } else if (kind === 'unfav') {
      bell(NOTE.A5!, t, 0.16, 0.04, 0.3);
    } else if (kind === 'sheet') {
      hiss(t, 0.14, 0.05, { type: 'lowpass', f0: 900, f1: 300 });
      bell(NOTE.A5!, t, 0.22, 0.03);
    } else if (kind === 'nav') {
      hiss(t, 0.13, 0.04, { f0: 700, f1: 1700, q: 0.7 });
    } else if (kind === 'tear') {
      hiss(t, 0.72, 0.2, { f0: 1100, f1: 3600, q: 1.1, attack: 0.05 });
      for (let i = 0; i < 24; i++) {
        hiss(t + Math.pow(i / 24, 0.85) * 0.7, 0.035, 0.1 + Math.random() * 0.12, {
          f0: 2500 + Math.random() * 4000,
          q: 3,
        });
      }
      thump(t, 160, 90, 0.12, 0.08);
    } else if (kind === 'burst') {
      thump(t, 120, 36, 0.55, 0.5);
      hiss(t, 0.5, 0.2, { type: 'highpass', f0: 400, f1: 7000, attack: 0.03, wet: 0.4 });
      hiss(t, 0.26, 0.18, { type: 'lowpass', f0: 3000, f1: 200 });
      for (let i = 0; i < 4 + tier * 3; i++) {
        bell(2200 + Math.random() * 3200, t + 0.04 + Math.random() * 0.4, 0.4, 0.018);
      }
    } else if (kind === 'flip') {
      hiss(t, 0.22, 0.08, { f0: 500, f1: 2200, q: 0.8, attack: 0.07 });
      hiss(t + 0.34, 0.22, 0.06, { f0: 2400, f1: 600, q: 0.8, attack: 0.04 });
    } else if (kind === 'pop') {
      hiss(t, 0.09, 0.14, { type: 'lowpass', f0: 5200, f1: 700 });
      thump(t, 220, 90, 0.09, 0.14);
    } else if (kind === 'rise') {
      hiss(t, 0.6, 0.1, { f0: 500, f1: 5200, q: 1.2, attack: 0.4, wet: 0.3 });
      ['D5', 'Fs5', 'A5', 'D6'].forEach((n, i) => bell(NOTE[n]!, t + i * 0.11, 0.5, 0.045));
    } else if (kind === 'charge') {
      tone('sawtooth', 82, 660, t, 0.72, 0.11, 0.3, 0.5);
      tone('sine', 164, 1320, t, 0.72, 0.07, 0.4, 0.55);
      hiss(t, 0.72, 0.14, { type: 'highpass', f0: 900, f1: 8000, attack: 0.6, wet: 0.4 });
      for (let i = 0; i < 9; i++) {
        bell(700 + i * 190, t + 0.08 + i * 0.07, 0.2, 0.02 + 0.004 * i);
      }
    } else if (kind === 'impact') {
      thump(t, 150, 30, tier >= 4 ? 1.4 : 1, tier >= 4 ? 0.75 : 0.6);
      hiss(t, 0.4, 0.28, { type: 'lowpass', f0: 7000, f1: 160, wet: 0.5 });
      hiss(t, 0.7, 0.1, { type: 'highpass', f0: 3000, f1: 9000, attack: 0.02, wet: 0.7 });
      for (const n of ['D3', 'A3', 'D4']) bell(NOTE[n]!, t, 1.6, 0.07, 0.7);
    } else if (kind === 'bloop') {
      const f = [392, 466, 523, 587, 698][Math.floor(Math.random() * 5)]! * (1 + tier * 0.05);
      tone('sine', f, f * 1.9, t, 0.16, 0.055, 0.4, 0.01);
    } else if (kind === 'swell') {
      hiss(t, 1.4, 0.07 + tier * 0.01, { type: 'bandpass', f0: 280, f1: 1900, q: 0.6, attack: 1, wet: 0.7 });
      pad([NOTE.D3!, NOTE.A3!, NOTE.D4!, NOTE.Fs4!], t, 1.8, 0.028);
    } else if (kind === 'urIntro') {
      hiss(t, 0.42, 0.22, { type: 'highpass', f0: 1500, f1: 9000, attack: 0.38, wet: 0.5 });
      tone('sine', 110, 440, t, 0.4, 0.06, 0.4, 0.3);
      thump(t + 0.36, 120, 40, 1.4, 0.32);
      hiss(t + 0.36, 1.2, 0.1, { type: 'bandpass', f0: 400, f1: 2200, q: 0.6, attack: 0.5, wet: 0.7 });
      pad([NOTE.D2!, NOTE.A2!, NOTE.D3!, NOTE.A3!, NOTE.D4!, NOTE.Fs4!, NOTE.A4!], t + 0.36, 2.4, 0.05);
      for (const n of ['D5', 'Fs5', 'A5', 'D6', 'Fs6']) bell(NOTE[n]!, t + 0.36, 2.4, 0.05, 0.9);
      const run = ['D5', 'E5', 'Fs5', 'A5', 'Cs6', 'D6', 'E6', 'Fs6', 'A6', 'D7'];
      run.forEach((n, i) => bell(NOTE[n]!, t + 0.62 + i * 0.052, 0.5, 0.04));
      run
        .slice()
        .reverse()
        .forEach((n, i) => bell(NOTE[n]!, t + 1.24 + i * 0.052, 0.5, 0.035));
      hiss(t + 1.5, 0.6, 0.16, { type: 'highpass', f0: 1200, f1: 9500, attack: 0.52, wet: 0.5 });
    } else if (kind === 'roll') {
      for (let i = 0; i < 22; i++) {
        const k = i / 21;
        thump(t + Math.pow(k, 0.8) * 1.5, 95 + k * 30, 48, 0.16, 0.07 + k * 0.2);
      }
      hiss(t, 1.6, 0.08, { type: 'bandpass', f0: 300, f1: 1600, q: 0.7, attack: 1.4, wet: 0.4 });
      tone('sine', 55, 110, t, 1.6, 0.05, 0.3, 1.2);
    } else if (kind === 'urBuild') {
      const waves = [0, 0.75, 1.35, 1.8];
      const runs = [
        ['D4', 'Fs4', 'A4', 'D5'],
        ['Fs4', 'A4', 'D5', 'Fs5', 'A5'],
        ['A4', 'D5', 'Fs5', 'A5', 'D6', 'Fs6'],
        ['D5', 'Fs5', 'A5', 'D6', 'Fs6', 'A6', 'D7'],
      ];
      waves.forEach((w, k) => {
        hiss(t + w, 0.9, 0.1 + k * 0.05, {
          type: 'bandpass',
          f0: 300,
          f1: 2600 + k * 1200,
          q: 0.6,
          attack: 0.5,
          wet: 0.7,
        });
        thump(t + w + 0.45, 90 + k * 10, 40, 0.9, 0.35 + k * 0.18);
        pad(
          [NOTE.D2! * (k > 1 ? 1 : 2), NOTE.A2!, NOTE.D3!, NOTE.Fs4!].slice(0, 2 + k),
          t + w,
          1.4,
          0.03 + k * 0.012,
        );
        runs[k]!.forEach((n, i) =>
          bell(NOTE[n]!, t + w + 0.05 + i * (0.07 - k * 0.01), 0.9, 0.05 + k * 0.008, 0.8),
        );
      });
      hiss(t, 2, 0.12, { type: 'highpass', f0: 800, f1: 9000, attack: 1.8, wet: 0.6 });
      tone('sine', 73.4, 146.8, t, 2, 0.07, 0.4, 1.7);
    } else if (kind === 'urDrop') {
      thump(t, 90, 30, 1.8, 1.5);
      thump(t + 0.02, 60, 28, 1.6, 0.9);
      hiss(t, 2.4, 0.26, { type: 'lowpass', f0: 9000, f1: 300, wet: 0.7 });
      hiss(t, 1.8, 0.1, { type: 'highpass', f0: 5000, f1: 9500, attack: 0.02, wet: 0.8 });
      pad([NOTE.D2!, NOTE.A2!, NOTE.D3!, NOTE.A3!, NOTE.D4!, NOTE.Fs4!, NOTE.A4!, NOTE.Cs5!, NOTE.E5!], t, 6, 0.07);
      for (const n of ['D5', 'Fs5', 'A5', 'D6', 'Fs6', 'A6']) bell(NOTE[n]!, t, 3.2, 0.06, 0.9);
      const fall = ['D7', 'A6', 'Fs6', 'E6', 'D6', 'Cs6', 'A5', 'Fs5', 'E5', 'D5'];
      fall.forEach((n, i) => bell(NOTE[n]!, t + 0.15 + i * 0.06, 1.2, 0.045, 0.9));
      const up = ['D5', 'E5', 'Fs5', 'A5', 'Cs6', 'D6', 'E6', 'Fs6', 'A6', 'D7'];
      for (let wave = 0; wave < 4; wave++) {
        const at = t + 0.9 + wave * 0.95;
        hiss(at, 0.95, 0.07 + wave * 0.015, {
          type: 'bandpass',
          f0: 400,
          f1: 3600,
          q: 0.6,
          attack: 0.45,
          wet: 0.7,
        });
        up.forEach((n, i) => bell(NOTE[n]!, at + i * 0.045, 0.7, 0.034 + wave * 0.004, 0.85));
        up
          .slice()
          .reverse()
          .forEach((n, i) => bell(NOTE[n]!, at + 0.5 + i * 0.04, 0.6, 0.026, 0.85));
        thump(at + 0.42, 100, 42, 0.7, 0.35);
      }
      pad([NOTE.D3!, NOTE.A3!, NOTE.D4!, NOTE.Fs4!, NOTE.A4!], t + 2, 3.6, 0.04);
    } else if (kind === 'urShimmer') {
      for (let i = 0; i < 40; i++) {
        bell(3000 + Math.random() * 5000, t + Math.random() * 1.3, 0.25, 0.012, 0.9);
      }
      hiss(t, 1.3, 0.08, { type: 'highpass', f0: 4000, f1: 9000, attack: 0.3, wet: 0.7 });
    } else if (kind === 'urLand') {
      thump(t, 110, 36, 1.2, 1);
      hiss(t, 1.6, 0.14, { type: 'highpass', f0: 6000, f1: 9500, attack: 0.01, wet: 0.8 });
      for (const n of ['D5', 'Fs5', 'A5', 'D6', 'A6']) bell(NOTE[n]!, t, 2.6, 0.045, 0.9);
      pad([NOTE.D3!, NOTE.A3!, NOTE.D4!, NOTE.Fs4!, NOTE.A4!, NOTE.Cs5!], t, 3.2, 0.045);
    } else if (kind === 'reveal') {
      if (tier === 0) {
        bell(NOTE.A5!, t, 0.32, 0.05, 0.25);
        hiss(t, 0.05, 0.03, { type: 'highpass', f0: 4000 });
      } else if (tier === 1) {
        arp(['D5', 'Fs5', 'A5', 'D6'], 0.085, 0.08, 1.1);
      } else if (tier === 2) {
        thump(t, 110, 45, 0.5, 0.3);
        pad([NOTE.D3!, NOTE.A3!, NOTE.D4!, NOTE.Fs4!], t, 2.6, 0.04);
        arp(['D5', 'Fs5', 'A5', 'D6', 'Fs6', 'A6'], 0.07, 0.085, 1.5);
        for (const n of ['D6', 'Fs6']) bell(NOTE[n]!, t + 0.5, 1.8, 0.04, 0.8);
      } else {
        const grand = tier === 4;
        pad(
          grand
            ? [NOTE.D2!, NOTE.D3!, NOTE.A3!, NOTE.D4!, NOTE.E4!, NOTE.Fs4!, NOTE.A4!, NOTE.Cs5!]
            : [NOTE.D3!, NOTE.A3!, NOTE.D4!, NOTE.Fs4!, NOTE.A4!],
          t,
          grand ? 5.2 : 3.6,
          0.045,
        );
        arp(
          grand
            ? ['D5', 'E5', 'Fs5', 'A5', 'Cs6', 'D6', 'Fs6', 'A6', 'D7']
            : ['D5', 'Fs5', 'A5', 'Cs6', 'E6', 'A6'],
          grand ? 0.058 : 0.068,
          0.08,
          1.7,
        );
        const chordAt = t + (grand ? 0.6 : 0.48);
        for (const n of ['D6', 'Fs6', 'A6']) bell(NOTE[n]!, chordAt, 2.4, 0.055, 0.85);
        if (grand) {
          for (const n of ['E6', 'A6', 'D7']) bell(NOTE[n]!, chordAt + 0.55, 2.6, 0.045, 0.9);
        }
        hiss(t + 0.1, grand ? 3 : 1.8, 0.035, { type: 'highpass', f0: 6000, f1: 9000, attack: 0.4, wet: 0.6 });
        const high = ['A5', 'Cs6', 'D6', 'E6', 'Fs6', 'A6', 'D7'];
        for (let i = 0; i < (grand ? 26 : 9); i++) {
          bell(
            NOTE[high[Math.floor(Math.random() * high.length)]!]! * (Math.random() < 0.3 ? 2 : 1),
            t + 0.8 + Math.random() * (grand ? 3.4 : 1.8),
            0.7,
            0.022,
            0.9,
          );
        }
      }
    }
  } catch {}
}

export function tearStart(): void {
  const ctx = audio();
  if (!ctx || !noiseBuf || !master || tearNodes) return;
  touchAudioIdle();
  try {
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    src.buffer = noiseBuf;
    src.loop = true;
    filter.type = 'bandpass';
    filter.frequency.value = 1800;
    filter.Q.value = 1.2;
    gain.gain.value = 0;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start();
    tearNodes = { src, filter, gain };
  } catch {}
}

export function tearDrive(speed: number, p: number): void {
  if (!tearNodes || !AC) return;
  touchAudioIdle();
  try {
    const t = AC.currentTime;
    const { gain, filter } = tearNodes;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(Math.min(0.32, speed * 7), t, 0.015);
    gain.gain.setTargetAtTime(0, t + 0.07, 0.05);
    filter.frequency.setTargetAtTime(1500 + p * 2600, t, 0.03);
    if (speed > 0.004 && Math.random() < 0.55) {
      hiss(t, 0.03, 0.07 + Math.random() * 0.08, { f0: 2800 + Math.random() * 3600, q: 3 });
    }
  } catch {}
}

export function tearStop(): void {
  if (!tearNodes || !AC) return;
  const { src, gain } = tearNodes;
  tearNodes = null;
  touchAudioIdle();
  try {
    gain.gain.cancelScheduledValues(AC.currentTime);
    gain.gain.setTargetAtTime(0, AC.currentTime, 0.04);
    src.stop(AC.currentTime + 0.3);
  } catch {}
}

export function onAudioForeground(): void {
  if (!document.hidden && soundEnabled) resumeAudioContext();
}

export function onAudioGesture(event: Event): void {
  if (!event.isTrusted || !soundEnabled || document.hidden) return;
  if (audioRebuildAfterReturn) {
    audioRebuildAfterReturn = false;
    if (AC) resetAudioContext();
  }
  audio();
}

let audioEventsBound = false;
export function bindAudioGlobalEvents(): void {
  if (audioEventsBound) return;
  audioEventsBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (iosAudio && AC) audioRebuildAfterReturn = true;
      tearStop();
    } else {
      onAudioForeground();
    }
  });
  window.addEventListener('pagehide', () => {
    if (iosAudio && AC) audioRebuildAfterReturn = true;
  });
  window.addEventListener('pageshow', onAudioForeground);
  window.addEventListener('focus', onAudioForeground);
  for (const event of ['pointerdown', 'touchend', 'keydown'] as const) {
    document.addEventListener(event, onAudioGesture, { capture: true, passive: true });
  }
}


export type ForgeSfxKind =
  | 'attachPin'
  | 'attachProtect'
  | 'attachLucky'
  | 'spark'
  | 'cursorTick'
  | 'great'
  | 'success'
  | 'hold'
  | 'damage'
  | 'break'
  | 'steadyBlock'
  | 'protectBlock'
  | 'inherit';

let forgeChargeOsc: { osc: OscillatorNode; gain: GainNode } | null = null;

export function forgeChargeStart(): void {
  forgeChargeStop();
  const ctx = audio();
  if (!ctx) return;
  try {
    const t = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, t);
    osc.frequency.exponentialRampToValueAtTime(640, t + 1.0);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.exponentialRampToValueAtTime(0.08, t + 0.15);
    osc.connect(gain);
    gain.connect(master ?? ctx.destination);
    osc.start(t);
    forgeChargeOsc = { osc, gain };
  } catch {}
}

export function forgeChargeStop(): void {
  if (!forgeChargeOsc || !AC) {
    forgeChargeOsc = null;
    return;
  }
  const { osc, gain } = forgeChargeOsc;
  forgeChargeOsc = null;
  touchAudioIdle();
  try {
    const t = AC.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0.0001, t, 0.025);
    osc.stop(t + 0.1);
  } catch {}
}

export function forgeSfx(kind: ForgeSfxKind, combo = 0): void {
  const ctx = audio();
  if (!ctx) return;
  touchAudioIdle();
  try {
    const t = ctx.currentTime + 0.01;
    if (kind === 'attachPin') {
      bell(1320, t, 0.06, 0.08, 0.5);
      bell(1980, t + 0.025, 0.09, 0.07, 0.3);
    } else if (kind === 'attachProtect') {
      bell(1046.5, t, 0.25, 0.05);
      bell(1568, t + 0.05, 0.3, 0.045);
      hiss(t, 0.14, 0.025, { type: 'highpass', f0: 4200 });
    } else if (kind === 'attachLucky') {
      [587, 740, 880, 1175].forEach((f, i) => bell(f, t + i * 0.045, 0.1, 0.045));
    } else if (kind === 'spark') {
      [523, 659, 784, 1046].forEach((f, i) => {
        bell(f, t + i * 0.075, 0.18, 0.06);
        hiss(t + i * 0.075, 0.05, 0.02, { type: 'bandpass', f0: 2600 });
      });
    } else if (kind === 'cursorTick') {
      bell(980, t, 0.03, 0.02, 0.1);
    } else if (kind === 'great') {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
        bell(f, t + i * 0.045, 0.55, 0.085, 0.5),
      );
      hiss(t + 0.06, 0.28, 0.055, { type: 'highpass', f0: 3200 });
    } else if (kind === 'success') {
      const pitchShift = Math.min(1.35, 1 + combo * 0.03);
      [523.25, 659.25, 783.99].forEach((f, i) =>
        bell(f * pitchShift, t + i * 0.05, 0.32, 0.075, 0.4),
      );
    } else if (kind === 'hold') {
      bell(185, t, 0.12, 0.07, 0.1);
      bell(880, t + 0.11, 0.22, 0.045);
    } else if (kind === 'damage') {
      hiss(t, 0.08, 0.06, { type: 'bandpass', f0: 2200, q: 2.5 });
      bell(392, t + 0.02, 0.16, 0.06, 0.2);
      bell(293.66, t + 0.09, 0.24, 0.06, 0.15);
    } else if (kind === 'break') {
      bell(140, t, 0.16, 0.06, 0.1);
      hiss(t + 0.14, 0.22, 0.1, { type: 'highpass', f0: 1800 });
      [440, 311, 220].forEach((f, i) => bell(f, t + 0.15 + i * 0.055, 0.18, 0.05));
      hiss(t + 0.34, 0.4, 0.05, { type: 'bandpass', f0: 900, q: 1.2 });
    } else if (kind === 'steadyBlock') {
      bell(1174.66, t, 0.28, 0.09, 0.8);
      bell(1760, t + 0.02, 0.34, 0.07, 0.6);
      bell(880, t + 0.18, 0.2, 0.05);
    } else if (kind === 'protectBlock') {
      hiss(t, 0.22, 0.07, { type: 'bandpass', f0: 1800, q: 1.6 });
      [1046.5, 1318.5, 1568].forEach((f, i) => bell(f, t + 0.04 + i * 0.04, 0.42, 0.065));
    } else if (kind === 'inherit') {
      [523.25, 587.33, 659.25, 783.99, 1046.5].forEach((f, i) =>
        bell(f, t + i * 0.055, 0.35, 0.065),
      );
    }
  } catch {}
}

export function forgeHaptic(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {}
}
