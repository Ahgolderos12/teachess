import { Chess } from "chess.js";

/** What is heard when the board changes. Everything is synthesised: there are no audio files. */
export type Sound = "move" | "capture" | "castle" | "check" | "end";

const MUTED_KEY = "teachess.muted"; // remembered by the browser
const SILENCE = 0.0001; // exponential ramps cannot reach zero

/** Pieces, side to move and rights, without the counters that views may not agree on. */
const position = (fen: string) => fen.split(" ").slice(0, 3).join(" ");

/** The moves that lead from one board to another, or none if it takes more than one. */
function moveBetween(from: string, to: string) {
  try {
    return new Chess(from).moves({ verbose: true }).find((m) => position(m.after) === position(to));
  } catch {
    return undefined; // boards that are not a playable position
  }
}

/** Sound of going from one board to the next: a move, or taking it back. Jumps are silent. */
export function soundOf(from: string, to: string): Sound | null {
  if (position(from) === position(to)) return null;
  const move = moveBetween(from, to);
  if (!move) return moveBetween(to, from) ? "move" : null;
  if (new Chess(move.after).isGameOver()) return "end";
  if (move.san.includes("+")) return "check";
  if (move.isKingsideCastle() || move.isQueensideCastle()) return "castle";
  return move.captured ? "capture" : "move";
}

let muted = globalThis.localStorage?.getItem(MUTED_KEY) === "1";
const listeners = new Set<() => void>();

export const isMuted = () => muted;

export function setMuted(next: boolean) {
  muted = next;
  localStorage.setItem(MUTED_KEY, next ? "1" : "0");
  for (const listener of listeners) listener();
}

export function onMutedChange(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** A piece set down on wood: a short click of noise over a low note that dies at once. */
function knock(audio: BaseAudioContext, at: number, pitch: number, volume: number) {
  const body = audio.createOscillator();
  body.type = "triangle";
  body.frequency.setValueAtTime(pitch * 1.6, at);
  body.frequency.exponentialRampToValueAtTime(pitch, at + 0.03);
  const bodyGain = audio.createGain();
  bodyGain.gain.setValueAtTime(volume, at);
  bodyGain.gain.exponentialRampToValueAtTime(SILENCE, at + 0.11);
  body.connect(bodyGain).connect(audio.destination);
  body.start(at);
  body.stop(at + 0.12);

  const noise = audio.createBuffer(1, Math.ceil(audio.sampleRate * 0.03), audio.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const click = audio.createBufferSource();
  click.buffer = noise;
  const filter = audio.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = pitch * 9;
  const clickGain = audio.createGain();
  clickGain.gain.setValueAtTime(volume, at);
  clickGain.gain.exponentialRampToValueAtTime(SILENCE, at + 0.03);
  click.connect(filter).connect(clickGain).connect(audio.destination);
  click.start(at);
}

function note(audio: BaseAudioContext, at: number, pitch: number, length: number) {
  const tone = audio.createOscillator();
  tone.frequency.value = pitch;
  const gain = audio.createGain();
  gain.gain.setValueAtTime(SILENCE, at);
  gain.gain.exponentialRampToValueAtTime(0.16, at + 0.015);
  gain.gain.exponentialRampToValueAtTime(SILENCE, at + length);
  tone.connect(gain).connect(audio.destination);
  tone.start(at);
  tone.stop(at + length);
}

export function schedule(audio: BaseAudioContext, sound: Sound, at: number) {
  if (sound === "capture") {
    knock(audio, at, 300, 0.45);
    knock(audio, at + 0.045, 190, 0.5);
  } else if (sound === "castle") {
    knock(audio, at, 210, 0.45);
    knock(audio, at + 0.13, 180, 0.45);
  } else {
    knock(audio, at, 200, 0.5);
  }
  if (sound === "check") note(audio, at + 0.03, 740, 0.22);
  if (sound === "end") {
    note(audio, at + 0.05, 523, 0.3);
    note(audio, at + 0.2, 392, 0.45);
  }
}

let context: AudioContext | null = null;

export function play(sound: Sound) {
  if (muted || typeof AudioContext === "undefined") return;
  // Browsers only allow sound after a click or a key: before it, the board stays silent.
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  context ??= new AudioContext();
  // "suspended", or "interrupted" on an iPhone after a call or another app.
  if (context.state !== "running") void context.resume();
  schedule(context, sound, context.currentTime + 0.005);
}
