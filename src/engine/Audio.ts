import type { GameEvent } from '../game/Events.ts';
import type { WorldState } from '../game/State.ts';

export type AudioContextFactory = () => AudioContext;

function defaultAudioContextFactory(): AudioContext | null {
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  return new Ctor();
}

function createPinkNoiseBuffer(ctx: AudioContext, durationSec = 2.0): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  // Voss-McCartney style 7-pole pink noise approximation.
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
    b6 = white * 0.115926;
  }

  return buffer;
}

const SHRINE_RUNE_FREQS = [293.66, 349.23, 440.0, 523.25, 659.25] as const;

/**
 * Procedural Web Audio synthesizer implementing:
 * - Filtered pink-noise rain & cavern resonance bed
 * - Low-fuel heartbeat hum & flame crackle
 * - Synthesized wet-stone vs. deep-water footsteps
 * - iOS haptic illusion (20-40ms low-end audio thump)
 * - Directional stereo-panned hydrophone enemy telegraphs
 * - Harmonic stone chord progression for shrine runes
 */
export class ProceduralAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private cavernGain: GainNode | null = null;
  private heartbeatGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private unlocked = false;
  private heartbeatPhase = 0;
  private readonly factory: () => AudioContext | null;

  constructor(factory?: AudioContextFactory) {
    this.factory = factory ?? defaultAudioContextFactory;
  }

  isUnlocked(): boolean {
    return this.unlocked;
  }

  async unlock(): Promise<boolean> {
    try {
      if (!this.ctx) {
        this.ctx = this.factory();
        if (!this.ctx) return false;
        this.setupGraph(this.ctx);
      }

      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      this.unlocked = this.ctx.state === 'running';
      return this.unlocked;
    } catch {
      return false;
    }
  }

  private setupGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = 0.65;
    master.connect(ctx.destination);
    this.masterGain = master;

    this.noiseBuffer = createPinkNoiseBuffer(ctx, 2.0);

    // Continuous rain bed: pink noise -> bandpass/lowpass filter -> master.
    const rainSource = ctx.createBufferSource();
    rainSource.buffer = this.noiseBuffer;
    rainSource.loop = true;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'lowpass';
    rainFilter.frequency.value = 950;
    rainFilter.Q.value = 0.7;

    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.16;

    // Subtle LFO modulating rain sheen.
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.17;
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(rainFilter.frequency);

    rainSource.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(master);

    rainSource.start();
    lfo.start();
    this.rainFilter = rainFilter;
    this.rainGain = rainGain;

    // Deep cavern resonance rumble.
    const cavernOsc = ctx.createOscillator();
    cavernOsc.type = 'sine';
    cavernOsc.frequency.value = 46;
    const cavernGain = ctx.createGain();
    cavernGain.gain.value = 0.04;
    cavernOsc.connect(cavernGain);
    cavernGain.connect(master);
    cavernOsc.start();
    this.cavernGain = cavernGain;

    // Critical-fuel heartbeat sub-drone (inaudible until fuel < 30%).
    const hbOsc = ctx.createOscillator();
    hbOsc.type = 'sine';
    hbOsc.frequency.value = 54;
    const hbGain = ctx.createGain();
    hbGain.gain.value = 0;
    hbOsc.connect(hbGain);
    hbGain.connect(master);
    hbOsc.start();
    this.heartbeatGain = hbGain;
  }

  updateAtmosphere(state: WorldState, dt: number): void {
    if (!this.ctx || !this.unlocked || !this.rainFilter || !this.rainGain || !this.cavernGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const pressure = state.waterPressure;

    // Open up rain bed filter & deepen cavern rumble as water rises.
    this.rainFilter.frequency.setTargetAtTime(850 + pressure * 1550, now, 0.2);
    this.rainGain.gain.setTargetAtTime(0.14 + pressure * 0.14, now, 0.2);
    this.cavernGain.gain.setTargetAtTime(0.035 + pressure * 0.095, now, 0.25);

    // Subtle heartbeat hum at critical fuel (< 30%).
    if (this.heartbeatGain) {
      const fuelRatio = state.player.fuel / Math.max(1, state.player.maxFuel);
      if (state.phase === 'playing' && fuelRatio < 0.3) {
        this.heartbeatPhase += dt * (2.2 + (0.3 - fuelRatio) * 4.0);
        const pulse = Math.pow(Math.max(0, Math.sin(this.heartbeatPhase * Math.PI)), 6);
        const intensity = ((0.3 - fuelRatio) / 0.3) * 0.14 * pulse;
        this.heartbeatGain.gain.setTargetAtTime(intensity, now, 0.03);
      } else {
        this.heartbeatGain.gain.setTargetAtTime(0, now, 0.1);
      }
    }
  }

  processEvents(events: readonly GameEvent[], state: WorldState): void {
    if (!this.ctx || !this.unlocked || !this.masterGain) return;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i]!;
      switch (ev.type) {
        case 'LanternIgnited':
          this.playTone(220, 440, 0.45, 'triangle', 0.22, 0);
          this.playTone(330, 660, 0.55, 'sine', 0.14, 0);
          this.playHapticThump(0.035, 72, 0.26);
          break;
        case 'Footstep':
          if (ev.surface === 'stone') {
            this.playNoiseBurst(0.035, 1600, 2.2, 0.06, 0);
          } else if (ev.surface === 'shallow') {
            this.playNoiseBurst(0.075, 1100, 1.4, 0.11, 0);
          } else {
            this.playNoiseBurst(0.11, 620, 1.0, 0.15, 0);
          }
          break;
        case 'DashTriggered':
          this.playNoiseBurst(0.13, 1400, 0.9, 0.22, 0);
          this.playHapticThump(0.03, 68, 0.3);
          break;
        case 'DashRecharged':
          this.playTone(1046.5, 1318.5, 0.18, 'sine', 0.08, 0);
          break;
        case 'LanternPulse':
          this.playTone(587.3, 293.6, 0.28, 'triangle', 0.2, 0);
          this.playTone(880, 1174.6, 0.22, 'sine', 0.12, 0);
          this.playHapticThump(0.025, 85, 0.2);
          break;
        case 'EnemyTelegraph': {
          const pan = Math.max(-0.9, Math.min(0.9, (ev.x - state.player.x) / 6.0));
          this.playNoiseBurst(0.26, 360, 2.5, 0.18, pan);
          this.playTone(ev.archetype === 'lurker' ? 115 : 155, 72, 0.34, 'sawtooth', 0.11, pan);
          break;
        }
        case 'EnemyLunge': {
          const pan = Math.max(-0.9, Math.min(0.9, (ev.x - state.player.x) / 6.0));
          this.playNoiseBurst(0.16, 850, 1.1, 0.22, pan);
          break;
        }
        case 'EnemyStunned':
          this.playTone(460, 280, 0.15, 'sine', 0.12, 0);
          break;
        case 'EnemyBanished':
          this.playTone(392, 784, 0.32, 'triangle', 0.18, 0);
          this.playHapticThump(0.03, 76, 0.22);
          break;
        case 'PlayerDamaged':
          this.playHapticThump(0.04, 52, 0.42);
          this.playNoiseBurst(0.18, 420, 1.2, 0.26, 0);
          break;
        case 'ShrineProgress': {
          const idx = Math.max(0, Math.min(SHRINE_RUNE_FREQS.length - 1, ev.litRunes - 1));
          const freq = SHRINE_RUNE_FREQS[idx]!;
          this.playTone(freq, freq * 1.005, 0.42, 'sine', 0.16, 0);
          this.playTone(freq * 1.5, freq * 1.5, 0.36, 'triangle', 0.08, 0);
          break;
        }
        case 'ShrineActivated':
          this.playTone(440, 440, 0.65, 'sine', 0.16, 0);
          this.playTone(554.37, 554.37, 0.65, 'triangle', 0.12, 0);
          this.playTone(659.25, 659.25, 0.72, 'sine', 0.12, 0);
          this.playHapticThump(0.035, 64, 0.28);
          break;
        case 'CrystalResonated': {
          const pitchStep = Math.max(0, Math.min(SHRINE_RUNE_FREQS.length - 1, ev.litCount));
          const freq = SHRINE_RUNE_FREQS[pitchStep]! * 1.5;
          this.playTone(freq, freq * 1.008, 0.58, 'sine', 0.18, 0);
          this.playTone(freq * 2.0, freq * 1.99, 0.42, 'triangle', 0.08, 0);
          this.playHapticThump(0.025, 82, 0.18);
          break;
        }
        case 'CrystalFaded':
          this.playTone(392, 246.94, 0.35, 'sine', 0.11, 0);
          break;
        case 'ObeliskCharged':
          this.playTone(329.63, 493.88, 0.65, 'triangle', 0.16, 0);
          this.playTone(659.25, 987.77, 0.7, 'sine', 0.14, 0);
          this.playHapticThump(0.035, 66, 0.26);
          break;
        case 'BrazierClaimed':
          this.playTone(392, 587.3, 0.26, 'sine', 0.14, 0);
          break;
        case 'DoorUnlocked':
          this.playTone(110, 82.4, 0.75, 'sawtooth', 0.14, 0);
          this.playTone(523.25, 783.99, 0.7, 'sine', 0.16, 0);
          this.playHapticThump(0.04, 58, 0.34);
          break;
        case 'ChamberEntered':
          this.playTone(196, 293.66, 0.55, 'sine', 0.15, 0);
          break;
        case 'PlayerExtinguished':
          this.playTone(180, 58, 0.85, 'sine', 0.22, 0);
          this.playNoiseBurst(0.45, 520, 0.9, 0.18, 0);
          break;
        default:
          break;
      }
    }
  }

  private createPanNode(ctx: AudioContext, pan: number): AudioNode {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(this.masterGain!);
      return panner;
    }
    return this.masterGain!;
  }

  private playHapticThump(durationSec: number, startFreq: number, peakGain: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + durationSec);
    gain.gain.setValueAtTime(peakGain, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  }

  private playTone(
    startFreq: number,
    endFreq: number,
    durationSec: number,
    type: OscillatorType,
    peakGain: number,
    pan: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + durationSec);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    const out = this.createPanNode(ctx, pan);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  private playNoiseBurst(
    durationSec: number,
    freq: number,
    q: number,
    peakGain: number,
    pan: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(peakGain, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    const out = this.createPanNode(ctx, pan);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(now);
    src.stop(now + durationSec + 0.02);
  }

  dispose(): void {
    if (this.ctx && typeof this.ctx.close === 'function') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.unlocked = false;
  }
}
