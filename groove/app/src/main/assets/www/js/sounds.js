/**
 * Les sons : la batterie est enregistree (dossier kit/, voir tools/build_kit.py),
 * le clic du metronome est calcule.
 */
import { KIT } from './kit.js';

/** Un clic : une sinusoide breve dont la hauteur retombe aussitot. */
function click(rate, seconds, base, decay, peak) {
  const data = new Float32Array(Math.ceil(rate * seconds));
  let phase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * base * (1 + 0.25 * Math.exp(-t * 260))) / rate;
    data[i] = peak * Math.sin(phase) * Math.exp(-t * decay) * Math.min(1, t * 1500);
  }
  return data;
}

export const CLICKS = {
  click: (rate) => click(rate, 0.05, 1080, 85, 0.6),
  clickAccent: (rate) => click(rate, 0.06, 1720, 75, 0.85),
};

export const SOUND_NAMES = [...Object.keys(KIT), ...Object.keys(CLICKS)];

/**
 * Charge tous les sons : Map son -> [{ buffer, attack }]. Le decodage passe par un
 * contexte hors ligne, donc sans ouvrir la sortie audio au lancement de l'app.
 * Un fichier illisible est saute : les autres prises du son prennent le relais.
 */
export async function loadSounds() {
  const decoder = new OfflineAudioContext(2, 1, 48000);
  const sounds = new Map();
  for (const [name, make] of Object.entries(CLICKS)) {
    const data = make(48000);
    const buffer = decoder.createBuffer(1, data.length, 48000);
    buffer.copyToChannel(data, 0);
    sounds.set(name, [{ buffer, attack: 0 }]);
  }
  await Promise.all(
    Object.entries(KIT).map(async ([name, attacks]) => {
      const takes = await Promise.all(
        attacks.map(async (attack, i) => {
          try {
            const response = await fetch(`kit/${name}${i + 1}.ogg`);
            return { buffer: await decoder.decodeAudioData(await response.arrayBuffer()), attack };
          } catch {
            return null;
          }
        }),
      );
      sounds.set(name, takes.filter(Boolean));
    }),
  );
  return sounds;
}

/**
 * Ce qu'on entend pour chaque frappe : [[son, gain, decalage en secondes], ...].
 * `choke` : la frappe coupe le charley ouvert.
 */
const hit = (sound, gain = 1, at = 0) => [sound, gain, at];
export const VOICES = {
  hh: {
    x: [hit('hat')], X: [hit('hatAccent')], o: [hit('hatOpen')], '+': [hit('hat')], r: [hit('ride')], b: [hit('bell')],
    c: [hit('crash')], s: [hit('stacker')], m: [hit('cowbell')], n: [hit('click')], N: [hit('clickAccent')],
  },
  t1: { o: [hit('tom1')] },
  t2: { o: [hit('tom2')] },
  t3: { o: [hit('tom3')] },
  t4: { o: [hit('tom4')] },
  s: {
    o: [hit('snare')], O: [hit('accent')], g: [hit('ghost')], x: [hit('xstick')],
    f: [hit('flam')],
    d: [hit('ghost', 1.4, -0.058), hit('ghost', 1.6, -0.029), hit('snare')],
    b: [hit('buzz')],
  },
  k: { o: [hit('kick')], x: [hit('hatFoot')], X: [hit('kick'), hit('hatFoot')] },
};
export const chokes = (lane, char) => (lane === 'hh' ? 'xXo+'.includes(char) : lane === 'k' && char !== 'o');
