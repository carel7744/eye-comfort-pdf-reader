/**
 * Optional ambient sound (v0.3), generated locally with WebAudio — no
 * external audio files, works offline, off by default.
 *  - "brown": brown noise through a low-pass filter (deep, soft rumble).
 *  - "rain":  white noise through band/high-pass filters with a slow
 *             gain LFO, which reads as rain-like patter.
 */
export type AmbientKind = "off" | "brown" | "rain";

export class AmbientPlayer {
  private ctx: AudioContext | null = null;
  private nodes: AudioNode[] = [];
  private gain: GainNode | null = null;
  kind: AmbientKind = "off";

  private noiseBuffer(ctx: AudioContext, brown: boolean): AudioBuffer {
    const len = ctx.sampleRate * 4; // 4s loop
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      } else {
        data[i] = white * 0.6;
      }
    }
    return buffer;
  }

  /** Must be called from a user gesture at least once (autoplay policy). */
  async play(kind: AmbientKind, volume: number): Promise<void> {
    this.stop();
    this.kind = kind;
    if (kind === "off") return;
    this.ctx ??= new AudioContext();
    const ctx = this.ctx;
    await ctx.resume();

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(ctx, kind === "brown");
    src.loop = true;

    this.gain = ctx.createGain();
    this.gain.gain.value = volume;

    if (kind === "brown") {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 420;
      src.connect(lp).connect(this.gain).connect(ctx.destination);
      this.nodes = [src, lp, this.gain];
    } else {
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 900;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 2600;
      bp.Q.value = 0.4;
      // Slow swell so it doesn't sound like static.
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = volume * 0.35;
      lfo.connect(lfoGain).connect(this.gain.gain);
      src.connect(hp).connect(bp).connect(this.gain).connect(ctx.destination);
      lfo.start();
      this.nodes = [src, hp, bp, this.gain, lfo, lfoGain];
    }
    src.start();
  }

  setVolume(volume: number): void {
    if (this.gain && this.ctx) {
      this.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.1);
    }
  }

  stop(): void {
    for (const n of this.nodes) {
      try { (n as AudioBufferSourceNode).stop?.(); } catch { /* not started */ }
      try { n.disconnect(); } catch { /* already gone */ }
    }
    this.nodes = [];
    this.gain = null;
    this.kind = "off";
  }
}
