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
const POR_PAGINA = 15;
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

  if (rota === 'POST cadastro') return cadastrar(env, corpo);
  if (rota === 'POST entrar') return entrar(env, corpo);

  const token = lerCookie(request, 'sessao');
  const eu = await usuarioDaSessao(env, token);
  if (rota === 'GET eu') {
    const primeiroAcesso = !eu && !(await temConta(env));
    return json({ usuario: eu, primeiro_acesso: primeiroAcesso });
  }
  if (rota === 'POST sair') {
    if (token) await db(env, `sessoes?token_hash=eq.${await sha256(token)}`, 'DELETE');
    return json({ ok: true }, 200, { 'Set-Cookie': cookieDeSessao('', 0) });
  }
  if (!eu) throw new Erro(401, 'Entre na sua conta para continuar.');

  const id = idTexto ? numero(idTexto) : null;
  switch (rota) {
    case 'GET buscar': return buscar(env, url.searchParams.get('q'));
    case 'GET gerar': return gerar(env, url.searchParams);
    case 'GET feed':
      manutencao(env, ctx);
      return feed(env, eu, url.searchParams);
    case 'GET novidades': return novidades(env, eu, url.searchParams.get('desde'));
    case 'POST avisos': return verAvisos(env, eu);
    case 'POST meu-pin': return trocarMeuPin(env, eu, token, corpo);
    case 'GET robo': return situacaoDoRobo(env, eu);
    case 'POST robo': return comandarRobo(env, eu, corpo);
    case 'GET indicacoes/:id': return umaIndicacao(env, eu, id);
    case 'POST indicacoes': return indicar(env, eu, corpo);
    case 'DELETE indicacoes/:id': return apagar(env, eu, 'indicacoes', id);
    case 'POST indicacoes/:id/curtir': return curtir(env, eu, id, corpo.curtir !== false);
    case 'GET indicacoes/:id/comentarios': return listarComentarios(env, eu, id);
    case 'POST indicacoes/:id/comentarios': return comentar(env, eu, id, corpo);
    case 'POST comentarios/:id/curtir': return curtirComentario(env, eu, id, corpo.curtir !== false);
    case 'GET comentarios': return comentariosRecentes(env, eu, url.searchParams.get('antes'));
    case 'DELETE comentarios/:id': return apagar(env, eu, 'comentarios', id);
    case 'GET usuarios/:id': return perfil(env, id);
    case 'DELETE usuarios/:id': return removerConta(env, eu, id);
    case 'GET usuarios': return listarPessoas(env, eu, url.searchParams.get('q'));
    case 'GET painel': soAdmin(eu); return json(await db(env, 'rpc/resumo_do_painel', 'POST', {}));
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

async function entrar(env, corpo) {
  const chave = chaveDoNome(String(corpo.nome || ''));
  const pin = String(corpo.pin || '');
  const incorreto = new Erro(401, 'Nome ou PIN incorreto.');
  if (!chave || !/^\d{4,6}$/.test(pin)) throw incorreto;

  const [u] = await db(env, `usuarios?nome_chave=eq.${encodeURIComponent(chave)}&robo=is.false&select=id,nome,admin,pin_hash,pin_sal`);
  if (!u) throw incorreto;
  const permitido = await db(env, 'rpc/registrar_tentativa', 'POST', { p_id: u.id });
  if (permitido !== true) {
    throw new Erro(429, 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.');
  }
  if ((await hashDoPin(pin, u.pin_sal)) !== u.pin_hash) throw incorreto;

  await db(env, `usuarios?id=eq.${u.id}`, 'PATCH', { tentativas: 0, bloqueado_ate: null });
  await db(env, `sessoes?expira_em=lt.${new Date().toISOString()}`, 'DELETE');
  return abrirSessao(env, { id: u.id, nome: u.nome, admin: u.admin });
}

async function abrirSessao(env, usuario) {
  const token = aleatorio(32);
  await db(env, 'sessoes', 'POST', {
    token_hash: await sha256(token),
    usuario_id: usuario.id,
    expira_em: new Date(Date.now() + DIAS_DE_SESSAO * 864e5).toISOString(),
  });
  return json({ usuario }, 200, { 'Set-Cookie': cookieDeSessao(token, DIAS_DE_SESSAO * 86400) });
}

async function usuarioDaSessao(env, token) {
  if (!token) return null;
  const [s] = await db(env, `sessoes?token_hash=eq.${await sha256(token)}` +
    `&expira_em=gt.${new Date().toISOString()}&select=usuario:usuarios(id,nome,admin)`);
  return s ? s.usuario : null;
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
  return json({ ok: true });
}

// A própria pessoa troca o PIN, informando o atual. Os outros aparelhos saem da conta.
async function trocarMeuPin(env, eu, token, corpo) {
  const novo = validarPinNovo(corpo.novo);
  if (eu.admin && novo.length < 6) throw new Erro(400, 'A conta do administrador precisa de um PIN de 6 números.');
  const [u] = await db(env, `usuarios?id=eq.${eu.id}&select=pin_hash,pin_sal`);
  if ((await db(env, 'rpc/registrar_tentativa', 'POST', { p_id: eu.id })) !== true) {
    throw new Erro(429, 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.');
  }
  if ((await hashDoPin(String(corpo.atual || ''), u.pin_sal)) !== u.pin_hash) throw new Erro(400, 'O PIN atual está errado.');
  const sal = aleatorio(16);
  await db(env, `usuarios?id=eq.${eu.id}`, 'PATCH',
    { pin_sal: sal, pin_hash: await hashDoPin(novo, sal), tentativas: 0, bloqueado_ate: null });
  await db(env, `sessoes?usuario_id=eq.${eu.id}&token_hash=neq.${await sha256(token)}`, 'DELETE');
  return json({ ok: true });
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

async function feed(env, eu, filtros) {
  let consulta = `feed?order=id.desc&limit=${POR_PAGINA + 1}`;
  const tipo = filtros.get('tipo');
  if (tipo === 'filme' || tipo === 'serie') consulta += `&tipo=eq.${tipo}`;
  if (filtros.get('usuario')) consulta += `&usuario_id=eq.${numero(filtros.get('usuario'))}`;
  if (filtros.get('antes')) consulta += `&id=lt.${numero(filtros.get('antes'))}`;

  const [linhas, avisos] = await Promise.all([
    db(env, consulta),
    filtros.get('antes') ? null : db(env, 'rpc/contar_avisos', 'POST', { p_id: eu.id }),
  ]);
  const itens = linhas.slice(0, POR_PAGINA);
  await marcarCurtidas(env, eu, itens);
  return json({ itens, tem_mais: linhas.length > POR_PAGINA, avisos });
}

async function marcarCurtidas(env, eu, itens) {
  if (itens.length) {
    const minhas = await db(env, `curtidas?usuario_id=eq.${eu.id}` +
      `&indicacao_id=in.(${itens.map((i) => i.id).join(',')})&select=indicacao_id`);
    const curtidas = new Set(minhas.map((c) => c.indicacao_id));
    for (const i of itens) i.curti = curtidas.has(i.id);
  }
}

async function umaIndicacao(env, eu, id) {
  const itens = await db(env, `feed?id=eq.${id}`);
  if (!itens.length) throw new Erro(404, 'Essa indicação já saiu do ar.');
  await marcarCurtidas(env, eu, itens);
  return json({ item: itens[0] });
}

// Consulta leve que o app faz de tempos em tempos: tem indicação nova? tem aviso novo?
async function novidades(env, eu, desde) {
  const [novas, avisos] = await Promise.all([
    db(env, `feed?id=gt.${numero(desde || 0)}&usuario_id=neq.${eu.id}&select=id&limit=20`),
    db(env, 'rpc/contar_avisos', 'POST', { p_id: eu.id }),
  ]);
  return json({ novas: novas.length, avisos });
}

async function verAvisos(env, eu) {
  const [u] = await db(env, `usuarios?id=eq.${eu.id}&select=avisos_vistos_em`);
  const itens = await db(env, 'rpc/avisos', 'POST', { p_id: eu.id });
  for (const a of itens) a.novo = new Date(a.criado_em) > new Date(u.avisos_vistos_em);
  // Marca até o aviso mais recente que foi mostrado, para não perder um que chegue agora.
  if (itens.length) await db(env, `usuarios?id=eq.${eu.id}`, 'PATCH', { avisos_vistos_em: itens[0].criado_em });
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

async function indicar(env, eu, corpo) {
  if (corpo.tipo !== 'filme' && corpo.tipo !== 'serie') throw new Erro(400, 'Escolha um filme ou uma série.');
  const tmdbId = numero(corpo.tmdb_id);
  const texto = String(corpo.texto || '').trim();
  if (texto.length > 500) throw new Erro(400, 'O texto pode ter no máximo 500 letras.');

  // Os dados vêm direto do TMDB, então ninguém consegue publicar capa ou título falso.
  const d = await tmdb(env, ...detalhes(corpo.tipo, tmdbId));
  await apagarAntigos(env); // libera o título se a indicação anterior já venceu
  let criada;
  try {
    [criada] = await db(env, 'indicacoes?select=id', 'POST', {
      ...ficha(d, corpo.tipo),
      usuario_id: eu.id,
      texto,
    }, 'return=representation');
  } catch (e) {
    if (e.codigo === '23505') throw new Erro(409, 'Você já indicou esse título.');
    throw e;
  }
  const [item] = await db(env, `feed?id=eq.${criada.id}`);
  return json({ item: { ...item, curti: false } }, 201);
}

async function curtir(env, eu, id, quer) {
  if (quer) {
    await comIndicacao(db(env, 'curtidas?on_conflict=indicacao_id,usuario_id', 'POST',
      { indicacao_id: id, usuario_id: eu.id }, 'resolution=ignore-duplicates'));
  } else {
    await db(env, `curtidas?indicacao_id=eq.${id}&usuario_id=eq.${eu.id}`, 'DELETE');
  }
  const [i] = await db(env, `feed?id=eq.${id}&select=total_curtidas`);
  if (!i) throw new Erro(404, 'Essa indicação foi apagada.');
  return json({ curti: quer, total: i.total_curtidas });
}

async function listarComentarios(env, eu, id) {
  const [linhas, minhas] = await Promise.all([
    db(env, `conversas?indicacao_id=eq.${id}&order=id.desc&limit=300`),
    db(env, `curtidas_comentarios?usuario_id=eq.${eu.id}&select=comentario_id,comentarios!inner(indicacao_id)` +
      `&comentarios.indicacao_id=eq.${id}`),
  ]);
  const curtidos = new Set(minhas.map((c) => c.comentario_id));
  return json({ itens: linhas.reverse().map((c) => ({ ...c, curti: curtidos.has(c.id) })) });
}

async function curtirComentario(env, eu, id, quer) {
  const [ativo] = await db(env, `conversas?id=eq.${id}&select=id`);
  if (!ativo) throw new Erro(404, 'Esse comentário já saiu do ar.');
  if (quer) {
    await db(env, 'curtidas_comentarios?on_conflict=comentario_id,usuario_id', 'POST',
      { comentario_id: id, usuario_id: eu.id }, 'resolution=ignore-duplicates');
  } else {
    await db(env, `curtidas_comentarios?comentario_id=eq.${id}&usuario_id=eq.${eu.id}`, 'DELETE');
  }
  const [c] = await db(env, `conversas?id=eq.${id}&select=total_curtidas`);
  return json({ curti: quer, total: c ? c.total_curtidas : 0 });
}

// Todos os comentários no ar, para o painel do administrador.
async function comentariosRecentes(env, eu, antes) {
  soAdmin(eu);
  const itens = await db(env, `comentarios?criado_em=gt.${limite()}&order=id.desc&limit=31` +
    (antes ? `&id=lt.${numero(antes)}` : '') +
    '&select=id,texto,criado_em,usuario:usuarios(id,nome),indicacao:indicacoes(titulo)');
  return json({ itens: itens.slice(0, 30), tem_mais: itens.length > 30 });
}

async function comentar(env, eu, id, corpo) {
  const texto = String(corpo.texto || '').trim();
  if (!texto) throw new Erro(400, 'Escreva alguma coisa antes de enviar.');
  if (texto.length > 500) throw new Erro(400, 'O comentário pode ter no máximo 500 letras.');
  const [ativa] = await db(env, `feed?id=eq.${id}&select=id`);
  if (!ativa) throw new Erro(404, 'Essa indicação já saiu do ar.');

  const novo = { indicacao_id: id, usuario_id: eu.id, texto };
  if (corpo.resposta_a) {
    const [alvo] = await db(env, `conversas?id=eq.${numero(corpo.resposta_a)}&indicacao_id=eq.${id}&select=id,resposta_a,usuario_id`);
    if (!alvo) throw new Erro(404, 'O comentário que você ia responder já saiu do ar.');
    novo.resposta_a = alvo.resposta_a || alvo.id; // as respostas ficam todas no mesmo nível
    novo.resposta_para = alvo.usuario_id;
  }
  const [c] = await comIndicacao(db(env, 'comentarios?select=id,indicacao_id,resposta_a,texto,criado_em,usuario_id', 'POST',
    novo, 'return=representation'));
  return json({ item: { ...c, usuario_nome: eu.nome, total_curtidas: 0, curti: false } }, 201);
}

async function apagar(env, eu, tabela, id) {
  const dono = eu.admin ? '' : `&usuario_id=eq.${eu.id}`;
  const apagados = await db(env, `${tabela}?id=eq.${id}${dono}&select=id`, 'DELETE', undefined, 'return=representation');
  if (!apagados.length) throw new Erro(404, 'Não foi possível apagar.');
  return json({ ok: true });
}

function apagarAntigos(env) {
  return db(env, 'rpc/apagar_antigos', 'POST', {});
}

function limite() {
  return new Date(Date.now() - DIAS_NO_AR * 864e5).toISOString();
}

async function comIndicacao(promessa) {
  try {
    return await promessa;
  } catch (e) {
    if (e.codigo === '23503') throw new Erro(404, 'Essa indicação foi apagada.');
    throw e;
  }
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

function json(dados, status = 200, headers = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}
