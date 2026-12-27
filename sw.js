// Roda no celular, mesmo com o app fechado: mostra as notificações e deixa a abertura rápida.
// Ao publicar uma versão nova, mude o número aqui, no index.html e no app.js.
const GUARDADO = 'indica-ai-1.3';
const ARQUIVOS = ['/', '/estilo.css?v=1.3', '/app.js?v=1.3', '/fonte.woff2', '/manifest.json', '/icone-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(GUARDADO).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => n !== GUARDADO).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate' && url.pathname === '/') return e.respondWith(pagina(e.request));
  // Arquivos com versão no endereço nunca mudam: usa o que está no celular.
  if (ARQUIVOS.includes(url.pathname + url.search)) {
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
  }
});

// Sempre tenta a página nova. Com internet ruim ou sem internet, abre a que está guardada.
async function pagina(pedido) {
  const guardada = caches.match('/');
  const nova = fetch(pedido).then(async (r) => {
    if (r.ok) (await caches.open(GUARDADO)).put('/', r.clone());
    return r;
  });
  const demora = new Promise((ok) => setTimeout(ok, 2500));
  const r = await Promise.race([nova.catch(() => null), demora]);
  return r || (await guardada) || nova;
}

const FRASES = {
  curtiu: (a) => [`${a.pessoa} curtiu sua indicação`, a.titulo],
  comentou: (a) => [`${a.pessoa} comentou em ${a.titulo}`, a.texto],
  respondeu: (a) => [`${a.pessoa} respondeu você`, a.texto],
  curtiu_comentario: (a) => [`${a.pessoa} curtiu seu comentário`, a.texto],
  tambem: (a) => [`${a.pessoa} também indicou ${a.titulo}`, a.texto || 'Veja o que a pessoa achou.'],
};

self.addEventListener('push', (e) => e.waitUntil((async () => {
  let titulo = 'Indica Aí', texto = 'Você tem novidades. Toque para ver.', endereco = '/#/avisos';
  try {
    const r = await fetch('/api/novidades', { credentials: 'same-origin' });
    if (r.ok) {
      const n = await r.json();
      if (n.ultimo) {
        [titulo, texto] = FRASES[n.ultimo.tipo](n.ultimo);
        if (n.avisos > 1) texto = `${texto || ''}\nE mais ${n.avisos - 1} ${n.avisos === 2 ? 'aviso' : 'avisos'}.`.trim();
        endereco = n.avisos > 1 ? '/#/avisos' : `/#/indicacao/${n.ultimo.indicacao_id}`;
      } else if (n.denuncias) {
        [titulo, texto, endereco] = ['Nova denúncia no Indica Aí', 'Abra o painel para conferir.', '/#/painel'];
      }
    }
  } catch { /* sem internet: mostra o texto geral */ }
  await self.registration.showNotification(titulo, {
    body: texto, icon: '/icone-192.png', tag: 'avisos', renotify: true, lang: 'pt-BR', data: endereco,
  });
})()));

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const aberta = abertas.find((c) => new URL(c.url).origin === location.origin);
    if (!aberta) return self.clients.openWindow(e.notification.data);
    await aberta.focus();
    aberta.postMessage({ abrir: e.notification.data });
  })());
});
