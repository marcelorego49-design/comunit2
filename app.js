// Para trocar o nome do app, mude aqui (e no <title> do index.html e no manifest.json).
const NOME_DO_APP = 'Indica Aí';
const FRASE = 'Filmes e séries indicados por quem assiste com você.';
const VERSAO = '1.2';

// O mesmo prazo está no supabase.sql e no _worker.js.
const DIAS_NO_AR = 2;

const app = document.getElementById('app');
const janela = document.getElementById('janela');
const foto = document.getElementById('foto');
const aviso = document.getElementById('aviso');

let eu = null;
let filtro = '';
let convite = '';           // código que veio no link do convite
let primeiroAcesso = false; // site novo: a primeira conta é a do administrador
let versaoDaTela = 0;       // evita que uma resposta atrasada escreva na tela errada
let avisosNovos = 0;
let ultimaIndicacao = 0;    // a mais nova que já apareceu no feed
let inicio = null;          // tela inicial guardada, para voltar ao mesmo ponto
history.scrollRestoration = 'manual';

/* ---------- Ferramentas ---------- */

// Todo texto entra como texto puro, nunca como HTML.
function el(tag, props = {}, ...filhos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...filhos.flat().filter((f) => f != null && f !== false));
  return n;
}

const DESENHOS = {
  coracao: 'M12 20.5S3.5 15.6 3.5 9.4A4.7 4.7 0 0 1 12 6.7a4.7 4.7 0 0 1 8.5 2.7c0 6.2-8.5 11.1-8.5 11.1z',
  balao: 'M4 5h16v11H10l-5 4v-4H4z',
  lixo: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  conversa: 'M4 20l1.4-4.2A8 8 0 1 1 8.3 18.7z M8.5 12h.01M12 12h.01M15.5 12h.01',
  fechar: 'M6 6l12 12M18 6L6 18',
  dado: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01',
  casa: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  mais: 'M12 5v14M5 12h14',
  sino: 'M6 17V11a6 6 0 0 1 12 0v6l1.5 1.5h-15zM10 21h4',
  pessoa: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c.8-4 3.8-5.5 7.5-5.5s6.7 1.5 7.5 5.5',
  ajustes: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  tocar: 'M8 5.5v13l10.5-6.5z',
  robo: 'M6 9h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM12 9V5M12 5h.01M9.5 13h.01M14.5 13h.01M10 16h4M3 13v2M21 13v2',
};
function icone(nome) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const atributos = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
  for (const [k, v] of Object.entries(atributos)) svg.setAttribute(k, v);
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', DESENHOS[nome]);
  svg.append(p);
  return svg;
}

async function api(caminho, metodo = 'GET', corpo) {
  let r;
  try {
    r = await fetch('/api/' + caminho, {
      method: metodo,
      headers: corpo ? { 'Content-Type': 'application/json' } : {},
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  } catch {
    throw new Error('Sem conexão. Confira sua internet e tente de novo.');
  }
  const dados = await r.json().catch(() => ({}));
  if (r.ok) return dados;
  if (r.status === 401 && eu) {
    eu = null;
    inicio = null;
    fecharTudo();
    telaDeEntrada();
  }
  throw new Error(dados.erro || 'Algo deu errado. Tente de novo em instantes.');
}

let tempoDoAviso;
function avisar(texto) {
  aviso.textContent = texto;
  // Dentro de uma janela aberta o aviso precisa ficar na frente dela.
  (abertas.at(-1) || document.body).append(aviso);
  requestAnimationFrame(() => aviso.classList.add('visivel'));
  clearTimeout(tempoDoAviso);
  tempoDoAviso = setTimeout(() => aviso.classList.remove('visivel'), 3500);
}

function avatar(nome, id, tamanho = '', robo = false) {
  if (robo) return el('span', { class: `avatar robo ${tamanho}`, 'aria-hidden': 'true' }, icone('robo'));
  const cores = ['#b23a5a', '#2f6f8f', '#3d7a4a', '#7a4fa3', '#a85420', '#2c5fb3', '#8a5a2b', '#19756c'];
  const n = el('span', { class: `avatar ${tamanho}`, 'aria-hidden': 'true' }, [...nome][0]);
  n.style.background = cores[id % cores.length];
  return n;
}

function haQuanto(data) {
  const min = Math.floor((Date.now() - new Date(data)) / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (min < 1440) return `há ${Math.floor(min / 60)} h`;
  const dias = Math.floor(min / 1440);
  if (dias === 1) return 'ontem';
  if (dias < 7) return `há ${dias} dias`;
  return new Date(data).toLocaleDateString('pt-BR');
}

function saiEm(data) {
  const horas = Math.ceil((new Date(data).getTime() + DIAS_NO_AR * 864e5 - Date.now()) / 36e5);
  if (horas <= 1) return 'some em menos de 1 h';
  return horas <= 24 ? `some em ${horas} h` : `some em ${Math.ceil(horas / 24)} dias`;
}

/* ---------- Janelas ---------- */
// Cada janela aberta entra no histórico, então o "voltar" do celular fecha a janela
// em vez de sair do app.

const abertas = [];
let fechando = null; // promessa do fechamento em andamento, para um toque duplo não voltar duas vezes
let aoVoltar = null;
let ignorarVolta = 0;

function abrirDialogo(d) {
  if (d.open) return;
  d.showModal();
  abertas.push(d);
  history.pushState({ janela: abertas.length }, '');
}

function fecharDialogo() {
  if (!abertas.length) return Promise.resolve();
  fechando = fechando || new Promise((pronto) => {
    aoVoltar = pronto;
    history.back();
  });
  return fechando;
}

function fecharTudo() {
  for (const d of abertas.splice(0)) d.close();
}

addEventListener('popstate', () => {
  if (ignorarVolta) { ignorarVolta--; return; }
  const d = abertas.pop();
  if (d) d.close();
  if (aoVoltar) { aoVoltar(); aoVoltar = null; fechando = null; }
});

for (const d of [janela, foto]) {
  d.addEventListener('cancel', (e) => { e.preventDefault(); fecharDialogo(); });
  d.addEventListener('click', (e) => { if (e.target === d) fecharDialogo(); });
  d.addEventListener('close', () => {
    if (d.open) return; // já abriu de novo com outro conteúdo
    document.body.append(aviso);
    d.replaceChildren();
    // O navegador fechou por conta própria: tira a janela do histórico também.
    const i = abertas.indexOf(d);
    if (i >= 0) { abertas.splice(i, 1); ignorarVolta++; history.back(); }
  });
}

function botaoFechar(classe = 'icone') {
  return el('button', { class: classe, type: 'button', 'aria-label': 'Fechar', onclick: fecharDialogo }, icone('fechar'));
}

function abrirJanela(titulo, corpo, baixa = false) {
  janela.className = baixa ? 'baixa' : '';
  janela.replaceChildren(el('div', { class: 'janela' },
    el('header', {}, el('h2', { id: 'janela-titulo' }, titulo), botaoFechar()),
    el('div', { class: 'corpo' }, corpo)));
  abrirDialogo(janela);
}

// A ação pode devolver uma função, que roda depois que a janela fecha.
function confirmar(titulo, texto, botao, acao) {
  const erro = el('p', { class: 'erro', role: 'alert', hidden: true });
  const sim = el('button', { class: 'botao', type: 'button', onclick: async () => {
    sim.disabled = true;
    try {
      const depois = await acao();
      await fecharDialogo();
      if (depois) depois();
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
      sim.disabled = false;
    }
  } }, botao);
  abrirJanela(titulo, [
    el('p', {}, texto), erro,
    el('div', { class: 'botoes' },
      el('button', { class: 'botao leve', type: 'button', onclick: fecharDialogo }, 'Cancelar'), sim),
  ], true);
}

/* ---------- Capa, ficha e trailer ---------- */

function capa(item, largura) {
  const sem = () => el('span', { class: 'capa sem-capa' }, 'Sem capa');
  if (!item.capa) return sem();
  const img = el('img', {
    class: 'capa', src: `https://image.tmdb.org/t/p/w${largura}${item.capa}`,
    alt: `Capa de ${item.titulo}`, loading: 'lazy',
  });
  img.addEventListener('error', () => img.replaceWith(sem()), { once: true });
  return img;
}

function capaQueAmplia(item) {
  if (!item.capa) return capa(item, 342);
  const img = capa(item, 342);
  return el('button', { class: 'ampliar', type: 'button', 'aria-label': `Ampliar capa de ${item.titulo}`, onclick: () => {
    if (img.isConnected) ampliar(item, img);
  } }, img);
}

function ampliar(item, miniatura) {
  const grande = el('img', { src: miniatura.src, alt: `Capa de ${item.titulo}` });
  // Mostra na hora a imagem que já está na tela e troca pela maior quando ela chegar.
  const melhor = new Image();
  melhor.onload = () => { grande.src = melhor.src; };
  melhor.src = `https://image.tmdb.org/t/p/w780${item.capa}`;

  foto.replaceChildren(botaoFechar('fechar-foto'), grande);
  foto.setAttribute('aria-label', `Capa de ${item.titulo}`);
  const de = miniatura.getBoundingClientRect();
  abrirDialogo(foto);
  const para = grande.getBoundingClientRect();
  if (para.width && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    grande.animate([
      { transform: `translate(${de.left + de.width / 2 - para.left - para.width / 2}px, ${de.top + de.height / 2 - para.top - para.height / 2}px) scale(${de.width / para.width})` },
      { transform: 'none' },
    ], { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }
}

function ficha(item) {
  return el('span', { class: 'ficha' },
    item.nota && el('span', { class: 'nota' }, `★ ${Number(item.nota).toLocaleString('pt-BR', { minimumFractionDigits: 1 })}`),
    el('span', {}, (item.tipo === 'filme' ? 'Filme' : 'Série') + (item.ano ? ` de ${item.ano}` : '')),
    item.generos && el('span', {}, item.generos));
}

let pararTrailer = null; // só um trailer toca por vez

function cena(item) {
  const caixa = el('div', { class: 'cena' });
  const fundo = item.fundo ? `https://image.tmdb.org/t/p/w780${item.fundo}`
    : item.trailer ? `https://i.ytimg.com/vi/${item.trailer}/hqdefault.jpg` : null;
  if (!fundo) return null;

  function parado() {
    const img = el('img', { src: fundo, alt: '', loading: 'lazy' });
    img.addEventListener('error', () => img.remove(), { once: true });
    caixa.replaceChildren(img);
    caixa.classList.remove('tocando');
    if (item.trailer) {
      caixa.append(el('button', { class: 'ver-trailer', type: 'button', 'aria-label': `Ver trailer de ${item.titulo}`, onclick: tocar },
        el('span', { class: 'bola' }, icone('tocar')), el('span', { class: 'rotulo' }, 'Ver trailer')));
    }
  }
  function tocar() {
    if (pararTrailer) pararTrailer();
    pararTrailer = () => { parado(); pararTrailer = null; };
    caixa.classList.add('tocando');
    caixa.replaceChildren(el('iframe', {
      src: `https://www.youtube-nocookie.com/embed/${item.trailer}?autoplay=1&playsinline=1&rel=0&hl=pt-BR`,
      title: `Trailer de ${item.titulo}`, allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture',
      allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin',
    }));
    caixa.after(el('p', { class: 'pe-do-trailer' },
      el('button', { type: 'button', onclick: () => pararTrailer && pararTrailer() }, 'Fechar trailer'),
      el('a', { href: `https://www.youtube.com/watch?v=${item.trailer}`, target: '_blank', rel: 'noopener' }, 'Abrir no YouTube')));
    const pe = caixa.nextSibling;
    const parar = pararTrailer;
    pararTrailer = () => { pe.remove(); parar(); };
  }
  parado();
  return caixa;
}

function botaoWhatsApp(motivo, rotulo, classe = 'botao leve largo') {
  return el('a', { class: classe, href: `/whatsapp?m=${motivo}`, target: '_blank', rel: 'noopener' }, icone('conversa'), rotulo);
}

/* ---------- Entrar e criar conta ---------- */

function telaDeEntrada(criando = primeiroAcesso) {
  versaoDaTela++;
  document.title = NOME_DO_APP;
  const erro = el('p', { class: 'erro', role: 'alert', hidden: true });
  const nome = el('input', { id: 'nome', name: 'username', required: true, maxlength: 24, autocomplete: 'username', autocapitalize: 'words' });
  const pin = el('input', {
    id: 'pin', name: 'password', type: 'password', required: true, inputmode: 'numeric',
    pattern: '[0-9]{4,6}', maxlength: 6, title: 'De 4 a 6 números',
    autocomplete: criando ? 'new-password' : 'current-password',
  });
  const pedeConvite = criando && !primeiroAcesso;
  const codigo = el('input', { id: 'convite', required: true, maxlength: 12, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', class: 'codigo' });
  codigo.value = formatarCodigo(convite);
  const enviar = el('button', { class: 'botao largo' }, criando ? 'Criar conta' : 'Entrar');

  const form = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    enviar.disabled = true;
    erro.hidden = true;
    try {
      const r = await api(criando ? 'cadastro' : 'entrar', 'POST',
        { nome: nome.value, pin: pin.value, ...(pedeConvite && { convite: codigo.value }) });
      eu = r.usuario;
      convite = '';
      primeiroAcesso = false;
      if (location.hash.startsWith('#/convite/')) history.replaceState(null, '', '#/');
      navegar();
    } catch (f) {
      erro.textContent = f.message;
      erro.hidden = false;
      enviar.disabled = false;
    }
  } },
    criando && primeiroAcesso && el('p', { class: 'suave' }, 'Primeiro acesso: esta conta será a do administrador.'),
    pedeConvite && el('div', { class: 'campo' }, el('label', { for: 'convite' }, 'Código do convite'), codigo),
    el('div', { class: 'campo' }, el('label', { for: 'nome' }, 'Seu nome'), nome,
      criando && el('small', {}, 'É assim que os outros vão ver você.')),
    el('div', { class: 'campo' }, el('label', { for: 'pin' }, 'PIN'), pin,
      el('small', {}, primeiroAcesso ? 'Use 6 números. Essa conta manda no app inteiro.'
        : criando ? 'De 4 a 6 números. Guarde bem, é com ele que você entra.' : 'O número que você escolheu ao criar a conta.')),
    erro, enviar,
    !primeiroAcesso && (criando
      ? botaoWhatsApp('convite', 'Pedir convite no WhatsApp')
      : botaoWhatsApp('pin', 'Esqueci meu PIN')));

  app.replaceChildren(el('div', { class: 'entrada' },
    el('div', { class: 'entrada-topo' }, el('h1', {}, NOME_DO_APP), el('p', {}, FRASE)),
    el('div', { class: 'entrada-cartao' },
      el('div', { class: 'abas' },
        el('button', { type: 'button', 'aria-pressed': String(!criando), onclick: () => telaDeEntrada(false) }, 'Entrar'),
        el('button', { type: 'button', 'aria-pressed': String(criando), onclick: () => telaDeEntrada(true) }, 'Criar conta')),
      form)));
}

function formatarCodigo(c) {
  const limpo = c.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return limpo.length > 4 ? `${limpo.slice(0, 4)}-${limpo.slice(4)}` : limpo;
}

/* ---------- Telas ---------- */

function moldura(ativo, ...conteudo) {
  const item = (nome, rotulo, desenho, acao, extra) => el('button', {
    class: `item ${nome}`, type: 'button', 'aria-current': ativo === nome ? 'page' : null, onclick: acao,
  }, el('span', { class: 'desenho' }, icone(desenho), extra), el('span', {}, rotulo));

  const casca = el('div', { class: 'casca' },
    el('div', { class: 'lado' },
      el('header', { class: 'topo' },
        el('button', { class: 'logo', type: 'button', onclick: irParaInicio }, el('span', { class: 'marca' }, icone('tocar')), NOME_DO_APP),
        eu.admin
          ? el('button', { class: 'chamar', type: 'button', onclick: () => irPara('#/painel') }, icone('ajustes'), 'Painel')
          : botaoWhatsApp('ajuda', 'WhatsApp', 'chamar')),
      el('nav', { class: 'menu', 'aria-label': 'Menu' },
        item('inicio', 'Início', 'casa', irParaInicio),
        item('ideias', 'Ideias', 'dado', abrirGerador),
        item('indicar-ja', 'Indicar', 'mais', abrirBusca),
        item('avisos', 'Avisos', 'sino', () => irPara('#/avisos'), el('span', { class: 'selo', hidden: true })),
        item('meu-perfil', 'Perfil', 'pessoa', () => irPara(`#/pessoa/${eu.id}`)))),
    el('main', {}, conteudo,
      el('p', { class: 'credito' }, 'Este produto usa a API do TMDB, mas não é endossado nem certificado pelo TMDB.', el('br'), `Versão ${VERSAO}`)));
  app.replaceChildren(casca);
  pintarAvisos();
  return casca;
}

function pintarAvisos() {
  const selo = app.querySelector('.selo');
  if (!selo) return;
  selo.hidden = !avisosNovos;
  selo.textContent = avisosNovos > 9 ? '9+' : avisosNovos;
  selo.setAttribute('aria-label', `${avisosNovos} avisos novos`);
}

function irPara(endereco) {
  if (location.hash === endereco) navegar();
  else location.hash = endereco;
}
function irParaPessoa(id) { irPara(`#/pessoa/${id}`); }
function irParaInicio() {
  inicio = null; // tocar em Início sempre traz o feed atualizado
  scrollTo(0, 0);
  if (location.hash.length > 2) location.hash = '#/';
  else navegar();
}

function navegar() {
  if (!eu) {
    const c = location.hash.match(/^#\/convite\/([\w-]{4,20})$/);
    if (c) convite = c[1];
    return telaDeEntrada(Boolean(c) || primeiroAcesso);
  }
  versaoDaTela++;
  if (pararTrailer) pararTrailer();
  if (inicio && inicio.casca.isConnected) inicio.altura = scrollY;

  const pessoa = location.hash.match(/^#\/pessoa\/(\d+)$/);
  const indicacao = location.hash.match(/^#\/indicacao\/(\d+)$/);
  const ehInicio = !pessoa && !indicacao && !['#/avisos', '#/painel'].includes(location.hash);
  if (ehInicio && inicio && Date.now() - inicio.hora < 10 * 60e3) {
    document.title = NOME_DO_APP;
    app.replaceChildren(inicio.casca);
    pintarAvisos();
    return scrollTo(0, inicio.altura);
  }
  scrollTo(0, 0);
  if (pessoa) telaDePerfil(Number(pessoa[1]));
  else if (indicacao) telaDaIndicacao(Number(indicacao[1]));
  else if (location.hash === '#/avisos') telaDeAvisos();
  else if (location.hash === '#/painel' && eu.admin) telaDoPainel();
  else telaInicial();
}
addEventListener('hashchange', () => { fecharTudo(); navegar(); });

function telaInicial() {
  document.title = NOME_DO_APP;
  const lista = el('div', { class: 'lista' });
  const opcoes = [['', 'Tudo'], ['filme', 'Filmes'], ['serie', 'Séries']];
  const filtros = el('div', { class: 'filtros' }, opcoes.map(([valor, rotulo]) =>
    el('button', { type: 'button', 'aria-pressed': String(filtro === valor), onclick: (e) => {
      filtro = valor;
      for (const b of filtros.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      carregar();
    } }, rotulo)));
  const carregar = () => carregarFeed(lista, filtro ? { tipo: filtro } : {}, () => vazio(
    'Ninguém indicou nada ainda',
    'Comece você: conte qual filme ou série vale a pena assistir.',
    el('button', { class: 'botao', type: 'button', onclick: abrirBusca }, 'Fazer uma indicação')));

  const casca = moldura('inicio',
    el('button', { class: 'novas', type: 'button', hidden: true, onclick: irParaInicio }),
    el('div', { class: 'cartao indicar' },
      el('button', { class: 'convite', type: 'button', onclick: abrirBusca },
        avatar(eu.nome, eu.id), el('span', {}, 'O que você indica hoje?')),
      el('button', { class: 'botao leve largo', type: 'button', onclick: abrirGerador }, icone('dado'), 'Sem ideia? Gerar uma indicação')),
    filtros, lista);
  inicio = { casca, altura: 0, hora: Date.now() };
  carregar();
}

async function telaDaIndicacao(id) {
  const versao = versaoDaTela;
  document.title = NOME_DO_APP;
  const lista = el('div', { class: 'lista' }, esqueleto());
  moldura('', el('button', { class: 'voltar', type: 'button', onclick: irParaInicio }, 'Ver todas as indicações'), lista);
  try {
    const { item } = await api(`indicacoes/${id}`);
    if (versao === versaoDaTela) lista.replaceChildren(cartao(item, irParaInicio, true));
  } catch (e) {
    if (versao === versaoDaTela) lista.replaceChildren(vazio('Indicação fora do ar', e.message, ''));
  }
}

async function telaDeAvisos() {
  const versao = versaoDaTela;
  document.title = `Avisos | ${NOME_DO_APP}`;
  const lista = el('div', { class: 'cartao avisos' }, el('p', { class: 'suave' }, 'Carregando avisos…'));
  moldura('avisos', el('h1', { class: 'titulo-da-tela' }, 'Avisos'), lista);
  const frases = {
    curtiu: (a) => ` curtiu sua indicação de ${a.titulo}`,
    comentou: (a) => ` comentou na sua indicação de ${a.titulo}`,
    respondeu: (a) => ` respondeu você em ${a.titulo}`,
    curtiu_comentario: (a) => ` curtiu seu comentário em ${a.titulo}`,
  };
  try {
    const { itens } = await api('avisos', 'POST');
    if (versao !== versaoDaTela) return;
    avisosNovos = 0;
    pintarAvisos();
    if (!itens.length) {
      return lista.replaceWith(vazio('Nenhum aviso por enquanto', 'Quando alguém curtir, comentar ou responder você, aparece aqui.', ''));
    }
    lista.replaceChildren(...itens.map((a) => el('button', { class: `aviso-linha ${a.novo ? 'novo' : ''}`, type: 'button', onclick: () => irPara(`#/indicacao/${a.indicacao_id}`) },
      avatar(a.pessoa, a.pessoa_id),
      el('span', {},
        el('span', {}, el('strong', {}, a.pessoa), frases[a.tipo](a)),
        a.texto && el('span', { class: 'trecho' }, a.texto),
        el('small', {}, haQuanto(a.criado_em))))));
  } catch (e) {
    if (versao === versaoDaTela) lista.replaceChildren(el('p', { class: 'erro' }, e.message));
  }
}

async function telaDePerfil(id) {
  const versao = versaoDaTela;
  const cabeca = el('div', { class: 'cartao perfil' }, el('p', { class: 'suave' }, 'Carregando…'));
  const lista = el('div', { class: 'lista' });
  moldura(id === eu.id ? 'meu-perfil' : '', cabeca, lista);
  let u;
  try {
    u = (await api(`usuarios/${id}`)).usuario;
  } catch (e) {
    if (versao === versaoDaTela) cabeca.replaceChildren(el('p', {}, e.message));
    return;
  }
  if (versao !== versaoDaTela) return;
  const souEu = u.id === eu.id;
  document.title = `${u.nome} | ${NOME_DO_APP}`;
  const botoes = souEu ? [
    el('button', { class: 'botao leve', type: 'button', onclick: trocarMeuPin }, 'Trocar meu PIN'),
    el('button', { class: 'botao leve', type: 'button', onclick: sair }, 'Sair da conta'),
  ] : eu.admin && !u.robo ? [
    el('button', { class: 'botao leve', type: 'button', onclick: () => novoPin(u) }, 'Trocar PIN'),
    el('button', { class: 'botao leve', type: 'button', onclick: () => removerPessoa(u, irParaInicio) }, 'Remover conta'),
  ] : [];
  cabeca.replaceChildren(
    avatar(u.nome, u.id, 'grande', u.robo),
    el('div', {}, el('h1', {}, u.nome),
      el('p', { class: 'suave' }, u.robo ? 'Indica 2 filmes e 2 séries por dia, um famoso e um pouco conhecido de cada.'
        : `Aqui desde ${new Date(u.criado_em).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`)),
    ...(botoes.length ? [el('div', { class: 'botoes' }, botoes)] : []));
  carregarFeed(lista, { usuario: id }, () => vazio(
    souEu ? 'Você não tem indicação no ar' : 'Nenhuma indicação no ar',
    souEu ? 'Suas indicações aparecem aqui e ficam 2 dias.' : `Quando ${u.nome} indicar algo, aparece aqui.`,
    souEu && el('button', { class: 'botao', type: 'button', onclick: abrirBusca }, 'Fazer uma indicação')));
}

async function sair() {
  try {
    await api('sair', 'POST');
    eu = null;
    inicio = null;
    avisosNovos = 0;
    history.replaceState(null, '', '#/');
    telaDeEntrada();
  } catch (e) { avisar(e.message); }
}

function campoDePin(id, rotulo, completar) {
  const campo = el('input', { id, type: 'password', inputmode: 'numeric', pattern: '[0-9]{4,6}', maxlength: 6, required: true, autocomplete: completar, title: 'De 4 a 6 números' });
  return [campo, el('div', { class: 'campo' }, el('label', { for: id }, rotulo), campo)];
}

function trocarMeuPin() {
  const erro = el('p', { class: 'erro', role: 'alert', hidden: true });
  const [atual, linhaAtual] = campoDePin('pin-atual', 'PIN atual', 'current-password');
  const [novo, linhaNovo] = campoDePin('pin-novo', 'PIN novo', 'new-password');
  const salvar = el('button', { class: 'botao largo' }, 'Trocar PIN');
  abrirJanela('Trocar meu PIN', el('form', { class: 'formulario', onsubmit: async (e) => {
    e.preventDefault();
    salvar.disabled = true;
    try {
      await api('meu-pin', 'POST', { atual: atual.value, novo: novo.value });
      await fecharDialogo();
      avisar('PIN trocado.');
    } catch (f) { erro.textContent = f.message; erro.hidden = false; salvar.disabled = false; }
  } }, linhaAtual, linhaNovo, erro, salvar), true);
}

/* ---------- Painel do administrador ---------- */

let abaDoPainel = 'convites';

function telaDoPainel() {
  document.title = `Painel | ${NOME_DO_APP}`;
  const numeros = el('div', { class: 'numeros' });
  const area = el('div', { class: 'lista' });
  const telas = {
    convites: painelDeConvites,
    pessoas: painelDePessoas,
    comentarios: painelDeComentarios,
    robo: painelDoRobo,
    indicacoes: () => {
      const lista = el('div', { class: 'lista' });
      area.replaceChildren(lista);
      carregarFeed(lista, {}, () => vazio('Nenhuma indicação no ar', 'O que os clientes indicarem aparece aqui.', ''), null, atualizarNumeros);
    },
  };
  const mostrar = () => telas[abaDoPainel](area, atualizarNumeros);
  const abas = el('div', { class: 'filtros' }, [['convites', 'Convites'], ['pessoas', 'Pessoas'], ['indicacoes', 'Indicações'], ['comentarios', 'Comentários'], ['robo', 'Robô']].map(([valor, nome]) =>
    el('button', { type: 'button', 'aria-pressed': String(abaDoPainel === valor), onclick: (e) => {
      abaDoPainel = valor;
      for (const b of abas.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      versaoDaTela++;
      mostrar();
    } }, nome)));

  async function atualizarNumeros() {
    try {
      const r = await api('painel');
      numeros.replaceChildren(...[
        [r.pessoas, 'pessoas'], [r.indicacoes, 'indicações no ar'], [r.comentarios, 'comentários'], [r.vagas, 'convites livres'],
      ].map(([n, nome]) => el('div', {}, el('strong', {}, Number(n).toLocaleString('pt-BR')), el('span', {}, nome))));
    } catch (e) { numeros.replaceChildren(el('p', { class: 'erro' }, e.message)); }
  }

  moldura('painel', el('h1', { class: 'titulo-da-tela' }, 'Painel do administrador'), numeros, abas, area);
  atualizarNumeros();
  mostrar();
}

async function painelDoRobo(area, atualizarNumeros) {
  const versao = versaoDaTela;
  const cartaoDoRobo = el('div', { class: 'cartao formulario' }, el('p', { class: 'suave' }, 'Carregando…'));
  area.replaceChildren(cartaoDoRobo);

  function mostrar(r) {
    const dia = r.ultimo_dia && r.ultimo_dia.split('-').reverse().join('/');
    const mandar = async (e, corpo, mensagem) => {
      const botoes = cartaoDoRobo.querySelectorAll('button');
      botoes.forEach((b) => { b.disabled = true; });
      try {
        const novo = await api('robo', 'POST', corpo);
        mostrar(novo);
        avisar(mensagem(novo));
        atualizarNumeros();
        inicio = null;
      } catch (f) {
        avisar(f.message);
        botoes.forEach((b) => { b.disabled = false; });
      }
    };
    cartaoDoRobo.replaceChildren(
      el('div', { class: 'quem' }, avatar('Robô', 0, '', true),
        el('div', {}, el('strong', {}, r.ligado ? 'O robô está ligado' : 'O robô está desligado'),
          el('small', {}, dia ? `Última publicação: ${dia}` : 'Ainda não publicou'))),
      el('p', {}, 'Todo dia, na primeira visita depois das 6 h, ele indica 1 filme famoso, 1 filme pouco conhecido, 1 série famosa e 1 série pouco conhecida. Todos com nota 7 ou mais, sem repetir por 6 meses.'),
      el('div', { class: 'botoes' },
        el('button', { class: 'botao leve', type: 'button', onclick: (e) => mandar(e, { ligado: !r.ligado }, (n) => (n.ligado ? 'Robô ligado.' : 'Robô desligado.')) }, r.ligado ? 'Desligar' : 'Ligar'),
        el('button', { class: 'botao', type: 'button', onclick: (e) => mandar(e, { publicar: true }, (n) => `O robô publicou ${n.publicadas} indicações.`) }, 'Publicar agora')));
  }

  try {
    const r = await api('robo');
    if (versao === versaoDaTela) mostrar(r);
  } catch (e) {
    if (versao === versaoDaTela) cartaoDoRobo.replaceChildren(el('p', { class: 'erro' }, e.message));
  }
}

async function painelDePessoas(area, atualizarNumeros) {
  const versao = versaoDaTela;
  const lista = el('div', { class: 'cartao pessoas' });
  let espera, pedido = 0;
  const campo = el('input', { type: 'search', 'aria-label': 'Buscar pessoa', placeholder: 'Buscar pelo nome', autocomplete: 'off', oninput: () => {
    clearTimeout(espera);
    espera = setTimeout(carregar, 300);
  } });
  area.replaceChildren(el('div', { class: 'cartao' }, campo), lista);

  async function carregar() {
    const este = ++pedido;
    if (!lista.children.length) lista.replaceChildren(el('p', { class: 'suave' }, 'Carregando pessoas…'));
    try {
      const { itens } = await api(`usuarios?q=${encodeURIComponent(campo.value.trim())}`);
      if (este !== pedido || versao !== versaoDaTela) return;
      lista.replaceChildren(...(itens.length ? itens.map(linha) : [el('p', { class: 'suave' }, 'Ninguém encontrado com esse nome.')]));
      if (itens.length === 200) lista.append(el('p', { class: 'suave' }, 'Mostrando as 200 mais recentes. Use a busca para achar as outras.'));
    } catch (e) {
      if (este === pedido) lista.replaceChildren(el('p', { class: 'erro' }, e.message));
    }
  }

  function linha(u) {
    const detalhe = [u.admin && 'administrador', `entrou em ${new Date(u.criado_em).toLocaleDateString('pt-BR')}`,
      u.convite?.nota && `convite: ${u.convite.nota}`].filter(Boolean).join(', ');
    return el('div', { class: 'pessoa' },
      el('div', { class: 'quem' }, avatar(u.nome, u.id),
        el('div', {}, el('button', { class: 'nome', type: 'button', onclick: () => irParaPessoa(u.id) }, u.nome), el('small', {}, detalhe))),
      !u.admin && el('div', { class: 'botoes' },
        el('button', { class: 'botao leve', type: 'button', onclick: () => novoPin(u) }, 'Trocar PIN'),
        el('button', { class: 'botao leve', type: 'button', onclick: () => removerPessoa(u, () => { carregar(); atualizarNumeros(); }) }, 'Remover')));
  }
  carregar();
}

async function painelDeComentarios(area, atualizarNumeros, antes) {
  const versao = versaoDaTela;
  if (!antes) area.replaceChildren(el('p', { class: 'cartao suave' }, 'Carregando comentários…'));
  try {
    const { itens, tem_mais } = await api(`comentarios${antes ? `?antes=${antes}` : ''}`);
    if (versao !== versaoDaTela) return;
    if (!antes) area.replaceChildren();
    if (!antes && !itens.length) return area.append(vazio('Nenhum comentário no ar', 'O que os clientes comentarem aparece aqui.', ''));
    area.append(...itens.map((c) => {
      const n = el('div', { class: 'cartao' },
        el('div', { class: 'quem' }, avatar(c.usuario.nome, c.usuario.id),
          el('div', {}, el('button', { class: 'nome', type: 'button', onclick: () => irParaPessoa(c.usuario.id) }, c.usuario.nome),
            el('small', {}, `em ${c.indicacao.titulo}, ${haQuanto(c.criado_em)}`)),
          el('button', { class: 'icone', type: 'button', 'aria-label': `Apagar comentário de ${c.usuario.nome}`, onclick: () =>
            confirmar('Apagar comentário?', `"${c.texto}"`, 'Apagar', async () => {
              await api(`comentarios/${c.id}`, 'DELETE');
              n.remove();
              inicio = null;
              return () => { atualizarNumeros(); avisar('Comentário apagado.'); };
            }) }, icone('lixo'))),
        el('p', { class: 'fala' }, c.texto));
      return n;
    }));
    if (tem_mais) {
      const mais = el('button', { class: 'botao leve largo', type: 'button', onclick: async () => {
        mais.disabled = true;
        await painelDeComentarios(area, atualizarNumeros, itens.at(-1).id);
        mais.remove();
      } }, 'Ver mais comentários');
      area.append(mais);
    }
  } catch (e) {
    if (versao !== versaoDaTela) return;
    if (antes) avisar(e.message); else area.replaceChildren(el('p', { class: 'cartao erro' }, e.message));
  }
}

function removerPessoa(u, depois) {
  confirmar(`Remover ${u.nome}?`, 'A conta, as indicações e os comentários são apagados. Para voltar, a pessoa precisa de outro convite.', 'Remover', async () => {
    await api(`usuarios/${u.id}`, 'DELETE');
    return () => { inicio = null; depois(); avisar('Conta removida.'); };
  });
}

async function painelDeConvites(area, atualizarNumeros) {
  const versao = versaoDaTela;
  const erro = el('p', { class: 'erro', role: 'alert', hidden: true });
  const nota = el('input', { id: 'nota-convite', maxlength: 60, autocomplete: 'off', placeholder: 'Ex.: nome do cliente' });
  const usos = el('select', { id: 'usos' }, [[1, '1 pessoa'], [10, 'Até 10 pessoas'], [50, 'Até 50 pessoas'], [200, 'Até 200 pessoas']]
    .map(([v, nome]) => el('option', { value: v }, nome)));
  const gerar = el('button', { class: 'botao largo' }, 'Gerar convite');
  const lista = el('div', { style: 'display:grid;gap:inherit' }, el('p', { class: 'cartao suave' }, 'Carregando convites…'));

  area.replaceChildren(
    el('form', { class: 'cartao formulario', onsubmit: async (e) => {
      e.preventDefault();
      gerar.disabled = true;
      erro.hidden = true;
      try {
        const { item } = await api('convites', 'POST', { nota: nota.value, max_usos: Number(usos.value) });
        lista.querySelector('.vazio')?.remove();
        lista.prepend(cartaoDeConvite(item, atualizarNumeros));
        nota.value = '';
        atualizarNumeros();
      } catch (f) { erro.textContent = f.message; erro.hidden = false; }
      gerar.disabled = false;
    } },
      el('div', { class: 'campo' }, el('label', { for: 'nota-convite' }, 'Para quem é? (só você vê)'), nota),
      el('div', { class: 'campo' }, el('label', { for: 'usos' }, 'Quantas pessoas podem usar'), usos),
      erro, gerar),
    lista);

  try {
    const { itens } = await api('convites');
    if (versao !== versaoDaTela) return;
    lista.replaceChildren(...(itens.length ? itens.map((c) => cartaoDeConvite(c, atualizarNumeros))
      : [vazio('Nenhum convite ainda', 'Gere um código e mande para o cliente. Só entra quem tem convite.', '')]));
  } catch (e) {
    if (versao === versaoDaTela) lista.replaceChildren(el('p', { class: 'cartao erro' }, e.message));
  }
}

function cartaoDeConvite(c, atualizarNumeros) {
  const link = `${location.origin}/#/convite/${c.codigo}`;
  const texto = `Olá! Este é o seu convite para o ${NOME_DO_APP}, onde a gente indica filmes e séries.\n\n` +
    `Crie sua conta aqui: ${link}\n\nCódigo: ${formatarCodigo(c.codigo)}`;
  const esgotado = c.usos >= c.max_usos;
  const n = el('div', { class: 'cartao convidar' },
    el('div', { class: 'quem' },
      el('div', {},
        el('strong', { class: 'codigo' }, formatarCodigo(c.codigo)),
        el('small', { style: 'display:block' }, [c.nota,
          c.max_usos === 1 ? (esgotado ? 'já usado' : 'ainda não usado') : `${c.usos} de ${c.max_usos} usados`].filter(Boolean).join(', '))),
      el('button', { class: 'icone', type: 'button', 'aria-label': `Apagar convite ${c.codigo}`, onclick: () =>
        confirmar('Apagar convite?', 'O código para de funcionar. Quem já entrou com ele continua no app.', 'Apagar', async () => {
          await api(`convites/${c.id}`, 'DELETE');
          n.remove();
          atualizarNumeros();
        }) }, icone('lixo'))),
    c.usuarios.length > 0 && el('p', { class: 'suave' }, 'Entrou: ',
      c.usuarios.flatMap((u, i) => [i ? ', ' : '', el('button', { class: 'ligacao', type: 'button', onclick: () => irParaPessoa(u.id) }, u.nome)])),
    !esgotado && el('div', { class: 'botoes' },
      el('button', { class: 'botao leve', type: 'button', onclick: async () => {
        try { await navigator.clipboard.writeText(texto); avisar('Convite copiado.'); }
        catch { avisar(`Não deu para copiar. O código é ${formatarCodigo(c.codigo)}.`); }
      } }, 'Copiar'),
      el('a', { class: 'botao', target: '_blank', rel: 'noopener', href: `https://wa.me/?text=${encodeURIComponent(texto)}` }, 'Enviar no WhatsApp')));
  return n;
}

function novoPin(u) {
  const erro = el('p', { class: 'erro', role: 'alert', hidden: true });
  const campo = el('input', { id: 'novo-pin', inputmode: 'numeric', pattern: '[0-9]{4,6}', maxlength: 6, required: true, autocomplete: 'off', title: 'De 4 a 6 números' });
  abrirJanela(`Novo PIN para ${u.nome}`, el('form', { style: 'display:grid;gap:14px', onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api(`usuarios/${u.id}/pin`, 'POST', { pin: campo.value });
      await fecharDialogo();
      avisar('PIN trocado. Avise a pessoa.');
    } catch (f) { erro.textContent = f.message; erro.hidden = false; }
  } },
    el('div', { class: 'campo' }, el('label', { for: 'novo-pin' }, 'PIN novo'), campo,
      el('small', {}, 'A conta sai de todos os aparelhos e entra de novo com este PIN.')),
    erro, el('button', { class: 'botao largo' }, 'Trocar PIN')), true);
}

function vazio(titulo, texto, botao) {
  return el('div', { class: 'cartao vazio' }, el('h2', {}, titulo), el('p', {}, texto), botao);
}

function esqueleto() {
  return el('div', { class: 'cartao esqueleto', role: 'status', 'aria-label': 'Carregando' },
    el('div', { class: 'e-linha' }), el('div', { class: 'e-cena' }), el('div', { class: 'e-linha' }), el('div', { class: 'e-linha curta' }));
}

/* ---------- Feed ---------- */

async function carregarFeed(lista, filtros, quandoVazio, antes, aoApagar) {
  // Cada recomeço da lista ganha um número; resposta de um recomeço antigo é descartada.
  if (!antes) {
    lista.vez = (lista.vez || 0) + 1;
    lista.replaceChildren(esqueleto(), esqueleto());
  }
  const vez = lista.vez;
  try {
    const consulta = new URLSearchParams(antes ? { ...filtros, antes } : filtros);
    const { itens, tem_mais, avisos } = await api(`feed?${consulta}`);
    if (vez !== lista.vez) return;
    if (!antes) {
      lista.replaceChildren();
      avisosNovos = avisos;
      pintarAvisos();
      if (itens.length) ultimaIndicacao = Math.max(ultimaIndicacao, itens[0].id);
      if (!itens.length) return lista.append(quandoVazio());
    }
    lista.append(...itens.map((i) => cartao(i, aoApagar)));
    if (tem_mais) {
      const mais = el('button', { class: 'botao leve largo', type: 'button', onclick: async () => {
        mais.disabled = true;
        olheiro.disconnect();
        await carregarFeed(lista, filtros, quandoVazio, itens.at(-1).id, aoApagar);
        mais.remove();
      } }, 'Ver mais indicações');
      // Carrega sozinho quando a pessoa chega perto do fim.
      const olheiro = new IntersectionObserver(([e]) => { if (e.isIntersecting) mais.click(); }, { rootMargin: '600px' });
      olheiro.observe(mais);
      lista.append(mais);
    }
  } catch (e) {
    if (vez !== lista.vez) return;
    const falha = el('div', { class: 'cartao vazio' }, el('p', { role: 'alert' }, e.message),
      el('button', { class: 'botao', type: 'button', onclick: () => { falha.remove(); carregarFeed(lista, filtros, quandoVazio, antes, aoApagar); } }, 'Tentar de novo'));
    if (antes) lista.append(falha); else lista.replaceChildren(falha);
  }
}

// O coração reage na hora e volta atrás se o servidor recusar.
function botaoCurtir(item, caminho, rotulo) {
  const total = el('b', {});
  const botao = el('button', { class: 'curtir', type: 'button', onclick: async () => {
    botao.disabled = true;
    const antes = [item.curti, item.total_curtidas];
    item.curti = !item.curti;
    item.total_curtidas += item.curti ? 1 : -1;
    pintar();
    try {
      const r = await api(caminho, 'POST', { curtir: item.curti });
      item.total_curtidas = r.total;
    } catch (e) {
      [item.curti, item.total_curtidas] = antes;
      avisar(e.message);
    }
    pintar();
    botao.disabled = false;
  } }, icone('coracao'), el('span', {}, rotulo), total);
  function pintar() {
    botao.classList.toggle('curtiu', item.curti);
    botao.setAttribute('aria-pressed', String(item.curti));
    total.textContent = item.total_curtidas || '';
  }
  pintar();
  return botao;
}

function cartao(item, aoApagar, aberta = false) {
  const podeApagar = item.usuario_id === eu.id || eu.admin;
  const raiz = el('article', { class: 'cartao indicacao' });

  const sinopse = el('p', { class: 'sinopse curta' }, item.sinopse || 'Sinopse não disponível em português.');
  const verMais = el('button', { class: 'ver-mais', type: 'button', hidden: true, onclick: () => {
    const curta = sinopse.classList.toggle('curta');
    verMais.textContent = curta ? 'Ver mais' : 'Ver menos';
  } }, 'Ver mais');
  requestAnimationFrame(() => { verMais.hidden = sinopse.scrollHeight <= sinopse.clientHeight + 2; });

  const totalComentarios = el('b', {});
  const contar = () => { totalComentarios.textContent = item.total_comentarios || ''; };
  const area = el('div', { class: 'comentarios', hidden: true });
  const comentar = el('button', { type: 'button', 'aria-expanded': 'false', onclick: () => {
    area.hidden = !area.hidden;
    comentar.setAttribute('aria-expanded', String(!area.hidden));
    if (!area.hidden) abrirComentarios(area, item, contar);
  } }, icone('balao'), el('span', {}, 'Comentar'), totalComentarios);
  contar();

  const restante = 1 - (Date.now() - new Date(item.criado_em)) / (DIAS_NO_AR * 864e5);
  const imagem = cena(item);
  raiz.append(...[
    el('div', { class: 'quem' },
      avatar(item.usuario_nome, item.usuario_id, '', item.robo),
      el('div', {},
        el('button', { class: 'nome', type: 'button', onclick: () => irParaPessoa(item.usuario_id) }, item.usuario_nome),
        el('small', {}, `indicou ${item.tipo === 'filme' ? 'um filme' : 'uma série'} ${haQuanto(item.criado_em)}`)),
      podeApagar && el('button', { class: 'icone', type: 'button', 'aria-label': `Apagar indicação de ${item.titulo}`, onclick: () =>
        confirmar('Apagar indicação?', `"${item.titulo}" sai do feed, junto com as curtidas e os comentários.`, 'Apagar', async () => {
          await api(`indicacoes/${item.id}`, 'DELETE');
          raiz.remove();
          if (location.hash.length > 2) inicio = null;
          return () => { if (aoApagar) aoApagar(); avisar('Indicação apagada.'); };
        }) }, icone('lixo'))),
    item.texto && el('p', { class: 'fala' }, item.texto),
    imagem,
    el('div', { class: `titulo ${imagem ? 'sobre' : ''}` }, capaQueAmplia(item),
      el('div', {}, el('h2', {}, item.titulo), ficha(item))),
    el('div', {}, sinopse, verMais),
    el('div', { class: 'acoes' }, botaoCurtir(item, `indicacoes/${item.id}/curtir`, 'Curtir'), comentar),
    el('div', { class: 'tempo' }, el('span', { class: 'barra' }, el('span', { style: `width:${Math.max(2, Math.min(100, restante * 100))}%` })), saiEm(item.criado_em)),
    area,
  ].filter(Boolean));
  if (aberta) comentar.click();
  return raiz;
}

async function abrirComentarios(area, item, contar) {
  const lista = el('div', { class: 'conversa' }, el('p', { class: 'suave' }, 'Carregando comentários…'));
  const campo = el('input', { 'aria-label': 'Seu comentário', placeholder: 'Escreva um comentário', maxlength: 500, required: true, autocomplete: 'off', enterkeyhint: 'send' });
  const enviar = el('button', { class: 'botao' }, 'Enviar');
  const respondendo = el('p', { class: 'respondendo', hidden: true });
  let alvo = null; // comentário que está sendo respondido

  function responder(c) {
    alvo = c;
    respondendo.hidden = !c;
    if (!c) return;
    respondendo.replaceChildren(el('span', {}, 'Respondendo ', el('strong', {}, c.usuario_nome)),
      el('button', { type: 'button', onclick: () => responder(null) }, 'Cancelar'));
    campo.focus();
  }

  area.replaceChildren(lista, el('form', { class: 'comentar', onsubmit: async (e) => {
    e.preventDefault();
    if (!campo.value.trim()) return;
    enviar.disabled = true;
    try {
      // Resposta a uma resposta fica na mesma conversa, com o nome da pessoa na frente.
      const mencao = alvo && alvo.resposta_a ? `@${alvo.usuario_nome} ` : '';
      const r = await api(`indicacoes/${item.id}/comentarios`, 'POST',
        { texto: (mencao + campo.value).slice(0, 500), ...(alvo && { resposta_a: alvo.id }) });
      colocar(r.item);
      campo.value = '';
      responder(null);
      item.total_comentarios++;
      contar();
    } catch (f) { avisar(f.message); }
    enviar.disabled = false;
  } }, respondendo, campo, enviar));

  const respostas = new Map(); // comentário principal -> lugar das respostas dele

  function colocar(c) {
    if (c.resposta_a) {
      // Se o comentário principal já saiu do ar, a resposta sai junto.
      if (respostas.has(c.resposta_a)) respostas.get(c.resposta_a).append(linha(c));
      return;
    }
    const lugar = el('div', { class: 'respostas' });
    respostas.set(c.id, lugar);
    lista.append(el('div', { class: 'fio' }, linha(c), lugar));
  }

  function linha(c) {
    const n = el('div', { class: 'comentario' }, avatar(c.usuario_nome, c.usuario_id, 'pequeno'),
      el('div', {},
        el('div', { class: 'balao' },
          el('button', { class: 'nome', type: 'button', onclick: () => irParaPessoa(c.usuario_id) }, c.usuario_nome),
          el('p', {}, c.texto)),
        el('div', { class: 'rodape' }, el('span', {}, haQuanto(c.criado_em)),
          botaoCurtir(c, `comentarios/${c.id}/curtir`, 'Curtir'),
          el('button', { type: 'button', onclick: () => responder(c) }, 'Responder'),
          (c.usuario_id === eu.id || eu.admin) && el('button', { type: 'button', onclick: () =>
            confirmar('Apagar comentário?', `"${c.texto}"${c.resposta_a ? '' : ' As respostas dele também são apagadas.'}`, 'Apagar', async () => {
              await api(`comentarios/${c.id}`, 'DELETE');
              const fio = c.resposta_a ? n : n.closest('.fio');
              item.total_comentarios -= fio.querySelectorAll('.comentario').length || 1;
              fio.remove();
              contar();
              if (alvo && !campo.isConnected) responder(null);
            }) }, 'Apagar'))));
    return n;
  }

  try {
    const { itens } = await api(`indicacoes/${item.id}/comentarios`);
    lista.replaceChildren();
    itens.forEach(colocar);
    item.total_comentarios = lista.querySelectorAll('.comentario').length;
    contar();
  } catch (e) {
    lista.replaceChildren(el('p', { class: 'erro' }, e.message));
  }
}

/* ---------- Indicar ---------- */

function abrirBusca() {
  const situacao = el('p', { class: 'suave', role: 'status' });
  const lista = el('div', { class: 'resultados' });
  let espera, pedido = 0;

  async function buscar(termo) {
    const este = ++pedido;
    situacao.textContent = termo ? 'Buscando…' : 'Carregando…';
    try {
      const { itens } = await api(`buscar?q=${encodeURIComponent(termo)}`);
      if (este !== pedido) return;
      situacao.textContent = !termo ? 'Em alta esta semana'
        : itens.length ? 'Toque no título que você quer indicar' : `Nada encontrado para "${termo}". Tente outro nome.`;
      lista.replaceChildren(...itens.map((i) =>
        el('button', { class: 'resultado', type: 'button', onclick: () => escrever(i) }, capa(i, 154),
          el('span', {}, el('strong', {}, i.titulo), ficha(i)))));
    } catch (e) {
      if (este !== pedido) return;
      lista.replaceChildren();
      situacao.textContent = e.message;
    }
  }

  const campo = el('input', { type: 'search', 'aria-label': 'Nome do filme ou da série', placeholder: 'Nome do filme ou da série', autocomplete: 'off', oninput: () => {
    clearTimeout(espera);
    const termo = campo.value.trim();
    if (termo.length !== 1) espera = setTimeout(() => buscar(termo), 450); // uma letra só não vale uma busca
  } });
  abrirJanela('O que você indica?', [el('div', { class: 'busca' }, campo),
    el('button', { class: 'botao leve', type: 'button', onclick: abrirGerador }, icone('dado'), 'Estou sem ideia'), situacao, lista]);
  campo.focus();
  buscar('');
}

// Gêneros do gerador: [código, nome, e o tipo quando só existe em um]. Veja também o _worker.js.
const GENEROS = [
  ['acao', 'Ação'], ['animacao', 'Animação'], ['comedia', 'Comédia'], ['crime', 'Crime'],
  ['documentario', 'Documentário'], ['drama', 'Drama'], ['familia', 'Família'], ['faroeste', 'Faroeste'],
  ['fantasia', 'Fantasia'], ['ficcao', 'Ficção científica'], ['guerra', 'Guerra'], ['misterio', 'Mistério'],
  ['novela', 'Novela', 'serie'], ['reality', 'Reality show', 'serie'], ['romance', 'Romance', 'filme'],
  ['suspense', 'Suspense', 'filme'], ['terror', 'Terror', 'filme'],
];
const EPOCAS = [
  ['', 'Qualquer época'], ['lancamentos', 'Último ano'], ['2020', 'De 2020 para cá'], ['2010', 'Anos 2010'],
  ['2000', 'Anos 2000'], ['1990', 'Anos 90'], ['classicos', 'Antes de 1990'],
];
const PAISES = [
  ['', 'Qualquer país'], ['BR', 'Brasil'], ['KR', 'Coreia do Sul'], ['ES', 'Espanha'],
  ['US', 'Estados Unidos'], ['JP', 'Japão'], ['TR', 'Turquia'],
];
// Fica guardado enquanto o app está aberto, para a pessoa voltar de onde parou.
const gerador = { filtros: { tipo: 'filme', genero: '', epoca: '', pais: '', nota: '' }, fila: [], vistos: new Set(), atual: null };

function abrirGerador() {
  const f = gerador.filtros;
  const resultado = el('div', { class: 'sugestao', 'aria-live': 'polite' });
  const botao = el('button', { class: 'botao largo', type: 'button', onclick: sortear });
  let pedido = 0;

  function mudou() {
    pedido++;
    gerador.fila = [];
    gerador.vistos.clear();
    gerador.atual = null;
    botao.disabled = false;
    mostrar();
  }
  const escolha = (id, rotulo, opcoes) => {
    const s = el('select', { id, onchange: () => { f[id] = s.value; mudou(); } },
      opcoes.map(([v, nome]) => el('option', { value: v }, nome)));
    s.value = f[id];
    return el('div', { class: 'campo' }, el('label', { for: id }, rotulo), s);
  };
  const generosDoTipo = () => [['', 'Qualquer gênero'], ...GENEROS.filter((g) => !g[2] || g[2] === f.tipo)];
  let genero = escolha('genero', 'Gênero', generosDoTipo());

  const tipos = el('div', { class: 'abas' }, [['filme', 'Filme'], ['serie', 'Série']].map(([valor, nome]) =>
    el('button', { type: 'button', 'aria-pressed': String(f.tipo === valor), onclick: (e) => {
      if (f.tipo === valor) return;
      f.tipo = valor;
      for (const b of tipos.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      const opcoes = generosDoTipo();
      if (!opcoes.some(([v]) => v === f.genero)) f.genero = '';
      const novo = escolha('genero', 'Gênero', opcoes);
      genero.replaceWith(novo);
      genero = novo;
      mudou();
    } }, nome)));
  const nota = el('input', { type: 'checkbox', id: 'nota', onchange: () => { f.nota = nota.checked ? '1' : ''; mudou(); } });
  nota.checked = f.nota === '1';

  function mostrar(mensagem) {
    const i = gerador.atual;
    botao.replaceChildren(icone('dado'), i ? 'Gerar outra' : 'Gerar indicação');
    botao.classList.toggle('leve', Boolean(i));
    resultado.replaceChildren();
    if (mensagem) resultado.append(el('p', { class: 'suave' }, mensagem));
    if (i) {
      resultado.append(
        el('div', { class: 'titulo', style: 'margin:0' }, capaQueAmplia(i),
          el('div', {}, el('h2', {}, i.titulo), ficha(i),
            el('p', { class: 'sinopse curta' }, i.sinopse || 'Sinopse não disponível em português.'))),
        el('button', { class: 'botao largo', type: 'button', onclick: () => escrever(i, abrirGerador) }, 'Indicar este título'));
    }
  }

  async function sortear() {
    const este = ++pedido;
    botao.disabled = true;
    let mensagem;
    try {
      // Pede até 3 levas antes de concluir que os títulos desses filtros acabaram.
      for (let t = 0; t < 3 && !gerador.fila.length; t++) {
        const { itens } = await api(`gerar?${new URLSearchParams(f)}`);
        if (este !== pedido) return;
        gerador.fila = itens.filter((i) => !gerador.vistos.has(i.tmdb_id));
        if (!itens.length) break;
      }
      if (gerador.fila.length) {
        gerador.atual = gerador.fila.pop();
        gerador.vistos.add(gerador.atual.tmdb_id);
      } else if (gerador.vistos.size) {
        gerador.vistos.clear();
        mensagem = 'Você já viu todas as sugestões desses filtros. Toque de novo para recomeçar ou mude os filtros.';
      } else {
        mensagem = 'Nada encontrado com esses filtros. Tente mudar um deles.';
      }
    } catch (e) {
      if (este !== pedido) return;
      mensagem = e.message;
    }
    botao.disabled = false;
    mostrar(mensagem);
    if (gerador.atual) resultado.scrollIntoView({ block: 'nearest' });
  }

  abrirJanela('Gerador de indicações', [
    tipos,
    el('div', { class: 'grade' }, genero, escolha('epoca', 'Época', EPOCAS)),
    escolha('pais', 'País', PAISES),
    el('label', { class: 'marcar' }, nota, 'Só com nota 7 ou mais'),
    botao, resultado,
  ]);
  mostrar();
}

function escrever(item, voltar = abrirBusca) {
  const erro = el('p', { class: 'erro', role: 'alert', hidden: true });
  const texto = el('textarea', { id: 'texto', maxlength: 500, placeholder: 'Ex.: o final me pegou de surpresa!' });
  const publicar = el('button', { class: 'botao', type: 'button', onclick: async () => {
    publicar.disabled = true;
    erro.hidden = true;
    try {
      await api('indicacoes', 'POST', { tipo: item.tipo, tmdb_id: item.tmdb_id, texto: texto.value });
      await fecharDialogo();
      filtro = '';
      irParaInicio();
      avisar('Indicação publicada!');
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
      publicar.disabled = false;
    }
  } }, 'Publicar');

  abrirJanela('Sua indicação', [
    el('div', { class: 'titulo', style: 'margin:0' }, capaQueAmplia(item),
      el('div', {}, el('h2', {}, item.titulo), ficha(item),
        el('p', { class: 'sinopse curta' }, item.sinopse || 'Sinopse não disponível em português.'))),
    el('div', { class: 'campo' }, el('label', { for: 'texto' }, 'Por que vale a pena?'), texto, el('small', {}, `Se preferir, pode deixar em branco. A indicação fica ${DIAS_NO_AR} dias no ar e depois some sozinha.`)),
    erro,
    el('div', { class: 'botoes' }, el('button', { class: 'botao leve', type: 'button', onclick: voltar }, 'Trocar título'), publicar),
  ]);
}

/* ---------- Novidades ---------- */
// Pergunta de vez em quando se chegou algo novo, só com o app aberto na tela.

let ultimaPergunta = 0;
async function perguntarNovidades() {
  if (!eu || document.hidden || Date.now() - ultimaPergunta < 60e3) return;
  ultimaPergunta = Date.now();
  try {
    const r = await api(`novidades?desde=${ultimaIndicacao}`);
    if (!eu) return;
    avisosNovos = r.avisos;
    if (location.hash === '#/avisos') avisosNovos = 0;
    pintarAvisos();
    const botao = inicio && inicio.casca.querySelector('.novas');
    if (botao && r.novas) {
      botao.textContent = r.novas === 1 ? 'Ver 1 indicação nova' : `Ver ${r.novas} indicações novas`;
      botao.hidden = false;
    }
  } catch { /* tenta de novo na próxima */ }
}
setTimeout(perguntarNovidades, 20e3);
setInterval(perguntarNovidades, 3 * 60e3);
document.addEventListener('visibilitychange', perguntarNovidades);

/* ---------- Início ---------- */

async function iniciar() {
  try {
    const r = await api('eu');
    eu = r.usuario;
    primeiroAcesso = Boolean(r.primeiro_acesso);
    navegar();
  } catch (e) {
    app.replaceChildren(el('main', {}, el('div', { class: 'cartao vazio' },
      el('h2', {}, 'Não deu para abrir'), el('p', { role: 'alert' }, e.message),
      el('button', { class: 'botao', type: 'button', onclick: iniciar }, 'Tentar de novo'))));
  }
}
iniciar();
