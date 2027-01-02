/**
 * The sounds of the board, calculated as samples: no audio files, nobody else's licences.
 *
 * A piece on a wooden board is a handful of notes that do not belong together and die at once,
 * each higher one sooner, plus the dull scrape of the contact. The notes over some moves are
 * wooden or metal bars, whose overtones have their own proportions.
 */
export type Sound = "move" | "capture" | "castle" | "check" | "promote" | "end" | "brilliant";

/** Overtones of something struck: [times the pitch, loudness, seconds until it is almost gone]. */
type Body = [ratio: number, level: number, decay: number][];

const WOOD: Body = [
  [1, 0.8, 0.13],
  [2.32, 1, 0.1],
  [4.25, 0.85, 0.065],
  [6.63, 0.5, 0.04],
  [9.4, 0.25, 0.025],
];
const MARIMBA: Body = [
  [1, 1, 0.55],
  [3.93, 0.22, 0.16],
  [9.2, 0.06, 0.05],
];
const BELL: Body = [
  [1, 1, 1.5],
  [2, 0.45, 1.1],
  [3.01, 0.22, 0.7],
  [5.43, 0.12, 0.35],
];

/** How loud each one peaks. Notes carry further than knocks, so they stay lower. */
const SOUNDS: Record<Sound, { seconds: number; peak: number; draw: (track: Track) => void }> = {
  move: { seconds: 0.3, peak: 0.55, draw: (t) => t.piece(0, 215, 1) },
  capture: {
    seconds: 0.35,
    peak: 0.68,
    draw: (t) => {
      t.strike(WOOD, 0, 430, 0.8); // one piece against the other...
      t.scrape(0, 0.5);
      t.piece(0.055, 185, 1); // ...and down on the square
    },
  },
  castle: {
    seconds: 0.42,
    peak: 0.55,
    draw: (t) => {
      t.piece(0, 205, 1);
      t.piece(0.12, 240, 0.8);
    },
  },
  check: {
    seconds: 0.75,
    peak: 0.55,
    draw: (t) => {
      t.piece(0, 215, 1);
      t.strike(MARIMBA, 0.035, 587, 0.5);
      t.strike(MARIMBA, 0.115, 880, 0.5);
    },
  },
  promote: {
    seconds: 0.85,
    peak: 0.5,
    draw: (t) => {
      t.piece(0, 215, 1);
      [523, 659, 784].forEach((pitch, i) => t.strike(MARIMBA, 0.05 + i * 0.07, pitch, 0.45));
    },
  },
  end: {
    seconds: 1.1,
    peak: 0.5,
    draw: (t) => {
      t.piece(0, 200, 1);
      t.strike(MARIMBA, 0.08, 392, 0.55);
      t.strike(MARIMBA, 0.22, 523, 0.55);
      t.strike(MARIMBA, 0.22, 330, 0.4);
    },
  },
  // Over the sound of the move itself: a quick climb and a shimmer that stays in the air.
  brilliant: {
    seconds: 1.9,
    peak: 0.4,
    draw: (t) => {
      [659, 831, 988, 1319].forEach((pitch, i) => t.strike(BELL, i * 0.06, pitch, 0.6 + i * 0.1));
      t.strike(BELL, 0.18, 330, 0.35);
      [2637, 1976, 3322, 2637].forEach((pitch, i) => t.strike(BELL, 0.3 + i * 0.09, pitch, 0.16 - i * 0.03));
      t.echo(0.11, 0.28);
    },
  },
};

class Track {
  readonly samples: Float32Array<ArrayBuffer>;
  private seed = 7; // the same noise every time

  constructor(
    seconds: number,
    private readonly rate: number,
  ) {
    this.samples = new Float32Array(Math.ceil(seconds * rate));
  }

  /** Each overtone is a resonator left to ring: two products per sample, and no sines. */
  strike(body: Body, at: number, pitch: number, level: number) {
    const start = Math.round(at * this.rate);
    for (const [ratio, loudness, decay] of body) {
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

  /** Felt and wood touching: a few milliseconds of muffled noise. */
  scrape(at: number, level: number) {
    const start = Math.round(at * this.rate);
    const muffle = 1 - Math.exp((-2 * Math.PI * 2600) / this.rate);
    const keep = Math.exp(-1 / (0.004 * this.rate));
    let loudness = level;
    let value = 0;
    for (let i = start; i < this.samples.length && loudness > 0.001; i++) {
      this.seed = (this.seed * 16807) % 2147483647;
      value += muffle * ((this.seed / 2147483647) * 2 - 1 - value);
      this.samples[i]! += value * loudness;
      loudness *= keep;
    }
  }

  /** A piece set down: it lands, and its base settles just after. */
  piece(at: number, pitch: number, level: number) {
    this.scrape(at, level * 1.4);
    this.strike(WOOD, at, pitch, level);
    this.scrape(at + 0.026, level * 0.3);
    this.strike(WOOD, at + 0.026, pitch * 1.18, level * 0.16);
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

export function render(sound: Sound, rate: number): Float32Array<ArrayBuffer> {
  const { seconds, peak, draw } = SOUNDS[sound];
  const track = new Track(seconds, rate);
  draw(track);
  return track.finish(peak);
}
