'use strict';
/* Hace que la app abra sin señal y envía lo pendiente en segundo plano (en Android).
   El lector de facturas (lector-*) se descarga aparte, desde lector.js, para no demorar la instalación.
   Al publicar cambios en la app, sube VERSION. Los cambios en config.js se detectan solos. */
importScripts('config.js', 'datos.js');
const VERSION = 3;
const CACHE = 'campo-' + VERSION + '-' + OFICINA.slice(-6) + CLAVE.slice(0, 6);
const ARCHIVOS = ['./', 'app.css', 'app.js', 'datos.js', 'lector.js', 'config.js', 'manifest.json', 'icon-192.png', 'icon-512.png',
  'atkinson-400.woff2', 'atkinson-700.woff2'];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS.map(u => new Request(u, {cache: 'reload'})))));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE && !k.startsWith('lector-')) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const clave = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(c => c.match(clave, {ignoreSearch: true})).then(r => r || caches.match(clave)).then(r => r || fetch(e.request)));
});
self.addEventListener('sync', e => {
  if (e.tag !== 'envio') return;
  e.waitUntil(enviarPendientes().then(async r => {
    for (const c of await self.clients.matchAll()) c.postMessage('enviado');
    if (r.error === 'red') throw new Error('Sin conexión, se reintenta');
  }));
});
