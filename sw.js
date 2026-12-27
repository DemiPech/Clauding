/* Mode hors ligne du site. VERSION et FILES sont remplis par tools/build_site.mjs. */
const VERSION = 'eb1166612077';
const FILES = ["./","OFL.txt","icon-192.png","icon-512.png","icon.svg","index.html","js/bridge.js","js/glyphs.js","js/gs-url.js","js/kick.js","js/kit.js","js/midi.js","js/model.js","js/notation.js","js/player.js","js/presets.js","js/sounds.js","js/store.js","js/timing.js","js/ui/app.js","js/ui/dom.js","js/ui/editor.js","js/ui/kick.js","js/ui/library.js","js/ui/practice.js","js/ui/session.js","js/ui/share.js","js/ui/shortcuts.js","kit/CREDITS.txt","kit/acoustic/accent1.ogg","kit/acoustic/accent2.ogg","kit/acoustic/accent3.ogg","kit/acoustic/bell1.ogg","kit/acoustic/bell2.ogg","kit/acoustic/bell3.ogg","kit/acoustic/buzz1.ogg","kit/acoustic/buzz2.ogg","kit/acoustic/cowbell1.ogg","kit/acoustic/cowbell2.ogg","kit/acoustic/cowbell3.ogg","kit/acoustic/crash1.ogg","kit/acoustic/crash2.ogg","kit/acoustic/flam1.ogg","kit/acoustic/flam2.ogg","kit/acoustic/ghost1.ogg","kit/acoustic/ghost2.ogg","kit/acoustic/ghost3.ogg","kit/acoustic/ghost4.ogg","kit/acoustic/hat1.ogg","kit/acoustic/hat2.ogg","kit/acoustic/hat3.ogg","kit/acoustic/hat4.ogg","kit/acoustic/hatAccent1.ogg","kit/acoustic/hatAccent2.ogg","kit/acoustic/hatAccent3.ogg","kit/acoustic/hatAccent4.ogg","kit/acoustic/hatFoot1.ogg","kit/acoustic/hatFoot2.ogg","kit/acoustic/hatFoot3.ogg","kit/acoustic/hatOpen1.ogg","kit/acoustic/hatOpen2.ogg","kit/acoustic/hatOpen3.ogg","kit/acoustic/kick1.ogg","kit/acoustic/kick2.ogg","kit/acoustic/kick3.ogg","kit/acoustic/kick4.ogg","kit/acoustic/ride1.ogg","kit/acoustic/ride2.ogg","kit/acoustic/ride3.ogg","kit/acoustic/ride4.ogg","kit/acoustic/snare1.ogg","kit/acoustic/snare2.ogg","kit/acoustic/snare3.ogg","kit/acoustic/stacker1.ogg","kit/acoustic/stacker2.ogg","kit/acoustic/tom11.ogg","kit/acoustic/tom12.ogg","kit/acoustic/tom21.ogg","kit/acoustic/tom22.ogg","kit/acoustic/tom31.ogg","kit/acoustic/tom32.ogg","kit/acoustic/tom41.ogg","kit/acoustic/tom42.ogg","kit/acoustic/xstick1.ogg","kit/acoustic/xstick2.ogg","kit/acoustic/xstick3.ogg","kit/metal/accent1.ogg","kit/metal/accent2.ogg","kit/metal/accent3.ogg","kit/metal/bell1.ogg","kit/metal/bell2.ogg","kit/metal/bell3.ogg","kit/metal/buzz1.ogg","kit/metal/buzz2.ogg","kit/metal/crash1.ogg","kit/metal/crash2.ogg","kit/metal/crash3.ogg","kit/metal/flam1.ogg","kit/metal/flam2.ogg","kit/metal/ghost1.ogg","kit/metal/ghost2.ogg","kit/metal/ghost3.ogg","kit/metal/hat1.ogg","kit/metal/hat2.ogg","kit/metal/hat3.ogg","kit/metal/hat4.ogg","kit/metal/hatAccent1.ogg","kit/metal/hatAccent2.ogg","kit/metal/hatAccent3.ogg","kit/metal/hatAccent4.ogg","kit/metal/hatOpen1.ogg","kit/metal/hatOpen2.ogg","kit/metal/hatOpen3.ogg","kit/metal/kick1.ogg","kit/metal/kick2.ogg","kit/metal/kick3.ogg","kit/metal/kick4.ogg","kit/metal/ride1.ogg","kit/metal/ride2.ogg","kit/metal/ride3.ogg","kit/metal/snare1.ogg","kit/metal/snare2.ogg","kit/metal/snare3.ogg","kit/metal/snare4.ogg","kit/metal/stacker1.ogg","kit/metal/stacker2.ogg","kit/metal/stacker3.ogg","kit/metal/tom11.ogg","kit/metal/tom12.ogg","kit/metal/tom21.ogg","kit/metal/tom22.ogg","kit/metal/tom31.ogg","kit/metal/tom32.ogg","kit/metal/tom41.ogg","kit/metal/tom42.ogg","manifest.webmanifest","styles.css"];
const PREFIX = 'grooves-';
const CACHE = PREFIX + VERSION;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  // D'autres sites partagent la meme adresse : ne toucher qu'a nos caches.
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => (await cache.match(event.request, { ignoreSearch: true })) ?? fetch(event.request)),
  );
});
