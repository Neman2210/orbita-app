const cacheName = `orbita-${'__VERSION__'}`;
const files = ['__FILES__'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll(files.map((url) => new Request(url, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names.filter((name) => name.startsWith('orbita-') && name !== cacheName).map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  // Любой адрес раздела открывает один и тот же index.html.
  const key = request.mode === 'navigate' ? '/index.html' : request;
  event.respondWith(
    caches
      .open(cacheName)
      // Запрос модуля несёт заголовок Origin, а сервер может ответить `Vary: Origin`: файл один и тот же.
      .then((cache) => cache.match(key, { ignoreVary: true }))
      .then((cached) => cached ?? fetch(request)),
  );
});
