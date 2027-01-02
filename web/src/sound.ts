import { Chess } from "chess.js";

import { render, type Sound } from "./synth";

const MUTED_KEY = "teachess.muted"; // remembered by the browser
const KNOCKS = new Set<Sound>(["move", "capture", "castle"]);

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
  if (move.isPromotion()) return "promote";
  if (move.isKingsideCastle() || move.isQueensideCastle()) return "castle";
  return move.captured ? "capture" : "move";
}

/** Whether the second board is the first with its last move taken back. */
export const isStepBack = (from: string, to: string) =>
  position(from) !== position(to) && !moveBetween(from, to) && moveBetween(to, from) !== undefined;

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

let context: AudioContext | null = null;
let chime: GainNode | null = null; // the last brilliant one, cut short by the next move
const buffers = new Map<Sound, AudioBuffer>();

function bufferOf(audio: AudioContext, sound: Sound) {
  let buffer = buffers.get(sound);
  if (!buffer) {
    const samples = render(sound, audio.sampleRate);
    buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
    buffer.copyToChannel(samples, 0);
    buffers.set(sound, buffer);
  }
  return buffer;
}

/** Plays a sound, after `delay` seconds if it has to wait for the piece to arrive. */
export function play(sound: Sound, delay = 0) {
  if (muted || typeof AudioContext === "undefined") return;
  // Browsers only allow sound after a click or a key: before it, the board stays silent.
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  context ??= new AudioContext();
  // "suspended", or "interrupted" on an iPhone after a call or another app.
  if (context.state !== "running") void context.resume();
  chime?.gain.setTargetAtTime(0, context.currentTime, 0.05);
  chime = null;
  const source = context.createBufferSource();
  source.buffer = bufferOf(context, sound);
  // No two knocks are the same on a real board. Notes stay in tune.
  if (KNOCKS.has(sound)) source.playbackRate.value = 0.96 + Math.random() * 0.08;
  const gain = context.createGain();
  source.connect(gain).connect(context.destination);
  source.start(context.currentTime + delay);
  if (sound === "brilliant") chime = gain;
}
