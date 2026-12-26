// ============================================================================
// 🖼️ VITRINE → BANNER FIXO (mestre do "fundo do topo" das categorias)
// Simulador da Category Page do app (navbar, fundo do topo com o mesmo corte e degradê, título,
// fileira de cards) para ajustar, item por item, QUAL imagem vai no topo (capa ou banner) e A ALTURA
// dela. Grava nos MESMOS campos do + Novo / Adicionar rápido / Cópias / Link Edit:
//   fundoImagem ('banner' | vazio = capa) · posFundo (0–100, vazio = centro) · bannerOk (🟢)
// Itens do Studio: no arquivo do item. Obras do Sidechain: em sidechain/fundos.json (o robô aplica).
// Salva em lotes: a cada ~20 itens, depois de um tempo parado, ao sair ou no 💾.
// ============================================================================
(function () {
    'use strict';
    const LOTE = 20, OCIOSO_MS = 45000, ALT_TOPO = 756, LARG = 1920, ALT = 1080, TOPO_NAV = 80;
    const ARQ_SC = 'sidechain/fundos.json';
    const S = {
        api: null, raiz: null, fonte: '', busca: '', soFalta: false, comBanner: false, atual: null, mostrar: 160,
        pend: new Map(),          // id → { fundoImagem, posFundo, bannerOk } ainda não gravado
        fundosSC: null,           // sidechain/fundos.json (itens: { "col|k": {...} })
        desfazer: [], sequencia: 0, feitos: 0, salvando: false, timer: null,
        dims: new Map(), meta: new Map(), tecla: false
    };
    const $ = (s, r) => (r || document).querySelector(s);
    const lim = (n) => Math.max(0, Math.min(100, Math.round(n)));
    const numPos = (v) => (v === '' || v == null || !Number.isFinite(+v) ? null : lim(+v));
    const esc = (s) => S.api.esc(s);
    const cssUrl = (u) => `url("${String(u).replace(/["\\\n]/g, encodeURIComponent)}")`;
    const guardar = () => S.api.guardar;

    // ---------------- dados ----------------
    function fontes() {
        const { estado, C } = S.api;
        const temPos = (col) => C.TIPOS[col.tipo] && C.TIPOS[col.tipo].campos.some(c => c.k === 'posFundo');
        const lista = estado.config.colecoes.filter(temPos).map(col => ({
            id: 'studio:' + col.id, col, sc: false,
            rot: `${col.icone || '📚'} ${col.nome}`, n: estado.indice.filter(i => i.caminho.startsWith('conteudo/' + col.id + '/') && !i.rascunho).length
        }));
        const sc = S.sc && S.sc.itens ? S.sc.itens : [];
        const porCol = new Map();
        sc.forEach(v => { if (v._sc && !v._sc.sumiu) porCol.set(v._sc.col, (porCol.get(v._sc.col) || 0) + 1); });
        for (const [cid, n] of porCol) {
            const col = estado.config.colecoes.find(c => c.id === cid) || { id: cid, nome: cid };
            lista.push({ id: 'sc:' + cid, col, sc: true, rot: `🔀 ${col.nome} · Sidechain`, n });
        }
        return lista;
    }
    const fonteAtual = () => fontes().find(f => f.id === S.fonte) || fontes()[0];
    const chaveSC = (v) => v._sc.col + '|' + v._sc.k;

    // lista de cada categoria fica guardada (o Sidechain tem dezenas de milhares de obras); refaz quando o índice muda
    const memo = new Map();
    function itensDaFonte(f) {
        if (!f) return [];
        const m = memo.get(f.id), fichas = [S.api.estado.indice, S.sc.itens, S.fundosSC];
        if (m && m.fichas.every((x, i) => x === fichas[i])) return m.lista;
        const lista = montarItens(f);
        memo.set(f.id, { fichas, lista });
        return lista;
    }
    function montarItens(f) {
        let base;
        if (!f.sc) {
            base = S.api.estado.indice.filter(i => i.caminho.startsWith('conteudo/' + f.col.id + '/') && !i.rascunho).map(i => ({
                id: i.caminho, nome: i.nome || i.caminho.split('/').pop().replace(/\.json$/, ''), ano: i.ano, capa: i.capa, banner: i.banner,
                fundoImagem: i.fundoImagem === 'banner' || i.fundoImagem === 'capa' ? i.fundoImagem : '', posFundo: numPos(i.posFundo), bannerOk: !!i.bannerOk
            }));
        } else {
            const fz = (S.fundosSC && S.fundosSC.itens) || {};
            base = (S.sc.itens || []).filter(v => v._sc && !v._sc.sumiu && v._sc.col === f.col.id).map(v => {
                const g = fz[chaveSC(v)];
                return { id: v.caminho, sc: v._sc, nome: v.nome, ano: v.ano, capa: v.capa, banner: v.banner,
                    fundoImagem: g ? (g.fundoImagem === 'banner' || g.fundoImagem === 'capa' ? g.fundoImagem : '') : (v.fundoImagem || ''),
                    posFundo: g ? numPos(g.posFundo) : numPos(v.posFundo), bannerOk: !!(g && g.bannerOk) };
            });
        }
        base.forEach(it => { const p = S.pend.get(it.id); if (p) Object.assign(it, p); });
        return base.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt', { numeric: true }));
    }
    // 🎞️ mesma regra do app: com banner, o banner (a capa só se escolhida à mão)
    const usaBanner = (it) => !!it.banner && it.fundoImagem !== 'capa';
    const imagemDe = (it) => (usaBanner(it) && it.banner) || it.capa || it.banner || '';
    const estadoLed = (it) => (!imagemDe(it) ? 'sem' : it.bannerOk ? 'ok' : 'falta');
    function filtrar(itens) {
        const q = S.busca.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        return itens.filter(it => (!S.soFalta || estadoLed(it) === 'falta' || it.id === S.atual)
            && (!S.comBanner || it.banner)
            && (!q || String(it.nome).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q)));
    }

    // ---------------- mudar um item ----------------
    function mudar(it, campos, opDesfazer) {
        const antes = { fundoImagem: it.fundoImagem, posFundo: it.posFundo, bannerOk: it.bannerOk };
        if (opDesfazer !== false) {
            const u = S.desfazer[S.desfazer.length - 1], agora = Date.now();
            if (!(u && u.id === it.id && opDesfazer === 'junta' && agora - u.t < 900)) S.desfazer.push({ id: it.id, antes, t: agora });
            else u.t = agora;
            if (S.desfazer.length > 200) S.desfazer.shift();
        }
        Object.assign(it, campos);
        S.pend.set(it.id, { fundoImagem: it.fundoImagem, posFundo: it.posFundo, bannerOk: it.bannerOk });
        agendar();
    }
    function agendar() {
        clearTimeout(S.timer);
        if (contarPend() >= LOTE) { salvarAgora(); return; }
        if (S.pend.size) S.timer = setTimeout(() => salvarAgora(), OCIOSO_MS);
        pintarStatus();
    }
    const contarPend = () => S.pend.size;

    async function salvarAgora() {
        if (S.salvando || !S.pend.size || !S.api) return;
        clearTimeout(S.timer);
        S.salvando = true; pintarStatus();
        const lote = new Map(S.pend), { estado, C } = S.api;
        try {
            const mudancas = [];
            for (const [id, v] of lote) {
                if (id.startsWith('sidechain/')) continue;
                const bruto = await estado.repo.ler(id);
                const novo = Object.assign({}, bruto);
                if (v.fundoImagem === 'banner' || v.fundoImagem === 'capa') novo.fundoImagem = v.fundoImagem; else delete novo.fundoImagem;
                if (v.posFundo != null) novo.posFundo = v.posFundo; else delete novo.posFundo;
                if (v.bannerOk) novo.bannerOk = true; else delete novo.bannerOk;
                mudancas.push({ caminho: id, conteudo: C.serializar(novo) });
            }
            const scs = [...lote.keys()].filter(id => id.startsWith('sidechain/'));
            if (scs.length) {
                const atual = await estado.repo.ler(ARQ_SC).catch(() => null);
                const itens = Object.assign({}, (atual && atual.itens) || {});
                for (const id of scs) {
                    const v = lote.get(id), sc = (S.sc.porCaminho.get(id) || {})._sc; if (!sc) continue;
                    const o = {};
                    if (v.fundoImagem === 'banner' || v.fundoImagem === 'capa') o.fundoImagem = v.fundoImagem;
                    if (v.posFundo != null) o.posFundo = v.posFundo;
                    if (v.bannerOk) o.bannerOk = true;
                    itens[sc.col + '|' + sc.k] = o;
                }
                S.fundosSC = { versao: 1, em: new Date().toISOString(), itens };
                mudancas.push({ caminho: ARQ_SC, conteudo: JSON.stringify(S.fundosSC, null, 1) + '\n' });
            }
            if (mudancas.length) {
                const n = lote.size;
                await S.api.salvar(mudancas, `Studio: banner fixo (${n} ${n === 1 ? 'item ajustado' : 'itens ajustados'})`);
            }
            // tira da fila só o que não mudou de novo enquanto salvava
            for (const [id, v] of lote) if (JSON.stringify(S.pend.get(id)) === JSON.stringify(v)) S.pend.delete(id);
            S.api.aviso(`💾 Banner fixo: ${lote.size} ${lote.size === 1 ? 'item salvo' : 'itens salvos'}${scs.length ? ' (🔀 Sidechain: vale no app depois da próxima rodada do robô)' : ''}.`, 'ok');
        } catch (e) {
            S.api.aviso('Banner fixo: não salvou (' + e.message + '). Os ajustes continuam na fila.', 'ruim');
        }
        S.salvando = false;
        if (S.raiz && S.raiz.isConnected) desenhar(S.raiz, S.api, true); else pintarStatus();
        if (S.pend.size >= LOTE) agendar();
    }

    // ---------------- tamanho da imagem (para o arraste andar junto com o dedo) ----------------
    function dimensoes(url) {
        if (!url) return Promise.resolve(null);
        if (!S.dims.has(url)) S.dims.set(url, new Promise(res => {
            const im = new Image(); im.referrerPolicy = 'no-referrer';
            im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight });
            im.onerror = () => res(null);
            im.src = url;
        }));
        return S.dims.get(url);
    }
    // quanto a imagem "sobra" na altura do topo (px da TV); 0 = imagem mais larga que o topo: a altura não muda nada
    const sobra = (d) => (!d ? 0 : Math.max(0, d.h * Math.max(LARG / d.w, ALT_TOPO / d.h) - ALT_TOPO));

    // ✨ sugerir: procura a faixa da imagem com mais detalhe (bordas) — rostos e títulos costumam estar lá
    function sugerir(url, d) {
        return new Promise(res => {
            const plano = () => res(null);
            if (!url || !d || !sobra(d)) return plano();
            const im = new Image(); im.crossOrigin = 'anonymous';
            im.onload = () => {
                try {
                    const W = 64, H = Math.max(8, Math.round(64 * im.naturalHeight / im.naturalWidth));
                    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
                    const g = cv.getContext('2d'); g.drawImage(im, 0, 0, W, H);
                    const px = g.getImageData(0, 0, W, H).data, lum = (x, y) => { const i = (y * W + x) * 4; return px[i] * .3 + px[i + 1] * .59 + px[i + 2] * .11; };
                    const linha = new Float64Array(H);
                    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) linha[y] += Math.abs(lum(x + 1, y) - lum(x - 1, y)) + Math.abs(lum(x, y + 1) - lum(x, y - 1));
                    const esc_ = Math.max(LARG / d.w, ALT_TOPO / d.h), vis = Math.max(1, Math.round(H * ALT_TOPO / (d.h * esc_)));
                    let melhor = -1, topo = 0;
                    for (let t = 0; t + vis <= H; t++) {
                        let soma = 0; for (let y = t; y < t + vis; y++) soma += linha[y];
                        soma *= 1 - 0.25 * (t / Math.max(1, H - vis));          // empate: prefere mais para cima
                        if (soma > melhor) { melhor = soma; topo = t; }
                    }
                    res(H - vis > 0 ? lim(topo / (H - vis) * 100) : null);
                } catch (e) { plano(); }                                          // imagem sem permissão (CORS): sem leitura
            };
            im.onerror = plano;
            im.src = url + (url.includes('?') ? '&' : '?') + 'cors=1';
        });
    }

    // ---------------- metadados para o título do simulador ----------------
    function meta(it) {
        if (it.sc || !it.id.startsWith('conteudo/')) return Promise.resolve(null);
        if (!S.meta.has(it.id)) S.meta.set(it.id, S.api.estado.repo.ler(it.id).catch(() => null));
        return S.meta.get(it.id);
    }

    // ---------------- desenho ----------------
    const CSS_TV = `<style>
      .bfx-tv{position:absolute;left:0;top:0;width:${LARG}px;height:${ALT}px;transform-origin:0 0;background:#000;overflow:hidden;color:#fff;font-family:Inter,Saira,system-ui,sans-serif;user-select:none}
      .bfx-tv .t-spot{position:absolute;left:0;top:0;width:100%;height:${ALT_TOPO}px;z-index:0}
      .bfx-tv .t-img{position:absolute;inset:0;background-size:cover;background-repeat:no-repeat;background-position:center center;opacity:.5}
      .bfx-tv .t-deg{position:absolute;inset:0;background:linear-gradient(to bottom,transparent 20%,rgba(0,0,0,.8) 70%,#000 100%)}
      .bfx-tv .t-vin{position:absolute;inset:0;z-index:1;background:linear-gradient(to bottom,rgba(0,0,0,.8),transparent 50%,rgba(0,0,0,.9));pointer-events:none}
      .bfx-tv .t-pe{position:absolute;left:0;right:0;bottom:0;height:324px;z-index:15;background:linear-gradient(to top,#000,rgba(0,0,0,.85) 50%,transparent);pointer-events:none}
      .bfx-tv .t-cab{position:absolute;left:0;right:0;top:${TOPO_NAV}px;z-index:10;padding:43px 48px 16px}
      .bfx-tv .t-volta{display:flex;align-items:center;gap:12px;color:#6b7280;font:900 10px/1 Inter,sans-serif;letter-spacing:.2em;text-transform:uppercase}
      .bfx-tv .t-volta i{width:34px;height:34px;border-radius:50%;border:1px solid #1f2937;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;font-style:normal;font-size:14px}
      .bfx-tv .t-linha{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;margin-top:64px}
      .bfx-tv .t-info{max-width:672px;min-height:220px;display:flex;flex-direction:column;justify-content:flex-end}
      .bfx-tv .t-info h1{margin:0;padding:0 8px;font:italic 900 48px/1 Inter,Saira,sans-serif;letter-spacing:-.05em;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:900px}
      .bfx-tv .t-barra{height:6px;width:128px;border-radius:99px;margin-top:16px;background:linear-gradient(90deg,#06b6d4,#8b5cf6);box-shadow:0 0 20px #06b6d4}
      .bfx-tv .t-tags{display:flex;align-items:center;gap:8px;margin-top:16px;font:700 10px/1 Inter,sans-serif;letter-spacing:.05em;text-transform:uppercase;color:#d1d5db}
      .bfx-tv .t-tags .g{color:#4ade80}
      .bfx-tv .t-tags span.b{display:inline-flex;align-items:center;gap:4px;width:200px;height:18px;padding:0 6px;border-radius:4px;overflow:hidden;white-space:nowrap}
      .bfx-tv .t-tags .c{border:1px solid rgba(6,182,212,.4);background:rgba(6,182,212,.15)}.bfx-tv .t-tags .c em{color:#22d3ee;font-style:normal}
      .bfx-tv .t-tags .f{border:1px solid rgba(217,70,239,.4);background:rgba(217,70,239,.15)}.bfx-tv .t-tags .f em{color:#e879f9;font-style:normal}
      .bfx-tv .t-tags .hd{border:1px solid rgba(107,114,128,.5);padding:3px 12px;border-radius:4px;background:rgba(0,0,0,.4)}
      .bfx-tv .t-desc{margin:16px 0 0;width:500px;min-height:40px;padding:4px 0 4px 12px;border-left:4px solid #06b6d4;border-radius:0 6px 6px 0;background:rgba(6,182,212,.05);color:rgba(34,211,238,.9);font:700 10px/1.5 Inter,sans-serif;letter-spacing:.1em;text-transform:uppercase;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
      .bfx-tv .t-dir{text-align:right;display:flex;flex-direction:column;align-items:flex-end}
      .bfx-tv .t-dir h2{margin:0;font:italic 900 30px/1 Inter,Saira,sans-serif;letter-spacing:-.05em;text-transform:uppercase;text-shadow:0 5px 15px rgba(0,0,0,.8)}
      .bfx-tv .t-dir h2 span{color:#22d3ee}
      .bfx-tv .t-cont{color:#22d3ee;font:700 10px/1 Inter,sans-serif;letter-spacing:.3em;text-transform:uppercase;margin-top:4px}
      .bfx-tv .t-filtros{display:flex;gap:12px;margin-top:20px}
      .bfx-tv .t-filtros div{display:flex;flex-direction:column;align-items:center}
      .bfx-tv .t-filtros small{font:700 8px/1 Inter,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#06b6d4;margin-bottom:4px}
      .bfx-tv .t-filtros p{margin:0;display:flex;align-items:center;gap:4px;padding:4px;border-radius:99px;background:rgba(0,0,0,.4);border:1px solid rgba(255,255,255,.1);font:900 10px/1 Inter,sans-serif;letter-spacing:.1em;text-transform:uppercase}
      .bfx-tv .t-filtros p i{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#9ca3af;font-style:normal}
      .bfx-tv .t-filtros p b{min-width:90px;text-align:center}
      .bfx-tv .t-rows{position:absolute;left:0;right:0;top:${TOPO_NAV + 43 + 34 + 64 + 220 + 16}px;z-index:10}
      .bfx-tv .t-rows h3{margin:0 0 16px;padding:0 48px;font:900 12px/1 Inter,sans-serif;letter-spacing:.3em;text-transform:uppercase;color:#6b7280;opacity:.8}
      .bfx-tv .t-row{display:flex;gap:24px;padding:0 48px;align-items:stretch}
      .bfx-tv .t-tvp{flex:none;width:820px;border-radius:24px;overflow:hidden;border:2px solid rgba(6,182,212,.3);box-shadow:0 0 30px rgba(6,182,212,.15);position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#05080c}
      .bfx-tv .t-tvp i{width:64px;height:64px;border-radius:50%;background:rgba(6,182,212,.2);border:1px solid rgba(34,211,238,.5);box-shadow:0 0 20px #06b6d4;display:flex;align-items:center;justify-content:center;font-style:normal;color:#22d3ee;font-size:26px;margin-bottom:12px}
      .bfx-tv .t-tvp b{font:900 10px/1 Inter,sans-serif;letter-spacing:.4em;color:#22d3ee}.bfx-tv .t-tvp small{font:700 8px/1 Inter,sans-serif;letter-spacing:.1em;color:#9ca3af;margin-top:4px;text-transform:uppercase}
      .bfx-tv .t-card{flex:none;width:400px;padding:12px;border-radius:32px;box-sizing:border-box}
      .bfx-tv .t-card.foco{background:rgba(6,182,212,.08);box-shadow:0 0 0 2px rgba(34,211,238,.7),0 0 40px rgba(6,182,212,.35)}
      .bfx-tv .t-card div{position:relative;aspect-ratio:3/4;border-radius:16px;overflow:hidden;border:1px solid rgba(255,255,255,.1);background:#111 center/cover no-repeat;box-shadow:0 10px 20px rgba(0,0,0,.5)}
      .bfx-tv .t-card div::after{content:"";position:absolute;inset:0;background:linear-gradient(to top,#000,rgba(0,0,0,.4) 50%,transparent);opacity:.8}
      .bfx-tv .t-card b{position:absolute;left:24px;right:24px;bottom:24px;z-index:1;font:italic 900 14px/1.2 Inter,sans-serif;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    </style>`;

    function htmlTV(f, it, fila, info) {
        const N = window.CZNavbarSim ? window.CZNavbarSim.html({ ativa: String(f.col.nome || '').toUpperCase() }) : '';
        const url = it ? imagemDe(it) : '';
        const idx = fila.findIndex(x => x.id === (it && it.id)), prox = fila.slice(Math.max(0, idx), Math.max(0, idx) + 4);
        const m = info || {};
        const generos = [].concat(m.generos || m.genero || []).slice(0, 3).join(' · ');
        return CSS_TV + `<div class="bfx-tv" id="bfx-tv">
          <div class="t-spot"><div class="t-img" id="bfx-img" style="${url ? `background-image:${cssUrl(url)};` : ''}background-position:center ${it && it.posFundo != null ? it.posFundo : 50}%"></div><div class="t-deg"></div></div>
          <div class="t-vin"></div>
          ${N}
          <div class="t-cab">
            <div class="t-volta"><i>‹</i>Voltar para Início</div>
            <div class="t-linha">
              <div class="t-info">
                <h1>${esc(it ? it.nome : 'Nenhum item')}</h1>
                <div class="t-barra"></div>
                <div class="t-tags"><span class="g">InfoBox ultra</span>
                  <span class="b c"><em>${m.notaImdb ? 'IMDb:' : 'Ano:'}</em>${esc(m.notaImdb ? '★ ' + m.notaImdb : (it && it.ano) || '—')}</span>
                  <span class="b f"><em>Assistir:</em>${esc(generos || (it && it.sc ? 'Sidechain' : f.col.nome))}</span>
                  <span class="hd">HD</span></div>
                <p class="t-desc">${esc(m.descricao || (it && it.ano ? it.ano + (generos ? ' · ' + generos : '') : ''))}</p>
              </div>
              <div class="t-dir">
                <h2>${esc(f.col.nome)}<span>.</span></h2>
                <div class="t-cont">${fila.length} títulos</div>
                <div class="t-filtros">
                  <div><small>Cat//</small><p><i>❮</i><b>Todos</b><i>❯</i></p></div>
                  <div><small>Letra//</small><p><i>❮</i><b>A-Z</b><i>❯</i></p></div>
                  <div><small>Época//</small><p><i>❮</i><b>Todas</b><i>❯</i></p></div>
                </div>
              </div>
            </div>
          </div>
          <div class="t-rows"><h3>Seleção Parte 1</h3>
            <div class="t-row"><div class="t-tvp"><i>▶</i><b>CARTOONZINE</b><small>Preview</small></div>
              ${prox.map((x, i) => `<div class="t-card ${i === 0 ? 'foco' : ''}"><div style="${x.capa ? `background-image:${cssUrl(x.capa)}` : ''}"><b>${esc(x.nome)}</b></div></div>`).join('')}
            </div></div>
          <div class="t-pe"></div>
        </div>`;
    }

    const LED_TXT = { ok: '🟢 ajustado', falta: '🟠 ainda não ajustado', sem: '⚫ sem imagem' };
    const posTxt = (it) => (it.posFundo == null ? 'centro' : it.posFundo + '%');
    function cardMini(it) {
        const e = estadoLed(it);
        return `<button type="button" class="bfx-card ${it.id === S.atual ? 'atual' : ''}" data-bfx="${esc(it.id)}" title="${esc(it.nome)} — ${LED_TXT[e]}">
            <span class="bfx-capa" style="${it.capa ? `background-image:${cssUrl(it.capa)}` : ''}"></span>
            <i class="bfx-led ${e}"></i>
            <span class="bfx-selo">${usaBanner(it) ? '🎞️' : '🖼️'} ${posTxt(it)}</span>
            <span class="bfx-nome">${esc(it.nome)}</span>
          </button>`;
    }

    function desenhar(raiz, api, manterRolagem) {
        S.api = api; S.raiz = raiz;
        if (!S.fonte) S.fonte = guardar().ler('czs-bfx-fonte') || '';
        if (!S.sc) { S.sc = { itens: [], porCaminho: new Map() }; carregarSC(); }
        if (!S.fundosSC) { S.fundosSC = { itens: {} }; api.estado.repo.ler(ARQ_SC).then(j => { if (j && j.itens) { S.fundosSC = j; if (S.raiz && S.raiz.isConnected) desenhar(S.raiz, S.api, true); } }).catch(() => {}); }
        ligarTeclas();
        const lista = fontes(); const f = fonteAtual();
        if (!f) { raiz.innerHTML = '<div class="vazio"><b>Nenhuma coleção com fundo do topo</b></div>'; return; }
        S.fonte = f.id;
        const todos = itensDaFonte(f), fila = filtrar(todos);
        if (!fila.some(x => x.id === S.atual)) S.atual = (fila.find(x => estadoLed(x) === 'falta') || fila[0] || {}).id || null;
        const it = fila.find(x => x.id === S.atual) || null;
        const comImg = todos.filter(x => imagemDe(x)), ok = comImg.filter(x => x.bannerOk).length, pct = comImg.length ? Math.round(ok / comImg.length * 100) : 0;
        const faltam = comImg.length - ok;
        const rolagem = manterRolagem && $('.bfx-fila', raiz) ? $('.bfx-fila', raiz).scrollTop : 0;
        const mostrar = Math.max(S.mostrar, fila.findIndex(x => x.id === S.atual) + 20);
        raiz.innerHTML = `
          <div class="bfx-barra">
            <select class="campo" id="bfx-fonte" aria-label="Categoria">${lista.map(x => `<option value="${esc(x.id)}" ${x.id === f.id ? 'selected' : ''}>${esc(x.rot)} (${x.n})</option>`).join('')}
              ${S.sc.carregando ? '<option disabled>🔀 Sidechain: carregando…</option>' : ''}</select>
            <button type="button" class="bfx-chip ${S.soFalta ? 'on' : ''}" id="bfx-sofalta">🟠 Só não ajustados</button>
            <button type="button" class="bfx-chip ${S.comBanner ? 'on' : ''}" id="bfx-combanner">🎞️ Com banner</button>
            <input class="campo bfx-busca" id="bfx-busca" type="search" placeholder="🔍 buscar título…" value="${esc(S.busca)}" aria-label="Buscar título">
            <span class="espaco"></span>
            <span class="bfx-seq ${S.sequencia ? '' : 'apagada'}" title="Ajustados em sequência nesta sessão">🔥 ${S.sequencia} seguidos</span>
            <span class="bfx-prog"><b>${ok} / ${comImg.length}</b> ajustados <span class="bfx-trilho"><i style="width:${pct}%"></i></span> ${pct}%</span>
          </div>
          <div class="bfx-duo">
            <section class="bfx-palco">
              <div class="bfx-tela" id="bfx-tela">
                ${htmlTV(f, it, fila, null)}
                <div class="bfx-rail" id="bfx-rail" title="Altura da imagem: arraste a bolinha (topo ↔ pé)"><span class="bfx-rail-t">topo</span><i id="bfx-knob"><em id="bfx-knob-n"></em></i><span class="bfx-rail-p">pé</span></div>
                <div class="bfx-dica-arrasta" id="bfx-arrasta">⇕ arraste a imagem</div>
                <div class="bfx-largo" id="bfx-largo" hidden>Esta imagem é mais larga que o topo: a altura não muda nada aqui.</div>
              </div>
              <div class="bfx-ferr">
                <span class="seg-fundo" role="radiogroup" aria-label="Imagem do topo">
                  <label><input type="radio" name="bfx-img" value="capa" ${it && !usaBanner(it) ? 'checked' : ''} ${it ? '' : 'disabled'}><span>🖼️ Capa</span></label>
                  <label title="${it && !it.banner ? 'Este item não tem banner: o app usaria a capa' : 'Usar o banner no topo (B)'}"><input type="radio" name="bfx-img" value="banner" ${it && usaBanner(it) ? 'checked' : ''} ${it && it.banner ? '' : 'disabled'}><span>🎞️ Banner</span></label>
                </span>
                <button type="button" class="btn mini" id="bfx-centro" ${it ? '' : 'disabled'} title="Centro (C)">◎ Centro</button>
                <button type="button" class="btn mini" id="bfx-sugerir" ${it ? '' : 'disabled'} title="Procura a parte da imagem com mais detalhe">✨ Sugerir</button>
                <button type="button" class="btn mini" id="bfx-desfazer" ${S.desfazer.length ? '' : 'disabled'} title="Desfazer (Z)">↶ Desfazer</button>
                ${it && !it.sc ? '<button type="button" class="btn mini fantasma" id="bfx-editar" title="Abrir o item completo">✎ Item</button>' : ''}
                <span class="espaco"></span>
                <button type="button" class="btn mini principal bfx-ok" id="bfx-ok" ${it && imagemDe(it) ? '' : 'disabled'} title="Marca 🟢 e vai para o próximo não ajustado (Enter)">✓ Ajustado · próximo ⏎</button>
              </div>
              <div class="bfx-fila-cab"><b>${esc(f.col.nome)}${f.sc ? ' · 🔀 Sidechain' : ''}</b><span class="dica">${fila.length} na fila · ${ok} ajustados</span></div>
              <div class="bfx-fila">${fila.slice(0, mostrar).map(cardMini).join('') || '<div class="vazio"><b>Nada aqui</b>Mude os filtros.</div>'}
                ${fila.length > mostrar ? `<button type="button" class="btn mini bfx-mais" id="bfx-mais">Mostrar mais (${fila.length - mostrar})</button>` : ''}</div>
            </section>
            <aside class="bfx-lado">
              <div class="painel bfx-bloco">
                ${it ? `<div class="bfx-it"><span class="bfx-it-capa" style="${it.capa ? `background-image:${cssUrl(it.capa)}` : ''}"></span>
                  <div><b>${esc(it.nome)}</b><span class="dica">${esc(f.col.nome)}${it.ano ? ' · ' + esc(it.ano) : ''}${it.sc ? ' · 🔀 Sidechain' : ''}</span>
                  <span class="bfx-it-led"><i class="bfx-led ${estadoLed(it)}"></i>${LED_TXT[estadoLed(it)].replace(/^\S+ /, '')}</span>
                  <span class="dica" id="bfx-it-pos">${usaBanner(it) ? '🎞️ banner' : '🖼️ capa'} · ${posTxt(it)}</span></div></div>
                  <div class="bfx-mini" id="bfx-mini" style="${imagemDe(it) ? `background-image:${cssUrl(imagemDe(it))};` : ''}background-position:center ${it.posFundo != null ? it.posFundo : 50}%"><span>mesma posição no + Novo e no Link Edit</span></div>` : '<p class="dica">Escolha um card.</p>'}
              </div>
              <div class="painel bfx-bloco"><h3 class="vit-h">Atalhos</h3>
                <ul class="bfx-atalhos">
                  <li><kbd>↑</kbd><kbd>↓</kbd> sobe / desce a imagem (1%)</li>
                  <li><kbd>⇧</kbd>+<kbd>↑</kbd><kbd>↓</kbd> pula 10%</li>
                  <li><kbd>B</kbd> capa ⇄ banner</li>
                  <li><kbd>C</kbd> centro</li>
                  <li><kbd>⏎</kbd> ajustado + próximo não ajustado</li>
                  <li><kbd>←</kbd><kbd>→</kbd> card anterior / próximo</li>
                  <li><kbd>Z</kbd> desfazer</li>
                </ul></div>
              <div class="painel bfx-bloco"><h3 class="vit-h">Fila</h3>
                <p class="bfx-linha">${faltam} não ajustados nesta categoria</p>
                ${outrasFontes(f)}
                <p class="bfx-linha" id="bfx-status"></p>
                <button type="button" class="btn mini" id="bfx-salvar">💾 Salvar agora</button>
              </div>
            </aside>
          </div>`;
        ligar(raiz, f, fila, it);
        escalar();
        if (rolagem) $('.bfx-fila', raiz).scrollTop = rolagem;
        if (!manterRolagem) rolarFila();
        pintarStatus();
        if (it) {
            pintarPos(it);
            meta(it).then(m => { if (m && S.atual === it.id && $('#bfx-tela')) { const tv = $('#bfx-tv'); const tmp = document.createElement('div'); tmp.innerHTML = htmlTV(f, it, fila, m); const novo = tmp.querySelector('.bfx-tv'); if (tv && novo) { ['.t-tags', '.t-desc'].forEach(s => { const a = tv.querySelector(s), b = novo.querySelector(s); if (a && b) a.replaceWith(b); }); } } });
        }
    }
    function outrasFontes(f) {
        const out = [];
        for (const x of fontes()) {
            if (x.id === f.id) continue;
            const t = itensDaFonte(x).filter(i => imagemDe(i) && !i.bannerOk).length;
            if (t) out.push(`<button type="button" class="bfx-outra" data-fonte="${esc(x.id)}">${esc(x.rot)}: ${t} não ajustados</button>`);
        }
        return out.slice(0, 6).join('');
    }

    async function carregarSC() {
        S.sc.carregando = true;
        try { const sc = await S.api.lerSC(); S.sc = { itens: sc.itens || [], porCaminho: sc.porCaminho || new Map() }; }
        catch (e) { S.sc = { itens: [], porCaminho: new Map() }; }
        S.sc.carregando = false;
        if (S.raiz && S.raiz.isConnected) desenhar(S.raiz, S.api, true);
    }

    function pintarStatus() {
        const st = $('#bfx-status'); if (!st) return;
        const n = S.pend.size;
        st.innerHTML = S.salvando ? '⏳ salvando…' : n ? `<i class="bfx-led falta"></i> ${n} ${n === 1 ? 'ajuste' : 'ajustes'} na fila (salva sozinho a cada ${LOTE}, ou parado 45 s)` : '<i class="bfx-led ok"></i> tudo salvo';
        const b = $('#bfx-salvar'); if (b) b.disabled = !n || S.salvando;
    }

    // escala a TV de 1920 px para a largura do quadro
    let ro = null;
    function escalar() {
        const tela = $('#bfx-tela'), tv = $('#bfx-tv'); if (!tela || !tv) return;
        const k = tela.clientWidth / LARG; tv.style.transform = `scale(${k})`; tela.style.height = (ALT * k) + 'px';
        const rail = $('#bfx-rail'); if (rail) { rail.style.top = (TOPO_NAV + 24) * k + 'px'; rail.style.height = (ALT_TOPO - TOPO_NAV - 48) * k + 'px'; }
        if (!ro && window.ResizeObserver) { ro = new ResizeObserver(() => escalar()); }
        if (ro) { ro.disconnect(); ro.observe(tela); }
    }

    // atualiza só a posição (rápido: durante o arraste)
    function pintarPos(it) {
        const y = it.posFundo == null ? 50 : it.posFundo, url = imagemDe(it);
        const img = $('#bfx-img'); if (img) { img.style.backgroundImage = url ? cssUrl(url) : 'none'; img.style.backgroundPosition = `center ${y}%`; }
        const mini = $('#bfx-mini'); if (mini) { mini.style.backgroundImage = url ? cssUrl(url) : 'none'; mini.style.backgroundPosition = `center ${y}%`; }
        const knob = $('#bfx-knob'); if (knob) knob.style.top = y + '%';
        const n = $('#bfx-knob-n'); if (n) n.textContent = it.posFundo == null ? 'centro' : y + '%';
        const p = $('#bfx-it-pos'); if (p) p.textContent = `${usaBanner(it) ? '🎞️ banner' : '🖼️ capa'} · ${posTxt(it)}`;
        const card = document.querySelector(`.bfx-card[data-bfx="${CSS.escape(it.id)}"]`);
        if (card) { card.querySelector('.bfx-selo').textContent = `${usaBanner(it) ? '🎞️' : '🖼️'} ${posTxt(it)}`; const l = card.querySelector('.bfx-led'); l.className = 'bfx-led ' + estadoLed(it); }
        dimensoes(url).then(d => { const l = $('#bfx-largo'); if (l && imagemDe(it) === url) l.hidden = !d || sobra(d) > 1; });
        pintarStatus();
        const dz = $('#bfx-desfazer'); if (dz) dz.disabled = !S.desfazer.length;
    }

    // rola só a fila de cards (não a página) até o card atual
    function rolarFila() {
        const fila = $('.bfx-fila'), at = $('.bfx-card.atual'); if (!fila || !at) return;
        const t = at.offsetTop, b = t + at.offsetHeight;
        if (t < fila.scrollTop) fila.scrollTop = t - 6; else if (b > fila.scrollTop + fila.clientHeight) fila.scrollTop = b - fila.clientHeight + 6;
    }
    function itemAtual() { const f = fonteAtual(); return f && itensDaFonte(f).find(x => x.id === S.atual); }
    function filaAtual() { const f = fonteAtual(); return f ? filtrar(itensDaFonte(f)) : []; }
    function irPara(id) { S.atual = id; desenhar(S.raiz, S.api, true); rolarFila(); }
    function andar(d) { const fila = filaAtual(), i = fila.findIndex(x => x.id === S.atual); const n = fila[Math.max(0, Math.min(fila.length - 1, i + d))]; if (n && n.id !== S.atual) irPara(n.id); }
    function moverPos(it, novo, junta) { mudar(it, { posFundo: novo == null ? null : lim(novo) }, junta ? 'junta' : true); pintarPos(it); }
    function trocarImagem(it, qual) {
        if (qual === 'banner' && !it.banner) { S.api.aviso('Este item não tem banner.', ''); return; }
        mudar(it, { fundoImagem: qual === 'banner' ? 'banner' : (it.banner ? 'capa' : '') });   // capa à mão só se houver banner desenhar(S.raiz, S.api, true);
    }
    function ajustadoProximo() {
        const it = itemAtual(); if (!it || !imagemDe(it)) return;
        const fila = filaAtual(), i = fila.findIndex(x => x.id === it.id);
        const prox = fila.slice(i + 1).concat(fila.slice(0, i)).find(x => estadoLed(x) === 'falta');
        const jaEstava = it.bannerOk;
        mudar(it, { bannerOk: true });
        if (!jaEstava) { S.sequencia++; S.feitos++; if (S.feitos % 25 === 0) festa(S.feitos); }
        S.atual = prox ? prox.id : it.id;
        desenhar(S.raiz, S.api, true);
        rolarFila();
    }
    function desfazer() {
        const u = S.desfazer.pop(); if (!u) return;
        const f = fontes().find(x => itensDaFonte(x).some(i => i.id === u.id));
        if (f) { S.fonte = f.id; const it = itensDaFonte(f).find(i => i.id === u.id); mudar(it, u.antes, false); S.atual = u.id; if (u.antes.bannerOk === false && S.sequencia) S.sequencia--; }
        desenhar(S.raiz, S.api, true);
    }
    function festa(n) {
        const tela = $('#bfx-tela'); if (!tela) return;
        const d = document.createElement('div'); d.className = 'bfx-festa';
        d.innerHTML = `<b>🎉 ${n} ajustados nesta sessão!</b>` + Array.from({ length: 28 }, (_, i) => `<i style="--x:${Math.random() * 100}%;--d:${(Math.random() * .6).toFixed(2)}s;--c:${['#22d3ee', '#a855f7', '#f472b6', '#facc15', '#4ade80'][i % 5]}"></i>`).join('');
        tela.appendChild(d); setTimeout(() => d.remove(), 2600);
    }

    function ligar(raiz, f, fila, it) {
        $('#bfx-fonte', raiz).onchange = (e) => { S.fonte = e.target.value; guardar().gravar('czs-bfx-fonte', S.fonte); S.atual = null; S.mostrar = 160; desenhar(raiz, S.api); };
        $('#bfx-sofalta', raiz).onclick = () => { S.soFalta = !S.soFalta; desenhar(raiz, S.api); };
        $('#bfx-combanner', raiz).onclick = () => { S.comBanner = !S.comBanner; desenhar(raiz, S.api); };
        const busca = $('#bfx-busca', raiz);
        busca.oninput = () => { clearTimeout(busca._t); busca._t = setTimeout(() => { S.busca = busca.value; S.atual = null; desenhar(raiz, S.api); const b = $('#bfx-busca'); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }, 250); };
        raiz.querySelectorAll('[data-bfx]').forEach(b => b.onclick = () => irPara(b.dataset.bfx));
        raiz.querySelectorAll('[data-fonte]').forEach(b => b.onclick = () => { S.fonte = b.dataset.fonte; guardar().gravar('czs-bfx-fonte', S.fonte); S.atual = null; desenhar(raiz, S.api); });
        const mais = $('#bfx-mais', raiz); if (mais) mais.onclick = () => { S.mostrar += 300; desenhar(raiz, S.api, true); };
        $('#bfx-salvar', raiz).onclick = () => salvarAgora();
        if (!it) return;
        raiz.querySelectorAll('input[name="bfx-img"]').forEach(r => r.onchange = () => trocarImagem(it, r.value));
        $('#bfx-centro', raiz).onclick = () => moverPos(it, null);
        $('#bfx-desfazer', raiz).onclick = desfazer;
        $('#bfx-ok', raiz).onclick = ajustadoProximo;
        const ed = $('#bfx-editar', raiz); if (ed) ed.onclick = () => { salvarAgora(); S.api.editarItem(it.id); };
        $('#bfx-sugerir', raiz).onclick = async (e) => {
            const b = e.currentTarget; b.disabled = true; b.textContent = '✨ Pensando…';
            const url = imagemDe(it), d = await dimensoes(url), n = await sugerir(url, d);
            b.disabled = false; b.textContent = '✨ Sugerir';
            if (!d || !sobra(d)) { S.api.aviso('Esta imagem já cabe inteira na largura do topo: a altura não muda nada.', ''); return; }
            if (n == null) { moverPos(it, usaBanner(it) ? 35 : 22); S.api.aviso('Não deu para ler a imagem (o site não deixa). Usei a regra geral: parte de cima, onde costumam ficar os rostos.', ''); return; }
            moverPos(it, n); S.api.aviso(`✨ Sugestão: ${n}%. Confira e aperte ⏎ se ficou bom.`, 'ok');
        };
        // trilho: a bolinha vai direto para onde o dedo está
        const rail = $('#bfx-rail', raiz);
        rail.onpointerdown = (e) => {
            e.preventDefault(); e.stopPropagation();
            const r = rail.getBoundingClientRect(), por = (ev) => moverPos(it, (ev.clientY - r.top) / r.height * 100, true);
            S.desfazer.push({ id: it.id, antes: { fundoImagem: it.fundoImagem, posFundo: it.posFundo, bannerOk: it.bannerOk }, t: Date.now() });
            por(e);
            try { rail.setPointerCapture(e.pointerId); } catch (x) { /* */ }
            rail.onpointermove = por; rail.onpointerup = rail.onpointercancel = () => { rail.onpointermove = null; };
        };
        // arrastar a imagem: anda junto com o dedo (usa o tamanho real da imagem no topo)
        const tela = $('#bfx-tela', raiz);
        tela.onpointerdown = async (e) => {
            if (e.target.closest('#bfx-rail') || !imagemDe(it)) return;
            const k = tela.clientWidth / LARG, yTV = (e.clientY - tela.getBoundingClientRect().top) / k;
            if (yTV > ALT_TOPO) return;                                     // só na área do fundo do topo
            e.preventDefault();
            const d = await dimensoes(imagemDe(it)), extra = sobra(d);
            if (!extra) { const l = $('#bfx-largo'); if (l) l.hidden = false; return; }
            S.desfazer.push({ id: it.id, antes: { fundoImagem: it.fundoImagem, posFundo: it.posFundo, bannerOk: it.bannerOk }, t: Date.now() });
            const y0 = e.clientY, v0 = it.posFundo == null ? 50 : it.posFundo;
            tela.classList.add('arrastando'); const dica = $('#bfx-arrasta'); if (dica) dica.hidden = true;
            try { tela.setPointerCapture(e.pointerId); } catch (x) { /* */ }
            tela.onpointermove = (ev) => moverPos(it, v0 - ((ev.clientY - y0) / k) / extra * 100, true);
            tela.onpointerup = tela.onpointercancel = () => { tela.onpointermove = null; tela.classList.remove('arrastando'); };
        };
    }

    function ligarTeclas() {
        if (S.tecla) return; S.tecla = true;
        document.addEventListener('keydown', (e) => {
            if (!S.raiz || !S.raiz.isConnected || document.querySelector('.fundo-modal, .modal-fundo, dialog[open]')) return;
            const alvo = e.target, tag = alvo && alvo.tagName;
            if (tag === 'INPUT' && alvo.type !== 'radio' || tag === 'TEXTAREA' || tag === 'SELECT' || (alvo && alvo.isContentEditable)) return;
            if (e.ctrlKey && e.key.toLowerCase() !== 'z' || e.metaKey || e.altKey) return;
            const it = itemAtual(), k = e.key;
            let feito = true;
            if ((k === 'ArrowUp' || k === 'ArrowDown') && it && imagemDe(it)) { const v = it.posFundo == null ? 50 : it.posFundo; moverPos(it, v + (k === 'ArrowUp' ? -1 : 1) * (e.shiftKey ? 10 : 1), true); }
            else if (k === 'ArrowLeft') andar(-1);
            else if (k === 'ArrowRight') andar(1);
            else if (k === 'Enter') ajustadoProximo();
            else if ((k === 'b' || k === 'B') && it) trocarImagem(it, usaBanner(it) ? 'capa' : 'banner');
            else if ((k === 'c' || k === 'C') && it) moverPos(it, null);
            else if (k === 'z' || k === 'Z') desfazer();
            else feito = false;
            if (feito) e.preventDefault();
        });
        window.addEventListener('beforeunload', (e) => { if (S.pend.size) { e.preventDefault(); e.returnValue = ''; } });
    }

    function sair() { if (S.pend.size) salvarAgora(); }
    window.CZBannerFixo = { desenhar, sair, salvarAgora, _S: S, _sugerir: sugerir };
})();
