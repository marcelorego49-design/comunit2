// Para trocar o nome do app, mude aqui (e no <title> do index.html).
const NOME_DO_APP = 'Indica Aí';
const FRASE = 'Filmes e séries indicados por quem assiste com você.';

const app = document.getElementById('app');
const janela = document.getElementById('janela');
const aviso = document.getElementById('aviso');

const VERSAO = '1.1';

// O mesmo prazo está no supabase.sql e no _worker.js.
const DIAS_NO_AR = 2;

let eu = null;
let filtro = '';
let convite = '';          // código que veio no link do convite
let primeiroAcesso = false; // site novo: a primeira conta é a do administrador
let versaoDaTela = 0; // evita que uma resposta atrasada escreva na tela errada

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
};
function icone(nome) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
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
    if (janela.open) janela.close();
    telaDeEntrada();
  }
  throw new Error(dados.erro || 'Algo deu errado. Tente de novo em instantes.');
}

let tempoDoAviso;
function avisar(texto) {
  aviso.textContent = texto;
  // Dentro de uma janela aberta o aviso precisa ficar na frente dela.
  (janela.open ? janela : document.body).append(aviso);
  requestAnimationFrame(() => aviso.classList.add('visivel'));
  clearTimeout(tempoDoAviso);
  tempoDoAviso = setTimeout(() => aviso.classList.remove('visivel'), 3500);
}

function avatar(nome, id, tamanho = '') {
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

function capa(item, largura) {
  const sem = () => el('div', { class: 'capa sem-capa' }, 'Sem capa');
  if (!item.capa) return sem();
  const img = el('img', {
    class: 'capa', src: `https://image.tmdb.org/t/p/w${largura}${item.capa}`,
    alt: `Capa de ${item.titulo}`, loading: 'lazy',
  });
  img.addEventListener('error', () => img.replaceWith(sem()), { once: true });
  return img;
}

function dadosDoTitulo(item) {
  return [
    item.tipo === 'filme' ? 'Filme' : 'Série', item.ano, item.generos,
    item.nota && `Nota ${Number(item.nota).toLocaleString('pt-BR', { minimumFractionDigits: 1 })}`,
  ].filter(Boolean).join(' · ');
}

function abrirJanela(titulo, corpo, baixa = false) {
  janela.className = baixa ? 'baixa' : '';
  janela.replaceChildren(el('div', { class: 'janela' },
    el('header', {},
      el('h2', { id: 'janela-titulo' }, titulo),
      el('button', { class: 'icone', type: 'button', 'aria-label': 'Fechar', onclick: () => janela.close() }, icone('fechar'))),
    el('div', { class: 'corpo' }, corpo)));
  if (!janela.open) janela.showModal();
}
janela.addEventListener('click', (e) => { if (e.target === janela) janela.close(); });
janela.addEventListener('close', () => document.body.append(aviso));

function confirmar(titulo, texto, botao, acao) {
  const erro = el('p', { class: 'erro', role: 'alert', hidden: true });
  const sim = el('button', { class: 'botao', type: 'button', onclick: async () => {
    sim.disabled = true;
    try {
      await acao();
      janela.close();
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
      sim.disabled = false;
    }
  } }, botao);
  abrirJanela(titulo, [
    el('p', {}, texto), erro,
    el('div', { class: 'botoes' },
      el('button', { class: 'botao leve', type: 'button', onclick: () => janela.close() }, 'Cancelar'), sim),
  ], true);
}

// O número não aparece no site. Quem abre a conversa é o servidor, em /whatsapp.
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

function moldura(...conteudo) {
  app.replaceChildren(
    el('header', { class: 'topo' }, el('div', {},
      el('button', { class: 'logo', type: 'button', onclick: irParaInicio }, NOME_DO_APP),
      el('div', { class: 'topo-lado' },
        !eu.admin && botaoWhatsApp('ajuda', 'WhatsApp', 'chamar'),
        eu.admin && el('button', { class: 'chamar', type: 'button', onclick: () => { if (location.hash === '#/painel') navegar(); else location.hash = '#/painel'; } }, 'Painel'),
        el('button', { type: 'button', 'aria-label': 'Meu perfil', onclick: () => irParaPessoa(eu.id) }, avatar(eu.nome, eu.id))))),
    el('main', {}, conteudo,
      el('p', { class: 'credito' }, 'Este produto usa a API do TMDB, mas não é endossado nem certificado pelo TMDB.', el('br'), `Versão ${VERSAO}`)));
}

function irParaInicio() {
  scrollTo(0, 0);
  if (location.hash.length > 2) location.hash = '#/';
  else navegar();
}
function irParaPessoa(id) {
  if (location.hash === `#/pessoa/${id}`) navegar();
  else location.hash = `#/pessoa/${id}`;
}

function navegar() {
  if (!eu) {
    const c = location.hash.match(/^#\/convite\/([\w-]{4,20})$/);
    if (c) convite = c[1];
    return telaDeEntrada(Boolean(c) || primeiroAcesso);
  }
  versaoDaTela++;
  scrollTo(0, 0);
  const m = location.hash.match(/^#\/pessoa\/(\d+)$/);
  if (m) telaDePerfil(Number(m[1]));
  else if (location.hash === '#/painel' && eu.admin) telaDoPainel();
  else telaInicial();
}
addEventListener('hashchange', () => { if (janela.open) janela.close(); navegar(); });

function telaInicial() {
  document.title = NOME_DO_APP;
  const lista = el('div', { style: 'display:grid;gap:inherit' });
  const opcoes = [['', 'Tudo'], ['filme', 'Filmes'], ['serie', 'Séries']];
  const filtros = el('div', { class: 'filtros' }, opcoes.map(([valor, rotulo]) =>
    el('button', { type: 'button', 'aria-pressed': String(filtro === valor), onclick: (e) => {
      filtro = valor;
      for (const b of filtros.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      versaoDaTela++;
      carregar();
    } }, rotulo)));
  const carregar = () => carregarFeed(lista, filtro ? { tipo: filtro } : {}, () => vazio(
    'Ninguém indicou nada ainda',
    'Comece você: conte qual filme ou série vale a pena assistir.',
    el('button', { class: 'botao', type: 'button', onclick: abrirBusca }, 'Fazer uma indicação')));

  moldura(
    el('div', { class: 'cartao indicar' },
      el('button', { class: 'convite', type: 'button', onclick: abrirBusca },
        avatar(eu.nome, eu.id), el('span', {}, 'O que você indica hoje?')),
      el('button', { class: 'botao leve largo', type: 'button', onclick: abrirGerador }, icone('dado'), 'Sem ideia? Gerar uma indicação')),
    filtros, lista);
  carregar();
}

async function telaDePerfil(id) {
  const versao = versaoDaTela;
  const cabeca = el('div', { class: 'cartao perfil' }, el('p', { class: 'suave' }, 'Carregando…'));
  const lista = el('div', { style: 'display:grid;gap:inherit' });
  moldura(cabeca, lista);
  let u;
  try {
    u = (await api(`usuarios/${id}`)).usuario;
  } catch (e) {
    if (versao === versaoDaTela) cabeca.replaceChildren(el('p', {}, e.message));
    return;
  }
  if (versao !== versaoDaTela) return;
  const souEu = u.id === eu.id;
  document.title = `${u.nome} · ${NOME_DO_APP}`;
  cabeca.replaceChildren(
    avatar(u.nome, u.id, 'grande'),
    el('div', {}, el('h1', {}, u.nome),
      el('p', { class: 'suave' }, `Aqui desde ${new Date(u.criado_em).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`)),
    souEu && el('button', { class: 'botao leve', type: 'button', onclick: sair }, 'Sair da conta'),
    eu.admin && !souEu && el('button', { class: 'botao leve', type: 'button', onclick: () => novoPin(u) }, 'Trocar PIN'),
    eu.admin && !souEu && el('button', { class: 'botao leve', type: 'button', onclick: () =>
      removerPessoa(u, () => { history.replaceState(null, '', '#/'); navegar(); }) }, 'Remover conta'));
  for (const filho of [...cabeca.childNodes]) if (filho.nodeType === 3) filho.remove();
  carregarFeed(lista, { usuario: id }, () => vazio(
    souEu ? 'Você ainda não indicou nada' : 'Nenhuma indicação por enquanto',
    souEu ? 'Suas indicações vão aparecer aqui.' : `Quando ${u.nome} indicar algo, aparece aqui.`,
    souEu && el('button', { class: 'botao', type: 'button', onclick: abrirBusca }, 'Fazer uma indicação')));
}

async function sair() {
  try {
    await api('sair', 'POST');
    eu = null;
    history.replaceState(null, '', '#/');
    telaDeEntrada();
  } catch (e) { avisar(e.message); }
}

let abaDoPainel = 'convites';

function telaDoPainel() {
  document.title = `Painel · ${NOME_DO_APP}`;
  const numeros = el('div', { class: 'numeros' });
  const area = el('div', { style: 'display:grid;gap:inherit' });
  const telas = {
    convites: painelDeConvites,
    pessoas: painelDePessoas,
    comentarios: painelDeComentarios,
    indicacoes: () => {
      const lista = el('div', { style: 'display:grid;gap:inherit' });
      area.replaceChildren(lista);
      carregarFeed(lista, {}, () => vazio('Nenhuma indicação no ar', 'O que os clientes indicarem aparece aqui.', ''), null, atualizarNumeros);
    },
  };
  const mostrar = () => telas[abaDoPainel](area, atualizarNumeros);
  const abas = el('div', { class: 'filtros abas-painel' }, [['convites', 'Convites'], ['pessoas', 'Pessoas'], ['indicacoes', 'Indicações'], ['comentarios', 'Comentários']].map(([valor, nome]) =>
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

  moldura(
    el('div', { class: 'cartao formulario' }, el('h1', {}, 'Painel do administrador'), numeros),
    abas, area);
  atualizarNumeros();
  mostrar();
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
      u.convite?.nota && `convite: ${u.convite.nota}`].filter(Boolean).join(' · ');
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
            el('small', {}, `em ${c.indicacao.titulo} · ${haQuanto(c.criado_em)}`)),
          el('button', { class: 'icone', type: 'button', 'aria-label': `Apagar comentário de ${c.usuario.nome}`, onclick: () =>
            confirmar('Apagar comentário?', `"${c.texto}"`, 'Apagar', async () => {
              await api(`comentarios/${c.id}`, 'DELETE');
              n.remove();
              atualizarNumeros();
              avisar('Comentário apagado.');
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
    depois();
    avisar('Conta removida.');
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
          c.max_usos === 1 ? (esgotado ? 'já usado' : 'ainda não usado') : `${c.usos} de ${c.max_usos} usados`].filter(Boolean).join(' · '))),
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
      janela.close();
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

/* ---------- Feed ---------- */

async function carregarFeed(lista, filtros, quandoVazio, antes, aoApagar) {
  const versao = versaoDaTela;
  if (!antes) lista.replaceChildren(el('p', { class: 'cartao suave' }, 'Carregando indicações…'));
  try {
    const consulta = new URLSearchParams(antes ? { ...filtros, antes } : filtros);
    const { itens, tem_mais } = await api(`feed?${consulta}`);
    if (versao !== versaoDaTela) return;
    if (!antes) lista.replaceChildren();
    if (!antes && !itens.length) return lista.append(quandoVazio());
    lista.append(...itens.map((i) => cartao(i, aoApagar)));
    if (tem_mais) {
      const mais = el('button', { class: 'botao leve largo', type: 'button', onclick: async () => {
        mais.disabled = true;
        await carregarFeed(lista, filtros, quandoVazio, itens.at(-1).id, aoApagar);
        mais.remove();
      } }, 'Ver mais indicações');
      lista.append(mais);
    }
  } catch (e) {
    if (versao !== versaoDaTela) return;
    const falha = el('div', { class: 'cartao vazio' }, el('p', { role: 'alert' }, e.message),
      el('button', { class: 'botao', type: 'button', onclick: () => { falha.remove(); carregarFeed(lista, filtros, quandoVazio, antes, aoApagar); } }, 'Tentar de novo'));
    if (antes) lista.append(falha); else lista.replaceChildren(falha);
  }
}

function cartao(item, aoApagar) {
  const podeApagar = item.usuario_id === eu.id || eu.admin;
  const raiz = el('article', { class: 'cartao' });

  const sinopse = el('p', { class: 'sinopse curta' }, item.sinopse || 'Sinopse não disponível em português.');
  const verMais = el('button', { class: 'ver-mais', type: 'button', hidden: true, onclick: () => {
    const curta = sinopse.classList.toggle('curta');
    verMais.textContent = curta ? 'Ver mais' : 'Ver menos';
  } }, 'Ver mais');
  requestAnimationFrame(() => { verMais.hidden = sinopse.scrollHeight <= sinopse.clientHeight + 2; });

  const totalCurtidas = el('span', {});
  const curtir = el('button', { type: 'button', onclick: async () => {
    curtir.disabled = true;
    const antes = [item.curti, item.total_curtidas];
    item.curti = !item.curti;
    item.total_curtidas += item.curti ? 1 : -1;
    pintar();
    try {
      const r = await api(`indicacoes/${item.id}/curtir`, 'POST', { curtir: item.curti });
      item.total_curtidas = r.total;
    } catch (e) {
      [item.curti, item.total_curtidas] = antes;
      avisar(e.message);
    }
    pintar();
    curtir.disabled = false;
  } }, icone('coracao'), totalCurtidas);

  const totalComentarios = el('span', {});
  const area = el('div', { class: 'comentarios', hidden: true });
  const comentar = el('button', { type: 'button', 'aria-expanded': 'false', onclick: () => {
    area.hidden = !area.hidden;
    comentar.setAttribute('aria-expanded', String(!area.hidden));
    if (!area.hidden) abrirComentarios(area, item, pintar);
  } }, icone('balao'), totalComentarios);

  function pintar() {
    curtir.className = item.curti ? 'curtiu' : '';
    curtir.setAttribute('aria-pressed', String(item.curti));
    totalCurtidas.textContent = item.total_curtidas ? `Curtir · ${item.total_curtidas}` : 'Curtir';
    totalComentarios.textContent = item.total_comentarios ? `Comentar · ${item.total_comentarios}` : 'Comentar';
  }
  pintar();

  raiz.append(
    el('div', { class: 'quem' },
      avatar(item.usuario_nome, item.usuario_id),
      el('div', {},
        el('button', { class: 'nome', type: 'button', onclick: () => irParaPessoa(item.usuario_id) }, item.usuario_nome),
        el('small', {}, `indicou ${item.tipo === 'filme' ? 'um filme' : 'uma série'} · ${haQuanto(item.criado_em)} · ${saiEm(item.criado_em)}`)),
      podeApagar ? el('button', { class: 'icone', type: 'button', 'aria-label': `Apagar indicação de ${item.titulo}`, onclick: () =>
        confirmar('Apagar indicação?', `"${item.titulo}" sai do feed, junto com as curtidas e os comentários.`, 'Apagar', async () => {
          await api(`indicacoes/${item.id}`, 'DELETE');
          raiz.remove();
          aoApagar?.();
          avisar('Indicação apagada.');
        }) }, icone('lixo')) : ''),
    item.texto ? el('p', { class: 'fala' }, item.texto) : '',
    el('div', { class: 'titulo' }, capa(item, 342),
      el('div', {}, el('h2', {}, item.titulo), el('p', { class: 'dados' }, dadosDoTitulo(item)), sinopse, verMais)),
    el('div', { class: 'acoes' }, curtir, comentar), area);
  return raiz;
}

async function abrirComentarios(area, item, pintar) {
  const lista = el('div', { style: 'display:grid;gap:12px' }, el('p', { class: 'suave' }, 'Carregando comentários…'));
  const campo = el('input', { 'aria-label': 'Seu comentário', placeholder: 'Escreva um comentário', maxlength: 500, required: true, autocomplete: 'off', enterkeyhint: 'send' });
  const enviar = el('button', { class: 'botao' }, 'Enviar');
  area.replaceChildren(lista, el('form', { class: 'comentar', onsubmit: async (e) => {
    e.preventDefault();
    if (!campo.value.trim()) return;
    enviar.disabled = true;
    try {
      const r = await api(`indicacoes/${item.id}/comentarios`, 'POST', { texto: campo.value });
      lista.append(linha(r.item));
      campo.value = '';
      item.total_comentarios++;
      pintar();
    } catch (f) { avisar(f.message); }
    enviar.disabled = false;
  } }, campo, enviar));

  function linha(c) {
    const n = el('div', { class: 'comentario' }, avatar(c.usuario.nome, c.usuario.id, 'pequeno'),
      el('div', { style: 'min-width:0' },
        el('div', { class: 'balao' },
          el('button', { class: 'nome', type: 'button', onclick: () => irParaPessoa(c.usuario.id) }, c.usuario.nome),
          el('p', {}, c.texto)),
        el('div', { class: 'rodape' }, el('span', {}, haQuanto(c.criado_em)),
          (c.usuario.id === eu.id || eu.admin) && el('button', { type: 'button', onclick: () =>
            confirmar('Apagar comentário?', `"${c.texto}"`, 'Apagar', async () => {
              await api(`comentarios/${c.id}`, 'DELETE');
              n.remove();
              item.total_comentarios--;
              pintar();
            }) }, 'Apagar'))));
    return n;
  }

  try {
    const { itens } = await api(`indicacoes/${item.id}/comentarios`);
    lista.replaceChildren(...itens.map(linha));
    item.total_comentarios = Math.max(item.total_comentarios, itens.length);
    pintar();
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
          el('span', {}, el('strong', {}, i.titulo), el('span', { class: 'suave' }, dadosDoTitulo(i))))));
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
        el('div', { class: 'titulo', style: 'margin:0' }, capa(i, 342),
          el('div', {}, el('h2', {}, i.titulo), el('p', { class: 'dados' }, dadosDoTitulo(i)),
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
      janela.close();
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
    el('div', { class: 'titulo', style: 'margin:0' }, capa(item, 342),
      el('div', {}, el('h2', {}, item.titulo), el('p', { class: 'dados' }, dadosDoTitulo(item)),
        el('p', { class: 'sinopse curta' }, item.sinopse || 'Sinopse não disponível em português.'))),
    el('div', { class: 'campo' }, el('label', { for: 'texto' }, 'Por que vale a pena?'), texto, el('small', {}, `Se preferir, pode deixar em branco. A indicação fica ${DIAS_NO_AR} dias no ar e depois some sozinha.`)),
    erro,
    el('div', { class: 'botoes' }, el('button', { class: 'botao leve', type: 'button', onclick: voltar }, 'Trocar título'), publicar),
  ]);
}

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
