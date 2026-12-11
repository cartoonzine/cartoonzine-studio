#!/usr/bin/env node
/**
 * 📚 Capa dos livros/quadrinhos que estão SEM capa (ou com a capa quebrada): usa a 1ª PÁGINA do próprio arquivo.
 *
 *   PDF → a 1ª página vira JPG (pdftoppm, do poppler-utils)
 *   CBZ → a 1ª imagem do zip (em ordem de nome)
 *
 * Quem entra na fila (coleções do tipo "livro"):
 *   - sem capa
 *   - capa = miniatura automática do item inteiro do Internet Archive (services/img: a mesma para todos os gibis do item)
 *   - capa que não abre como imagem (ex.: página _0000.jp2 que não existe). Cada capa é conferida no máx. 1x a cada 30 dias.
 * A capa que você pôs à mão e funciona fica como está.
 *
 * A imagem fica no release "capas-livros" deste repositório (fora do histórico do git); no catálogo vai só o link público.
 *
 *   node tools/capas-livros.mjs                          (GITHUB_TOKEN + GITHUB_REPOSITORY para guardar)
 *   node tools/capas-livros.mjs --limite 40 --minutos 15 --simular
 *   node tools/capas-livros.mjs --refazer                confere de novo todas as capas
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Core, RAIZ, lerConfig, lerColecao, lerArgs } from './lib.mjs';

const args = lerArgs(process.argv.slice(2));
const config = lerConfig();
const limite = parseInt(args.limite || '60', 10);
const prazo = args.minutos ? Date.now() + parseFloat(args.minutos) * 60000 : Infinity;
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const repo = process.env.GITHUB_REPOSITORY || '';
const simular = !!args.simular || !token || !repo;
const TAG = 'capas-livros';
const CONFERIR_DIAS = 30;
const MAX_MB = 300;
const hoje = new Date().toISOString().slice(0, 10);
const tem = (cmd) => { try { execFileSync('sh', ['-c', 'command -v ' + cmd], { stdio: 'ignore' }); return true; } catch (e) { return false; } };
const TEM_PDF = tem('pdftoppm'), TEM_CONVERT = tem('convert');
if (!TEM_PDF) console.log('ℹ pdftoppm não instalado (apt install poppler-utils): só CBZ será feito.');
if (simular && !args.simular) console.log('ℹ Sem GITHUB_TOKEN/GITHUB_REPOSITORY: simulação (nada é enviado nem salvo).');

// ---------- release ----------
const gh = (metodo, url, corpo, cab = {}) => fetch(url.startsWith('http') ? url : 'https://api.github.com' + url, {
    method: metodo, body: corpo,
    headers: Object.assign({ Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'cartoonzine-studio' }, cab)
});
let release = null;
const assets = new Map();
async function prepararRelease() {
    let r = await gh('GET', `/repos/${repo}/releases/tags/${TAG}`);
    if (r.status === 404) {
        r = await gh('POST', `/repos/${repo}/releases`, JSON.stringify({
            tag_name: TAG, name: 'Capas dos livros (1ª página)', make_latest: 'false',
            body: 'Capas tiradas da 1ª página dos PDFs/CBZ do Bookzine pelo robô do Studio (tools/capas-livros.mjs). Não apague: o catálogo aponta para estes arquivos.'
        }), { 'Content-Type': 'application/json' });
    }
    if (!r.ok) throw new Error('release ' + TAG + ': HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
    release = await r.json();
    for (let pag = 1; ; pag++) {
        const ra = await gh('GET', `/repos/${repo}/releases/${release.id}/assets?per_page=100&page=${pag}`);
        if (!ra.ok) break;
        const lista = await ra.json();
        lista.forEach(a => assets.set(a.name, a));
        if (lista.length < 100) break;
    }
}
async function enviar(nome, buf) {
    const velho = assets.get(nome);
    if (velho) await gh('DELETE', `/repos/${repo}/releases/assets/${velho.id}`);
    const r = await gh('POST', `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(nome)}`, buf, { 'Content-Type': 'image/jpeg' });
    if (!r.ok) throw new Error('envio de ' + nome + ': HTTP ' + r.status);
    const a = await r.json(); assets.set(nome, a);
    return a.browser_download_url;
}

// ---------- capa atual funciona? ----------
async function capaAbre(url) {
    if (!/^https?:\/\//i.test(url || '')) return false;
    try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
        const r = await fetch(url, { redirect: 'follow', headers: { Range: 'bytes=0-4095' }, signal: ctl.signal });
        clearTimeout(t);
        const tipo = String(r.headers.get('content-type') || '');
        const ok = r.ok && /^image\//i.test(tipo);
        try { await r.body?.cancel(); } catch (e) { /* */ }
        return ok;
    } catch (e) { return false; }
}

// ---------- 1ª página ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capas-'));
async function baixar(link, destino) {
    const r = await fetch(link, { redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const tam = +r.headers.get('content-length') || 0;
    if (tam > MAX_MB * 1048576) { try { await r.body.cancel(); } catch (e) { /* */ } throw new Error(`arquivo grande demais (${Math.round(tam / 1048576)} MB)`); }
    const out = fs.createWriteStream(destino); let n = 0;
    for await (const pedaco of r.body) {
        n += pedaco.length;
        if (n > MAX_MB * 1048576) { out.destroy(); throw new Error('arquivo grande demais'); }
        if (!out.write(pedaco)) await new Promise(ok => out.once('drain', ok));
    }
    await new Promise((ok, erro) => out.end(e => e ? erro(e) : ok()));
    if (tam && n < tam) throw new Error(`download incompleto (${n} de ${tam} bytes)`);
}
function reduzir(arq) {
    if (!TEM_CONVERT) return fs.readFileSync(arq);
    const saida = arq + '.capa.jpg';
    execFileSync('convert', [arq + '[0]', '-resize', '600x900>', '-quality', '84', '-strip', saida], { stdio: 'ignore', timeout: 60000 });
    return fs.readFileSync(saida);
}
async function primeiraPagina(link) {
    const ext = (link.split(/[?#]/)[0].match(/\.([a-z0-9]{2,4})$/i) || [])[1]?.toLowerCase();
    const arq = path.join(tmp, 'a.' + ext);
    for (const f of fs.readdirSync(tmp)) fs.rmSync(path.join(tmp, f), { force: true, recursive: true });
    await baixar(link, arq);
    if (ext === 'pdf') {
        execFileSync('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-jpeg', '-jpegopt', 'quality=84', '-scale-to', '900', arq, path.join(tmp, 'p')], { stdio: 'ignore', timeout: 120000 });
        return fs.readFileSync(path.join(tmp, 'p.jpg'));
    }
    // cbz
    const nomes = execFileSync('unzip', ['-Z1', arq], { encoding: 'utf8', maxBuffer: 32 << 20 }).split('\n')
        .filter(n => /\.(jpe?g|png|webp|gif)$/i.test(n) && !/(^|\/)(__macosx|\.)/i.test(n))
        .sort((a, b) => a.localeCompare(b, 'pt', { numeric: true }));
    if (!nomes.length) throw new Error('nenhuma imagem no CBZ');
    const img = path.join(tmp, 'p' + path.extname(nomes[0]).toLowerCase());
    fs.writeFileSync(img, execFileSync('unzip', ['-p', arq, nomes[0]], { maxBuffer: 256 << 20 }));
    return reduzir(img);
}

// ---------- fila ----------
const automatica = (v) => /^https?:\/\/archive\.org\/services\/img\//i.test(String(v || ''));
const linkUsavel = (item) => (item.links || []).find(l => (TEM_PDF && /\.pdf([?#]|$)/i.test(l) && !/_(text|bw)\.pdf/i.test(l)) || /\.cbz([?#]|$)/i.test(l));
const fila = [];
for (const colecao of config.colecoes) {
    if (colecao.tipo !== 'livro' || (args.colecao && args.colecao !== colecao.id)) continue;
    for (const { caminho, item } of lerColecao(colecao).entradas) {
        if (item._travado || !linkUsavel(item)) continue;
        if (item._capaPaginaEm && !args.refazer && (Date.now() - Date.parse(item._capaPaginaEm)) < CONFERIR_DIAS * 864e5) continue;
        fila.push({ caminho, colecao, item, sem: !item.capa || automatica(item.capa) });
    }
}
// sem capa primeiro, depois os nunca conferidos
fila.sort((a, b) => (b.sem - a.sem) || (a.item._capaPaginaEm || '').localeCompare(b.item._capaPaginaEm || ''));
console.log(`${fila.length} livros para conferir a capa (${fila.filter(x => x.sem).length} sem capa).`);
if (!simular) await prepararRelease();

let feitas = 0, ok = 0, falhas = 0, vistos = 0;
for (const { caminho, colecao, item, sem } of fila) {
    if (Date.now() > prazo) { console.log(`⏱ Tempo de ${args.minutos} min esgotado: o resto fica para a próxima rodada.`); break; }
    if (feitas >= limite) break;
    vistos++;
    const novo = Object.assign({}, item);
    if (!sem && await capaAbre(item.capa)) { ok++; novo._capaPaginaEm = hoje; }
    else {
        const link = linkUsavel(item);
        try {
            feitas++;
            const buf = await primeiraPagina(link);
            if (buf.length < 2048) throw new Error('imagem vazia');
            const nome = crypto.createHash('sha1').update(link).digest('hex').slice(0, 16) + '.jpg';
            novo.capa = simular ? '(simulação) ' + nome : await enviar(nome, buf);
            novo._capaPaginaEm = hoje;
            console.log(`✅ ${caminho}  capa = 1ª página (${Math.round(buf.length / 1024)} KB)${sem ? '' : ' · a antiga não abria'}`);
        } catch (e) {
            falhas++; novo._capaPaginaEm = hoje;
            console.log(`⚠ ${caminho}  ${e.message}`);
        }
    }
    if (!simular) fs.writeFileSync(path.join(RAIZ, caminho), Core.serializar(Core.normalizarItem(novo, colecao)));
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nCapas: ${vistos} conferidos · ${ok} já estavam boas · ${feitas - falhas} ganharam a 1ª página · ${falhas} falharam` + (simular ? ' (simulação, nada salvo)' : ''));
