// Servidor do app. Roda no Cloudflare Pages e guarda as chaves em segredo.
// Variáveis necessárias: SUPABASE_URL, SUPABASE_API_KEY e TMDB_API_KEY.

// Número do botão de WhatsApp: 55 (Brasil) + DDD + número, tudo junto.
const WHATSAPP = '5591991618878';
const MENSAGENS = {
  convite: 'Olá! Quero um convite para entrar no Indica Aí.',
  pin: 'Olá! Esqueci meu PIN do Indica Aí. Meu nome lá é: ',
  ajuda: 'Olá! Vim pelo Indica Aí e preciso de ajuda.',
};

const DIAS_DE_SESSAO = 90;
const POR_PAGINA = 10;
const LIMITE_POR_REDE = 60;  // entradas e cadastros, por rede, a cada 10 minutos
const LIMITE_DE_ACOES = 60;  // curtir, guardar, denunciar..., por pessoa, por minuto
const LIMITE_DE_BUSCAS = 40; // buscas e gerador, por pessoa, por minuto
const DIAS_NO_AR = 2; // o mesmo prazo está no supabase.sql e no app.js

class Erro extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(request, env, url, ctx);
      } catch (e) {
        if (e instanceof Erro) return json({ erro: e.message }, e.status);
        console.error(e);
        return json({ erro: 'Algo deu errado. Tente de novo em instantes.' }, 500);
      }
    }
    // O número fica só aqui no servidor: o site mostra o botão, não o número.
    if (url.pathname === '/whatsapp') {
      const texto = MENSAGENS[url.searchParams.get('m')] || MENSAGENS.ajuda;
      return new Response(null, { status: 302, headers: {
        Location: `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(texto)}`, 'Cache-Control': 'no-store',
      } });
    }
    // Arquivos de instalação não precisam aparecer no site.
    if (/(\.(sql|md|txt)|\/_worker\.js)$/i.test(url.pathname)) return new Response('Não encontrado', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};

/* ---------- Rotas ---------- */

async function api(request, env, url, ctx) {
  conferirConfiguracao(env);
  const metodo = request.method;
  const [recurso, idTexto, acao] = url.pathname.slice(5).split('/');
  const rota = `${metodo} ${recurso}${idTexto ? '/:id' : ''}${acao ? '/' + acao : ''}`;

  let corpo = {};
  if (metodo !== 'GET') {
    const origem = request.headers.get('Origin');
    if (origem && origem !== url.origin) throw new Erro(403, 'Pedido não permitido.');
    corpo = (await request.json().catch(() => null)) || {};
  }

  if (rota === 'POST cadastro' || rota === 'POST entrar') {
    limitar(`rede:${request.headers.get('CF-Connecting-IP') || ''}`, LIMITE_POR_REDE, 600);
    return rota === 'POST entrar' ? entrar(request, env, corpo) : cadastrar(env, corpo);
  }

  const token = lerCookie(request, 'sessao');
  const hash = token ? await sha256(token) : null;

  // As duas consultas mais comuns conferem a sessão junto, em uma ida só ao banco.
  if (rota === 'GET feed') {
    manutencao(env, ctx);
    return feed(env, token, hash, url.searchParams);
  }
  if (rota === 'GET novidades') return novidades(env, hash, url.searchParams.get('desde'));

  const eu = await usuarioDaSessao(env, hash);
  if (rota === 'GET eu') {
    const primeiroAcesso = !eu && !(await temConta(env));
    return json({ usuario: eu, primeiro_acesso: primeiroAcesso });
  }
  if (rota === 'POST sair') {
    if (hash) {
      sessoesLembradas.delete(hash);
      await db(env, `sessoes?token_hash=eq.${hash}`, 'DELETE');
      if (eu && corpo.aparelho) await desligarAparelho(env, eu, corpo.aparelho);
    }
    return json({ ok: true }, 200, { 'Set-Cookie': cookieDeSessao('', 0) });
  }
  if (!eu) throw new Erro(401, 'Entre na sua conta para continuar.');
  if (metodo !== 'GET') limitar(`acao:${eu.id}`, LIMITE_DE_ACOES, 60);
  if (recurso === 'buscar' || recurso === 'gerar') limitar(`busca:${eu.id}`, LIMITE_DE_BUSCAS, 60);

  const avisar = (quem) => ctx.waitUntil(notificar(env, url.origin, quem).catch(console.error));
  const id = idTexto ? numero(idTexto) : null;
  switch (rota) {
    case 'GET buscar': return buscar(env, url.searchParams.get('q'));
    case 'GET gerar': return gerar(env, url.searchParams);
    case 'POST avisos': return verAvisos(env, eu, corpo);
    case 'POST meu-pin': return trocarMeuPin(env, eu, hash, corpo);
    case 'DELETE minha-conta': return apagarMinhaConta(env, eu, hash, corpo.pin);
    case 'GET lista': return minhaLista(env, eu);
    case 'POST lista': return guardar(env, eu, corpo);
    case 'DELETE lista': return tirarDaLista(env, eu, corpo);
    case 'GET aparelho': return json({ chave: (await chaveDasNotificacoes(env)).publica });
    case 'POST aparelho': return ligarAparelho(env, eu, corpo.endereco);
    case 'DELETE aparelho': await desligarAparelho(env, eu, corpo.endereco); return json({ ok: true });
    case 'POST denuncias': return denunciar(env, eu, corpo, avisar);
    case 'GET denuncias': soAdmin(eu); return json({ itens: await db(env, 'rpc/listar_denuncias', 'POST', {}) });
    case 'DELETE denuncias': return arquivarDenuncia(env, eu, corpo);
    case 'GET populares': soAdmin(eu); return json({ itens: await db(env, 'rpc/mais_populares', 'POST', {}) });
    case 'GET copia': return copiaDeSeguranca(env, eu);
    case 'GET robo': return situacaoDoRobo(env, eu);
    case 'POST robo': return comandarRobo(env, eu, corpo);
    case 'GET indicacoes/:id': return umaIndicacao(env, eu, id);
    case 'POST indicacoes': return indicar(env, eu, corpo, avisar);
    case 'DELETE indicacoes/:id': return apagarIndicacao(env, eu, id);
    case 'POST indicacoes/:id/curtir': return curtir(env, eu, 'curtir', id, corpo.curtir !== false, avisar);
    case 'GET indicacoes/:id/comentarios': return json({ itens: await db(env, 'rpc/conversa', 'POST', { p_usuario: eu.id, p_indicacao: id }) });
    case 'POST indicacoes/:id/comentarios': return comentar(env, eu, id, corpo, avisar);
    case 'POST comentarios/:id/curtir': return curtir(env, eu, 'curtir_comentario', id, corpo.curtir !== false, avisar);
    case 'GET comentarios': return comentariosRecentes(env, eu, url.searchParams.get('antes'));
    case 'DELETE comentarios/:id': return apagarComentario(env, eu, id);
    case 'GET usuarios/:id': return perfil(env, id);
    case 'DELETE usuarios/:id': return removerConta(env, eu, id);
    case 'GET usuarios': return listarPessoas(env, eu, url.searchParams.get('q'));
    case 'GET painel': soAdmin(eu); return json(await db(env, 'rpc/painel', 'POST', {}));
    case 'GET convites': return listarConvites(env, eu);
    case 'POST convites': return criarConvite(env, eu, corpo);
    case 'DELETE convites/:id': return apagarConvite(env, eu, id);
    case 'POST usuarios/:id/pin': return redefinirPin(env, eu, id, corpo.pin);
  }
  throw new Erro(404, 'Não encontrado.');
}

/* ---------- Contas ---------- */

async function temConta(env) {
  return (await db(env, 'usuarios?robo=is.false&select=id&limit=1')).length > 0;
}

async function cadastrar(env, corpo) {
  const nome = validarNome(corpo.nome);
  const pin = validarPinNovo(corpo.pin);
  if (pin.length < 6 && !(await temConta(env))) {
    throw new Erro(400, 'Esta é a conta do administrador. Use um PIN de 6 números, para ficar mais seguro.');
  }
  const sal = aleatorio(16);
  let criado;
  try {
    criado = await db(env, 'rpc/criar_conta', 'POST', {
      p_nome: nome, p_chave: chaveDoNome(nome), p_sal: sal, p_hash: await hashDoPin(pin, sal),
      p_convite: String(corpo.convite || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20),
    });
  } catch (e) {
    if (e.codigo === '23505') throw new Erro(409, 'Esse nome já está em uso. Escolha outro.');
    if (e.codigo === 'P0001') throw new Erro(403, 'Esse convite não existe ou já foi usado. Confira o código ou peça outro.');
    throw e;
  }
  return abrirSessao(env, criado);
}

async function entrar(request, env, corpo) {
  const chave = chaveDoNome(String(corpo.nome || ''));
  const pin = String(corpo.pin || '');
  const incorreto = new Erro(401, 'Nome ou PIN incorreto.');
  if (!chave || !/^\d{4,6}$/.test(pin)) throw incorreto;

  const [u] = await db(env, `usuarios?nome_chave=eq.${encodeURIComponent(chave)}&robo=is.false&select=id,nome,admin,pin_hash,pin_sal`);
  if (!u) throw incorreto;

  // As tentativas são contadas por aparelho. Quem já entrou antes neste aparelho tem uma marca
  // assinada no navegador, então um estranho errando o PIN não consegue travar o dono.
  const marca = await assinar(env, `aparelho:${u.id}`);
  const conhecido = (lerCookie(request, 'aparelhos') || '').split('.').includes(marca);
  const rede = request.headers.get('CF-Connecting-IP') || '';
  const origem = conhecido ? `conhecido:${marca}` : `rede:${await assinar(env, `rede:${rede}`)}`;
  await conferirPin(env, u, pin, origem, conhecido, incorreto);

  const marcas = [marca, ...(lerCookie(request, 'aparelhos') || '').split('.').filter((m) => m && m !== marca)].slice(0, 5);
  return abrirSessao(env, { id: u.id, nome: u.nome, admin: u.admin }, marcas);
}

async function conferirPin(env, u, pin, origem, conhecido, incorreto) {
  const permitido = await db(env, 'rpc/tentar_pin', 'POST', { p_id: u.id, p_origem: origem, p_conhecido: conhecido });
  if (permitido !== true) throw new Erro(429, 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.');
  if ((await hashDoPin(pin, u.pin_sal)) !== u.pin_hash) throw incorreto;
  await db(env, `tentativas_pin?usuario_id=eq.${u.id}&origem=eq.${origem}`, 'DELETE');
}

async function abrirSessao(env, usuario, marcas) {
  const token = aleatorio(32);
  await db(env, 'sessoes', 'POST', {
    token_hash: await sha256(token),
    usuario_id: usuario.id,
    expira_em: new Date(Date.now() + DIAS_DE_SESSAO * 864e5).toISOString(),
  });
  const lembrar = (marcas || [await assinar(env, `aparelho:${usuario.id}`)]).join('.');
  return json({ usuario }, 200, { 'Set-Cookie': [
    cookieDeSessao(token, DIAS_DE_SESSAO * 86400),
    `aparelhos=${lembrar}; Path=/api/entrar; HttpOnly; Secure; SameSite=Lax; Max-Age=${400 * 86400}`,
  ] });
}

// Lembra a sessão por 1 minuto na memória do servidor, para não consultar o banco a cada toque.
const sessoesLembradas = new Map();
async function usuarioDaSessao(env, hash) {
  if (!hash) return null;
  const lembrada = sessoesLembradas.get(hash);
  if (lembrada && lembrada.ate > Date.now()) return lembrada.usuario;
  const [s] = await db(env, `sessoes?token_hash=eq.${hash}` +
    `&expira_em=gt.${new Date().toISOString()}&select=usuario:usuarios(id,nome,admin)`);
  if (!s) { sessoesLembradas.delete(hash); return null; }
  lembrarSessao(hash, s.usuario);
  return s.usuario;
}

function lembrarSessao(hash, usuario) {
  if (sessoesLembradas.size > 2000) sessoesLembradas.clear();
  sessoesLembradas.set(hash, { usuario, ate: Date.now() + 60e3 });
}

// Freio contra excesso de pedidos. Fica na memória do servidor e não gasta o banco.
const contagens = new Map();
function limitar(chave, maximo, segundos) {
  const agora = Date.now();
  let c = contagens.get(chave);
  if (!c || c.ate < agora) {
    if (contagens.size > 5000) contagens.clear();
    c = { total: 0, ate: agora + segundos * 1000 };
    contagens.set(chave, c);
  }
  if (++c.total > maximo) throw new Erro(429, 'Muitos pedidos seguidos. Espere um pouco e tente de novo.');
}

async function perfil(env, id) {
  const [u] = await db(env, `usuarios?id=eq.${id}&select=id,nome,criado_em,robo`);
  if (!u) throw new Erro(404, 'Essa conta não existe mais.');
  return json({ usuario: u });
}

async function redefinirPin(env, eu, id, pinNovo) {
  soAdmin(eu);
  const pin = validarPinNovo(pinNovo);
  const sal = aleatorio(16);
  const [u] = await db(env, `usuarios?id=eq.${id}&robo=is.false&select=id`, 'PATCH', {
    pin_sal: sal, pin_hash: await hashDoPin(pin, sal), tentativas: 0, bloqueado_ate: null,
  }, 'return=representation');
  if (!u) throw new Erro(404, 'Essa conta não existe mais.');
  await db(env, `sessoes?usuario_id=eq.${id}`, 'DELETE');
  sessoesLembradas.clear();
  return json({ ok: true });
}

// A própria pessoa troca o PIN, informando o atual. Os outros aparelhos saem da conta.
async function trocarMeuPin(env, eu, hash, corpo) {
  const novo = validarPinNovo(corpo.novo);
  if (eu.admin && novo.length < 6) throw new Erro(400, 'A conta do administrador precisa de um PIN de 6 números.');
  const [u] = await db(env, `usuarios?id=eq.${eu.id}&select=id,pin_hash,pin_sal`);
  await conferirPin(env, u, String(corpo.atual || ''), `sessao:${hash.slice(0, 24)}`, true, new Erro(400, 'O PIN atual está errado.'));
  const sal = aleatorio(16);
  await db(env, `usuarios?id=eq.${eu.id}`, 'PATCH', { pin_sal: sal, pin_hash: await hashDoPin(novo, sal) });
  await db(env, `sessoes?usuario_id=eq.${eu.id}&token_hash=neq.${hash}`, 'DELETE');
  sessoesLembradas.clear();
  return json({ ok: true });
}

async function apagarMinhaConta(env, eu, hash, pin) {
  if (eu.admin) throw new Erro(400, 'A conta do administrador não pode ser apagada pelo app.');
  const [u] = await db(env, `usuarios?id=eq.${eu.id}&select=id,pin_hash,pin_sal`);
  await conferirPin(env, u, String(pin || ''), `sessao:${hash.slice(0, 24)}`, true, new Erro(400, 'O PIN está errado.'));
  await db(env, `usuarios?id=eq.${eu.id}&admin=is.false`, 'DELETE');
  sessoesLembradas.clear();
  return json({ ok: true }, 200, { 'Set-Cookie': cookieDeSessao('', 0) });
}

async function listarPessoas(env, eu, q) {
  soAdmin(eu);
  const busca = chaveDoNome(String(q || '')).replace(/[^\p{L}\p{N} ]/gu, '').slice(0, 24);
  const itens = await db(env, 'usuarios?robo=is.false&order=id.desc&limit=200&select=id,nome,admin,criado_em,convite:convites(nota)' +
    (busca ? `&nome_chave=ilike.*${encodeURIComponent(busca)}*` : ''));
  return json({ itens });
}

async function removerConta(env, eu, id) {
  soAdmin(eu);
  // Contas de administrador não podem ser removidas pelo app.
  const [u] = await db(env, `usuarios?id=eq.${id}&admin=is.false&robo=is.false&select=id`, 'DELETE', undefined, 'return=representation');
  if (!u) throw new Erro(404, 'Não foi possível remover essa conta.');
  sessoesLembradas.clear();
  return json({ ok: true });
}

function soAdmin(eu) {
  if (!eu.admin) throw new Erro(403, 'Só o administrador pode fazer isso.');
}

/* ---------- Convites ---------- */

async function listarConvites(env, eu) {
  soAdmin(eu);
  const itens = await db(env, 'convites?order=id.desc&limit=200' +
    '&select=id,codigo,nota,max_usos,usos,criado_em,usuarios(id,nome)');
  return json({ itens });
}

async function criarConvite(env, eu, corpo) {
  soAdmin(eu);
  const maxUsos = numero(corpo.max_usos || 1);
  if (maxUsos < 1 || maxUsos > 500) throw new Erro(400, 'Um convite vale para 1 até 500 pessoas.');
  const nota = String(corpo.nota || '').trim().slice(0, 60);
  const [c] = await db(env, 'convites?select=id,codigo,nota,max_usos,usos,criado_em', 'POST',
    { codigo: codigoDeConvite(), nota, max_usos: maxUsos }, 'return=representation');
  return json({ item: { ...c, usuarios: [] } }, 201);
}

async function apagarConvite(env, eu, id) {
  soAdmin(eu);
  const [c] = await db(env, `convites?id=eq.${id}&select=id`, 'DELETE', undefined, 'return=representation');
  if (!c) throw new Erro(404, 'Esse convite já foi apagado.');
  return json({ ok: true });
}

// 8 letras e números, sem os que se confundem (0 e O, 1, I e L).
function codigoDeConvite() {
  const letras = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let codigo = '';
  while (codigo.length < 8) {
    const [b] = crypto.getRandomValues(new Uint8Array(1));
    if (b < 248) codigo += letras[b % 31];
  }
  return codigo;
}

/* ---------- Feed ---------- */

async function feed(env, token, hash, filtros) {
  const tipo = filtros.get('tipo');
  const r = hash && await db(env, 'rpc/abrir', 'POST', {
    p_token: hash,
    p_tipo: tipo === 'filme' || tipo === 'serie' ? tipo : null,
    p_pessoa: filtros.get('usuario') ? numero(filtros.get('usuario')) : null,
    p_antes: filtros.get('antes') ? numero(filtros.get('antes')) : null,
    p_limite: POR_PAGINA + 1,
  });
  if (!r) throw new Erro(401, 'Entre na sua conta para continuar.');
  lembrarSessao(hash, r.usuario);
  return json({
    usuario: r.usuario, itens: r.itens.slice(0, POR_PAGINA), tem_mais: r.itens.length > POR_PAGINA,
    avisos: r.avisos, denuncias: r.denuncias,
  }, 200, r.renovou ? { 'Set-Cookie': cookieDeSessao(token, DIAS_DE_SESSAO * 86400) } : {});
}

// Uma indicação só. Se ela estiver junto com outra do mesmo título, devolve a principal.
async function umaIndicacao(env, eu, id) {
  let [item] = await db(env, `feed?id=eq.${id}`);
  if (!item) {
    const [i] = await db(env, `indicacoes?id=eq.${id}&select=tipo,tmdb_id`);
    if (i) [item] = await db(env, `feed?tipo=eq.${i.tipo}&tmdb_id=eq.${i.tmdb_id}`);
  }
  if (!item) throw new Erro(404, 'Essa indicação já saiu do ar.');
  const [curtida, guardada] = await Promise.all([
    db(env, `curtidas?usuario_id=eq.${eu.id}&indicacao_id=eq.${item.id}&select=indicacao_id`),
    db(env, `lista?usuario_id=eq.${eu.id}&tipo=eq.${item.tipo}&tmdb_id=eq.${item.tmdb_id}&select=tmdb_id`),
  ]);
  return json({ item: { ...item, curti: curtida.length > 0, na_lista: guardada.length > 0 } });
}

// Consulta leve que o app faz de tempos em tempos: tem indicação nova? tem aviso novo?
async function novidades(env, hash, desde) {
  const r = hash && await db(env, 'rpc/novidades', 'POST', { p_token: hash, p_desde: numero(desde || 0) });
  if (!r) throw new Erro(401, 'Entre na sua conta para continuar.');
  return json(r);
}

async function verAvisos(env, eu, corpo) {
  const [u] = await db(env, `usuarios?id=eq.${eu.id}&select=avisos_vistos_em`);
  let itens = await db(env, 'rpc/avisos_novos', 'POST', { p_id: eu.id });
  // Marca até o aviso mais recente que foi mostrado, para não perder um que chegue agora.
  if (itens.length) await db(env, `usuarios?id=eq.${eu.id}`, 'PATCH', { avisos_vistos_em: itens[0].criado_em });
  for (const a of itens) a.novo = new Date(a.criado_em) > new Date(u.avisos_vistos_em);
  if (corpo.versao !== 3) itens = itens.filter((a) => a.tipo !== 'tambem'); // app antigo ainda aberto no celular
  return json({ itens });
}

// Limpeza e robô, em segundo plano e no máximo a cada 10 minutos.
let ultimaManutencao = 0;
function manutencao(env, ctx) {
  if (Date.now() - ultimaManutencao < 10 * 60e3) return;
  ultimaManutencao = Date.now();
  ctx.waitUntil((async () => {
    await apagarAntigos(env);
    await rodarRobo(env);
  })().catch(console.error));
}

async function indicar(env, eu, corpo, avisar) {
  if (corpo.tipo !== 'filme' && corpo.tipo !== 'serie') throw new Erro(400, 'Escolha um filme ou uma série.');
  const tmdbId = numero(corpo.tmdb_id);
  const texto = String(corpo.texto || '').trim();
  if (texto.length > 500) throw new Erro(400, 'O texto pode ter no máximo 500 letras.');

  // Os dados vêm direto do TMDB, então ninguém consegue publicar capa ou título falso.
  const d = await fichaDoTitulo(env, corpo.tipo, tmdbId);
  let r;
  try {
    r = await db(env, 'rpc/publicar', 'POST', { p_usuario: eu.id, p_d: d, p_texto: texto });
  } catch (e) {
    if (e.codigo === '23505') throw new Erro(409, 'Você já indicou esse título.');
    if (e.codigo === 'P4290') throw new Erro(429, 'Você já fez 15 indicações hoje. Amanhã tem mais!');
    throw e;
  }
  const juntou = r.principal !== r.id;
  if (juntou) avisar({ pessoas: [r.dono], menos: eu.id });
  const [item] = await db(env, `feed?id=eq.${r.principal}`);
  return json({ item: { ...item, curti: false }, juntou }, 201);
}

// Se o título já está no ar ou guardado por alguém, usa os dados do Supabase e não chama o TMDB.
async function fichaDoTitulo(env, tipo, tmdbId) {
  const [noAr] = await db(env, `indicacoes?tipo=eq.${tipo}&tmdb_id=eq.${tmdbId}&order=id.desc&limit=1` +
    '&select=tipo,tmdb_id,titulo,ano,generos,capa,sinopse,nota,trailer,fundo');
  return noAr || ficha(await tmdb(env, ...detalhes(tipo, tmdbId)), tipo);
}

async function apagarIndicacao(env, eu, id) {
  const ok = await db(env, 'rpc/apagar_indicacao', 'POST', { p_id: id, p_usuario: eu.id, p_admin: eu.admin });
  if (!ok) throw new Erro(404, 'Não foi possível apagar.');
  return json({ ok: true });
}

async function curtir(env, eu, funcao, id, quer, avisar) {
  const r = await db(env, `rpc/${funcao}`, 'POST', { p_usuario: eu.id, p_id: id, p_quer: quer });
  if (!r) throw new Erro(404, funcao === 'curtir' ? 'Essa indicação já saiu do ar.' : 'Esse comentário já saiu do ar.');
  if (r.nova) avisar({ pessoas: [r.dono], menos: eu.id, leve: true });
  return json({ curti: quer, total: r.total });
}

// Todos os comentários no ar, para o painel do administrador.
async function comentariosRecentes(env, eu, antes) {
  soAdmin(eu);
  const itens = await db(env, `comentarios?criado_em=gt.${limite()}&order=id.desc&limit=31` +
    (antes ? `&id=lt.${numero(antes)}` : '') +
    '&select=id,texto,criado_em,usuario:usuarios(id,nome),indicacao:indicacoes(titulo)');
  return json({ itens: itens.slice(0, 30), tem_mais: itens.length > 30 });
}

async function comentar(env, eu, id, corpo, avisar) {
  const texto = String(corpo.texto || '').trim();
  if (!texto) throw new Erro(400, 'Escreva alguma coisa antes de enviar.');
  if (texto.length > 500) throw new Erro(400, 'O comentário pode ter no máximo 500 letras.');
  let c;
  try {
    c = await db(env, 'rpc/comentar', 'POST', {
      p_usuario: eu.id, p_indicacao: id, p_texto: texto, p_resposta: corpo.resposta_a ? numero(corpo.resposta_a) : null,
    });
  } catch (e) {
    if (e.codigo === 'P4041') throw new Erro(404, 'Essa indicação já saiu do ar.');
    if (e.codigo === 'P4042') throw new Erro(404, 'O comentário que você ia responder já saiu do ar.');
    if (e.codigo === 'P4290') throw new Erro(429, 'Você comentou muitas vezes seguidas. Espere um minuto.');
    throw e;
  }
  avisar({ pessoas: [c.dono, c.resposta_para], menos: eu.id });
  return json({ item: { ...c, usuario_nome: eu.nome, total_curtidas: 0, curti: false } }, 201);
}

async function apagarComentario(env, eu, id) {
  const dono = eu.admin ? '' : `&usuario_id=eq.${eu.id}`;
  const apagados = await db(env, `comentarios?id=eq.${id}${dono}&select=id`, 'DELETE', undefined, 'return=representation');
  if (!apagados.length) throw new Erro(404, 'Não foi possível apagar.');
  return json({ ok: true });
}

/* ---------- Quero ver ---------- */

async function minhaLista(env, eu) {
  return json({ itens: await db(env, `lista?usuario_id=eq.${eu.id}&order=criado_em.desc&limit=300` +
    '&select=tipo,tmdb_id,titulo,ano,generos,capa,sinopse,nota,trailer') });
}

async function guardar(env, eu, corpo) {
  const dados = { p_usuario: eu.id, p_indicacao: null, p_d: null };
  if (corpo.indicacao_id) {
    dados.p_indicacao = numero(corpo.indicacao_id);
  } else {
    if (corpo.tipo !== 'filme' && corpo.tipo !== 'serie') throw new Erro(400, 'Escolha um filme ou uma série.');
    dados.p_d = await fichaDoTitulo(env, corpo.tipo, numero(corpo.tmdb_id));
  }
  try {
    if (!(await db(env, 'rpc/guardar', 'POST', dados))) throw new Erro(404, 'Essa indicação já saiu do ar.');
  } catch (e) {
    if (e.codigo === 'P4230') throw new Erro(400, 'Sua lista chegou a 300 títulos. Tire alguns para guardar mais.');
    throw e;
  }
  return json({ ok: true }, 201);
}

async function tirarDaLista(env, eu, corpo) {
  if (corpo.tipo !== 'filme' && corpo.tipo !== 'serie') throw new Erro(400, 'Pedido inválido.');
  await db(env, `lista?usuario_id=eq.${eu.id}&tipo=eq.${corpo.tipo}&tmdb_id=eq.${numero(corpo.tmdb_id)}`, 'DELETE');
  return json({ ok: true });
}

/* ---------- Denúncias ---------- */

function alvoDaDenuncia(corpo) {
  return corpo.comentario_id ? { comentario_id: numero(corpo.comentario_id) } : { indicacao_id: numero(corpo.indicacao_id) };
}

async function denunciar(env, eu, corpo, avisar) {
  const alvo = alvoDaDenuncia(corpo);
  try {
    await db(env, 'denuncias', 'POST', { autor_id: eu.id, ...alvo });
    avisar({ pessoas: [], admins: true, menos: eu.id });
  } catch (e) {
    if (e.codigo === '23503') throw new Erro(404, 'Isso já saiu do ar.');
    if (e.codigo !== '23505') throw e; // já tinha denunciado: responde como se fosse a primeira
  }
  return json({ ok: true }, 201);
}

async function arquivarDenuncia(env, eu, corpo) {
  soAdmin(eu);
  const [[campo, valor]] = Object.entries(alvoDaDenuncia(corpo));
  await db(env, `denuncias?${campo}=eq.${valor}`, 'DELETE');
  return json({ ok: true });
}

async function copiaDeSeguranca(env, eu) {
  soAdmin(eu);
  const texto = await db(env, 'rpc/copia_de_seguranca', 'POST', {});
  const dia = new Date(Date.now() + FUSO * 36e5).toISOString().slice(0, 10);
  return new Response(texto, { headers: {
    'Content-Type': 'application/sql; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="copia-indica-ai-${dia}.sql"`,
  } });
}

/* ---------- Notificações ---------- */
// A notificação vai sem conteúdo: ela só acorda o app no celular, e o app busca o texto aqui.
// Assim nenhuma mensagem passa por servidores de fora, e o servidor quase não gasta processamento.

const SERVICOS_DE_NOTIFICACAO = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

function enderecoValido(endereco) {
  try {
    const u = new URL(String(endereco));
    return u.protocol === 'https:' && SERVICOS_DE_NOTIFICACAO.test(u.hostname) && u.href.length <= 1000;
  } catch { return false; }
}

async function ligarAparelho(env, eu, endereco) {
  if (!enderecoValido(endereco)) throw new Erro(400, 'Este navegador não aceita notificações.');
  await db(env, 'rpc/ligar_aparelho', 'POST', { p_usuario: eu.id, p_endereco: endereco });
  return json({ ok: true }, 201);
}

async function desligarAparelho(env, eu, endereco) {
  await db(env, `aparelhos?usuario_id=eq.${eu.id}&endereco=eq.${encodeURIComponent(String(endereco))}`, 'DELETE');
}

async function notificar(env, site, { pessoas, menos, leve = false, admins = false }) {
  const quem = [...new Set(pessoas)].filter((p) => p && p !== menos);
  if (!quem.length && !admins) return;
  const enderecos = await db(env, 'rpc/para_notificar', 'POST', { p_pessoas: quem, p_leve: leve, p_admins: admins });
  await Promise.all(enderecos.slice(0, 20).map(async (endereco) => {
    const r = await fetch(endereco, { method: 'POST', headers: {
      Authorization: await autorizacao(env, new URL(endereco).origin, site), TTL: '86400', Topic: 'avisos', Urgency: 'high', // alta: chega mesmo com o celular em repouso
    } });
    // O aparelho não existe mais: esquece o endereço.
    if (r.status === 404 || r.status === 410) await db(env, `aparelhos?endereco=eq.${encodeURIComponent(endereco)}`, 'DELETE');
  }));
}

// A chave é criada uma vez, sozinha, e fica guardada no Supabase.
let chaveLembrada = null;
async function chaveDasNotificacoes(env) {
  if (chaveLembrada) return chaveLembrada;
  let [c] = await db(env, 'config?chave=eq.notificacoes&select=valor');
  if (!c) {
    const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    await db(env, 'config?on_conflict=chave', 'POST', { chave: 'notificacoes', valor: {
      publica: base64url(await crypto.subtle.exportKey('raw', par.publicKey)),
      privada: await crypto.subtle.exportKey('jwk', par.privateKey),
    } }, 'resolution=ignore-duplicates');
    [c] = await db(env, 'config?chave=eq.notificacoes&select=valor');
  }
  const privada = await crypto.subtle.importKey('jwk', c.valor.privada, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  chaveLembrada = { publica: c.valor.publica, privada };
  return chaveLembrada;
}

const autorizacoes = new Map();
async function autorizacao(env, servico, site) {
  const pronta = autorizacoes.get(servico);
  if (pronta && pronta.ate > Date.now()) return pronta.texto;
  const { publica, privada } = await chaveDasNotificacoes(env);
  const parte = (o) => base64url(new TextEncoder().encode(JSON.stringify(o)));
  const corpo = `${parte({ typ: 'JWT', alg: 'ES256' })}.${parte({ aud: servico, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site })}`;
  const assinatura = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privada, new TextEncoder().encode(corpo));
  const texto = `vapid t=${corpo}.${base64url(assinatura)}, k=${publica}`;
  autorizacoes.set(servico, { texto, ate: Date.now() + 6 * 36e5 });
  return texto;
}

/* ---------- Limpeza ---------- */

function apagarAntigos(env) {
  return db(env, 'rpc/apagar_antigos', 'POST', {});
}

function limite() {
  return new Date(Date.now() - DIAS_NO_AR * 864e5).toISOString();
}

/* ---------- Robô ---------- */

const FUSO = -3; // horário de Belém e Brasília
const HORA_DO_ROBO = 6; // publica na primeira visita depois dessa hora

// Uma de cada por dia. Todas com nota 7 ou mais.
const RECEITAS = [
  { tipo: 'filme', votos: [3000, null], paginas: 20, textos: [
    'Um dos queridinhos do público. Se ainda não viu, a hora é essa.',
    'Quase todo mundo gosta desse. Vale até para rever.',
    'Sucesso garantido para hoje. Quem já assistiu?'] },
  { tipo: 'filme', votos: [80, 500], paginas: 30, textos: [
    'Pouca gente conhece, mas quem viu deu nota alta.',
    'Achado do dia: passou batido por muita gente e é bem avaliado.',
    'Para sair do óbvio: um filme pouco falado e bem avaliado.'] },
  { tipo: 'serie', votos: [800, null], paginas: 8, textos: [
    'Uma das séries mais bem avaliadas. Já maratonou?',
    'Série famosa e com nota alta. Boa para começar hoje.',
    'Muita gente recomenda essa. Você também?'] },
  { tipo: 'serie', votos: [40, 200], paginas: 25, textos: [
    'Série pouco conhecida e muito bem avaliada. Dê uma chance.',
    'Essa quase ninguém comenta, mas quem viu gostou.',
    'Descoberta do dia: uma série fora do radar com nota alta.'] },
];

async function rodarRobo(env, forcar = false) {
  const agora = new Date(Date.now() + FUSO * 36e5);
  if (!forcar && agora.getUTCHours() < HORA_DO_ROBO) return 0;
  const dia = agora.toISOString().slice(0, 10);
  const robo = await db(env, 'rpc/reservar_robo', 'POST', { p_dia: dia, p_forcar: forcar });
  if (!robo) return 0;

  const [historico, noAr] = await Promise.all([
    db(env, 'robo_historico?select=tipo,tmdb_id&order=dia.desc&limit=1000'),
    db(env, 'feed?select=tipo,tmdb_id&limit=1000'),
  ]);
  const usados = new Set([...historico, ...noAr].map((i) => `${i.tipo}${i.tmdb_id}`));

  const escolhas = await Promise.all(RECEITAS.map((receita) =>
    escolherTitulo(env, receita, usados).catch((e) => { console.error(e); return null; })));
  const novas = escolhas.filter(Boolean).map((e) => ({ ...e, usuario_id: robo }));
  if (!novas.length) return 0; // tenta de novo mais tarde

  await db(env, 'indicacoes?on_conflict=usuario_id,tipo,tmdb_id', 'POST', novas, 'resolution=ignore-duplicates');
  await db(env, 'robo_historico?on_conflict=tipo,tmdb_id', 'POST',
    novas.map((n) => ({ tipo: n.tipo, tmdb_id: n.tmdb_id, dia })), 'resolution=merge-duplicates');
  await db(env, 'robo?id=eq.1', 'PATCH', { ultimo_dia: dia, tentar_apos: null });
  return novas.length;
}

async function escolherTitulo(env, receita, usados) {
  const serie = receita.tipo === 'serie';
  const p = {
    sort_by: 'popularity.desc',
    include_adult: 'false',
    'vote_average.gte': '7',
    'vote_count.gte': String(receita.votos[0]),
    [serie ? 'first_air_date.lte' : 'primary_release_date.lte']: new Date().toISOString().slice(0, 10),
    // Sem jornal, reality e programa de entrevista; sem documentário e show de música.
    without_genres: serie ? '10763,10764,10767' : '99,10402',
  };
  if (receita.votos[1]) p['vote_count.lte'] = String(receita.votos[1]);

  const caminho = `discover/${serie ? 'tv' : 'movie'}`;
  const servem = (d) => (d.results || []).filter((r) => r.poster_path && r.overview && !usados.has(`${receita.tipo}${r.id}`));
  let d = await consultarTmdb(env, caminho, { ...p, page: String(1 + sorteio(receita.paginas)) });
  let lista = servem(d);
  if (!lista.length) {
    const paginas = Math.min(d.total_pages || 1, receita.paginas);
    d = await consultarTmdb(env, caminho, { ...p, page: String(1 + sorteio(paginas)) });
    lista = servem(d);
  }
  if (!lista.length) return null;
  const escolhido = lista[sorteio(lista.length)];
  usados.add(`${receita.tipo}${escolhido.id}`);
  const completo = enxugar(await consultarTmdb(env, ...detalhes(receita.tipo, escolhido.id)));
  return { ...ficha(completo, receita.tipo), texto: receita.textos[sorteio(receita.textos.length)] };
}

async function situacaoDoRobo(env, eu) {
  soAdmin(eu);
  const [r] = await db(env, 'robo?id=eq.1&select=ligado,ultimo_dia');
  return json(r);
}

async function comandarRobo(env, eu, corpo) {
  soAdmin(eu);
  let publicadas = 0;
  if (typeof corpo.ligado === 'boolean') {
    await db(env, 'robo?id=eq.1', 'PATCH', { ligado: corpo.ligado, tentar_apos: null });
  } else if (corpo.publicar === true) {
    publicadas = await rodarRobo(env, true);
    if (!publicadas) throw new Erro(502, 'O robô não conseguiu escolher os títulos agora. Tente de novo em instantes.');
  }
  const [r] = await db(env, 'robo?id=eq.1&select=ligado,ultimo_dia');
  return json({ ...r, publicadas });
}

/* ---------- TMDB ---------- */

// Pede os dados e os trailers em uma consulta só.
function detalhes(tipo, id) {
  return [`${tipo === 'filme' ? 'movie' : 'tv'}/${id}`,
    { append_to_response: 'videos', include_video_language: 'pt,en,es,fr,ja,ko,tr' }];
}

// O que é gravado na indicação.
function ficha(d, tipo) {
  return {
    ...resumo(d, tipo),
    generos: (d.genres || []).slice(0, 2).map((g) => g.name).join(', ') || null,
    fundo: d.backdrop_path || null,
    trailer: d.trailer || null,
  };
}

// Prefere trailer em português, depois em inglês. Só vale vídeo do YouTube.
function escolherTrailer(videos) {
  const pontos = (v) => (v.iso_639_1 === 'pt' ? 20 : v.iso_639_1 === 'en' ? 10 : 0) +
    (v.iso_3166_1 === 'BR' ? 4 : 0) + (v.type === 'Trailer' ? 3 : 0) + (v.official ? 1 : 0);
  const [melhor] = videos
    .filter((v) => v.site === 'YouTube' && /^(Trailer|Teaser)$/.test(v.type) && /^[\w-]{6,20}$/.test(v.key))
    .sort((a, b) => pontos(b) - pontos(a));
  return melhor ? melhor.key : null;
}


async function buscar(env, q) {
  const termo = String(q || '').trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 100);
  const d = termo
    ? await tmdb(env, 'search/multi', { query: termo, include_adult: 'false' })
    : await tmdb(env, 'trending/all/week');
  const itens = (d.results || [])
    .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
    .map((r) => resumo(r, r.media_type === 'movie' ? 'filme' : 'serie'));
  return json({ itens });
}

// Gêneros do gerador: [código para filmes, código para séries]. Os mesmos nomes estão no app.js.
const GENEROS = {
  acao: [28, 10759], animacao: [16, 16], comedia: [35, 35], crime: [80, 80], documentario: [99, 99],
  drama: [18, 18], familia: [10751, 10751], faroeste: [37, 37], fantasia: [14, 10765], ficcao: [878, 10765],
  guerra: [10752, 10768], misterio: [9648, 9648], novela: [null, 10766], reality: [null, 10764],
  romance: [10749, null], suspense: [53, null], terror: [27, null],
};
const PAISES = ['BR', 'US', 'KR', 'JP', 'ES', 'TR'];
const EPOCAS = {
  2020: ['2020-01-01', null], 2010: ['2010-01-01', '2019-12-31'], 2000: ['2000-01-01', '2009-12-31'],
  1990: ['1990-01-01', '1999-12-31'], classicos: [null, '1989-12-31'],
};

// Devolve uma leva de títulos em ordem sorteada, conforme os filtros.
async function gerar(env, filtros) {
  const tipo = filtros.get('tipo') === 'serie' ? 'serie' : 'filme';
  const serie = tipo === 'serie';
  const hoje = new Date();
  const dia = (d) => d.toISOString().slice(0, 10);

  let [de, ate] = EPOCAS[filtros.get('epoca')] || [null, null];
  if (filtros.get('epoca') === 'lancamentos') de = dia(new Date(hoje.getTime() - 365 * 864e5));
  const campoData = serie ? 'first_air_date' : 'primary_release_date';
  const pais = PAISES.includes(filtros.get('pais')) ? filtros.get('pais') : null;
  const genero = (GENEROS[filtros.get('genero')] || [])[serie ? 1 : 0];

  const p = {
    sort_by: 'popularity.desc',
    include_adult: 'false',
    [`${campoData}.lte`]: ate || dia(hoje), // nada que ainda não estreou
    // Exige um mínimo de votos, para não sugerir título que ninguém viu.
    'vote_count.gte': (!pais || pais === 'US') && filtros.get('epoca') !== 'lancamentos' ? '100' : '10',
  };
  if (de) p[`${campoData}.gte`] = de;
  if (genero) p.with_genres = String(genero);
  if (pais) p.with_origin_country = pais;
  if (filtros.get('nota') === '1') p['vote_average.gte'] = '7';

  const caminho = `discover/${serie ? 'tv' : 'movie'}`;
  let d = await tmdb(env, caminho, p);
  const pagina = 1 + sorteio(Math.min(d.total_pages || 1, 10));
  if (pagina > 1) d = await tmdb(env, caminho, { ...p, page: String(pagina) });

  const itens = (d.results || []).map((r) => resumo(r, tipo));
  for (let i = itens.length - 1; i > 0; i--) {
    const j = sorteio(i + 1);
    [itens[i], itens[j]] = [itens[j], itens[i]];
  }
  return json({ itens });
}

function sorteio(n) {
  return Math.floor(Math.random() * n);
}

function resumo(d, tipo) {
  return {
    tipo,
    tmdb_id: d.id,
    titulo: d.title || d.name || 'Sem título',
    ano: (d.release_date || d.first_air_date || '').slice(0, 4) || null,
    capa: d.poster_path || null,
    sinopse: d.overview || null,
    nota: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
  };
}

// Procura primeiro no Supabase. Só chama o TMDB se a resposta não estiver guardada ou já tiver vencido.
async function tmdb(env, caminho, parametros = {}) {
  const chave = `${caminho}?${new URLSearchParams(parametros)}`;
  const guardado = await db(env, `tmdb_guardado?chave=eq.${encodeURIComponent(chave)}` +
    `&expira_em=gt.${new Date().toISOString()}&select=dados`).catch(() => null);
  if (guardado && guardado.length) return guardado[0].dados;

  const dados = enxugar(await consultarTmdb(env, caminho, parametros));
  const horas = caminho.startsWith('trending') ? 12 : DIAS_NO_AR * 24;
  await db(env, 'tmdb_guardado?on_conflict=chave', 'POST',
    { chave, dados, expira_em: new Date(Date.now() + horas * 36e5).toISOString() },
    'resolution=merge-duplicates').catch(console.error); // sem espaço no banco, o app segue funcionando
  return dados;
}

// Guarda só os campos que o app usa.
function enxugar(d) {
  const campos = ['id', 'media_type', 'title', 'name', 'release_date', 'first_air_date', 'poster_path', 'overview', 'vote_average', 'genres'];
  const um = (r) => Object.fromEntries(campos.filter((c) => r[c] != null).map((c) => [c, r[c]]));
  return d.results
    ? { total_pages: d.total_pages, results: d.results.filter((r) => r.media_type !== 'person').map(um) }
    : { ...um(d), backdrop_path: d.backdrop_path, trailer: escolherTrailer((d.videos && d.videos.results) || []) };
}

async function consultarTmdb(env, caminho, parametros) {
  const chave = env.TMDB_API_KEY.trim();
  const url = new URL(`https://api.themoviedb.org/3/${caminho}`);
  url.search = new URLSearchParams({ language: 'pt-BR', ...parametros });
  const headers = { Accept: 'application/json' };
  // Aceita tanto a chave curta (v3) quanto o token de leitura longo (v4).
  if (chave.startsWith('eyJ')) headers.Authorization = `Bearer ${chave}`;
  else url.searchParams.set('api_key', chave);

  const r = await fetch(url.toString(), { headers });
  if (r.status === 401) throw new Erro(500, 'A chave do TMDB está errada. Confira a variável TMDB_API_KEY no Cloudflare.');
  if (r.status === 404) throw new Erro(404, 'Título não encontrado.');
  if (!r.ok) throw new Erro(502, 'A busca de filmes está fora do ar. Tente de novo em instantes.');
  return r.json();
}

/* ---------- Supabase ---------- */

async function db(env, caminho, metodo = 'GET', corpo, prefer) {
  const base = env.SUPABASE_URL.trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  const chave = env.SUPABASE_API_KEY.trim();
  const headers = { apikey: chave, 'Content-Type': 'application/json' };
  if (chave.startsWith('eyJ')) headers.Authorization = `Bearer ${chave}`;
  if (prefer) headers.Prefer = prefer;

  const r = await fetch(`${base}/rest/v1/${caminho}`, {
    method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await r.text();
  if (r.ok) return texto ? JSON.parse(texto) : null;

  let detalhe = {};
  try { detalhe = JSON.parse(texto); } catch { /* resposta sem JSON */ }
  if (r.status === 401) throw new Erro(500, 'A chave do Supabase está errada. Confira a variável SUPABASE_API_KEY no Cloudflare.');
  if (['PGRST205', 'PGRST202', '42P01', '42703', 'PGRST200', 'PGRST204'].includes(detalhe.code)) {
    throw new Erro(500, 'O banco não foi criado ou está desatualizado. Rode o arquivo supabase.sql no Supabase.');
  }
  const e = new Error(`Supabase ${r.status}: ${detalhe.message || texto}`);
  e.codigo = detalhe.code;
  throw e;
}

function conferirConfiguracao(env) {
  const faltando = ['SUPABASE_URL', 'SUPABASE_API_KEY', 'TMDB_API_KEY'].filter((v) => !env[v]);
  if (faltando.length) throw new Erro(500, `Falta configurar no Cloudflare: ${faltando.join(', ')}.`);

  const chave = env.SUPABASE_API_KEY.trim();
  let publica = chave.startsWith('sb_publishable_');
  if (chave.startsWith('eyJ')) {
    try {
      const meio = chave.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      publica = JSON.parse(atob(meio)).role === 'anon';
    } catch { /* o próprio Supabase vai recusar a chave */ }
  }
  if (publica) {
    throw new Erro(500, 'A SUPABASE_API_KEY é a chave pública. Use a chave secreta (secret ou service_role).');
  }
}

/* ---------- Utilidades ---------- */

function validarNome(valor) {
  const nome = String(valor || '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (nome.length < 3 || nome.length > 24) throw new Erro(400, 'O nome precisa ter de 3 a 24 letras.');
  if (!/^[\p{L}\p{N} ._-]+$/u.test(nome) || !chaveDoNome(nome)) {
    throw new Erro(400, 'Use só letras, números e espaços no nome.');
  }
  return nome;
}

function chaveDoNome(nome) {
  return nome.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

function validarPinNovo(valor) {
  const pin = String(valor || '');
  if (!/^\d{4,6}$/.test(pin)) throw new Erro(400, 'O PIN precisa ter de 4 a 6 números.');
  const obvio = /^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin);
  if (obvio) throw new Erro(400, 'Esse PIN é muito fácil de adivinhar. Escolha outro.');
  return pin;
}

function numero(valor) {
  if (!/^\d{1,15}$/.test(String(valor))) throw new Erro(400, 'Pedido inválido.');
  return Number(valor);
}

async function hashDoPin(pin, sal) {
  const te = new TextEncoder();
  const chave = await crypto.subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(sal), iterations: 10000 }, chave, 256);
  return hex(bits);
}

async function sha256(texto) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto)));
}

// Assina um texto com a chave secreta do servidor. Serve para reconhecer um aparelho sem guardar nada dele.
async function assinar(env, texto) {
  const te = new TextEncoder();
  const chave = await crypto.subtle.importKey('raw', te.encode(env.SUPABASE_API_KEY.trim()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', chave, te.encode(texto))).slice(0, 32);
}

function base64url(dados) {
  return btoa(String.fromCharCode(...new Uint8Array(dados))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function aleatorio(bytes) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

function hex(dados) {
  return [...new Uint8Array(dados)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function lerCookie(request, nome) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${nome}=([^;]+)`));
  return m ? m[1] : null;
}

function cookieDeSessao(token, segundos) {
  return `sessao=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${segundos}`;
}

function json(dados, status = 200, extras = {}) {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  for (const [nome, valor] of Object.entries(extras)) for (const v of [].concat(valor)) headers.append(nome, v);
  return new Response(JSON.stringify(dados), { status, headers });
}
