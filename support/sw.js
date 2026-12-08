// Caches the support staff page so it opens offline. Bump CACHE to force everyone to refresh.
// Only touches caches whose name starts with "ss-", so it never interferes with the field timesheet.
var CACHE = "ss-timesheet-v15";
var FILES = ["./", "index.html", "help.html", "help/name.jpg", "help/header.jpg", "help/day.jpg", "help/dayoff.jpg", "help/bottom.jpg", "help/excel.jpg", "config.js", "manifest.webmanifest", "../logo.png", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "../lib/jszip.min.js", "../lib/xlsx-fill.js", "../lib/pdf-lib.min.js", "../lib/pdf-make.js", "../templates/support-timesheet.xlsx"];

function fill() { return caches.open(CACHE).then(function (c) { return c.addAll(FILES); }); }

self.addEventListener("install", function (e) {
  e.waitUntil(fill().then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf("ss-") === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});
self.addEventListener("fetch", function (e) {
  var r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin) return;
  // The field timesheet's updates clear other caches on this site, so re-save ours if it went missing.
  if (r.mode === "navigate") e.waitUntil(caches.has(CACHE).then(function (ok) { return ok ? null : fill().catch(function () {}); }));
  e.respondWith(
    caches.open(CACHE).then(function (c) {
      return c.match(r, { ignoreSearch: true }).then(function (hit) {
        var net = fetch(r).then(function (res) {
          if (res && res.ok) c.put(r, res.clone());
          return res;
        }).catch(function () {
          return hit || (r.mode === "navigate" ? c.match("index.html") : undefined);
        });
        return hit || net;
      });
    })
  );
});
