"""Fabrique les sons de batterie de l'app a partir de Virtuosity Drums (CC0).

Usage : python3 build_kit.py <copie de github.com/sfzinstruments/virtuosity_drums>
(necessite numpy, scipy et ffmpeg avec libvorbis). Ecrit www/kit/*.ogg et www/js/kit.js.

Pour chaque frappe : plusieurs prises de meme nuance, micros melanges, attaque
calee au debut du fichier, niveau ajuste par famille, puis encodage Ogg Vorbis.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.signal import butter, resample_poly, sosfilt

SRC = Path(sys.argv[1]) / "Samples"
WWW = Path(__file__).resolve().parent.parent / "app/src/main/assets/www"
RATE = 48000

rr = lambda name, *takes: [f"{name}_rr{i}" for i in takes]
vl = lambda name, *takes: [f"{name}_vl{i}" for i in takes]
CYMBAL = {"oh": 1, "room": 0.35}
SNARE = {"oh": 0.7, "snaremic": 0.8, "room": 0.3}
TOM = {"oh": 1, "snaremic": 0.4, "room": 0.35}
KICK = {"kickmic": 1, "oh": 0.35, "room": 0.3}

# son -> dossier, prises, micros, niveau (dB), duree (s), options
KIT = {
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


def main():
    out = WWW / "kit"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.ogg"):
        old.unlink()
    lines = []
    for sound, (folder, names, mics, level, seconds, options) in KIT.items():
        takes = [process(take(folder, n, mics), seconds, options) for n in names]
        mean = np.mean([loudness(x) for x in takes])
        attacks = []
        for i, x in enumerate(takes, 1):
            # Les prises gardent la moitie de leur ecart naturel.
            x = x * 10 ** ((level - (loudness(x) + mean) / 2) / 20)
            over = np.abs(x) > 0.7
            x[over] = np.sign(x[over]) * (0.7 + 0.28 * np.tanh((np.abs(x[over]) - 0.7) / 0.28))
            # Le fla et la pedale ont un petit bruit avant la vraie frappe.
            at = onset(x, 0.55 if sound in ("flam", "hatFoot") else 0.3) / RATE
            attacks.append(round(at, 4))
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ac", "2", "-ar", str(RATE), "-i", "-",
                 "-c:a", "libvorbis", "-q:a", "4", "-map_metadata", "-1", "-fflags", "+bitexact", out / f"{sound}{i}.ogg"],
                input=x.astype(np.float32).tobytes(), check=True,
            )
            print(f"{sound}{i}: crete {np.abs(x).max():.2f}, attaque {at * 1000:.0f} ms, {loudness(x):.1f} dB", file=sys.stderr)
        lines.append(f"  {sound}: {attacks},")
    (WWW / "js/kit.js").write_text(
        "// Genere par tools/build_kit.py depuis Virtuosity Drums (Versilian Studios, CC0).\n"
        "// son -> instant de l'attaque, en secondes, dans chacune de ses prises (kit/<son><n>.ogg).\n"
        "export const KIT = {\n" + "\n".join(lines) + "\n};\n"
    )


main()
