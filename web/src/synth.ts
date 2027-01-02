/**
 * The chime of a brilliant move, calculated as samples: a quick climb of bells and a shimmer that
 * stays in the air. It sounds over the move itself. The rest are recordings (`sounds/`).
 */
const SECONDS = 1.9;
const PEAK = 0.4;

/** Overtones of a bell: [times the pitch, loudness, seconds until it is almost gone]. */
const BELL: [ratio: number, level: number, decay: number][] = [
  [1, 1, 1.5],
  [2, 0.45, 1.1],
  [3.01, 0.22, 0.7],
  [5.43, 0.12, 0.35],
];

class Track {
  readonly samples: Float32Array<ArrayBuffer>;

  constructor(
    seconds: number,
    private readonly rate: number,
  ) {
    this.samples = new Float32Array(Math.ceil(seconds * rate));
  }

  /** Each overtone is a resonator left to ring: two products per sample, and no sines. */
  strike(at: number, pitch: number, level: number) {
    const start = Math.round(at * this.rate);
    for (const [ratio, loudness, decay] of BELL) {
      const angle = (2 * Math.PI * pitch * ratio) / this.rate;
      if (angle > Math.PI * 0.9) continue; // higher than the device can play
      const keep = Math.exp(-5 / (decay * this.rate)); // 1/150 of the loudness after `decay`
      const turn = 2 * keep * Math.cos(angle);
      let last = 0;
      let now = level * loudness * keep * Math.sin(angle);
      for (let i = start + 1; i < this.samples.length; i++) {
        this.samples[i]! += now;
        const next = turn * now - keep * keep * last;
        last = now;
        now = next;
      }
    }
  }

  echo(delay: number, level: number) {
    const gap = Math.round(delay * this.rate);
    for (let i = gap; i < this.samples.length; i++) this.samples[i]! += this.samples[i - gap]! * level;
  }

  finish(peak: number) {
    const loudest = this.samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
    const fade = Math.round(this.rate * 0.05); // no click where it is cut
    const { length } = this.samples;
    for (let i = 0; i < length; i++) {
      this.samples[i]! *= (peak / loudest) * Math.min(1, (length - 1 - i) / fade);
    }
    return this.samples;
  }
}

export function renderChime(rate: number): Float32Array<ArrayBuffer> {
  const track = new Track(SECONDS, rate);
  [659, 831, 988, 1319].forEach((pitch, i) => track.strike(i * 0.06, pitch, 0.6 + i * 0.1));
  track.strike(0.18, 330, 0.35);
  [2637, 1976, 3322, 2637].forEach((pitch, i) => track.strike(0.3 + i * 0.09, pitch, 0.16 - i * 0.03));
  track.echo(0.11, 0.28);
  return track.finish(PEAK);
}
