#!/usr/bin/env node
/**
 * 🔎 Índice das obras do Sidechain (listas/sc-*.json) → listas/indice-obras.json
 * O editor do Studio usa para avisar "esse vídeo já existe" sem abrir as listas gigantes:
 *   { gerado, tmdb: { "movie:123": [lista, grupo] }, nome: { "titulo|ano": [lista, grupo] } }
 * (séries entram uma vez pelo nome da série, não por episódio)
 */
import fs from 'node:fs';
import path from 'node:path';
import { Core, RAIZ } from './lib.mjs';

const PASTA = path.join(RAIZ, 'listas');
const out = { gerado: new Date().toISOString(), tmdb: {}, nome: {} };
let n = 0;
for (const f of fs.readdirSync(PASTA).filter(f => /^sc-.*\.json$/.test(f)).sort()) {
    let d; try { d = JSON.parse(fs.readFileSync(path.join(PASTA, f), 'utf8')); } catch (e) { continue; }
    if (!Array.isArray(d)) continue;
    const lista = f.replace(/\.json$/, '');
    for (const e of d) {
        if (!e) continue;
        const titulo = e.serie || e.title || e.name || '';
        const tipo = e.tmdbTipo || (e.serie ? 'tv' : 'movie');
        if (e.tmdbId && !e.tmdbPorNome) { const k = tipo + ':' + e.tmdbId; if (!out.tmdb[k]) { out.tmdb[k] = [lista, e.group || '']; n++; } }
        const nt = Core.normText(titulo);
        if (nt) { const k = nt + '|' + (e.year || ''); if (!out.nome[k]) out.nome[k] = [lista, e.group || '']; }
    }
}
fs.writeFileSync(path.join(PASTA, 'indice-obras.json'), JSON.stringify(out));
console.log(`🔎 indice-obras: ${Object.keys(out.tmdb).length} obras com TMDB · ${Object.keys(out.nome).length} por nome`);
