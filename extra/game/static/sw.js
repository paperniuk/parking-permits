"use strict";

/* Find a spot — lightweight PWA Service Worker.
   Never caches /api/* requests; uses network-first with cache fallback for app shell. */

const CACHE = "findaspot-shell-v1";
const SHELL = [
  "/play",
  "/control",
  "/screen",
  "/static/style.css",
  "/static/sprites.js",
  "/static/play.js",
  "/static/control.js",
  "/static/screen.js",
  "/static/qrcode.min.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/admin/")) return;

  // Network-first so local/live edits show up immediately; fallback to cache offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
