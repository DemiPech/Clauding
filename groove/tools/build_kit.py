"""Fabrique les sons de batterie de l'app a partir de deux kits libres.

Usage : python3 build_kit.py <virtuosity_drums> <DrumGizmo.MuldjordKit>
(copies des depots github.com/sfzinstruments ; necessite numpy, scipy et ffmpeg avec
libvorbis). Ecrit www/kit/<kit>/*.ogg et www/js/kit.js.

Pour chaque frappe : plusieurs prises de meme nuance, micros melanges, attaque
calee au debut du fichier, niveau ajuste par famille, puis encodage Ogg Vorbis.
"""
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.signal import butter, resample_poly, sosfilt

SRC = Path(sys.argv[1]) / "Samples"
METAL_SRC = Path(sys.argv[2]) / "DrumGizmo/MuldjordKit/Samples"
WWW = Path(__file__).resolve().parent.parent / "app/src/main/assets/www"
RATE = 48000

rr = lambda name, *takes: [f"{name}_rr{i}" for i in takes]
vl = lambda name, *takes: [f"{name}_vl{i}" for i in takes]
CYMBAL = {"oh": 1, "room": 0.35}
SNARE = {"oh": 0.7, "snaremic": 0.8, "room": 0.3}
TOM = {"oh": 1, "snaremic": 0.4, "room": 0.35}
KICK = {"kickmic": 1, "oh": 0.35, "room": 0.3}

# son -> dossier, prises, micros, niveau (dB), duree (s), options
ACOUSTIC = {
    "kick": ("kick", rr("kick_snon_vl4", 1, 2, 3, 4), KICK, -15, 0.8, {"punch": 1}),
    "snare": ("snare", vl("snare_center", 26, 27, 28), SNARE, -17, 0.9, {}),
    "accent": ("snare", vl("snare_rimshot", 7, 10, 11), SNARE, -12, 1.0, {}),
    "ghost": ("snare", vl("snare_center", 5, 6, 7, 8), SNARE, -32, 0.6, {}),
    "xstick": ("snare", vl("snare_crossstick", 13, 14, 15), SNARE, -21, 0.6, {}),
    "flam": ("snare", vl("snare_flam", 10, 11), SNARE, -13, 1.0, {}),
    "buzz": ("snare", vl("snare_buzz", 11, 12), SNARE, -17, 1.0, {}),
    "hat": ("hh", rr("hh_closed_vl3", 1, 2, 3, 4), CYMBAL, -31, 0.5, {}),
    "hatAccent": ("hh", rr("hh_closed_vl4", 1, 2, 3, 4), CYMBAL, -24, 0.7, {}),
    "hatOpen": ("hh", rr("hh_open_vl3", 1, 2, 3), CYMBAL, -24, 2.5, {}),
    "hatFoot": ("hh", rr("hh_pedal_vl3", 1, 2, 3), CYMBAL, -30, 0.5, {}),
    "ride": ("ride", rr("ride_ride_vl3", 1, 2, 3, 4), CYMBAL, -27, 2.8, {}),
    "bell": ("ride", rr("ride_bell_vl3", 1, 2, 3), CYMBAL, -23, 2.8, {}),
    "crash": ("crash", rr("crash_crash_vl3", 1, 2), CYMBAL, -17, 4.0, {}),
    # Le kit n'a pas de stacker : une crash de ride plate, plus aigue et etouffee.
    "stacker": ("flatride", vl("flatride_crash", 3, 4), CYMBAL, -21, 0.45, {"pitch": 1.35, "damp": 9}),
    "tom1": ("htom", vl("htom_center", 13, 14), TOM, -15, 1.4, {}),
    # Deux toms enregistres seulement : les mediums en sont transposes.
    "tom2": ("htom", vl("htom_center", 13, 15), TOM, -15, 1.4, {"pitch": 0.84}),
    "tom3": ("ltom", vl("ltom_center", 13, 14), TOM, -15, 1.6, {"pitch": 1.2}),
    "tom4": ("ltom", vl("ltom_center", 13, 14), TOM, -14, 1.8, {}),
    "cowbell": ("perc/close/cowbell", [f"Cowbell1_Normal_v2_rr{i}_Close" for i in (1, 2, 3)], None, -23, 0.6, {}),
}


# Le kit de metal est brut, un fichier mono par micro. On le mixe ici.
# son -> dossier(s), prises, micro proche, panoramique, niveau, duree, options
METAL = {
    # Deux grosses caisses : gauche et droite alternent, comme a la double pedale.
    "kick": (["KdrumL", "KdrumR"], [(0, 25), (1, 26), (0, 24), (1, 27)], {"KdrumL": 1, "KdrumR": 1}, 0, -15, 0.5, {"mix": "kick", "amb": 0.15}),
    "snare": (["Snare"], [(0, n) for n in (50, 51, 52, 53)], {"Snare_top": 1, "Snare_bottom": 0.5}, 0, -14.5, 0.7, {"mix": "snare", "amb": 0.45}),
    "accent": (["Snare"], [(0, n) for n in (54, 55, 56)], {"Snare_top": 1, "Snare_bottom": 0.5}, 0, -11.5, 0.8, {"mix": "snare", "amb": 0.6}),
    "ghost": (["Snare"], [(0, n) for n in (8, 9, 10)], {"Snare_top": 1, "Snare_bottom": 0.6}, 0, -28, 0.4, {"amb": 0.2}),
    "hat": (["HihatClosed"], [(0, n) for n in (15, 16, 17, 18)], {"Hihat": 1}, -0.3, -28, 0.4, {"mix": "cymbal", "oh": 1.5}),
    "hatAccent": (["HihatClosed"], [(0, n) for n in (19, 20, 21, 22)], {"Hihat": 1}, -0.3, -22, 0.5, {"mix": "cymbal", "oh": 1.5}),
    "hatOpen": (["HihatOpen"], [(0, n) for n in (15, 17, 18)], {"Hihat": 1}, -0.3, -21, 1.4, {"mix": "cymbal", "oh": 1.5}),
    "ride": (["RideR"], [(0, n) for n in (7, 8, 9)], {"RideR": 1}, 0.3, -25, 2.5, {"mix": "cymbal", "oh": 1.5}),
    "bell": (["RideRBell"], [(0, n) for n in (6, 7, 8)], {"RideR": 1}, 0.3, -20, 2.5, {"mix": "cymbal", "oh": 1.5}),
    "crash": (["CrashL"], [(0, n) for n in (7, 8, 9)], {}, 0, -16, 3.5, {"mix": "cymbal", "oh": 1, "amb": 0.3}),
    # Sur Groove Scribe comme en MIDI, le "stacker" occupe la place de la china.
    "stacker": (["China"], [(0, n) for n in (8, 9, 10)], {}, 0, -17, 2.2, {"mix": "cymbal", "oh": 1, "amb": 0.3}),
    "tom1": (["Tom1"], [(0, n) for n in (8, 9)], {"Tom1": 1}, -0.35, -13.5, 1.1, {"mix": "tom", "amb": 0.35}),
    "tom2": (["Tom2"], [(0, n) for n in (9, 10)], {"Tom2": 1}, -0.1, -13.5, 1.1, {"mix": "tom", "amb": 0.35}),
    "tom3": (["Tom3"], [(0, n) for n in (9, 10)], {"Tom3": 1}, 0.2, -13.5, 1.2, {"mix": "tom", "amb": 0.35}),
    "tom4": (["Tom4"], [(0, n) for n in (10, 11)], {"Tom4": 1}, 0.4, -13, 1.4, {"mix": "tom", "amb": 0.2}),
}


def load(path):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", str(RATE), "-"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)


def take(folder, name, mics):
    if mics is None:
        return load(next((SRC / folder).glob(name + ".*")))
    parts = [(load(next((SRC / mic / folder).glob(f"*_{name}.*"))), gain) for mic, gain in mics.items()]
    out = np.zeros((max(len(p) for p, _ in parts), 2))
    for part, gain in parts:
        out[: len(part)] += part * gain
    return out


def high(x, freq, order=2):
    return sosfilt(butter(order, freq, "high", fs=RATE, output="sos"), x, axis=0)


def loudness(x):
    """Crete du niveau sur 50 ms, graves attenues : ce qu'un petit haut-parleur rend."""
    power = (high(x, 150) ** 2).mean(axis=1)
    n = int(0.05 * RATE)
    return 10 * np.log10(np.convolve(power, np.ones(n) / n, "valid").max())


def onset(x, level=0.12):
    peak = np.abs(high(x, 200)).max(axis=1)
    return int(np.argmax(peak > peak.max() * level))


def process(x, seconds, options):
    x = high(x, 30)
    pitch = options.get("pitch", 1)
    if pitch != 1:
        x = resample_poly(x, 100, round(100 * pitch), axis=0)
    if options.get("punch"):
        # Un peu plus d'attaque : une grosse caisse de jazz disparait sur un telephone.
        x = x + 0.9 * high(x, 1800)
    start = max(0, onset(x, 0.06) - int(0.002 * RATE))
    x = x[start : start + int(seconds * RATE)].copy()
    t = np.arange(len(x)) / RATE
    if "damp" in options:
        x *= np.exp(-t * options["damp"])[:, None]
    fade = int(len(x) * 0.4)
    x[-fade:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fade)))[:, None]
    return x


def bell(x, freq, gain, q=1.0):
    """Egaliseur en cloche (formules RBJ), gain en dB."""
    a, w = 10 ** (gain / 40), 2 * np.pi * freq / RATE
    alpha = np.sin(w) / (2 * q)
    b = np.array([1 + alpha * a, -2 * np.cos(w), 1 - alpha * a])
    d = np.array([1 + alpha / a, -2 * np.cos(w), 1 - alpha / a])
    return sosfilt(np.concatenate([b, d])[None] / d[0], x, axis=0)


def drive(x, amount):
    """Compression par saturation douce : plus dense, sans crete isolee."""
    x = x / np.abs(x).max()
    return np.tanh(x * amount) / np.tanh(amount)


MIXES = {
    "kick": lambda x: drive(bell(bell(bell(x, 62, 4, 1.2), 380, -11, 0.8), 4500, 13, 0.7), 1.8),
    "snare": lambda x: drive(bell(bell(bell(high(x, 90), 210, 3, 1.2), 600, -4, 1), 5000, 6, 0.7), 2.2),
    "tom": lambda x: drive(bell(bell(bell(high(x, 50), 100, 3, 1), 450, -8, 0.9), 4500, 8, 0.7), 1.7),
    "cymbal": lambda x: bell(high(x, 350, 4), 9000, 3, 0.7),
}


def metal_take(folder, number, close, pan, options):
    path = lambda mic: METAL_SRC / folder / f"{number}-{folder}-{mic}.flac"
    parts = []
    for mic, gain in close.items():
        if not mic.startswith("Kdrum") or mic == folder:
            angle = (pan + 1) * np.pi / 4
            parts.append(load(path(mic)) * gain * np.sqrt(2) * np.array([np.cos(angle), np.sin(angle)]))
    for mic in ("oh", "amb"):
        if gain := options.get(mic):
            name = {"oh": "OH", "amb": "Amb"}[mic]
            left, right = load(path(name + "L"))[:, 0], load(path(name + "R"))[:, 0]
            n = min(len(left), len(right))
            parts.append(np.stack([left[:n], right[:n]], axis=1) * gain)
    out = np.zeros((max(map(len, parts)), 2))
    for part in parts:
        out[: len(part)] += part
    return MIXES[options["mix"]](out) if "mix" in options else out


def layer(hits, seconds):
    """Superpose des prises : [(instant, gain, son), ...]."""
    out = np.zeros((int(seconds * RATE), 2))
    for at, gain, x in hits:
        start = int(at * RATE)
        part = x[: len(out) - start] * gain
        out[start : start + len(part)] += part
    return out


def write(kit, sound, takes, level, late=False):
    """Ajuste, encode ; rend l'instant de l'attaque de chaque prise."""
    folder = WWW / "kit" / kit
    folder.mkdir(parents=True, exist_ok=True)
    mean = np.mean([loudness(x) for x in takes])
    attacks = []
    for i, x in enumerate(takes, 1):
        # Les prises gardent la moitie de leur ecart naturel.
        x = x * 10 ** ((level - (loudness(x) + mean) / 2) / 20)
        over = np.abs(x) > 0.7
        x[over] = np.sign(x[over]) * (0.7 + 0.28 * np.tanh((np.abs(x[over]) - 0.7) / 0.28))
        at = onset(x, 0.55 if late else 0.3) / RATE
        attacks.append(round(at, 4))
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ac", "2", "-ar", str(RATE), "-i", "-",
             "-c:a", "libvorbis", "-q:a", "4", "-map_metadata", "-1", "-fflags", "+bitexact", folder / f"{sound}{i}.ogg"],
            input=x.astype(np.float32).tobytes(), check=True,
        )
        print(f"{kit}/{sound}{i}: crete {np.abs(x).max():.2f}, attaque {at * 1000:.0f} ms, {loudness(x):.1f} dB", file=sys.stderr)
    return attacks


def acoustic():
    # Le fla et la pedale ont un petit bruit avant la vraie frappe.
    return {
        sound: write("acoustic", sound, [process(take(folder, n, mics), seconds, options) for n in names], level, sound in ("flam", "hatFoot"))
        for sound, (folder, names, mics, level, seconds, options) in ACOUSTIC.items()
    }


def metal():
    done = {}
    out = {}
    for sound, (folders, numbers, close, pan, level, seconds, options) in METAL.items():
        done[sound] = [process(metal_take(folders[f], n, close, pan, options), seconds, {}) for f, n in numbers]
        out[sound] = write("metal", sound, done[sound], level)
    # Fla et buzz n'ont pas ete enregistres : on les monte avec de vraies frappes.
    unit = lambda x: x * 10 ** (-loudness(x) / 20)
    soft, loud = [unit(x) for x in done["ghost"]], [unit(x) for x in done["accent"]]
    out["flam"] = write("metal", "flam", [layer([(0, 0.2, soft[i]), (0.03, 1, loud[i])], 0.8) for i in (0, 1)], -12, late=True)
    out["buzz"] = write("metal", "buzz", [layer([(n * 0.021, 0.86**n, soft[(n + i) % 3]) for n in range(12)], 0.6) for i in (0, 1)], -20)
    return out


def main():
    shutil.rmtree(WWW / "kit", ignore_errors=True)
    lines = []
    for kit, sounds in (("acoustic", acoustic()), ("metal", metal())):
        lines += [f"  {kit}: {{"] + [f"    {sound}: {attacks}," for sound, attacks in sounds.items()] + ["  },"]
    (WWW / "js/kit.js").write_text(
        "// Genere par tools/build_kit.py. Sources et licences : kit/CREDITS.txt.\n"
        "// kit -> son -> instant de l'attaque, en secondes, de chaque prise (kit/<kit>/<son><n>.ogg).\n"
        "export const KITS = {\n" + "\n".join(lines) + "\n};\n"
    )
    (WWW / "kit/CREDITS.txt").write_text(CREDITS)


CREDITS = """Sons de batterie de l'app Grooves

acoustic/ : Virtuosity Drums, Versilian Studios, joue par Austin McMahon.
  https://github.com/sfzinstruments/virtuosity_drums
  Domaine public (CC0 1.0).

metal/ : MuldjordKit v1.0, Lars Muldjord, pour DrumGizmo.
  https://github.com/sfzinstruments/DrumGizmo.MuldjordKit
  Creative Commons Attribution 4.0 International : https://creativecommons.org/licenses/by/4.0/
  Modifications : choix de prises, mixage des micros, egalisation, compression, coupe,
  montage du fla et du buzz, encodage Ogg Vorbis.
"""

main()
