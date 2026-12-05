#!/usr/bin/env node
/**
 * Abre o painel no seu PC, salvando direto na pasta conteudo/ (sem GitHub, sem token).
 *
 *   node tools/painel.mjs              -> http://localhost:4321
 *   node tools/painel.mjs --porta 8080
 *
 * Depois de adicionar o que quiser, é só fazer commit/push (ou usar o GitHub Desktop):
 * o GitHub Actions publica os DBs sozinho.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Core, RAIZ, lerConfig, lerColecao, lerArgs } from './lib.mjs';
import { build } from './build.mjs';
import { testarCanal, baixarLista, tunel } from './linkedit-rede.mjs';
import { canaisDoGuia, programacao } from './linkedit-epg.mjs';

const TIPOS_MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.m3u': 'audio/x-mpegurl; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8'
};
const HOSTS_PROXY = /(^|\.)(archive\.org|wikipedia\.org|screenscraper\.fr|steamgriddb\.com)$/i;
const CAMINHO_OK = /^(conteudo\/[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*\.json|listas\/(avulsas|sidechain-fontes|vitrine-sidechain)\.json|sidechain\/(envios|estado|tmdb|copias|destaques|fundos)\.json)$/;   // + o Sidechain do Link Edit (envios, estado e o índice das listas avulsas)

export function criarServidor({ raiz = RAIZ } = {}) {
    const indice = () => {
        const config = lerConfig(raiz);
        const out = [];
        for (const c of config.colecoes) for (const e of lerColecao(c, raiz).entradas) out.push(Core.resumoItem(e.caminho, e.item));
        return out;
    };
    const json = (res, status, obj) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(obj));
    };
    const corpo = req => new Promise((ok, falha) => {
        let d = '';
        req.on('data', c => { d += c; if (d.length > 20e6) { falha(new Error('grande demais')); req.destroy(); } });
        req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch (e) { falha(e); } });
    });

    return http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        try {
            if (url.pathname === '/') { res.writeHead(302, { Location: '/painel/' }); return res.end(); }
            if (url.pathname === '/api/info') return json(res, 200, { modo: 'local', config: lerConfig(raiz), versao: Core.VERSAO });
            if (url.pathname === '/api/indice') return json(res, 200, indice());
            if (url.pathname === '/api/arquivo') {
                const c = url.searchParams.get('caminho') || '';
                if (!CAMINHO_OK.test(c) || c.includes('..')) return json(res, 400, { erro: 'caminho inválido' });
                const abs = path.join(raiz, c);
                if (!fs.existsSync(abs)) return json(res, 404, { erro: 'não existe' });
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
                return res.end(fs.readFileSync(abs));
            }
            if (url.pathname === '/api/salvar' && req.method === 'POST') {
                const { mudancas = [] } = await corpo(req);
                for (const m of mudancas) if ((!CAMINHO_OK.test(m.caminho || '') && m.caminho !== 'studio.config.json') || m.caminho.includes('..')) return json(res, 400, { erro: 'caminho inválido: ' + m.caminho });
                // studio.config.json (+ Novo sistema): só aceita um JSON válido que continue com as coleções
                for (const m of mudancas) if (m.caminho === 'studio.config.json') { const c = JSON.parse(m.conteudo || 'null'); if (!c || !Array.isArray(c.colecoes) || !c.colecoes.length) return json(res, 400, { erro: 'config inválida' }); }
                for (const m of mudancas) {
                    const abs = path.join(raiz, m.caminho);
                    if (m.conteudo == null) {
                        fs.rmSync(abs, { force: true });
                        // apaga pastas que ficaram vazias (ex.: conteudo/canais/xx/)
                        let d = path.dirname(abs);
                        while (d.startsWith(path.join(raiz, 'conteudo') + path.sep) && fs.existsSync(d) && !fs.readdirSync(d).length) { fs.rmdirSync(d); d = path.dirname(d); }
                    } else {
                        JSON.parse(m.conteudo); // nunca grava JSON quebrado
                        fs.mkdirSync(path.dirname(abs), { recursive: true });
                        fs.writeFileSync(abs, m.conteudo);
                    }
                }
                // só conteúdo e config mudam o dist/; Sidechain, listas e assets não precisam de build
                if (!mudancas.some(m => /^conteudo\//.test(m.caminho) || m.caminho === 'studio.config.json')) return json(res, 200, { ok: true });
                const r = build({ raiz, log: () => {} });
                return json(res, 200, { ok: true, publicados: r.index.colecoes.reduce((n, c) => n + c.publicados, 0), erros: r.totalErros });
            }
            // 🔗 Link Edit: testar canal de verdade, baixar lista sem CORS e o túnel do visualizador
            if (url.pathname === '/api/linkedit/testar') {
                const alvo = url.searchParams.get('url') || '';
                const r = await testarCanal(alvo, { modo: url.searchParams.get('modo') || 'completo', ua: url.searchParams.get('ua') || undefined, referer: url.searchParams.get('ref') || undefined });
                return json(res, 200, r);
            }
            if (url.pathname === '/api/linkedit/lista') {
                try { return json(res, 200, await baixarLista(url.searchParams.get('url') || '')); }
                catch (e) { return json(res, 200, { erro: e.message }); }
            }
            // banco de assets do Link Edit (logos salvos): um arquivo na pasta do Studio, vale para todas as listas
            if (url.pathname === '/api/linkedit/assets') {
                const arq = path.join(raiz, 'dados', 'linkedit-assets.json');
                if (req.method === 'POST') {
                    const d = await corpo(req);
                    if (!d || !Array.isArray(d.logos)) return json(res, 400, { erro: 'formato inválido' });
                    fs.mkdirSync(path.dirname(arq), { recursive: true });
                    fs.writeFileSync(arq, JSON.stringify({ versao: 1, logos: d.logos, guias: Array.isArray(d.guias) ? d.guias : [], categorias: Array.isArray(d.categorias) ? d.categorias : [] }, null, 1));
                    return json(res, 200, { ok: true, total: d.logos.length });
                }
                try { return json(res, 200, JSON.parse(fs.readFileSync(arq, 'utf8'))); } catch (e) { return json(res, 200, { versao: 1, logos: [] }); }
            }
            // guias (EPG): índice de canais do guia e o que passa agora num canal
            if (url.pathname === '/api/linkedit/epg/canais') {
                try { const c = await canaisDoGuia(url.searchParams.get('url') || '', { forcar: url.searchParams.get('forcar') === '1' }); return json(res, 200, { canais: c }); }
                catch (e) { return json(res, 200, { erro: e.message }); }
            }
            if (url.pathname === '/api/linkedit/epg/agora') {
                try { return json(res, 200, await programacao(url.searchParams.get('url') || '', url.searchParams.get('id') || '')); }
                catch (e) { return json(res, 200, { erro: e.message }); }
            }
            if (url.pathname === '/api/linkedit/tunel') return await tunel(req, res, '/api/linkedit/tunel');
            // 🔗 Link test: o link responde? deixa abrir dentro de outra página (cartucho web)?
            if (url.pathname === '/api/checar-link') {
                let alvo; try { alvo = new URL(url.searchParams.get('url') || ''); } catch (e) { return json(res, 400, { erro: 'link inválido' }); }
                if (!/^https?:$/.test(alvo.protocol)) return json(res, 400, { erro: 'só links http(s)' });
                if (/^(localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$|\[?f[cd])/i.test(alvo.hostname)) return json(res, 403, { erro: 'endereço interno não é testado' });
                const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
                try {
                    const r = await fetch(alvo, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (cartoonzine-studio link test)', Range: 'bytes=0-0' } });
                    try { await r.body?.cancel(); } catch (e) { /* */ }
                    const xfo = (r.headers.get('x-frame-options') || '').trim();
                    const csp = r.headers.get('content-security-policy') || '';
                    const fa = /frame-ancestors\s+([^;]+)/i.exec(csp);
                    let bloqueia = '';
                    if (/deny|sameorigin/i.test(xfo)) bloqueia = 'X-Frame-Options: ' + xfo;
                    else if (fa && !/(^|\s)\*(\s|$)/.test(fa[1])) bloqueia = 'frame-ancestors ' + fa[1].trim();
                    const faixa = /\/(\d+)\s*$/.exec(r.headers.get('content-range') || '');
                    return json(res, 200, { status: r.status === 206 ? 200 : r.status, final: r.url, tipo: (r.headers.get('content-type') || '').split(';')[0], tamanho: faixa ? +faixa[1] : (+r.headers.get('content-length') || 0), bloqueiaQuadro: bloqueia });
                } catch (e) {
                    return json(res, 200, { erro: e.name === 'AbortError' ? 'sem resposta em 15 s' : (e.cause && e.cause.code) || e.message });
                } finally { clearTimeout(t); }
            }
            if (url.pathname === '/api/proxy') {
                const alvo = new URL(url.searchParams.get('url') || '');
                if (alvo.protocol !== 'https:' || !HOSTS_PROXY.test(alvo.hostname)) return json(res, 403, { erro: 'host não permitido' });
                const cab = { 'User-Agent': 'cartoonzine-studio' };
                const aut = req.headers['x-proxy-authorization'];
                if (aut && /(^|\.)steamgriddb\.com$/i.test(alvo.hostname)) cab.Authorization = String(aut);
                const r = await fetch(alvo, { headers: cab });
                res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/json' });
                return res.end(Buffer.from(await r.arrayBuffer()));
            }
            // Arquivos estáticos (painel, core, dist)
            const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
            const abs = path.resolve(raiz, rel.endsWith('/') || rel === '' ? rel + 'index.html' : rel);
            if (!abs.startsWith(raiz + path.sep) || rel.split('/').some(p => p.startsWith('.'))) return json(res, 403, { erro: 'proibido' });
            if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
                if (fs.existsSync(path.join(abs, 'index.html'))) { res.writeHead(302, { Location: url.pathname + '/' }); return res.end(); }
                return json(res, 404, { erro: 'não encontrado' });
            }
            res.writeHead(200, { 'Content-Type': TIPOS_MIME[path.extname(abs)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
            fs.createReadStream(abs).pipe(res);
        } catch (e) {
            json(res, 500, { erro: e.message });
        }
    });
}

if (process.argv[1]?.endsWith('painel.mjs')) {
    const args = lerArgs(process.argv.slice(2));
    const porta = parseInt(args.porta || '4321', 10);
    criarServidor().listen(porta, '127.0.0.1', () => {
        console.log(`🎛  Cartoonzine Studio aberto em http://localhost:${porta}`);
        console.log('   Tudo que você salvar vai para conteudo/ e o dist/ é gerado na hora.');
        console.log('   Para publicar: commit + push. Ctrl+C fecha o painel.');
    });
}
