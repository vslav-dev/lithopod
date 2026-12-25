import { Rock } from '@/config/rocks';

/** How a step sounds on every rock: pitch, sharpness and length of a burst of noise. */
const STEPS: Record<Rock, { pitch: number; sharp: number; length: number; volume: number }> = {
  [Rock.None]: { pitch: 400, sharp: 1, length: 0.05, volume: 0 },
  [Rock.Sand]: { pitch: 1500, sharp: 0.5, length: 0.12, volume: 0.1 },
  [Rock.Soil]: { pitch: 260, sharp: 1, length: 0.08, volume: 0.3 },
  [Rock.Turf]: { pitch: 330, sharp: 0.8, length: 0.08, volume: 0.22 },
  [Rock.Stone]: { pitch: 1900, sharp: 5, length: 0.035, volume: 0.3 },
  [Rock.Crystal]: { pitch: 3200, sharp: 14, length: 0.12, volume: 0.35 },
  [Rock.Core]: { pitch: 900, sharp: 6, length: 0.06, volume: 0.3 },
  [Rock.Dirt]: { pitch: 420, sharp: 0.7, length: 0.1, volume: 0.22 },
  [Rock.Rubble]: { pitch: 1300, sharp: 2, length: 0.07, volume: 0.26 },
};

interface Voice {
  gain: GainNode;
  filter: BiquadFilterNode;
}

/** All sounds are made from noise and simple waves; nothing is loaded. */
export class Sound {
  muted = false;
  private context: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private wind!: Voice;
  private rumble!: Voice;
  private drill!: Voice;
  private gas!: Voice;
  private whine!: { gain: GainNode; wave: OscillatorNode };

  /** Browsers allow sound only after a press of anything but Esc; until then this does nothing. */
  start(): void {
    if (this.context || !navigator.userActivation.hasBeenActive) return;
    const context = (this.context = new AudioContext());
    this.master = context.createGain();
    this.master.gain.value = 0.7;
    this.master.connect(context.destination);
    this.noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.wind = this.voice('bandpass', 260, 0.6);
    this.rumble = this.voice('lowpass', 170, 0.7);
    this.drill = this.voice('bandpass', 700, 1.2);
    this.gas = this.voice('highpass', 2600, 0.7);
    const wave = context.createOscillator();
    const gain = context.createGain();
    wave.type = 'sawtooth';
    wave.frequency.value = 92;
    gain.gain.value = 0;
    wave.connect(gain).connect(this.master);
    wave.start();
    this.whine = { gain, wave };
  }

  /** Silence that costs nothing: the sound card stops working for the game. */
  pause(): void {
    void this.context?.suspend();
  }

  resume(): void {
    void this.context?.resume();
  }

  toggle(): void {
    this.muted = !this.muted;
    if (this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.context.currentTime, 0.05);
  }

  /** Steady sounds: how open the sky is, how much rock slides near by, what the drill bites, whether thrusters fire. */
  update(sky: number, slide: number, bite: Rock | null, drilling: boolean, thrusting: boolean, time: number): void {
    if (!this.context) return;
    const now = this.context.currentTime;
    const glide = (param: AudioParam, value: number, lag = 0.1): void => void param.setTargetAtTime(value, now, lag);
    glide(this.wind.gain.gain, 0.012 + 0.05 * sky * (0.7 + 0.3 * Math.sin(time * 0.7)), 0.5);
    glide(this.wind.filter.frequency, sky > 0.4 ? 260 + 90 * Math.sin(time * 0.31) : 90, 0.5);
    glide(this.rumble.gain.gain, 0.9 * slide);
    glide(this.gas.gain.gain, thrusting ? 0.07 : 0, 0.03);
    const hard = bite === Rock.Stone || bite === Rock.Crystal;
    glide(this.drill.gain.gain, bite === null ? 0 : hard ? 0.3 : 0.2, 0.04);
    glide(this.drill.filter.frequency, hard ? 520 + 160 * Math.sin(time * 33) : bite === Rock.Sand ? 2400 : 900, 0.03);
    glide(this.whine.gain.gain, drilling ? 0.035 : 0, 0.05);
    glide(this.whine.wave.frequency, bite === null ? 130 : hard ? 74 : 98, 0.08);
  }

  step(rock: Rock, volume = 1): void {
    const sound = STEPS[rock];
    this.burst(sound.pitch * (0.85 + Math.random() * 0.3), sound.sharp, sound.length, sound.volume * volume);
  }

  thud(strength: number): void {
    this.burst(90, 0.8, 0.28, Math.min(1.4, strength * 0.16));
  }

  crack(): void {
    this.burst(1100, 3, 0.09, 0.5);
    this.burst(140, 0.8, 0.35, 0.8);
  }

  jump(): void {
    this.burst(520, 1.5, 0.16, 0.35);
  }

  /** A sonar: a clear tone that comes back again and again, each time weaker. */
  ping(): void {
    if (!this.context) return;
    const { context } = this;
    for (let back = 0; back < 4; back++) {
      const at = context.currentTime + 0.45 * back;
      const wave = context.createOscillator();
      wave.frequency.setValueAtTime(1180, at);
      wave.frequency.exponentialRampToValueAtTime(1020, at + 1.2);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.001, at);
      gain.gain.exponentialRampToValueAtTime(0.25 * 0.4 ** back, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 1.2);
      wave.connect(gain).connect(this.master);
      wave.start(at);
      wave.stop(at + 1.25);
    }
  }

  private voice(type: BiquadFilterType, frequency: number, sharp: number): Voice {
    const context = this.context!;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = sharp;
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(this.master);
    source.start();
    return { gain, filter };
  }

  private burst(pitch: number, sharp: number, length: number, volume: number): void {
    if (!this.context || volume <= 0) return;
    const { context } = this;
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = pitch;
    filter.Q.value = sharp;
    const gain = context.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + length);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(now, Math.random() * 1.5, length + 0.05);
  }
}
