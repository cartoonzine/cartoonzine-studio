#!/usr/bin/env node
/**
 * 🔗 Link Sidechain — o robô que mantém os ENVIOS (GitHub Actions, a cada 6 h).
 *
 *   node tools/sidechain.mjs                 roda todos os envios ligados
 *   node tools/sidechain.mjs --envio cartoons-br
 *   node tools/sidechain.mjs --simular       mostra o resultado sem gravar
 *   node tools/sidechain.mjs --max 3000      teste no máximo N links por rodada (padrão 4000)
 *
 * Lê   sidechain/envios.json              (salvo pelo Link Edit → 🔗 Sidechain; um envio pode ter várias listas)
 * Grava listas/sc-<coleção>[-<país>].json e .m3u   uma lista pronta por coleção (e por país no TVzine/rádios)
 *       listas/sidechain-fontes.json      as fontes para o Cloud (lidas via "fontesDoStudio" do sources.json)
 *       listas/<envio>.json e .m3u        lista AVULSA do envio (se pedir): link fixo para outros players (as antigas Receitas)
 *       listas/avulsas.json               índice das listas avulsas
 *       sidechain/estado.json             relatório de cada envio (novos, pendentes, destinos), histórico dos testes
 *                                         e a última lista boa de cada envio (proteção)
 *                                         e o que cada envio já viu (vistos: para marcar o que é NOVO)
 *
 * Proteção: se a lista de um envio não abrir, vier vazia ou encolher mais da metade de uma vez,
 * o robô usa a última versão boa daquele envio e avisa — nunca apaga tudo por causa de um site fora do ar.
 * Teste: canais, Desenhos 24H e rádios são testados (morto sai; "bloqueado" fica — o robô roda nos EUA).
 * Vídeos (cartoons, animes, filmes, séries) não são testados, a não ser que o envio peça (soVivos: true).
 * TMDB (envio com tmdb: true e o secret TMDB_TOKEN): capa, banner, sinopse, gênero e nota dos vídeos — uma busca por
 * série ou filme, guardada 30 dias (sem achar: 7 dias), no máximo 200 buscas por rodada (--max-tmdb).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { RAIZ, lerArgs, lerConfig, chavesExternas, Core } from './lib.mjs';
import { baixarLista, testarCanal } from './linkedit-rede.mjs';

const L = createRequire(import.meta.url)('../core/linkedit-core.js');
const args = lerArgs(process.argv.slice(2));
const ARQ = path.join(RAIZ, 'sidechain', 'envios.json');
const ESTADO = path.join(RAIZ, 'sidechain', 'estado.json');
const SAIDA = path.join(RAIZ, 'listas');
const MAX = parseInt(args.max || '4000', 10);
const VEZES = 16;
// o pesado NÃO vai para o git: a última versão boa de cada lista e os "vistos" ficam no cache do GitHub Actions
// (sidechain/.cache, restaurado e salvo pelo workflow). O estado.json fica pequeno (o painel abre rápido).
const CACHE = path.join(RAIZ, 'sidechain', '.cache');
const ARQ_TMDB = path.join(RAIZ, 'sidechain', 'tmdb.json');            // formato antigo (um arquivo só): só lido, para migrar
// TMDB em 16 partes (sidechain/tmdb/tmdb-00.json … tmdb-15.json): um arquivo só já passava de 50 MB e,
// crescendo, chegaria aos 100 MB que o GitHub recusa (o robô pararia de publicar). O painel lê as 16 juntas.
const DIR_TMDB = path.join(RAIZ, 'sidechain', 'tmdb');
const PARTES_TMDB = 16;
const parteTmdb = (k) => { let h = 2166136261; for (let i = 0; i < k.length; i++) { h ^= k.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % PARTES_TMDB; };
function lerTmdbGuardado() {
    const t = Object.assign({}, lerJSON(ARQ_TMDB, {}));
    try { for (const f of fs.readdirSync(DIR_TMDB)) if (/^tmdb-\d+\.json$/.test(f)) Object.assign(t, lerJSON(path.join(DIR_TMDB, f), {})); } catch (e) { /* ainda não existe */ }
    return t;
}
// relógio: o workflow tem 45 min; o robô se organiza para terminar e gravar antes disso
const INICIO = Date.now();
const MINUTOS = parseFloat(args.minutos || process.env.SC_MINUTOS || '36');
const ATE = INICIO + MINUTOS * 60e3;
const passou = () => ((Date.now() - INICIO) / 60e3).toFixed(1) + ' min';
const hashLink = (u) => { let h = 2166136261; for (let i = 0; i < u.length; i++) { h ^= u.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

const lerJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const config = lerConfig();
if (config.categoriasCanais) L.usarCategorias(config.categoriasCanais);
const pub = config.publicacao || {};
const linkPublico = (arq) => pub.repo ? `https://raw.githubusercontent.com/${pub.repo}/${pub.branch || 'main'}/listas/${arq}` : 'listas/' + arq;
const cols = L.colecoesSidechain(config);

const dados = lerJSON(ARQ, { envios: [] });
const envios = (dados.envios || []).filter(e => e && e.id && (e.url || (e.listas || []).length) && e.ativo !== false && (!args.envio || e.id === args.envio)).map(e => L.envioPadrao(e));
if (!envios.length) { console.log('Nenhum envio ligado em sidechain/envios.json.'); process.exit(0); }
const estado = lerJSON(ESTADO, {});
estado.links = estado.links || {}; estado.envios = estado.envios || {};
// versões antigas guardavam tudo no estado.json (passava de 100 MB): migra para o cache / tmdb.json
fs.mkdirSync(CACHE, { recursive: true });
const ultimoDe = (u) => lerJSON(path.join(CACHE, 'ultimo-' + hashLink(u) + '.json'), null) || (estado.ultimo && estado.ultimo[u]) || [];
const vistosCache = lerJSON(path.join(CACHE, 'vistos.json'), null) || estado.vistos || {};
estado.tmdb = Object.assign({}, estado.tmdb || {}, lerTmdbGuardado());
delete estado.ultimo; delete estado.vistos;
const novoUltimo = {};
// os "vistos" moram no estado do robô (o envios.json é só seu: o robô nunca grava nele)
envios.forEach(e => { e.vistos = vistosCache[e.id] || {}; e._globais = dados.regrasGlobais || []; e._sep = dados.separacoes || {}; });
// o que já está cadastrado na Studio (dist/indice-painel.json): para não mandar de novo para a mesma coleção
const mapaStudio = L.mapaStudio(lerJSON(path.join(RAIZ, 'dist', 'indice-painel.json'), []));
const antes = {};          // envio → { chave: { nome, url } } da rodada anterior (para "saíram" e "mudaram de link")

async function emLotes(itens, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => { while (i < itens.length) { const k = i++; await fn(itens[k], k); } }));
}
// só o que importa do canal para guardar como "última versão boa" (o arquivo não pode crescer demais)
const enxuto = (c) => { const o = {}; for (const k of ['d', 'nome', 'nomeOriginal', 'url', 'logo', 'grupo', 'tvgId', 'pais', 'idioma', 'tipo', 'qualidade', 'formato', 'chave', 'id', 'headers', 'epgGuia', 'tvgNome', 'lista']) if (c[k] != null && c[k] !== '' && !(k === 'headers' && !Object.keys(c[k]).length)) o[k] = c[k]; return o; };

const lotes = [];
const linksAuto = {};      // partes automáticas achadas nesta rodada (por envio)
let testados = 0;
for (const envio of envios) {
    // cada link do envio (o principal + as outras listas) tem a SUA última versão boa
    antes[envio.id] = {};
    const ults = new Map(L.linksDoEnvio(envio).map(u => [u, ultimoDe(u)]));
    ults.forEach(l => l.forEach(c => { const k = c.chave || L.chaveDe(c); antes[envio.id][k] = { nome: c.nome, url: c.url }; }));
    let canais = [], mantido = false;
    const erros = [];
    // links: os fixos e, depois, as PARTES que a fonte tiver hoje (animes-2.json, -3…) até a 1ª que não existe (404).
    // A fonte junta/separa as partes sozinha: parte que sumiu não é erro (antes ficava "HTTP 404" e a versão velha
    // dela continuava entrando, repetindo o que já veio no arquivo principal).
    const fixos = L.linksFixosDoEnvio(envio), parteDe = L.parteAuto(envio);
    let nParte = 1, totalAntes = 0, totalAgora = 0;
    const proximo = () => fixos.length ? fixos.shift() : (parteDe && nParte < L.PARTES_MAX ? parteDe(++nParte) : null);
    const ehParte = (u) => !!parteDe && !fixos.includes(u) && u !== envio.url;
    linksAuto[envio.id] = [];
    for (let u = proximo(); u; u = proximo()) {
        const auto = ehParte(u);
        if (auto && !ults.has(u)) ults.set(u, ultimoDe(u));
        const ult = ults.get(u) || [];
        let parte;
        try {
            let texto;
            try { ({ texto } = await baixarLista(u)); }
            catch (e) { if (auto && /HTTP 404/.test(e.message)) break; throw e; }    // acabaram as partes
            if (auto) linksAuto[envio.id].push(u);
            parte = L.lerLista(texto, envio.nome).canais;
            if (!parte.length) throw new Error('a lista veio vazia');
            // com partes, a fonte pode passar itens de uma parte para outra: o encolhimento é conferido no total (abaixo)
            if (!parteDe && ult.length >= 20 && parte.length < ult.length * 0.5) throw new Error(`a lista encolheu de ${ult.length} para ${parte.length} itens de uma vez`);
            totalAntes += ult.length; totalAgora += parte.length;
            // 🆕 quando o item apareceu na lista pela 1ª vez (d): herda da rodada anterior; o que é novo ganha a data de hoje.
            // Lista vista pela 1ª vez (sem rodada anterior) não ganha data: tudo dela seria "novo" de uma vez.
            { const antes = new Map(ult.map(x => [x.url, x.d])), hojeD = new Date().toISOString().slice(0, 10);
              for (const c of parte) { const d = antes.has(c.url) ? antes.get(c.url) : (ult.length ? hojeD : undefined); if (d) c.d = d; } }
            // a última versão boa vai direto para o cache (não fica segurando centenas de milhares de itens na memória)
            if (!args.simular) fs.writeFileSync(path.join(CACHE, 'ultimo-' + hashLink(u) + '.json'), JSON.stringify(parte.map(enxuto)));
            novoUltimo[u] = true;
        } catch (e) {
            erros.push((L.linksDoEnvio(envio).length > 1 || parteDe ? u.split('/').pop() + ': ' : '') + e.message);
            parte = ult.map(c => L.completar(Object.assign({}, c)));
            mantido = true;
        }
        for (const c of parte) canais.push(c);   // sem push(...parte): lista enorme estoura a pilha
    }
    if (parteDe && !mantido && totalAntes >= 20 && totalAgora < totalAntes * 0.5) {
        // todas as partes juntas encolheram demais: fica a última versão boa de tudo (as partes que vieram antes)
        erros.push(`a lista encolheu de ${totalAntes} para ${totalAgora} itens de uma vez`);
        canais = []; mantido = true;
        for (const [, l] of ults) for (const c of l) canais.push(L.completar(Object.assign({}, c)));
    }
    const erro = erros.join(' · ');
    console.log(`\n🔗 ${envio.nome} (${envio.id}) → ${envio.tipoLista === 'mista' ? 'lista mista (' + (envio.rotas || []).length + ' rotas por grupo)' : envio.destino && envio.destino.colecao ? L.destinoTexto(envio.destino, cols) : 'só lista avulsa'} · ${canais.length} itens${mantido ? ` · ⚠ usando a última versão boa (${erro})` : ''}`);
    canais.forEach(c => L.aplicarAjustesEnvio(c, envio));
    // testa só o que vai para canais/24H/rádios (ou tudo, se o envio pedir)
    envio._mapaGrupos = L.mapaGrupos(envio);
    const precisa = canais.filter(c => {
        if (!L.passaFiltros(c, envio)) return false;
        const r = L.rotaDe(c, envio);
        if (r.destino === 'ignorar') return false;
        if (!r.destino) return envio.avulsa && (envio.soVivos != null ? envio.soVivos : !L.ehVideo(c));
        const col = cols.find(x => x.id === r.destino.colecao);
        if (col && col.tipo !== 'video' && L.ehVideo(c)) return false;   // vídeo numa coleção de canais nem sai: não testa
        return envio.soVivos != null ? envio.soVivos : (col && col.tipo !== 'video');
    });
    delete envio._mapaGrupos;
    const hoje = Date.now();
    const urls = [...new Set(precisa.map(c => c.url))];
    const pendentes = urls.filter(u => !(estado.links[u] && hoje - estado.links[u].em < 60 * 60e3)).slice(0, Math.max(0, MAX - testados));
    const porUrl = new Map(precisa.map(c => [c.url, c]));
    const ateTeste = Math.min(ATE - 20 * 60e3, Date.now() + 12 * 60e3);   // testes: no máximo 12 min, e sobra tempo para o resto
    if (pendentes.length) console.log(`  🧪 testando ${pendentes.length} links… (${passou()})`);
    let feitos = 0;
    await emLotes(pendentes, VEZES, async (u) => {
        if (Date.now() > ateTeste) return;
        if (++feitos % 500 === 0) console.log(`     ${feitos}/${pendentes.length} testados (${passou()})`);
        const c = porUrl.get(u);
        const t = await testarCanal(u, { modo: 'rapido', ua: c.headers && c.headers['User-Agent'], referer: c.headers && c.headers.Referer, timeout: 10000 }).catch(e => ({ status: 'morto', motivo: e.message }));
        const e = estado.links[u] || { h: [] };
        e.h = (e.h || []).concat(t.status !== 'morto').slice(-10);
        e.st = t.status; e.ms = t.ms; e.em = hoje;
        if (t.ua) e.ua = t.ua;
        estado.links[u] = e;
        testados++;
    });
    canais.forEach(c => {
        const e = estado.links[c.url];
        if (!e) return;
        c.teste = { status: e.st, ms: e.ms };
        c.historico = e.h.slice();
        if (e.ua) c.headers = Object.assign({}, c.headers, { 'User-Agent': e.ua });
    });
    lotes.push({ envio, canais, mantido, erro });
}

// 🔎 TMDB: capa, banner, sinopse, gênero e nota dos vídeos dos envios que pedem (uma busca por série/filme, guardada 30 dias)
const TMDB = chavesExternas().tmdb;
// até 3.000 títulos por rodada, 6 de cada vez, e no máximo 25 min (o resto fica para a próxima rodada)
const MAX_TMDB = parseInt(args['max-tmdb'] || process.env.SC_MAX_TMDB || '3000', 10);
const VEZES_TMDB = parseInt(args['vezes-tmdb'] || '6', 10);
const ATE_TMDB = Math.min(Date.now() + parseFloat(args['minutos-tmdb'] || '25') * 60e3, ATE - 4 * 60e3);
let buscasTmdb = 0;
const statsTmdb = {};
// quem você pediu agora ("🤖 completar agora") vai primeiro
const ordemTmdb = lotes.filter(l => l.envio.tmdb).sort((a, b) => String(b.envio.tmdbPedidoEm || '').localeCompare(String(a.envio.tmdbPedidoEm || '')));
for (const { envio, canais } of ordemTmdb) {
    if (!TMDB) { console.log(`  ⚠ ${envio.nome}: TMDB ligado, mas sem a chave (secret TMDB_TOKEN do repositório)`); statsTmdb[envio.id] = { semChave: true }; continue; }
    const porChave = new Map();
    canais.filter(c => L.ehVideo(c) && L.passaFiltros(c, envio)).forEach(c => { const k = L.chaveTMDB(c); if (!porChave.has(k)) porChave.set(k, []); porChave.get(k).push(c); });
    // v2 = já com a "Imagem da tela de prévia": as buscas guardadas antes dela são refeitas uma vez
    // v3 = escolhe o resultado pelo título exato (não o 1º da lista): as buscas pelo NOME feitas antes são refeitas uma vez
    const velho = (g, k) => !g || Date.now() - (g.em || 0) > (g.dados ? 30 : 7) * 86400e3 || (g.dados && !g.v) || (g.dados && !/^id\|/.test(k) && (g.v || 0) < 3);
    const fila = [...porChave.keys()].filter(k => velho(estado.tmdb[k], k));
    if (fila.length) console.log(`  🔎 ${envio.nome}: ${fila.length} títulos para buscar no TMDB… (${passou()})`);
    await emLotes(fila, VEZES_TMDB, async (k) => {
        if (buscasTmdb >= MAX_TMDB || Date.now() > ATE_TMDB) return;
        if (++buscasTmdb % 200 === 0) console.log(`     ${buscasTmdb} buscas (${passou()})`);
        try { const r = await Core.completarItem(L.pedidoTMDB(porChave.get(k)[0]), { tmdb: TMDB, omdb: chavesExternas().omdb, tipoColecao: 'video' }); const dd = L.dadosDoTMDB(r.item); if (dd && !/^id\|/.test(k)) dd.porBusca = true; estado.tmdb[k] = { em: Date.now(), v: 3, dados: dd }; }
        catch (e) { estado.tmdb[k] = { em: Date.now(), dados: null }; }
    });
    const st = { titulos: porChave.size, achados: 0, semAchar: 0, faltam: 0 };
    for (const [k, lista] of porChave) {
        const g = estado.tmdb[k];
        if (!g) st.faltam++; else if (g.dados) { st.achados++; if (!/^id\|/.test(k)) g.dados.porBusca = true; lista.forEach(c => L.aplicarTMDB(c, g.dados)); } else st.semAchar++;
    }
    statsTmdb[envio.id] = st;
    console.log(`  🔎 ${envio.nome}: TMDB ${st.achados} achados · ${st.semAchar} sem achar · ${st.faltam} para a próxima rodada (de ${st.titulos} títulos)`);
}
if (buscasTmdb) console.log(`\n🔎 TMDB: ${buscasTmdb} busca(s) nesta rodada`);

console.log(`\n📦 montando as listas… (${passou()})`);
const { saidas, relatorios, avulsas, reservasStudio, copias } = L.montarSidechain(lotes, config, { studio: mapaStudio });
const fontes = [];
// 🎬 Vitrine: as obras do Sidechain que você pôs no banner (Studio → Vitrine grava sidechain/destaques.json)
const destaquesSC = new Map();          // colecao → Map(chave → ordem)
for (const d of (lerJSON(path.join(RAIZ, 'sidechain', 'destaques.json'), {}) || {}).itens || []) {
    if (!d || !d.colecao || !d.k) continue;
    if (!destaquesSC.has(d.colecao)) destaquesSC.set(d.colecao, new Map());
    destaquesSC.get(d.colecao).set(d.k, d.ordem || null);
}
// 🖼️ Banner fixo (Studio → Vitrine → Banner fixo): imagem e altura do fundo do topo de cada obra; vale mais que a ficha
const fundosSC = (lerJSON(path.join(RAIZ, 'sidechain', 'fundos.json'), {}) || {}).itens || {};
const vitrineSC = new Map();            // obra → linha do índice leve que a Vitrine do Studio lê (listas/vitrine-sidechain.json)
const TMDB_IMG = 'https://image.tmdb.org/t/p/';
let nDestaques = 0;
// lista grande vira PARTES de até ~35 MB (o GitHub recusa arquivo de mais de 100 MB). Uma série nunca é partida ao meio.
// JSON compacto, um item por linha (o git guarda só as linhas que mudaram). M3U só onde o Cloud usa (Desenhos 24H).
const MAX_PARTE = parseFloat(args['mb-parte'] || '35') * 1e6;
// cada parte é gravada assim que fica pronta (antes todas ficavam juntas na memória até o fim → "heap out of memory")
if (!args.simular) fs.mkdirSync(SAIDA, { recursive: true });
const antigas = new Set((lerJSON(path.join(SAIDA, 'sidechain-fontes.json'), []) || []).map(f => String(f.url || '').split('/').pop().replace(/\.(json|m3u)$/, '')));
const feitos = new Set();
function gravarParte(chave, json, m3u) {
    if (args.simular) return;
    fs.writeFileSync(path.join(SAIDA, chave + '.json'), json);
    if (m3u) fs.writeFileSync(path.join(SAIDA, chave + '.m3u'), m3u);
    else fs.rmSync(path.join(SAIDA, chave + '.m3u'), { force: true });      // vídeo/canais: o Cloud lê o JSON
    feitos.add(chave); antigas.delete(chave);
}
for (const s of saidas) {
    const col = cols.find(c => c.id === s.colecao);
    const dSC = destaquesSC.get(s.colecao);
    const naVitrine = ['video', 'canal24h'].includes(col.tipo);
    const objs = L.objetosJSON(s.itens).map((o, i) => {
        const k = L.chaveVitrineSC(o);
        if (dSC && dSC.has(k)) { o.destaque = true; if (dSC.get(k)) o.destaqueOrdem = dSC.get(k); nDestaques++; }
        const fz = fundosSC[s.colecao + '|' + k];
        if (fz) {
            if (fz.fundoImagem === 'banner') o.bgImg = 'banner'; else if (fz.fundoImagem === 'capa') delete o.bgImg;
            const n = fz.posFundo === '' || fz.posFundo == null ? NaN : +fz.posFundo;
            if (Number.isFinite(n)) o.bgPosY = Math.max(0, Math.min(100, Math.round(n))); else delete o.bgPosY;
        }
        if (naVitrine) {
            const vk = s.colecao + '|' + k, img = o.bannerThumb || o.thumb || '';
            const v = vitrineSC.get(vk);
            const cur = (u) => String(u || '').replace(TMDB_IMG, '~');
            if (v) { if (o.serie) v[6]++; if (!v[4] && img) { v[4] = cur(img); v[5] = o.bannerThumb ? 1 : 0; } if (!v[7] && o.thumb) v[7] = cur(o.thumb); if (!v[8] && o.bannerThumb) v[8] = cur(o.bannerThumb); }
            // [chave, coleção, nome, ano, imagem (banner ou capa; "~" = TMDB), tem banner, episódios, capa, banner, altura do fundo, fundo = banner]
            else vitrineSC.set(vk, [k, s.colecao, o.serie || o.title || o.name, o.year || 0, cur(img), o.bannerThumb ? 1 : 0, o.serie ? 1 : 0,
                cur(o.thumb), cur(o.bannerThumb), Number.isFinite(+o.bgPosY) && o.bgPosY !== '' && o.bgPosY != null ? +o.bgPosY : null, o.bgImg === 'banner' ? 1 : 0]);
        }
        return { i, txt: JSON.stringify(o), grupo: o.serie ? 's|' + o.serie : 'i|' + i };     // o objeto em si não fica guardado (só o texto)
    });
    const grupos = new Map(); objs.forEach(x => { if (!grupos.has(x.grupo)) grupos.set(x.grupo, []); grupos.get(x.grupo).push(x); });
    const partes = [[]]; let tam = 0;
    for (const g of grupos.values()) {
        const t = g.reduce((n, x) => n + x.txt.length + 2, 0);
        if (tam && tam + t > MAX_PARTE) { partes.push([]); tam = 0; }
        partes[partes.length - 1].push(...g); tam += t;
    }
    const usaM3U = (col.fonteCloud || {}).tipo === 'vod_m3u';
    partes.forEach((p, n) => {
        const sp = Object.assign({}, s, { chave: s.chave + (n ? '-' + (n + 1) : '') });
        gravarParte(sp.chave, '[\n' + p.map(x => x.txt).join(',\n') + '\n]\n', usaM3U ? L.gerarM3U(p.map(x => s.itens[x.i])) : null);
        const f = L.fonteDaSaida(sp, col, linkPublico);
        if (partes.length > 1) f.nome += ` · parte ${n + 1}/${partes.length}`;
        fontes.push(f);
        console.log(`  📦 ${sp.chave}: ${p.length} itens${s.pais ? ' · país ' + s.pais : ''}${partes.length > 1 ? ` (parte ${n + 1}/${partes.length})` : ''}`);
    });
    s.itens = null;          // já gravado: libera a memória (o resto do robô só usa a chave e o balanço da saída)
}
if (args.simular) { console.log('\n(simulação: nada foi gravado)'); process.exit(0); }

// saída que ficou vazia (todo mundo foi desviado/ignorado) ou parte que sobrou: sai do Cloud
for (const f of fs.readdirSync(SAIDA)) { const k = f.replace(/\.(json|m3u)$/, ''); if (/^sc-/.test(k) && !feitos.has(k)) antigas.add(k); }
for (const k of antigas) if (/^sc-/.test(k)) { fs.rmSync(path.join(SAIDA, k + '.json'), { force: true }); fs.rmSync(path.join(SAIDA, k + '.m3u'), { force: true }); }
fs.writeFileSync(path.join(SAIDA, 'sidechain-fontes.json'), JSON.stringify(fontes, null, 2) + '\n');
// 🎬 índice leve das obras para a Vitrine do Studio (buscar e pôr no banner sem baixar as listas inteiras)
fs.writeFileSync(path.join(SAIDA, 'vitrine-sidechain.json'), JSON.stringify({ v: 1, em: new Date().toISOString(), img: TMDB_IMG, itens: [...vitrineSC.values()] }) + '\n');
if (destaquesSC.size) console.log(`  🎬 ${nDestaques} item(ns) marcados como destaque do banner (sidechain/destaques.json)`);
// 🧬 o que já estava cadastrado na Studio não some: os links viram reserva do item de lá (o build da Studio junta)
fs.writeFileSync(path.join(SAIDA, 'sc-reservas.json'), JSON.stringify(reservasStudio || {}, null, 1) + '\n');
// 🧬 relatório de cópias (informativo): o painel mostra em Sidechain → 🧬 Cópias e nos cards da Saída
fs.writeFileSync(path.join(RAIZ, 'sidechain', 'copias.json'), JSON.stringify({ em: new Date().toISOString(), colecoes: copias || {} }) + '\n');
{ const n = Object.values(copias || {}).reduce((t, a) => t + a.length, 0); if (n) console.log(`  🧬 ${n} títulos chegaram repetidos (viraram reserva) — veja em Sidechain → 🧬 Cópias`); }
if (Object.keys(reservasStudio || {}).length) console.log(`  🧬 ${Object.keys(reservasStudio).length} itens da Studio ganharam reservas do Sidechain`);
// listas avulsas (as antigas Receitas): M3U/JSON com link fixo, para usar em outros players
const indiceAv = lerJSON(path.join(SAIDA, 'avulsas.json'), { listas: [] });
for (const a of avulsas) {
    const res = (c) => c.reservas.length;
    fs.writeFileSync(path.join(SAIDA, a.id + '.m3u'), L.gerarM3U(a.itens));
    fs.writeFileSync(path.join(SAIDA, a.id + '.json'), L.gerarJSON(a.itens));
    indiceAv.listas = (indiceAv.listas || []).filter(x => x.id !== a.id).concat({ id: a.id, nome: a.nome, total: a.itens.length, comReserva: a.itens.filter(res).length,
        atualizadaEm: new Date().toISOString(), m3u: linkPublico(a.id + '.m3u'), json: linkPublico(a.id + '.json') });
}
indiceAv.listas = (indiceAv.listas || []).filter(x => (dados.envios || []).some(e => e.id === x.id && e.avulsa));
fs.writeFileSync(path.join(SAIDA, 'avulsas.json'), JSON.stringify(indiceAv, null, 1) + '\n');

// relatório + vistos (para o NOVO da próxima rodada) + última versão boa
const quando = new Date().toISOString();
for (const { envio, canais, mantido } of lotes) {
    const rel = relatorios[envio.id];
    const sairam = L.marcarVistos(envio, canais);
    const ant = estado.envios[envio.id] || {};
    // comparar com a rodada anterior: o que saiu e o que mudou de link
    const ant0 = antes[envio.id] || {}, agora = new Map(canais.map(c => [L.chaveSC(c), c]));
    const sairamItens = Object.keys(ant0).length ? Object.entries(ant0).filter(([k]) => !agora.has(k)).map(([, x]) => x.nome) : [];
    const mudaramLink = Object.entries(ant0).filter(([k, x]) => agora.has(k) && agora.get(k).url !== x.url).map(([k, x]) => ({ nome: x.nome, de: x.url, para: agora.get(k).url }));
    const enviados = Object.values(rel.porDestino).reduce((a, b) => a + b, 0);
    const hist = (ant.historico || []).concat({ em: quando, total: rel.total, enviados, mortos: rel.mortos, novos: rel.novos.length, sairam: sairamItens.length, mudaram: mudaramLink.length, pendentes: rel.pendentes.length, mantido: rel.mantido }).slice(-30);
    estado.envios[envio.id] = Object.assign({}, rel, { em: quando, sairam, novos: rel.novos.slice(0, 300), pendentes: rel.pendentes.slice(0, 1000),
        sairamItens: sairamItens.slice(0, 300), mudaramLink: mudaramLink.slice(0, 300), historico: hist, tmdb: statsTmdb[envio.id] || undefined, tmdbPedidoEm: envio.tmdbPedidoEm || undefined });
    console.log(`  ✓ ${envio.nome}: ${Object.entries(rel.porDestino).map(([k, n]) => `${n} → ${k}`).join(' · ') || 'nada enviado'}${rel.novos.length ? ` · ${rel.novos.length} novos` : ''}${rel.pendentes.length ? ` · ${rel.pendentes.length} esperando revisão` : ''}`);
}
// última versão boa de cada link: no cache do Actions (links que nenhum envio usa mais saem)
const usados = new Set((dados.envios || []).flatMap(e => {
    const en = L.envioPadrao(e), p = L.parteAuto(en), r = L.linksDoEnvio(en);
    if (p) for (let n = 2; n <= L.PARTES_MAX; n++) r.push(p(n));      // partes que vierem a existir (ou que voltarem)
    return r;
}));
const vivos = new Set([...usados].map(u => 'ultimo-' + hashLink(u) + '.json'));
for (const f of fs.readdirSync(CACHE)) if (/^ultimo-/.test(f) && !vivos.has(f)) fs.rmSync(path.join(CACHE, f), { force: true });
for (const [k, g] of Object.entries(estado.tmdb)) if (Date.now() - (g.em || 0) > 60 * 86400e3) delete estado.tmdb[k];
// TMDB: 16 arquivos, um título por linha (o git guarda só o que mudou; o painel lê só no passo 4)
{
    const partes = Array.from({ length: PARTES_TMDB }, () => []);
    for (const k of Object.keys(estado.tmdb).sort()) partes[parteTmdb(k)].push(JSON.stringify(k) + ':' + JSON.stringify(estado.tmdb[k]));
    fs.mkdirSync(DIR_TMDB, { recursive: true });
    partes.forEach((p, i) => fs.writeFileSync(path.join(DIR_TMDB, 'tmdb-' + String(i).padStart(2, '0') + '.json'), '{\n' + p.join(',\n') + '\n}\n'));
    fs.rmSync(ARQ_TMDB, { force: true });          // o arquivo único antigo já foi migrado para as partes
}
delete estado.tmdb;
// links que nenhum envio usa há 30 dias saem do histórico; envios apagados saem do estado
for (const [u, e] of Object.entries(estado.links)) if (Date.now() - (e.em || 0) > 30 * 86400e3) delete estado.links[u];
const ids = new Set((dados.envios || []).map(e => e.id));
for (const e of envios) vistosCache[e.id] = e.vistos;
for (const k of Object.keys(vistosCache)) if (!ids.has(k)) delete vistosCache[k];
for (const k of Object.keys(estado.envios)) if (!ids.has(k)) delete estado.envios[k];
fs.writeFileSync(path.join(CACHE, 'vistos.json'), JSON.stringify(vistosCache));
fs.mkdirSync(path.dirname(ESTADO), { recursive: true });
// 📊 fluxo (Sidechain → 📊 Fluxo): o balanço de cada saída (entrou = no app + juntado como reserva + desativado)
estado.fluxo = { em: quando, saidas: saidas.map(s => Object.assign({ chave: s.chave, colecao: s.colecao, pais: s.pais || undefined }, s.balanco)) };
fs.writeFileSync(ESTADO, JSON.stringify(estado));
console.log(`\nPronto em ${passou()}: ${envios.length} envio(s), ${saidas.length} lista(s), ${testados} links testados. estado.json: ${(fs.statSync(ESTADO).size / 1e3).toFixed(0)} KB`);
