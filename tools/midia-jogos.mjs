#!/usr/bin/env node
/**
 * ScreenScraper como fonte PRINCIPAL dos jogos: capa (caixa), logo (wheel PNG), banner (fanart),
 * vídeo (snap) + sinopse em português, ano, gêneros e nº de jogadores.
 *
 * Os links de mídia do ScreenScraper levam as SUAS credenciais dentro da URL, então eles NUNCA
 * vão para o catálogo: o robô baixa cada arquivo e guarda no release "midia-jogos" deste
 * repositório (fora do histórico do git). No catálogo fica só o link público do release.
 *
 * Troca só o que está vazio, o que veio do SteamGridDB ou a miniatura automática do Internet Archive —
 * o que você pôs à mão fica. A sinopse é trocada quando a atual é curta/automática ou está em inglês
 * e o ScreenScraper tem em português.
 *
 *   node tools/midia-jogos.mjs                       (precisa de SS_DEV_ID, SS_DEV_PASSWORD, SS_USER, SS_PASSWORD
 *   node tools/midia-jogos.mjs --limite 50 --minutos 20     e, para guardar os arquivos, GITHUB_TOKEN + GITHUB_REPOSITORY)
 *   node tools/midia-jogos.mjs --sem-video --simular --colecao jogos
 *   node tools/midia-jogos.mjs --refazer             ignora a data da última busca
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { Core, RAIZ, lerConfig, lerColecao, lerArgs } from './lib.mjs';

const args = lerArgs(process.argv.slice(2));
const config = lerConfig();
const limite = parseInt(args.limite || '200', 10);
const prazo = args.minutos ? Date.now() + parseFloat(args.minutos) * 60000 : Infinity;
const comVideo = !args['sem-video'];
const ss = { dev: process.env.SS_DEV_ID || '', devSenha: process.env.SS_DEV_PASSWORD || '', user: process.env.SS_USER || '', senha: process.env.SS_PASSWORD || '' };
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const repo = process.env.GITHUB_REPOSITORY || '';
const simular = !!args.simular || !token || !repo;
const TAG = 'midia-jogos';
const REFAZER_DIAS = 30;
const hoje = new Date().toISOString().slice(0, 10);

if (!ss.dev) { console.log('ℹ Sem SS_DEV_ID: nada a fazer.'); process.exit(0); }
if (simular && !args.simular) console.log('ℹ Sem GITHUB_TOKEN/GITHUB_REPOSITORY: simulação (nada é baixado nem salvo).');

// ---------- release "midia-jogos" (onde os arquivos ficam) ----------
const gh = async (metodo, url, corpo, cab = {}) => {
    const r = await fetch(url.startsWith('http') ? url : 'https://api.github.com' + url, {
        method: metodo, body: corpo,
        headers: Object.assign({ Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'cartoonzine-studio' }, cab)
    });
    return r;
};
let release = null;
const assets = new Map();
// o GitHub aceita no máximo 1000 arquivos por release: quando enche, abre "midia-jogos-2", "-3"…
const MAX_ASSETS = 990;
const releases = [];          // [{ rel, n }] — todos os midia-jogos*
async function criarRelease(tag, n) {
    const r = await gh('POST', `/repos/${repo}/releases`, JSON.stringify({
        tag_name: tag, name: 'Mídia dos jogos (ScreenScraper)' + (n > 1 ? ' ' + n : ''), make_latest: 'false',
        body: 'Capas, logos, banners e vídeos dos jogos baixados pelo robô do Studio (tools/midia-jogos.mjs). Não apague: o catálogo aponta para estes arquivos.'
    }), { 'Content-Type': 'application/json' });
    if (!r.ok) throw new Error('release ' + tag + ': HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
    return r.json();
}
async function prepararRelease() {
    for (let pag = 1; ; pag++) {
        const r = await gh('GET', `/repos/${repo}/releases?per_page=100&page=${pag}`);
        if (!r.ok) break;
        const lista = await r.json();
        for (const rel of lista) if (rel.tag_name === TAG || new RegExp('^' + TAG + '-\\d+$').test(rel.tag_name)) releases.push({ rel, n: 0 });
        if (lista.length < 100) break;
    }
    if (!releases.length) releases.push({ rel: await criarRelease(TAG, 1), n: 0 });
    for (const r of releases) {
        for (let pag = 1; ; pag++) {
            const ra = await gh('GET', `/repos/${repo}/releases/${r.rel.id}/assets?per_page=100&page=${pag}`);
            if (!ra.ok) break;
            const lista = await ra.json();
            lista.forEach(a => { assets.set(a.name, a); r.n++; });
            if (lista.length < 100) break;
        }
    }
    console.log('Releases de mídia: ' + releases.map(r => `${r.rel.tag_name} (${r.n})`).join(' · '));
}
let criando = null;
async function releaseComEspaco() {
    if (criando) await criando;
    let r = releases.find(x => x.n < MAX_ASSETS);
    if (!r) {
        const n = releases.length + 1;
        let solta; criando = new Promise(ok => { solta = ok; });
        try { r = { rel: await criarRelease(TAG + '-' + n, n), n: 0 }; releases.push(r); } finally { criando = null; solta(); }
        console.log('📦 release ' + TAG + '-' + n + ' criado (o anterior encheu).');
    }
    return r;
}
async function enviar(nome, buf, tipo) {
    const velho = assets.get(nome);
    if (velho) {
        await gh('DELETE', `/repos/${repo}/releases/assets/${velho.id}`);
        assets.delete(nome);
        for (const x of releases) if (String(velho.browser_download_url || '').includes('/download/' + x.rel.tag_name + '/')) x.n--;
    }
    const alvo = await releaseComEspaco();
    const r = await gh('POST', `https://uploads.github.com/repos/${repo}/releases/${alvo.rel.id}/assets?name=${encodeURIComponent(nome)}`, buf, { 'Content-Type': tipo });
    if (!r.ok) throw new Error('envio de ' + nome + ': HTTP ' + r.status + (r.status === 422 ? ' (nome repetido ou release cheio)' : ''));
    const a = await r.json();
    assets.set(nome, a);
    alvo.n++;
    return a.browser_download_url;
}

// ---------- baixar uma mídia do ScreenScraper ----------
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4' };
async function baixar(media, extra = {}) {
    if (!media || !media.url) return null;
    const u = new URL(media.url);
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, String(v));
    let r = null;
    for (let t = 0; t < 2 && !(r && r.ok); t++) {                 // vídeo é pesado: 2 tentativas, 2 min cada
        try { r = await fetch(u.toString(), { signal: AbortSignal.timeout(120000) }); } catch (e) { r = null; if (t) throw new Error('sem resposta (' + e.message + ')'); }
    }
    if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : '?'));
    let tipo = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const buf = Buffer.from(await r.arrayBuffer());
    // o ScreenScraper às vezes manda vídeo/imagem como "application/octet-stream": usa o formato da ficha
    if (!EXT[tipo]) { const f = String(media.format || '').toLowerCase(); tipo = f === 'mp4' ? 'video/mp4' : f === 'png' ? 'image/png' : /^jpe?g$/.test(f) ? 'image/jpeg' : tipo; }
    if (buf.length < 1024) throw new Error('resposta vazia: ' + buf.toString('utf8', 0, 80).trim());   // "NOMEDIA" / erro em texto
    if (!EXT[tipo]) throw new Error('formato não aceito (' + tipo + ')');
    return { buf, tipo, ext: EXT[tipo] };
}

// ---------- ROM: md5 + tamanho (só arquivos pequenos e sem compressão; ajuda o ScreenScraper a achar a versão exata) ----------
const ROM_MAX = 16 * 1024 * 1024;
async function impressaoDaRom(link) {
    if (!/^https?:\/\//i.test(link || '') || /\.(zip|7z|rar|gz|iso|chd|cue|cso|pbp|img|jsdos)(\?|#|$)/i.test(link)) return {};
    try {
        const h = await fetch(link, { method: 'HEAD', redirect: 'follow' });
        const tam = +h.headers.get('content-length') || 0;
        if (!h.ok || !tam || tam > ROM_MAX) return tam ? { tamanho: tam } : {};
        const r = await fetch(link, { redirect: 'follow' });
        if (!r.ok) return { tamanho: tam };
        const buf = Buffer.from(await r.arrayBuffer());
        return { tamanho: buf.length, md5: crypto.createHash('md5').update(buf).digest('hex') };
    } catch (e) { return {}; }
}

// ---------- fila ----------
// trocável: vazio, veio do SteamGridDB ou é a miniatura automática do Internet Archive (quase sempre
//   uma tela do jogo, não a caixa)
// 🎨 estilo das artes por console (Studio → "🎨 Estilo das artes")
let ESTILOS = {};
try { ESTILOS = JSON.parse(fs.readFileSync(path.join(RAIZ, 'estilos-artes.json'), 'utf8')); } catch (e) { /* sem arquivo: padrão */ }
const versaoEstilo = (consoleId) => (ESTILOS[consoleId] && ESTILOS[consoleId].versao) || '';
const doRobo = (v) => /\/releases\/download\/midia-jogos(-\d+)?\//i.test(String(v || ''));
const trocavel = (v) => !v || /^https?:\/\/([^/]*\.)?steamgriddb\.com\//i.test(String(v)) || /^https?:\/\/archive\.org\/services\/img\//i.test(String(v));
// sinopse "de enchimento" das importações automáticas (ex.: "Jogo de MS-DOS (1998). Do acervo do Internet Archive.")
const sinopseFraca = (t) => !t || String(t).trim().length < 90 || /^jogo de .{0,40}\(\d{4}\)\.?\s*do acervo/i.test(String(t).trim());
const pareceIngles = (t) => {
    const p = ` ${String(t || '').toLowerCase()} `;
    const en = (p.match(/ (the|and|of|to|is|in|with|your|you|a) /g) || []).length;
    const pt = (p.match(/ (de|da|do|que|e|o|um|uma|com|para|os|as|seu|sua) /g) || []).length;
    return en > pt * 1.5 && en >= 3;
};
// banner posto pelo robô (release midia-jogos) ou pelo SteamGridDB: o fundo do topo do app passa a usar o banner
const bannerDoRobo = (v) => /\/releases\/download\/midia-jogos(-\d+)?\//i.test(String(v || '')) || /^https?:\/\/([^/]*\.)?steamgriddb\.com\//i.test(String(v || ''));
let fundoAcertado = 0, versaoAcertada = 0;
const fila = [];
for (const colecao of config.colecoes) {
    if (colecao.tipo !== 'jogo' || (args.colecao && args.colecao !== colecao.id)) continue;
    for (const { caminho, item } of lerColecao(colecao).entradas) {
        // 🎞️ jogos que já ganharam banner antes desta regra: fundo do topo = banner (sem consultar o ScreenScraper)
        // 🌎 Versão vazia e a região está no nome do arquivo: completa já (sem consultar o ScreenScraper)
        if (!simular && !item.versao && Core.ROTULO_REGIAO[Core.regiaoDaRom(item)]) {
            item.versao = Core.ROTULO_REGIAO[Core.regiaoDaRom(item)];
            fs.writeFileSync(path.join(RAIZ, caminho), Core.serializar(Core.normalizarItem(item, colecao)));
            versaoAcertada++;
        }
        if (!simular && item.banner && !item.fundoImagem && bannerDoRobo(item.banner)) {
            item.fundoImagem = 'banner';
            fs.writeFileSync(path.join(RAIZ, caminho), Core.serializar(Core.normalizarItem(item, colecao)));
            fundoAcertado++;
        }
        if (item._travado || !item.nome) continue;
        const recente = item._ssEm && (Date.now() - Date.parse(item._ssEm)) < REFAZER_DIAS * 864e5;
        // já buscado há pouco: só volta à fila se foi encontrado e ainda não tentou a imagem da tela de prévia
        // (ou o vídeo, que antes podia falhar calado)
        const estiloMudou = !!(item._ssId && ((versaoEstilo(item.console) && item._ssEstilo !== versaoEstilo(item.console))
            || (item._estiloArtesEm && item._ssEstiloJogo !== item._estiloArtesEm)));   // 🎨 estilo novo (do console ou do jogo): refaz as artes
        // envio falhou (ex.: release cheio) ou é de antes dessa marca: tenta as artes de novo
        const faltouEnvio = !!(item._ssId > 0 && (!item._ssMidiaOk || !item._ssCartEm));
        // 🌎 ROM de Japão/Europa/… processada antes da regra da região: refaz as artes do robô na região certa (uma vez)
        const regiaoPendente = !!(item._ssId > 0 && !item._ssRegiaoOk && !['', 'us', 'wor', 'br'].includes(Core.regiaoDaRom(item)));   // (ou de antes do cartucho/caixa 3D)
        // 🌎 card com várias regiões (links USA/Europa/Japão): falta o cartucho/caixa 3D de cada uma
        // (e quando entra um link de região NOVA — ex.: (Brazil) — o jogo volta à fila só para pegar o cartucho dela)
        const regsAgora = Core.regioesDosLinks(item).sort().join(',');
        const variasRegioes = !!(item._ssId > 0 && Core.regioesDosLinks(item).length > 1 && item._ssCartsRegs !== regsAgora);
        if (!args.refazer && recente && !estiloMudou && !faltouEnvio && !regiaoPendente && !variasRegioes && !(item._ssId && !item.previa && !item._ssPreviaEm) && !(comVideo && item._ssId && !item.video && !item._ssVideoEm)) continue;
        fila.push({ caminho, colecao, item });
    }
}
// nunca buscados primeiro, depois os buscados há mais tempo
if (versaoAcertada) console.log(`🌎 ${versaoAcertada} jogos ganharam a Versão pela região do arquivo da ROM.`);
if (fundoAcertado) console.log(`🎞️ ${fundoAcertado} jogos que já tinham banner passaram a usar o banner no fundo do topo.`);
// 1º os jogos em que VOCÊ mexeu no estilo (🎨 grupo ou um jogo), depois os nunca buscados, depois o estilo do console…
const pedido = (it) => !!(it._estiloArtesEm && it._ssEstiloJogo !== it._estiloArtesEm);
fila.sort((a, b) => (pedido(b.item) - pedido(a.item)) || (!!a.item._ssEm - !!b.item._ssEm) || ((a.item._ssEstilo === versaoEstilo(a.item.console)) - (b.item._ssEstilo === versaoEstilo(b.item.console))) || (a.item._ssEm || '').localeCompare(b.item._ssEm || ''));
const lote = fila.slice(0, limite);
console.log(`${fila.length} jogos na fila do ScreenScraper; vou fazer ${lote.length} agora${comVideo ? '' : ' (sem vídeo)'}.`);

if (!simular) await prepararRelease();

let mudou = 0, achou = 0, naoAchou = 0;
const emVoo = [], videosDepois = [];
for (const { caminho, colecao, item } of lote) {
    if (Date.now() > prazo) { console.log(`⏱ Tempo de ${args.minutos} min esgotado: o resto fica para a próxima rodada.`); break; }
    let jeu = null, porRom = false, logFinal = '';
    try {
        // ROM adicionada em massa: identifica pelo ARQUIVO (nome do arquivo + sistema, e md5/tamanho se der) — acha o nome oficial
        if (item._romArquivo && item.console && !item._ssRomEm) {
            jeu = await Core.buscarJogoPorRomScreenScraper(item._romArquivo, ss, null, item.console, await impressaoDaRom((item.links || [])[0]));
            porRom = !!jeu;
        }
        if (!jeu) jeu = await Core.buscarJogoScreenScraper(item.nome, ss, null, item.console);
    }
    catch (e) {
        console.log(`⚠ ${caminho}  ScreenScraper: ${e.message}`);
        if (/limite de consultas|recusad/i.test(e.message)) break;   // não adianta insistir hoje
        continue;
    }
    const novo = Object.assign({}, item, { _ssEm: hoje });
    if (item._romArquivo) novo._ssRomEm = hoje;
    const feito = [];
    let falhouEnvio = false;
    const envios = [];          // envios para o GitHub deste jogo (em paralelo)
    if (!jeu) {
        naoAchou++;
        novo._ssId = 0;
        console.log(`· ${caminho}  não encontrado no ScreenScraper`);
    } else {
        achou++;
        novo._ssId = Number(jeu.id) || jeu.id;
        // nome que veio do arquivo da ROM → nome oficial (só quando a ROM foi identificada ou o nome bate)
        if (item._nomeDoArquivo) {
            const oficial = Core.nomeScreenScraper(jeu);
            const limpo = (t) => Core.normText(String(t || '').replace(/\s*\(.*?\)\s*/g, ' '));
            const bate = oficial && (porRom || limpo(oficial) === limpo(item.nome) || limpo(oficial).startsWith(limpo(item.nome)) || limpo(item.nome).startsWith(limpo(oficial)));
            if (bate) { if (oficial !== item.nome) feito.push('nome oficial: ' + oficial); novo.nome = oficial; delete novo._nomeDoArquivo; }
        }
        // 🌎 Versão vazia: completa com a região da ROM (pelo nome do arquivo ou, se a ROM foi identificada, pelo ScreenScraper)
        if (!item.versao) {
            const reg = Core.regiaoDaRom(item) || (porRom ? Core.regiaoDoJeuSS(jeu) : '');
            if (reg && Core.ROTULO_REGIAO[reg]) { novo.versao = Core.ROTULO_REGIAO[reg]; item.versao = novo.versao; feito.push('versão: ' + novo.versao); }
        }
        // região que o ScreenScraper informa da ROM (quando ele identificou o arquivo): ajuda quando o nome não diz
        if (porRom && !Core.regiaoDaRom(item)) { const rs = Core.regiaoDoJeuSS(jeu); if (rs) item._regiaoSS = rs; }
        const estilo = Core.estiloDoJogo(ESTILOS, item);
        const m = Core.midiasDoJogo(jeu, ESTILOS, item);
        const regUsada = Core.regiaoDaRom(item) || item._regiaoSS || '';
        const refazRegiao = !item._ssRegiaoOk && !['', 'us', 'wor', 'br'].includes(regUsada);
        if (!simular) novo._ssRegiaoOk = hoje;
        if (regUsada) feito.push('🌎 ' + (Core.ROTULO_REGIAO[regUsada] || regUsada));   // 🎨 artes: fixadas no jogo > estilo do jogo/grupo > estilo do console
        const refazJogo = !!(item._estiloArtesEm && item._ssEstiloJogo !== item._estiloArtesEm);
        const refazEstilo = refazJogo || !!(versaoEstilo(item.console) && item._ssEstilo !== versaoEstilo(item.console));
        if (versaoEstilo(item.console)) novo._ssEstilo = versaoEstilo(item.console);
        if (item._estiloArtesEm) novo._ssEstiloJogo = item._estiloArtesEm;
        const escolhido = (campo) => Array.isArray(estilo[campo]) || !!(item._artesFixas && item._artesFixas[campo]);
        const base = `${colecao.id}--${Core.slugify(item.console || 'jogo')}--${Core.slugify(novo.nome)}`.slice(0, 120);
        const pegar = async (campo, media, extra, rotulo) => {
            // estilo novo: as artes que o PRÓPRIO robô pôs antes podem ser trocadas (as que você pôs à mão, nunca)
            if (!media || !(trocavel(item[campo]) || (refazEstilo && escolhido(campo) && doRobo(item[campo])) || (refazRegiao && doRobo(item[campo])))) return;
            if (item[campo] && media.url && doRobo(item[campo]) && item['_ssMd5_' + campo] && media.md5 === item['_ssMd5_' + campo]) return;   // já é essa arte
            if (simular) { feito.push(rotulo + ' (simulação)'); return; }
            try {
                const arq = await baixar(media, extra);
                if (!arq) return;
                // nome com um pedaço do md5: arte trocada = link novo (o app não fica com a imagem velha em cache)
                const antes = item[campo];
                // ⚡ o envio para o GitHub corre em paralelo enquanto o robô já baixa a próxima arte
                envios.push(enviar(`${base}--${campo}${media.md5 ? '-' + String(media.md5).slice(0, 6) : ''}.${arq.ext}`, arq.buf, arq.tipo).then(async (url) => {
                    novo[campo] = url;
                    if (antes && antes !== url && doRobo(antes)) {        // apaga a arte velha do robô (não deixa lixo no release)
                        for (const [n, a] of assets) if (a.browser_download_url === antes) { try { await gh('DELETE', `/repos/${repo}/releases/assets/${a.id}`); assets.delete(n); for (const x of releases) if (String(a.browser_download_url).includes('/download/' + x.rel.tag_name + '/')) x.n--; } catch (e) { /* fica */ } }
                    }
                    if (media.md5) novo['_ssMd5_' + campo] = media.md5; else delete novo['_ssMd5_' + campo];
                    feito.push(rotulo);
                    if (campo === 'banner' && !item.fundoImagem) novo.fundoImagem = 'banner';   // 🎞️ tem banner: o topo do app usa ele
                }).catch(e => { falhouEnvio = true; console.log(`  ⚠ ${rotulo}: ${e.message}`); }));
            } catch (e) { falhouEnvio = true; console.log(`  ⚠ ${rotulo}: ${e.message}`); }
        };
        await pegar('capa', m.capa, { maxwidth: 600, maxheight: 900 }, 'capa');
        await pegar('logo', m.logo, { maxwidth: 800, maxheight: 400 }, 'logo');
        await pegar('banner', m.banner, { maxwidth: 1920, maxheight: 1080 }, 'banner');
        if (comVideo && m.video && (trocavel(item.video) || (refazEstilo && escolhido('video') && doRobo(item.video))) && !(item.video && item._ssMd5_video && m.video.md5 === item._ssMd5_video)) {
            videosDepois.push({ caminho, colecao, media: m.video, base, antes: item.video });   // 🎬 vídeo fica para o fim (é o mais pesado)
        } else if (comVideo) novo._ssVideoEm = hoje;
        await pegar('previa', m.previa, { maxwidth: 1280, maxheight: 960 }, 'tela de prévia');
        await pegar('cartucho', m.cartucho, { maxwidth: 600, maxheight: 900 }, 'cartucho');
        await pegar('caixa3d', m.caixa3d, { maxwidth: 600, maxheight: 900 }, 'caixa 3D');
        if (!simular) novo._ssCartEm = hoje;
        // 🌎 as OUTRAS regiões do mesmo card (links USA + Europa + Japão): um cartucho e uma caixa 3D para cada
        const regs = Core.regioesDosLinks(item), r0 = Core.regiaoDaRom(item);
        for (const r of regs) {
            if (r === r0) continue;
            const mr = Core.midiasScreenScraper(jeu, estilo, r);
            for (const [campo, mapa, rot] of [['cartucho', '_cartuchos', 'cartucho'], ['caixa3d', '_caixas3d', 'caixa 3D']]) {
                const media = mr[campo];
                if (!media || !Core.combinaRegiao(media.region, r)) continue;                 // não tem dessa região: o app usa o principal
                const atual = (item[mapa] || {})[r];
                if (atual && !doRobo(atual)) continue;                                        // posto à mão: nunca troca
                if (atual && item['_ssMd5_' + campo + '_' + r] && media.md5 === item['_ssMd5_' + campo + '_' + r]) continue;
                try {
                    const arq = await baixar(media, { maxwidth: 600, maxheight: 900 });
                    if (!arq) continue;
                    envios.push(enviar(`${base}--${campo}-${r}${media.md5 ? '-' + String(media.md5).slice(0, 6) : ''}.${arq.ext}`, arq.buf, arq.tipo).then((url) => {
                        novo[mapa] = Object.assign({}, novo[mapa] || item[mapa] || {}, { [r]: url });
                        if (media.md5) novo['_ssMd5_' + campo + '_' + r] = media.md5;
                        feito.push(rot + ' ' + (Core.ROTULO_REGIAO[r] || r));
                    }).catch(e => { falhouEnvio = true; console.log(`  ⚠ ${rot} ${r}: ${e.message}`); }));
                } catch (e) { falhouEnvio = true; console.log(`  ⚠ ${rot} ${r}: ${e.message}`); }
            }
        }
        if (!simular && regs.length > 1) { novo._ssCartsEm = hoje; novo._ssCartsRegs = [...regs].sort().join(','); }
        novo._ssPreviaEm = hoje;
        if (!simular) { if (falhouEnvio) delete novo._ssMidiaOk; else novo._ssMidiaOk = hoje; }
        // textos (sem URL, sem senha)
        const d = Core.dadosScreenScraper(jeu);
        if (d.sinopse && (sinopseFraca(item.descricao) || (d.sinopseLingua === 'pt' && pareceIngles(item.descricao)))) { novo.descricao = d.sinopse; feito.push('sinopse' + (d.sinopseLingua === 'pt' ? ' (pt)' : '')); }
        if (d.ano && !item.ano) { novo.ano = d.ano; feito.push('ano'); }
        if (d.generos && d.generos.length && !(item.generos && item.generos.length)) { novo.generos = d.generos; feito.push('gêneros'); }
        if (d.jogadores && !item.jogadores) { novo.jogadores = d.jogadores; feito.push('jogadores'); }
        const linha = `${caminho}  [${d.nome || '?'} · ${d.sistema || '?'}${porRom ? ' · pela ROM' : ''}]`;
        if (envios.length) logFinal = '✅ ' + linha + '  ' + feito.join(' · ');
        else console.log(`${feito.length ? '✅' : '·'} ${linha}  ${feito.join(' · ') || 'nada novo'}`);
    }
    const gravarJogo = () => {
        if (simular) return;
        const normal = Core.normalizarItem(novo, colecao);
        fs.writeFileSync(path.join(RAIZ, caminho), Core.serializar(normal));
        if (feito.length) mudou++;
    };
    if (!envios.length) gravarJogo();
    else {
        emVoo.push(Promise.allSettled(envios).then(() => {
            if (!simular) { if (falhouEnvio) delete novo._ssMidiaOk; else novo._ssMidiaOk = hoje; }
            if (logFinal) console.log(logFinal + (feito.length ? ' · ' + feito.join(' · ') : ''));
            gravarJogo();
        }));
        if (emVoo.length >= 4) await emVoo.shift();
    }
    await new Promise(ok => setTimeout(ok, 300)); // educado com o ScreenScraper (1 pedido por vez)
}
await Promise.all(emVoo);

// 🎬 VÍDEOS no fim, com o tempo que sobrou (o que não couber fica para a próxima rodada)
let videos = 0;
for (const v of videosDepois) {
    if (Date.now() > prazo) { console.log(`⏱ ${videosDepois.length - videos} vídeos ficam para a próxima rodada.`); break; }
    try {
        const arq = await baixar(v.media, {});
        if (!arq) continue;
        const url = await enviar(`${v.base}--video${v.media.md5 ? '-' + String(v.media.md5).slice(0, 6) : ''}.${arq.ext}`, arq.buf, arq.tipo);
        const atual = JSON.parse(fs.readFileSync(path.join(RAIZ, v.caminho), 'utf8'));
        atual.video = url; atual._ssVideoEm = hoje;
        if (v.media.md5) atual._ssMd5_video = v.media.md5;
        fs.writeFileSync(path.join(RAIZ, v.caminho), Core.serializar(Core.normalizarItem(atual, v.colecao)));
        if (v.antes && v.antes !== url && doRobo(v.antes)) for (const [n, a] of assets) if (a.browser_download_url === v.antes) { try { await gh('DELETE', `/repos/${repo}/releases/assets/${a.id}`); assets.delete(n); } catch (e) { /* fica */ } }
        videos++;
        console.log(`🎬 ${v.caminho}  vídeo`);
    } catch (e) { console.log(`  ⚠ vídeo ${v.caminho}: ${e.message}`); }
    await new Promise(ok => setTimeout(ok, 300));
}
if (videosDepois.length) console.log(`🎬 ${videos} de ${videosDepois.length} vídeos nesta rodada.`);
console.log(`\nScreenScraper: ${achou} encontrados · ${naoAchou} não encontrados · ${mudou} jogos ganharam dados` + (simular ? ' (simulação, nada salvo)' : ''));
