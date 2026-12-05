// ============================================================================
// 📱 NAVBAR DO APP (réplica para as prévias do Studio)
// Cópia visual da navbar de verdade (ui-components.js do app): vidro fumê preto, logo ⚡ CARTOONZINE,
// categorias, GAMEZINE · TVZINE · RADIOKÊ · BOOKZINE · FAVORITOS · LOJA, busca, configurações e Minha Conta.
// Sem Tailwind e sem cliques: só para ver como o topo fica com a barra por cima. Medidas da TV 1920×1080.
//   CZNavbarSim.html({ cats: ['CARTOONS', …], ativa: 'FILMES' })  → HTML com o <style> junto
// ============================================================================
(function (raiz) {
    const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const CATS = ['CARTOONS', 'ANIMES', 'DESENHOS 24H', 'FILMES', 'SÉRIES'];
    const CSS = `<style>
      .czn{position:absolute;top:0;left:0;right:0;height:80px;z-index:100;display:flex;align-items:center;justify-content:space-between;padding:0 40px;box-sizing:border-box;
        background:rgba(3,4,6,.62);-webkit-backdrop-filter:blur(22px) saturate(120%) brightness(.55);backdrop-filter:blur(22px) saturate(120%) brightness(.55);
        border-bottom:1px solid rgba(255,255,255,.07);box-shadow:0 18px 40px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.05);font-family:Inter,Saira,system-ui,sans-serif;pointer-events:none;user-select:none}
      .czn::before{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(180deg,rgba(255,255,255,.045),transparent 45%)}
      .czn *{box-sizing:border-box}
      .czn-esq,.czn-dir{display:flex;align-items:center;position:relative;z-index:1}
      .czn-esq{gap:40px}.czn-dir{gap:24px}
      .czn-logo{display:flex;align-items:center;gap:12px}
      .czn-logo i{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#00C2D1,#8A2EFF);box-shadow:0 0 20px rgba(0,194,209,.4)}
      .czn-logo b{font:italic 900 24px/1 Inter,Saira,system-ui,sans-serif;letter-spacing:-.05em;text-transform:uppercase;color:#fff}
      .czn-logo b span{color:#00C2D1}
      .czn-menu{display:flex;align-items:center;gap:24px;font:900 10px/1 Inter,Saira,system-ui,sans-serif;letter-spacing:.2em;text-transform:uppercase;color:#9CA3AF;white-space:nowrap}
      .czn-menu em{font-style:normal}
      .czn-menu em.on{color:#00C2D1;letter-spacing:.3em;transform:scale(1.1)}
      .czn-menu s{width:1px;height:16px;background:rgba(255,255,255,.1);margin:0 8px}
      .czn-menu u{text-decoration:none;display:flex;align-items:center;gap:8px}
      .czn-menu u::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--c);box-shadow:0 0 10px var(--c)}
      .czn-menu u.fav::before{display:none}
      .czn-menu u.loja{border-left:1px solid rgba(255,255,255,.1);padding-left:24px}
      .czn-red{width:45px;height:45px;border-radius:50%;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.05);display:flex;align-items:center;justify-content:center;color:#9CA3AF}
      .czn-conta{display:flex;align-items:center;gap:10px;padding:4px 16px 4px 4px;border-radius:999px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1)}
      .czn-av{width:36px;height:36px;border-radius:50%;padding:2px;background:conic-gradient(#00C2D1,#8A2EFF,#FF2E8A,#00C2D1)}
      .czn-av span{width:100%;height:100%;border-radius:50%;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 30% 25%,#1c2430,#07090d);border:2px solid #05060a;font:900 13px/1 Inter,sans-serif;color:#fff}
      .czn-conta p{margin:0;display:flex;flex-direction:column;gap:3px}
      .czn-conta b{font:900 10px/1 Inter,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#fff}
      .czn-conta small{font:800 7px/1 Inter,sans-serif;letter-spacing:.2em;text-transform:uppercase;color:#00C2D1}
      .czn-sair{color:#6b7280;padding:8px;display:flex}
    </style>`;
    const svg = (d, w) => `<svg width="${w || 20}" height="${w || 20}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="${d}"/></svg>`;
    function html(op) {
        op = op || {};
        const cats = (op.cats && op.cats.length ? op.cats : CATS).map(c => String(c).toUpperCase());
        const ativa = String(op.ativa || '').toUpperCase();
        return CSS + `<nav class="czn" aria-hidden="true">
          <div class="czn-esq">
            <div class="czn-logo"><i>${svg('M13 10V3L4 14h7v7l9-11h-7z', 24).replace('stroke="currentColor"', 'stroke="#fff"')}</i><b>CARTOON<span>ZINE</span></b></div>
            <div class="czn-menu">
              ${cats.map(c => `<em class="${c === ativa ? 'on' : ''}">${esc(c)}</em>`).join('')}
              <s></s><u style="--c:#FF2E8A">GAMEZINE</u><s></s>
              <u style="--c:#22d3ee">TVZINE</u><u style="--c:#8A2EFF">RADIOKÊ</u><u style="--c:#facc15">BOOKZINE</u>
              <u class="fav"><svg width="14" height="14" viewBox="0 0 24 24"><path fill="currentColor" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z"/></svg>FAVORITOS</u>
              <u class="loja" style="--c:#f97316">LOJA</u>
            </div>
          </div>
          <div class="czn-dir">
            <span class="czn-red">${svg('M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z')}</span>
            <span class="czn-red">${svg('M10.3 4.3c.4-1.8 3-1.8 3.4 0a1.7 1.7 0 002.6 1.1c1.5-.9 3.3.8 2.4 2.4a1.7 1.7 0 001 2.6c1.8.4 1.8 3 0 3.4a1.7 1.7 0 00-1 2.6c.9 1.5-.9 3.3-2.4 2.4a1.7 1.7 0 00-2.6 1c-.4 1.8-3 1.8-3.4 0a1.7 1.7 0 00-2.6-1c-1.5.9-3.3-.9-2.4-2.4a1.7 1.7 0 00-1-2.6c-1.8-.4-1.8-3 0-3.4a1.7 1.7 0 001-2.6c-.9-1.5.9-3.3 2.4-2.4 1 .6 2.3.1 2.6-1.1zM15 12a3 3 0 11-6 0 3 3 0 016 0z')}</span>
            <span class="czn-conta"><span class="czn-av"><span>M</span></span><p><b>Minha Conta</b><small>Nexus Member</small></p></span>
            <span class="czn-sair">${svg('M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1')}</span>
          </div>
        </nav>`;
    }
    raiz.CZNavbarSim = { html, CATS };
})(typeof window !== 'undefined' ? window : globalThis);
