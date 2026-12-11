// ============================================================================
// 💬 CHAT MESTRE — o Studio conversando com o chat do app (servidor cartoonzine-online)
// Conecta no MESMO servidor do chat global com a chave de admin (CZ_ADMIN_KEY, guardada só no Render).
// O que dá para fazer:
//   📣 mensagem para todos (com card de um item do Studio: capa + "▶ Assistir agora")
//   👤 particular / 🛟 suporte (o usuário escreve /suporte no chat do app)
//   🛡️ moderação: segurar links, apagar, silenciar, banir, perdoar, modo lento, 📌 aviso fixo
//   👥 ao vivo: quem está online, em qual aparelho, versão e tela
// A conexão continua ligada quando você troca de tela: o botão 💬 mostra o que chegou.
// ============================================================================
(function () {
    'use strict';
    const SOCKET_IO = 'https://cdnjs.cloudflare.com/ajax/libs/socket.io/4.7.5/socket.io.min.js';
    const URL_PADRAO = 'https://cartoonzine-online-server.onrender.com';
    const PRONTAS_PADRAO = [
        'Oi! Aqui é a equipe Cartoonzine 👋 Como posso ajudar?',
        'Torrent na TV: deixe o vídeo carregar uns segundos na primeira vez. Se não abrir, me fala o nome do vídeo que eu troco a cópia.',
        'Para ligar a legenda: no player, aperte OK e escolha 💬 Legenda.',
        'Para favoritar: no card, segure OK (ou clique na bandeirinha ⚑).',
        'Seu pedido chegou! Já está no catálogo 🎉',
        'Resolvido? Qualquer coisa é só chamar com /suporte 😉'
    ];
    const M = {
        api: null, area: null, s: null, conectado: false, entrando: false, erro: '',
        estado: { pessoas: [], historico: [], retidas: [], suporte: [], avisoFixo: null, modoLento: 0, reterLinks: true, salas: 0, lives: 0 },
        modo: 'todos', alvo: '', filtro: 'abertas', card: null, buscaItem: '', novos: 0
    };
    const ls = {
        get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
        set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ok */ } },
        del(k) { try { localStorage.removeItem(k); } catch (e) { /* ok */ } }
    };
    const $ = (s, r) => (r || document).querySelector(s);
    const esc = (s) => M.api.esc(s);
    const hora = (ts) => new Date(ts || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dia = (ts) => { const d = new Date(ts || Date.now()), h = new Date(); return d.toDateString() === h.toDateString() ? hora(ts) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + hora(ts); };
    const APARELHO = { tv: '📺', pc: '💻', celular: '📱' };
    const bandeira = (p) => (/^[A-Z]{2}$/.test(p || '') ? String.fromCodePoint(...[...p].map(c => 127397 + c.charCodeAt(0))) : '');
    const resolvidos = () => { try { return JSON.parse(ls.get('czs-cm-resolvidos', '{}')) || {}; } catch (e) { return {}; } };
    const prontas = () => { try { return JSON.parse(ls.get('czs-cm-prontas', 'null')) || PRONTAS_PADRAO; } catch (e) { return PRONTAS_PADRAO; } };

    // ---------------- conexão ----------------
    function carregarSocketIO() {
        if (window.io) return Promise.resolve();
        return new Promise((ok, falha) => {
            const sc = document.createElement('script'); sc.src = SOCKET_IO; sc.onload = ok; sc.onerror = () => falha(new Error('não carregou o Socket.IO (sem internet?)'));
            document.head.appendChild(sc);
        });
    }
    async function conectar(url, chave, lembrar) {
        M.entrando = true; M.erro = ''; desenhar();
        try { await carregarSocketIO(); } catch (e) { M.entrando = false; M.erro = e.message; return desenhar(); }
        if (M.s) try { M.s.disconnect(); } catch (e) { /* ok */ }
        ls.set('czs-cm-url', url);
        if (lembrar) ls.set('czs-cm-chave', chave); else ls.del('czs-cm-chave');
        const s = M.s = window.io(url, { transports: ['websocket'], reconnection: true, reconnectionAttempts: Infinity });
        M.chave = chave;
        const tempo = setTimeout(() => { if (!M.conectado) { M.erro = 'O servidor não respondeu. No Render grátis ele pode estar "dormindo": espere 1 minuto e tente de novo.'; M.entrando = false; desenhar(); } }, 25000);
        s.on('connect', () => {
            s.emit('admin:entrar', { chave }, (r) => {
                clearTimeout(tempo);
                M.entrando = false;
                if (!r || r.erro) { M.erro = (r && r.erro) || 'Sem resposta.'; M.conectado = false; try { s.disconnect(); } catch (e) { /* ok */ } return desenhar(); }
                M.conectado = true; M.erro = '';
                Object.assign(M.estado, r.estado);
                desenhar();
            });
        });
        s.on('disconnect', () => { if (M.conectado) { M.conectado = false; M.erro = 'Conexão caiu — reconectando…'; desenhar(); } });
        s.io && s.io.on && s.io.on('reconnect', () => { /* o connect acima entra de novo como admin */ });
        s.on('receiveMessage', (m) => {
            if (!m || m.token === 'system' || m.target) return;           // particular não chega aqui (só o eco do suporte)
            const h = M.estado.historico; if (!h.some(x => x.id && x.id === m.id)) { h.push(m); if (h.length > 200) h.shift(); }
            if (tela() && M.modo === 'todos') pintarCentro();
        });
        s.on('msgApagada', (d) => { M.estado.historico = M.estado.historico.filter(m => m.id !== d.id); if (tela() && M.modo === 'todos') pintarCentro(); });
        s.on('avisoFixo', (a) => { M.estado.avisoFixo = a; if (tela()) pintarLado(); });
        s.on('admin:pessoas', (d) => { Object.assign(M.estado, d); if (tela()) { pintarLado(); pintarTopo(); } });
        s.on('admin:retidas', (r) => { M.estado.retidas = r || []; if (tela()) { pintarLado(); pintarTopo(); } else marcarNovo(); });
        s.on('admin:suporte', (item) => {
            M.estado.suporte.push(item); if (M.estado.suporte.length > 300) M.estado.suporte.shift();
            if (item.token !== 'cz-oficial') { const r = resolvidos(); if (r[item.token]) { delete r[item.token]; ls.set('czs-cm-resolvidos', JSON.stringify(r)); } }
            if (tela()) { pintarEsq(); if (M.modo === 'particular' && (item.token === M.alvo || item.para === M.alvo)) pintarCentro(); }
            if (item.token !== 'cz-oficial') { marcarNovo(); try { M.api.aviso('🛟 ' + (item.user || 'Alguém') + ': ' + String(item.text || '').slice(0, 60), ''); } catch (e) { /* ok */ } }
        });
    }
    function sair() { if (M.s) try { M.s.disconnect(); } catch (e) { /* ok */ } M.s = null; M.conectado = false; desenhar(); }
    const tela = () => M.area && M.area.isConnected && $('#cm-raiz', M.area);
    function marcarNovo() {
        if (tela()) return;
        M.novos++;
        const b = document.getElementById('btn-chatmestre'); if (!b) return;
        let n = b.querySelector('.cm-badge'); if (!n) { n = document.createElement('span'); n.className = 'cm-badge'; b.appendChild(n); }
        n.textContent = M.novos > 9 ? '9+' : M.novos;
    }
    const emitir = (ev, d) => new Promise((ok) => { if (!M.s || !M.conectado) { M.api.aviso('Chat mestre desconectado.', 'ruim'); return ok(null); } M.s.emit(ev, d, (r) => { if (r && r.erro) M.api.aviso(r.erro, 'ruim'); ok(r); }); });

    // ---------------- dados derivados ----------------
    function conversas() {
        const por = new Map(), r = resolvidos();
        for (const m of M.estado.suporte) {
            const t = m.token === 'cz-oficial' ? m.para : m.token; if (!t) continue;
            const c = por.get(t) || { token: t, msgs: [], nick: '', ultima: 0, info: {} };
            c.msgs.push(m); c.ultima = Math.max(c.ultima, m.ts || 0);
            if (m.token !== 'cz-oficial') { c.nick = m.user || c.nick; c.info = { aparelho: m.aparelho, versao: m.versao, tela: m.tela, pais: m.pais }; c.ultimaDele = m.ts; }
            por.set(t, c);
        }
        const lista = [...por.values()].map(c => Object.assign(c, { resolvido: !!r[c.token] && r[c.token] >= (c.ultimaDele || 0) }));
        return lista.sort((a, b) => b.ultima - a.ultima);
    }
    const pessoa = (t) => M.estado.pessoas.find(p => p.token === t);

    // ---------------- desenho ----------------
    function desenhar(area, api) {
        if (area) M.area = area; if (api) M.api = api;
        if (!M.area || !M.api) return;
        if (tela() || area) { M.novos = 0; const n = document.querySelector('#btn-chatmestre .cm-badge'); if (n) n.remove(); }
        if (!area && !tela()) return;
        if (!M.conectado) return desenharEntrada();
        M.area.innerHTML = `<div id="cm-raiz">
            <div class="cab"><div><h1>💬 Chat mestre</h1><div class="cm-pills" id="cm-topo"></div></div>
              <div class="espaco"></div><button type="button" class="btn mini fantasma" id="cm-sair">Desconectar</button></div>
            <div class="cm-grade">
              <section class="painel cm-col" id="cm-esq"></section>
              <section class="painel cm-col cm-centro" id="cm-centro"></section>
              <section class="painel cm-col" id="cm-lado"></section>
            </div></div>`;
        $('#cm-sair').onclick = sair;
        pintarTopo(); pintarEsq(); pintarCentro(); pintarLado();
    }
    function desenharEntrada() {
        const url = ls.get('czs-cm-url', URL_PADRAO), chave = ls.get('czs-cm-chave', '');
        M.area.innerHTML = `<div id="cm-raiz">
          <div class="cab"><div><h1>💬 Chat mestre</h1><p class="dica" style="margin:4px 0 0">Converse com a comunidade do app: avisos, suporte e moderação, como a conta oficial ✔ Cartoonzine.</p></div></div>
          <section class="painel cm-entrada">
            <label class="rot" for="cm-url">Servidor do chat</label>
            <input class="campo" id="cm-url" value="${esc(url)}" spellcheck="false">
            <label class="rot" for="cm-chave" style="margin-top:12px">Chave de admin</label>
            <input class="campo" id="cm-chave" type="password" value="${esc(chave)}" autocomplete="off" placeholder="a mesma do CZ_ADMIN_KEY no Render">
            <label class="check" style="margin-top:10px"><input type="checkbox" id="cm-lembrar" ${chave ? 'checked' : ''}> lembrar a chave neste navegador</label>
            ${M.erro ? `<p class="cm-erro">⚠ ${esc(M.erro)}</p>` : ''}
            <button type="button" class="btn principal" id="cm-entrar" ${M.entrando ? 'disabled' : ''} style="margin-top:14px">${M.entrando ? 'Conectando…' : 'Conectar como Cartoonzine'}</button>
            <details class="cm-ajuda"><summary>Primeira vez? Como criar a chave</summary>
              <ol><li>No Render, abra o serviço <b>cartoonzine-online-server</b> → <b>Environment</b>.</li>
                <li>Adicione a variável <code>CZ_ADMIN_KEY</code> com uma senha comprida (só você sabe).</li>
                <li>Salve (o Render reinicia o servidor) e cole a mesma senha aqui.</li></ol>
              <p class="dica">A chave nunca vai para o app. Quem não tem a chave não consegue mandar nada como Cartoonzine.</p></details>
          </section></div>`;
        $('#cm-entrar').onclick = () => { const u = $('#cm-url').value.trim() || URL_PADRAO, k = $('#cm-chave').value; if (!k) { M.erro = 'Digite a chave.'; return desenhar(); } conectar(u.replace(/\/+$/, ''), k, $('#cm-lembrar').checked); };
        $('#cm-chave').onkeydown = (e) => { if (e.key === 'Enter') $('#cm-entrar').click(); };
    }
    function pintarTopo() {
        const el = $('#cm-topo'); if (!el) return;
        const e = M.estado, abertas = conversas().filter(c => !c.resolvido).length;
        el.innerHTML = `<span class="cm-pill ok">🟢 conectado</span><span class="cm-pill">👥 ${e.pessoas.length} online</span><span class="cm-pill">🎮 ${e.salas || 0} salas</span>
          <span class="cm-pill">🔴 ${e.lives || 0} lives</span><span class="cm-pill ${e.retidas.length ? 'alerta' : ''}">🛡️ ${e.retidas.length} retidas</span><span class="cm-pill ${abertas ? 'alerta' : ''}">🛟 ${abertas} abertas</span>`;
    }
    function pintarEsq() {
        const el = $('#cm-esq'); if (!el) return;
        const cs = conversas(), lista = cs.filter(c => M.filtro === 'tudo' || !c.resolvido);
        el.innerHTML = `<h3 class="vit-h">Caixa de entrada</h3>
          <div class="cm-chips"><button type="button" class="cm-chip ${M.filtro === 'abertas' ? 'on' : ''}" data-f="abertas">🛟 Abertas</button><button type="button" class="cm-chip ${M.filtro === 'tudo' ? 'on' : ''}" data-f="tudo">Tudo</button></div>
          <div class="cm-convs">${lista.map(c => {
              const ult = c.msgs[c.msgs.length - 1], on = !!pessoa(c.token);
              return `<button type="button" class="cm-conv ${M.modo === 'particular' && M.alvo === c.token ? 'on' : ''}" data-conv="${esc(c.token)}">
                <span class="cm-av">${esc((c.nick || '?').slice(0, 2).toUpperCase())}<i class="${on ? 'on' : ''}"></i></span>
                <span class="cm-conv-t"><b>${esc(c.nick || c.token.slice(0, 12))}</b>${c.resolvido ? '<em class="cm-tag ok">✓ resolvido</em>' : '<em class="cm-tag">🛟 aberto</em>'}
                <small>${ult.token === 'cz-oficial' ? 'você: ' : ''}${esc(String(ult.text || (ult.card && ult.card.titulo) || '').slice(0, 60))}</small></span>
                <time>${dia(c.ultima)}</time></button>`;
          }).join('') || `<div class="vazio"><b>${cs.length ? 'Tudo respondido 🎉' : 'Nenhuma conversa ainda'}</b>No app, o usuário fala com vocês com <b>/suporte mensagem</b>.</div>`}</div>
          <h3 class="vit-h" style="margin-top:16px">Respostas prontas</h3>
          <div class="cm-prontas">${prontas().map((t, i) => `<button type="button" class="cm-pronta" data-pronta="${i}" title="Coloca no campo de mensagem">⚡ ${esc(t.length > 58 ? t.slice(0, 58) + '…' : t)}</button>`).join('')}</div>
          <button type="button" class="btn mini fantasma" id="cm-nova-pronta" style="margin-top:6px">+ nova resposta pronta</button>`;
        el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { M.filtro = b.dataset.f; pintarEsq(); });
        el.querySelectorAll('[data-conv]').forEach(b => b.onclick = () => abrirParticular(b.dataset.conv));
        el.querySelectorAll('[data-pronta]').forEach(b => b.onclick = () => { const t = $('#cm-texto'); if (t) { t.value = prontas()[+b.dataset.pronta]; t.focus(); } });
        $('#cm-nova-pronta').onclick = () => { const t = prompt('Texto da resposta pronta:'); if (t && t.trim()) { const l = prontas().slice(); l.push(t.trim()); ls.set('czs-cm-prontas', JSON.stringify(l)); pintarEsq(); } };
    }
    function abrirParticular(token) { M.modo = 'particular'; M.alvo = token; pintarEsq(); pintarCentro(); const t = $('#cm-texto'); if (t) t.focus(); }

    function linhaMsg(m, op) {
        const oficial = m.token === 'cz-oficial';
        return `<div class="cm-msg ${oficial ? 'of' : ''}" ${m.id ? `data-id="${esc(m.id)}"` : ''}>
          <div class="cm-msg-cab"><b>${oficial ? '⚡ Cartoonzine <em class="cm-selo">✔ oficial</em>' : esc(m.user || '?') + ' ' + bandeira(m.pais)}</b><time>${dia(m.ts)}</time>
            ${op && op.acoes && !oficial ? `<span class="cm-acoes"><button type="button" title="Responder no particular" data-dm="${esc(m.token)}">💬</button><button type="button" title="Apagar para todos" data-apagar="${esc(m.id || '')}">🗑</button><button type="button" title="Silenciar 10 min" data-sil="${esc(m.token)}">🔇</button></span>` : ''}
            ${op && op.acoes && oficial && m.id ? `<span class="cm-acoes"><button type="button" title="Apagar para todos" data-apagar="${esc(m.id)}">🗑</button></span>` : ''}</div>
          <div class="cm-msg-txt">${esc(m.text || '')}</div>
          ${m.card ? `<div class="cm-card-mini">${m.card.capa ? `<img src="${esc(m.card.capa)}" alt="" referrerpolicy="no-referrer">` : ''}<span><b>${esc(m.card.titulo)}</b><small>${esc(m.card.sub || '')}</small><em>▶ ${esc(m.card.acao || 'Assistir agora')}</em></span></div>` : ''}
        </div>`;
    }
    function pintarCentro() {
        const el = $('#cm-centro'); if (!el) return;
        const rascunho = ($('#cm-texto') || {}).value || '';
        const p = M.modo === 'particular' ? pessoa(M.alvo) : null;
        const conv = M.modo === 'particular' ? conversas().find(c => c.token === M.alvo) : null;
        const nick = (p && p.nick) || (conv && conv.nick) || M.alvo.slice(0, 12);
        const info = Object.assign({}, conv && conv.info, p);
        const msgs = M.modo === 'todos' ? M.estado.historico.slice(-120) : ((conv && conv.msgs) || []);
        el.innerHTML = `<div class="cm-abas">
            <button type="button" class="cm-aba ${M.modo === 'todos' ? 'on' : ''}" id="cm-a-todos">📣 Para todos</button>
            ${M.modo === 'particular' ? `<button type="button" class="cm-aba on">👤 ${esc(nick)}</button>` : '<span class="dica" style="align-self:center">Para falar no particular: escolha uma conversa ou alguém online</span>'}
          </div>
          ${M.modo === 'particular' ? `<div class="cm-ctx">${p ? '🟢 online' : '⚫ offline'}${info.aparelho ? ' · ' + (APARELHO[info.aparelho] || '') + ' ' + esc(info.aparelho) : ''}${info.versao ? ' · app <b>' + esc(info.versao) + '</b>' : ''}${info.tela ? ' · estava em <b>' + esc(info.tela) + '</b>' : ''}${info.pais ? ' · ' + bandeira(info.pais) + ' ' + esc(info.pais) : ''}
            <span class="cm-ctx-cod" title="Código do usuário">${esc(M.alvo)}</span>
            ${conv ? `<button type="button" class="btn mini ${conv.resolvido ? '' : 'principal'}" id="cm-resolver">${conv.resolvido ? '↺ Reabrir' : '✓ Resolvido'}</button>` : ''}</div>` : ''}
          <div class="cm-msgs" id="cm-msgs">${msgs.map(m => linhaMsg(m, { acoes: M.modo === 'todos' })).join('') || `<div class="vazio"><b>${M.modo === 'todos' ? 'Global quieto' : 'Sem mensagens ainda'}</b>${M.modo === 'todos' ? 'As mensagens do chat global aparecem aqui ao vivo.' : 'Escreva abaixo: só esta pessoa vê.'}</div>`}</div>
          <div class="cm-comp">
            <textarea class="campo" id="cm-texto" rows="3" placeholder="${M.modo === 'todos' ? 'Mensagem para TODO MUNDO no chat global…' : 'Mensagem particular para ' + esc(nick) + '…'}">${esc(rascunho)}</textarea>
            ${M.card ? `<div class="cm-anexo">${M.card.capa ? `<img src="${esc(M.card.capa)}" alt="" referrerpolicy="no-referrer">` : ''}<span><b>${esc(M.card.titulo)}</b><small>${esc(M.card.sub)}</small><em>▶ ${esc(M.card.acao)}</em></span><button type="button" class="btn mini fantasma" id="cm-tirar-card" aria-label="Tirar card">✕</button></div>` : ''}
            <div class="cm-item" id="cm-item" hidden><input class="campo" id="cm-busca-item" placeholder="🔍 buscar item do Studio (filme, desenho, jogo, livro)…" value="${esc(M.buscaItem)}"><div id="cm-itens"></div></div>
            <div class="cm-lin"><button type="button" class="btn mini" id="cm-anexar">📎 Item do Studio</button>
              <span class="espaco"></span><span class="dica" id="cm-dica-envio">${M.modo === 'todos' ? `vai para ${M.estado.pessoas.length} online + quem entrar depois (últimas 50)` : (p ? 'online agora' : 'offline: recebe se entrar com o servidor ligado')}</span>
              <button type="button" class="btn principal" id="cm-enviar">Enviar ⏎</button></div>
          </div>`;
        const box = $('#cm-msgs'); box.scrollTop = box.scrollHeight;
        $('#cm-a-todos').onclick = () => { M.modo = 'todos'; M.alvo = ''; pintarEsq(); pintarCentro(); };
        const res = $('#cm-resolver'); if (res) res.onclick = () => { const r = resolvidos(); if (conv.resolvido) delete r[M.alvo]; else r[M.alvo] = Date.now(); ls.set('czs-cm-resolvidos', JSON.stringify(r)); pintarEsq(); pintarCentro(); pintarTopo(); };
        const tx = $('#cm-texto');
        tx.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); } };
        $('#cm-enviar').onclick = enviar;
        const tc = $('#cm-tirar-card'); if (tc) tc.onclick = () => { M.card = null; pintarCentro(); };
        $('#cm-anexar').onclick = () => { const b = $('#cm-item'); b.hidden = !b.hidden; if (!b.hidden) { $('#cm-busca-item').focus(); listarItens(); } };
        $('#cm-busca-item').oninput = (e) => { M.buscaItem = e.target.value; listarItens(); };
        box.onclick = async (e) => {
            const b = e.target.closest('button'); if (!b) return;
            if (b.dataset.dm) return abrirParticular(b.dataset.dm);
            if (b.dataset.apagar && confirm('Apagar esta mensagem para todo mundo?')) return emitir('admin:apagar', { id: b.dataset.apagar });
            if (b.dataset.sil) { await emitir('admin:silenciar', { token: b.dataset.sil, minutos: 10 }); M.api.aviso('🔇 Silenciado por 10 min.', 'ok'); }
        };
    }
    function listarItens() {
        const el = $('#cm-itens'); if (!el) return;
        const q = M.buscaItem.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        if (q.length < 2) { el.innerHTML = '<p class="dica">Digite pelo menos 2 letras.</p>'; return; }
        const cols = M.api.config().colecoes;
        const achados = M.api.indice().filter(i => !i.rascunho && String(i.nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q)).slice(0, 12);
        el.innerHTML = achados.map((i, n) => {
            const col = cols.find(c => c.id === i.caminho.split('/')[1]) || {};
            return `<button type="button" class="cm-res" data-n="${n}">${i.capa ? `<img src="${esc(i.capa)}" alt="" referrerpolicy="no-referrer">` : '<span class="cm-sem"></span>'}<span><b>${esc(i.nome)}</b><small>${esc(col.icone || '')} ${esc(col.nome || '')}${i.ano ? ' · ' + esc(i.ano) : ''}</small></span></button>`;
        }).join('') || '<p class="dica">Nada encontrado.</p>';
        el.querySelectorAll('[data-n]').forEach(b => b.onclick = () => {
            const i = achados[+b.dataset.n], col = cols.find(c => c.id === i.caminho.split('/')[1]) || {};
            const tipo = col.tipo === 'jogo' ? 'jogo' : col.tipo === 'livro' ? 'livro' : 'video';
            M.card = { titulo: i.nome, sub: [col.nome, i.ano].filter(Boolean).join(' · '), capa: /^https?:\/\//.test(i.capa || '') ? i.capa : '',
                slug: i.caminho.split('/').pop().replace(/\.json$/, ''), tipo, acao: tipo === 'jogo' ? 'Jogar agora' : tipo === 'livro' ? 'Ler agora' : 'Assistir agora' };
            M.buscaItem = ''; pintarCentro();
        });
    }
    async function enviar() {
        const tx = $('#cm-texto'), text = tx.value.trim();
        if (!text && !M.card) return;
        if (M.modo === 'todos' && !confirm(`Mandar para TODO MUNDO no chat global?\n\n${text}${M.card ? '\n📎 ' + M.card.titulo : ''}`)) return;
        const b = $('#cm-enviar'); b.disabled = true;
        const r = await emitir('admin:enviar', { text, card: M.card || undefined, alvo: M.modo === 'particular' ? M.alvo : undefined });
        b.disabled = false;
        if (!r || r.erro) return;
        tx.value = ''; M.card = null;
        if (M.modo === 'particular') { const rr = resolvidos(); delete rr[M.alvo]; ls.set('czs-cm-resolvidos', JSON.stringify(rr)); M.api.aviso(r.entregue ? '✓ Entregue.' : 'Enviado — a pessoa está offline agora.', r.entregue ? 'ok' : ''); }
        else M.api.aviso(`📣 Enviado para ${r.online || 0} online.`, 'ok');
        pintarCentro(); pintarEsq();
    }
    function pintarLado() {
        const el = $('#cm-lado'); if (!el) return;
        const e = M.estado, ps = e.pessoas.slice().sort((a, b) => String(a.nick).localeCompare(String(b.nick)));
        const conta = (k) => ps.filter(p => (p.aparelho || 'pc') === k).length;
        el.innerHTML = `<h3 class="vit-h">Ao vivo agora</h3>
          <div class="cm-vivo"><div><b>${conta('tv')}</b><small>📺 TV</small></div><div><b>${conta('pc')}</b><small>💻 PC</small></div><div><b>${conta('celular')}</b><small>📱 celular</small></div><div><b>${e.lives || 0}</b><small>🔴 lives</small></div></div>
          <div class="cm-pessoas">${ps.map(p => `<div class="cm-pessoa ${p.banido ? 'ban' : ''}">
              <span class="cm-p-n"><b>${esc(p.nick || '?')}</b> ${bandeira(p.pais)} ${APARELHO[p.aparelho] || ''}${p.silenciado ? ' 🔇' : ''}${p.banido ? ' 🚫' : ''}<small>${esc(p.tela || '')}${p.versao ? ' · v' + esc(p.versao) : ''}</small></span>
              <span class="cm-acoes"><button type="button" title="Particular" data-dm="${esc(p.token)}">💬</button>
                ${p.banido || p.silenciado ? `<button type="button" title="Perdoar" data-perdoar="${esc(p.token)}">↺</button>` : `<button type="button" title="Silenciar 10 min" data-sil="${esc(p.token)}">🔇</button><button type="button" title="Banir do chat" data-ban="${esc(p.token)}">🚫</button>`}</span></div>`).join('') || '<p class="dica">Ninguém online agora.</p>'}</div>
          <h3 class="vit-h" style="margin-top:16px">🛡️ Moderação ${e.retidas.length ? `<em class="cm-num">${e.retidas.length}</em>` : ''}</h3>
          ${e.retidas.map(m => `<div class="cm-retida"><span><b>${esc(m.user)}</b>: ${esc(m.text)}</span><span class="cm-acoes"><button type="button" data-lib="${esc(m.id)}" class="ok">liberar</button><button type="button" data-desc="${esc(m.id)}" class="no">apagar</button></span></div>`).join('') || '<p class="dica">Nada esperando aprovação.</p>'}
          <label class="check mini" style="margin-top:8px"><input type="checkbox" id="cm-links" ${e.reterLinks ? 'checked' : ''}> segurar mensagens com link</label>
          <label class="check mini" style="margin-top:6px">🐢 Modo lento <select class="campo mini" id="cm-lento">${[0, 5, 10, 30, 60].map(n => `<option value="${n}" ${+e.modoLento === n ? 'selected' : ''}>${n ? n + ' s' : 'desligado'}</option>`).join('')}</select></label>
          <h3 class="vit-h" style="margin-top:16px">📌 Aviso fixo</h3>
          <textarea class="campo" id="cm-fixo" rows="2" placeholder="Fica no topo do chat de todo mundo (ex.: 🍿 Sessão Pipoca sábado 20h!)">${esc((e.avisoFixo && e.avisoFixo.text) || '')}</textarea>
          <div class="cm-lin" style="margin-top:6px"><button type="button" class="btn mini principal" id="cm-fixar">📌 Fixar</button>${e.avisoFixo ? '<button type="button" class="btn mini fantasma" id="cm-desfixar">Tirar</button>' : ''}</div>
          <p class="dica" style="margin-top:12px">Banimentos, aviso fixo e histórico ficam na memória do servidor: se o Render reiniciar, zeram (a versão com banco guarda tudo).</p>`;
        el.onclick = async (ev) => {
            const b = ev.target.closest('button'); if (!b) return;
            if (b.dataset.dm) return abrirParticular(b.dataset.dm);
            if (b.dataset.sil) { await emitir('admin:silenciar', { token: b.dataset.sil, minutos: 10 }); return M.api.aviso('🔇 Silenciado por 10 min.', 'ok'); }
            if (b.dataset.ban && confirm('Banir do chat? Some tudo o que a pessoa escreveu no global.')) { await emitir('admin:banir', { token: b.dataset.ban }); return M.api.aviso('🚫 Banido.', 'ok'); }
            if (b.dataset.perdoar) { await emitir('admin:perdoar', { token: b.dataset.perdoar }); return M.api.aviso('↺ Pode conversar de novo.', 'ok'); }
            if (b.dataset.lib) return emitir('admin:retida', { id: b.dataset.lib, acao: 'liberar' });
            if (b.dataset.desc) return emitir('admin:retida', { id: b.dataset.desc, acao: 'apagar' });
            if (b.id === 'cm-fixar') { await emitir('admin:fixar', { text: $('#cm-fixo').value.trim() }); return M.api.aviso('📌 Aviso fixado.', 'ok'); }
            if (b.id === 'cm-desfixar') { await emitir('admin:fixar', { text: '' }); return M.api.aviso('Aviso tirado.', 'ok'); }
        };
        $('#cm-links').onchange = async (ev) => { const r = await emitir('admin:ajustes', { reterLinks: ev.target.checked }); if (r && !r.erro) M.estado.reterLinks = r.reterLinks; };
        $('#cm-lento').onchange = async (ev) => { const r = await emitir('admin:ajustes', { modoLento: +ev.target.value }); if (r && !r.erro) M.estado.modoLento = r.modoLento; };
    }

    // reconecta sozinho se a chave foi lembrada (na primeira vez que a tela abre)
    let tentouAuto = false;
    function desenharTela(area, api) {
        M.area = area; M.api = api;
        if (!M.conectado && !M.entrando && !tentouAuto && ls.get('czs-cm-chave', '')) { tentouAuto = true; conectar(ls.get('czs-cm-url', URL_PADRAO), ls.get('czs-cm-chave', ''), true); return; }
        desenhar(area, api);
    }
    window.CZChatMestre = { desenhar: desenharTela, _M: M };
})();
