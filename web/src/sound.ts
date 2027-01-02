import { Chess } from "chess.js";

import captureUrl from "./sounds/capture.mp3?url";
import castleUrl from "./sounds/castle.mp3?url";
import checkUrl from "./sounds/check.mp3?url";
import endUrl from "./sounds/end.mp3?url";
import moveUrl from "./sounds/move.mp3?url";
import promoteUrl from "./sounds/promote.mp3?url";
import { renderChime } from "./synth";

/** Recordings of wood and bells, free to use: see `sounds/CREDITS.md`. */
const RECORDINGS = {
  move: moveUrl,
  capture: captureUrl,
  castle: castleUrl,
  check: checkUrl,
  promote: promoteUrl,
  end: endUrl,
};
type Recording = keyof typeof RECORDINGS;
export type Sound = Recording | "brilliant";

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
const files = new Map<Recording, Promise<ArrayBuffer>>();
const buffers = new Map<Sound, AudioBuffer>();

const download = (sound: Recording) =>
  fetch(RECORDINGS[sound]).then((answer) => {
    if (!answer.ok) throw new Error(`${sound}: ${answer.status}`);
    return answer.arrayBuffer();
  });

/** Downloads the recordings, so that the first move is heard on time. */
export function prepareSounds() {
  if (muted || typeof AudioContext === "undefined") return;
  for (const sound of Object.keys(RECORDINGS) as Recording[]) {
    if (files.has(sound)) continue;
    const file = download(sound);
    file.catch(() => files.delete(sound)); // tried again with the next board
    files.set(sound, file);
  }
}

/** Some browsers keep the silence that MP3 adds at the start: how much of it there is. */
export function leadingSilence(samples: Float32Array, rate: number): number {
  const first = samples.findIndex((value) => Math.abs(value) > 0.01);
  return Math.max(0, first) / rate;
}

async function load(audio: AudioContext, sound: Recording) {
  const file = await (files.get(sound) ?? download(sound));
  const buffer = await audio.decodeAudioData(file.slice(0)); // decoding empties what it is given
  buffers.set(sound, buffer);
  return buffer;
}

function chimeBuffer(audio: AudioContext) {
  const samples = renderChime(audio.sampleRate);
  const buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
  buffer.copyToChannel(samples, 0);
  buffers.set("brilliant", buffer);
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
  const audio = context;
  const at = audio.currentTime + delay;
  const ready = buffers.get(sound) ?? (sound === "brilliant" ? chimeBuffer(audio) : null);
  if (ready) start(audio, sound, ready, at);
  else if (sound !== "brilliant") {
    load(audio, sound).then(
      (buffer) => {
        // Too late, with a slow connection, it would be heard over another move.
        if (audio.currentTime - at < 0.25) start(audio, sound, buffer, at);
      },
      () => undefined, // without the file, silence
    );
    // The others too, so that only the first sound has to wait.
    for (const other of files.keys()) {
      if (other !== sound && !buffers.has(other)) load(audio, other).catch(() => undefined);
    }
  }
}

function start(audio: AudioContext, sound: Sound, buffer: AudioBuffer, at: number) {
  const source = audio.createBufferSource();
  source.buffer = buffer;
  // No two knocks are the same on a real board. Notes stay in tune.
  if (KNOCKS.has(sound)) source.playbackRate.value = 0.97 + Math.random() * 0.06;
  const gain = audio.createGain();
  source.connect(gain).connect(audio.destination);
  source.start(Math.max(at, audio.currentTime), leadingSilence(buffer.getChannelData(0), buffer.sampleRate));
  if (sound === "brilliant") chime = gain;
}
