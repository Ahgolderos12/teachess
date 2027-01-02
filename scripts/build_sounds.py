"""Mix the board sounds of the web from Kenney's recordings (CC0). Needs numpy and ffmpeg.

Usage: python scripts/build_sounds.py <folder with impact-sounds/, casino-audio/, music-jingles/>
"""

import subprocess
import sys
from pathlib import Path

import numpy as np

RATE = 44100
OUT = Path(__file__).parents[1] / "web/src/sounds"
WOOD = "impact-sounds/impactWood_light_"
DIE = "casino-audio/die-throw-1"  # a die on a table: the crisp edge of a small piece

# Name: [(recording, seconds in, loudness, speed), ...]
MIXES: dict[str, list[tuple[str, float, float, float]]] = {
    "move": [(WOOD + "000", 0, 1, 1.1), (DIE, 0, 0.35, 1)],
    "capture": [(DIE, 0, 1, 1.15), (WOOD + "004", 0.012, 0.9, 1.25), (WOOD + "002", 0.06, 0.5, 1)],
    "castle": [
        (WOOD + "000", 0, 1, 1.1),
        (DIE, 0, 0.3, 1),
        (WOOD + "002", 0.13, 0.9, 1),
        (DIE, 0.13, 0.3, 0.92),
    ],
    "check": [
        (WOOD + "000", 0, 1, 1.1),
        (DIE, 0, 0.35, 1),
        ("impact-sounds/impactGlass_light_003", 0.05, 0.5, 1),
    ],
    "promote": [
        (WOOD + "000", 0, 1, 1.1),
        (DIE, 0, 0.3, 1),
        ("music-jingles/jingles_PIZZI16", 0.07, 1, 1),
    ],
    "end": [
        (WOOD + "002", 0, 1, 1),
        (DIE, 0, 0.3, 1),
        ("impact-sounds/impactBell_heavy_000", 0.09, 0.6, 1),
    ],
}


def read(path: Path, speed: float) -> np.ndarray:
    command = ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1"]
    command += [
        "-af",
        f"asetrate={RATE * speed:.0f},aresample={RATE}",
        "-ar",
        str(RATE),
        "-f",
        "f32le",
        "-",
    ]
    samples = np.frombuffer(subprocess.run(command, capture_output=True, check=True).stdout, "f4")
    heard = np.argmax(np.abs(samples) > 0.02)
    return samples[heard:] / np.abs(samples).max()


def main(source: Path) -> None:
    OUT.mkdir(exist_ok=True)
    for name, parts in MIXES.items():
        layers = [
            (round(at * RATE), read(source / f"{file}.mp3", speed) * level)
            for file, at, level, speed in parts
        ]
        mix = np.zeros(max(at + len(layer) for at, layer in layers))
        for at, layer in layers:
            mix[at : at + len(layer)] += layer
        mix *= 0.8 / np.abs(mix).max()
        command = [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "f32le",
            "-ar",
            str(RATE),
            "-ac",
            "1",
            "-i",
            "-",
        ]
        command += ["-b:a", "96k", "-map_metadata", "-1", str(OUT / f"{name}.mp3")]
        subprocess.run(command, input=mix.astype("f4").tobytes(), check=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
