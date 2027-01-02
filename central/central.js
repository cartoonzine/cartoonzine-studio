// ============================================================================
// 🛰️ CZ CENTRAL — o painel do negócio (clientes, dinheiro, planos, cupons, testes, atendimento)
// Página irmã do Studio: entra com a conta CZ ID da EQUIPE (sem token do GitHub).
// Fala com o banco CZ Central (Supabase) só pelas funções equipe_* (migrations 004, 011 e 014),
// que conferem no servidor se quem está chamando é da equipe.
// ============================================================================
(function () {
    'use strict';
    const URL_PADRAO = 'https://parmvynqtkhxutzpggyj.supabase.co';
    const CHAVE_PADRAO = 'sb_publishable_ZSpHDxccRBeVpTUPcWZyvw_k_w9r3Sr';
    const $ = (s, r) => (r || document).querySelector(s);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ls = {
        get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
        set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } },
        del(k) { try { localStorage.removeItem(k); } catch (e) { /* */ } }
    };
    const cfg = () => ({ url: ls.get('czs-at-url', URL_PADRAO), chave: ls.get('czs-at-chave', CHAVE_PADRAO) });
    const reais = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const num = (t) => { const n = Number(String(t || '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(n) ? n : null; };
    const quando = (iso) => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); };
    const dia = (iso) => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleDateString('pt-BR'); };
    const ha = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };
    const S = { sessao: ls.get('czs-at-sessao', null), tela: (location.hash || '#hoje').slice(1), app: 'TZ', timer: null, resumo: null };

    // ------------------------------------------------------------------ aviso
    function aviso(msg, tipo) {
        const a = $('#aviso'); if (!a) return;
        a.textContent = msg; a.hidden = false; a.className = 'aviso ' + (tipo || '');
        clearTimeout(aviso.t); aviso.t = setTimeout(() => { a.hidden = true; }, 3800);
    }

    // ------------------------------------------------------------------ servidor
    async function chamar(caminho, { metodo = 'GET', corpo, semLogin } = {}) {
        const c = cfg();
        if (!semLogin && S.sessao && S.sessao.expira_em - Date.now() < 120000) {
            try { guardar(await chamar('/auth/v1/token?grant_type=refresh_token', { metodo: 'POST', corpo: { refresh_token: S.sessao.refresh_token }, semLogin: true })); } catch (e) { /* segue */ }
        }
        const r = await fetch(c.url + caminho, { method: metodo,
            headers: { apikey: c.chave, 'Content-Type': 'application/json', ...(semLogin || !S.sessao ? {} : { Authorization: 'Bearer ' + S.sessao.access_token }) },
            body: corpo ? JSON.stringify(corpo) : undefined });
        const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) { /* */ }
        if (!r.ok) { if (r.status === 401 && !semLogin) sair(); throw new Error((d && (d.message || d.msg || d.error_description || d.error)) || ('Erro ' + r.status)); }
        return d;
    }
    const rpc = (f, a) => chamar('/rest/v1/rpc/' + f, { metodo: 'POST', corpo: a || {} });
    function guardar(d) {
        S.sessao = { access_token: d.access_token, refresh_token: d.refresh_token, expira_em: Date.now() + (d.expires_in || 3600) * 1000, email: (d.user && d.user.email) || (S.sessao && S.sessao.email) || '' };
        ls.set('czs-at-sessao', S.sessao);            // a mesma sessão da aba Atendimento
    }
    function sair() { clearInterval(S.timer); S.sessao = null; ls.del('czs-at-sessao'); desenhar(); }

    // ------------------------------------------------------------------ moldura
    const ITENS = [['hoje', '🏠', 'Hoje'], ['clientes', '👥', 'Clientes'], ['apps', '🧩', 'Apps e planos'], ['cupons', '🎟️', 'Cupons'], ['atendimento', '💬', 'Atendimento']];
    function rail() {
        const r = $('#ct-rail'); r.hidden = false;
        const badge = (id) => { const x = S.resumo; if (!x) return ''; const n = id === 'hoje' ? (x.testes_pendentes + x.chamados_abertos) : id === 'atendimento' ? x.chamados_abertos : 0; return n ? `<em>${n}</em>` : ''; };
        r.innerHTML = '<div class="mk">🛰️</div>' + ITENS.map(([id, ic, n]) => `<div class="ri${S.tela === id ? ' on' : ''}" title="${n}" role="button" tabindex="0" data-ir="${id}">${ic}${badge(id)}</div>`).join('');
        r.querySelectorAll('[data-ir]').forEach((b) => { b.onclick = () => ir(b.dataset.ir); b.onkeydown = (e) => { if (e.key === 'Enter') ir(b.dataset.ir); }; });
    }
    function barra() {
        return `<div class="bar"><div class="busca" style="padding:0 8px 0 16px">🔎<input id="ct-busca" class="in w" style="border:0;background:transparent" placeholder="Procure um cliente: nome, e-mail, número do ID ou WhatsApp…"><kbd>Enter</kbd></div>
            <div class="apps">${[['TZ', 'TVZINE'], ['CZ', 'Cartoonzine']].map(([s, n]) => `<span class="apch${S.app === s ? ' on' : ''}" data-app="${s}" role="button" tabindex="0"><i></i>${n}</span>`).join('')}</div>
            <div class="av" title="${esc(S.sessao.email)}">${esc((S.sessao.email || '?').charAt(0).toUpperCase())}</div></div>`;
    }
    function ligarBarra() {
        const b = $('#ct-busca');
        if (b) b.onkeydown = (e) => { if (e.key === 'Enter') { S.busca = b.value.trim(); ir('clientes'); } };
        document.querySelectorAll('[data-app]').forEach((x) => x.onclick = () => { S.app = x.dataset.app; desenhar(); });
    }
    function ir(t) { S.tela = t; S.cliente = t === 'clientes' ? S.cliente : null; if (location.hash !== '#' + t) history.replaceState(null, '', '#' + t); desenhar(); }
    const pintar = (html) => { $('#ct-main').innerHTML = barra() + html; ligarBarra(); rail(); };

    // ------------------------------------------------------------------ login
    function telaLogin(msg) {
        $('#ct-rail').hidden = true; $('#ct-sair').hidden = true; $('#ct-status').textContent = 'desconectado';
        $('#ct-main').innerHTML = `<div class="login card"><h1>CZ Central</h1>
            <p class="sub">Entre com a sua conta <b>CZ ID da equipe</b> (a mesma dos apps). Quem não é da equipe não entra.</p>
            <label>E-mail<input class="in w" id="l-email" type="email" autocomplete="username"></label>
            <label>Senha<input class="in w" id="l-senha" type="password" autocomplete="current-password"></label>
            <p class="ct-erro">${esc(msg || '')}</p><button class="b p" id="l-ok" style="width:100%;justify-content:center">Entrar</button>
            <p class="dica" style="margin-top:14px">Para colocar alguém na equipe (no Supabase → SQL Editor): <code>select public.virar_equipe('email@da.pessoa', true);</code></p></div>`;
        const ok = async () => {
            const b = $('#l-ok'); b.disabled = true; b.textContent = 'Entrando…';
            try {
                guardar(await chamar('/auth/v1/token?grant_type=password', { metodo: 'POST', corpo: { email: $('#l-email').value.trim(), password: $('#l-senha').value }, semLogin: true }));
                if (!(await rpc('sou_equipe'))) { S.sessao = null; ls.del('czs-at-sessao'); return telaLogin('Esta conta não é da equipe.'); }
                desenhar();
            } catch (e) { telaLogin(/invalid/i.test(e.message) ? 'E-mail ou senha errados.' : e.message); }
        };
        $('#l-ok').onclick = ok; $('#l-senha').onkeydown = (e) => { if (e.key === 'Enter') ok(); };
    }

    // ------------------------------------------------------------------ 🏠 HOJE
    async function telaHoje() {
        pintar('<p class="dica">Carregando…</p>');
        let r, pedidos, chamados, eventos;
        try {
            [r, pedidos, chamados, eventos] = await Promise.all([rpc('equipe_resumo'), rpc('equipe_pedidos_teste', { p_status: 'pendente' }),
                chamar('/rest/v1/chamados?select=id,nome,email,tema,status,app,ultima_msg_em&status=eq.aberto&order=ultima_msg_em&limit=20'), rpc('equipe_eventos', { p_limite: 12 })]);
        } catch (e) { return pintar(`<p class="ct-erro">${esc(e.message)}</p>`); }
        S.resumo = r;
        const nome = (S.sessao.email || '').split('@')[0];
        const h = new Date().getHours(), oi = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
        const total = pedidos.length + chamados.length;
        const dif = r.receita_mes_passado ? Math.round((r.receita_mes / r.receita_mes_passado - 1) * 100) : null;
        const dias = r.receita_dias || [], max = Math.max(1, ...dias.map((x) => +x.valor));
        const spark = (arr, cor) => `<div class="spark">${(arr.length ? arr : [0]).slice(-14).map((v) => `<i style="height:${Math.max(6, Math.round(v / max * 100))}%${cor ? ';background:' + cor : ''}"></i>`).join('')}</div>`;
        const conv = r.testes_total ? Math.round(r.testes_viraram / r.testes_total * 100) : 0;
        const alertaTipo = (a) => /descart|outra|repetid|recusad/i.test(a) ? 'r' : /agora/i.test(a) ? 'w' : '';
        const TEMA = { acesso: '🔑', pagamento: '💳', conta: '👤', teste: '🎁' };
        pintar(`<div><h1>${oi}, ${esc(nome)} 👋</h1><div class="sub">${total ? `Você tem <b style="color:#fff">${total} ${total === 1 ? 'coisa' : 'coisas'}</b> para resolver. O resto o sistema já cuidou sozinho.` : 'Nada esperando por você agora. ✨ O sistema está cuidando de tudo.'}</div></div>
        <div class="grid" style="grid-template-columns:repeat(4,1fr)">
            <div class="card kp"><small>Recebido neste mês</small><b>${reais(r.receita_mes)}</b>${dif === null ? '<span class="sub" style="font-size:12.5px">primeiro mês</span>' : `<span class="up"${dif < 0 ? ' style="color:var(--erro)"' : ''}>${dif >= 0 ? '▲' : '▼'} ${Math.abs(dif)}% que o mês passado</span>`}${spark(dias.map((x) => +x.valor))}</div>
            <div class="card kp"><small>Assinantes</small><b>${r.assinantes}</b><span class="up">${r.novos_semana} pagaram esta semana</span>${spark((r.por_app || []).map((x) => x.assinantes))}</div>
            <div class="card kp"><small>Testes viraram assinatura</small><b>${conv}%</b><span class="up">${r.testes_viraram} de ${r.testes_total} testes · ${r.em_teste} testando agora</span></div>
            <div class="card kp"><small>Vencem em 7 dias</small><b>${r.vencem7}</b><span style="color:var(--amarelo);font-size:12.5px;font-weight:700">pré-pagos e mensais cancelados</span></div></div>
        <div class="grid" style="grid-template-columns:1.55fr 1fr;align-items:start">
            <div style="display:flex;flex-direction:column;gap:12px"><div class="sec">Para você resolver ${total ? `<em>${total}</em>` : ''}</div>
            ${!total ? '<div class="ct-vazio">Tudo em dia. Quando alguém pedir um teste ou abrir uma conversa, aparece aqui.</div>' : ''}
            ${pedidos.map((p) => { const al = (p.alertas || []).concat(p.outros_pedidos_mesmo_cpf > 0 ? ['mesmo CPF em outro pedido'] : []);
                return `<div class="task"><div class="ic" style="background:${al.length ? 'rgba(255,84,112,.12)' : 'rgba(255,176,0,.12)'}">${al.length ? '⚠️' : '🎁'}</div>
                <div class="tx"><b>${esc(p.nome || p.email)} quer testar o ${p.app === 'CZ' ? 'Cartoonzine' : 'TVZINE'}</b><span>${p.app}ID-${esc(p.numero)} · WhatsApp ${esc(p.whatsapp)} · pediu há ${ha(p.criado_em)}</span>
                <div class="chips">${al.length ? al.map((a) => `<span class="ch ${alertaTipo(a)}">${esc(a)}</span>`).join('') : '<span class="ch g">✓ passou nos filtros</span>'}<span class="ch">IP ${esc(p.ip || '—')}</span><span class="ch">conta de ${ha(p.conta_criada_em)} atrás</span></div></div>
                <a class="b gh" href="https://wa.me/${String(p.whatsapp || '').replace(/\D/g, '').replace(/^(?!55)/, '55')}" target="_blank" rel="noopener">WhatsApp</a>
                <button class="b ok" data-ap="${p.id}">✓ Aprovar</button><button class="b x" data-rec="${p.id}">Recusar</button></div>`; }).join('')}
            ${chamados.map((c) => `<div class="task"><div class="ic" style="background:rgba(46,139,255,.12)">${TEMA[c.tema] || '💬'}</div>
                <div class="tx"><b>${esc(c.nome || c.email)} · ${esc(c.tema)}</b><span>${esc(c.app)} · esperando há ${ha(c.ultima_msg_em)}</span></div>
                <button class="b p" data-conv="${c.id}">Responder</button></div>`).join('')}
            </div>
            <div class="card"><div class="sec" style="margin-bottom:12px">O sistema fez sozinho</div><div class="feed">
            ${(eventos || []).map((e) => `<div><span class="dot" style="background:${{ pago: 'var(--verde)', conta: 'var(--azul)', teste: 'var(--amarelo)', aprovou: 'var(--verde)', barrou: 'var(--erro)', chat: 'var(--roxo)' }[e.tipo] || '#7c7c8c'}"></span>${esc(e.texto)}<small>${ha(e.em)}</small></div>`).join('') || '<div>Nada ainda.</div>'}
            </div></div></div>`);
        document.querySelectorAll('[data-ap]').forEach((b) => b.onclick = () => decidir(+b.dataset.ap, true));
        document.querySelectorAll('[data-rec]').forEach((b) => b.onclick = () => decidir(+b.dataset.rec, false));
        document.querySelectorAll('[data-conv]').forEach((b) => b.onclick = () => { S.abrirChamado = +b.dataset.conv; ir('atendimento'); });
        clearInterval(S.timer); S.timer = setInterval(() => { if (S.tela === 'hoje' && !document.activeElement.matches('input')) telaHoje(); }, 45000);
    }
    async function decidir(id, aprovar) {
        let motivo = '';
        if (!aprovar) { motivo = prompt('Motivo (o cliente vê no chat). Pode deixar em branco:', 'Identificamos um cadastro repetido.'); if (motivo === null) return; }
        try { await rpc('equipe_decidir_teste', { p_pedido: id, p_aprovar: aprovar, p_motivo: motivo }); aviso(aprovar ? '✅ Aprovado. O cliente já vê no app.' : 'Pedido recusado.', 'ok'); }
        catch (e) { aviso(e.message, 'erro'); }
        telaHoje();
    }

    // ------------------------------------------------------------------ 👥 CLIENTES
    async function telaClientes() {
        if (S.cliente) return telaCliente(S.cliente);
        pintar('<p class="dica">Procurando…</p>');
        let lista = [];
        try { lista = await rpc('equipe_buscar', { p_q: S.busca || '' }); } catch (e) { return pintar(`<p class="ct-erro">${esc(e.message)}</p>`); }
        const plano = (p) => !p ? '<span class="ch">sem plano</span>' : `<span class="ch ${p.tipo === 'teste' ? 'w' : 'g'}">${esc(p.plano)}${p.tipo === 'fidelidade' ? (p.renova ? ' · renova' : ' · cancelou') : p.tipo === 'teste' ? ' · teste' : p.tipo === 'cortesia' ? ' · cortesia' : ''}</span>`;
        pintar(`<div style="display:flex;align-items:center;gap:14px"><h1>Clientes</h1><span class="chip">${lista.length} ${S.busca ? 'encontrados para “' + esc(S.busca) + '”' : 'mais recentes'}</span>
            ${S.busca ? '<button class="b gh" id="limpar">Limpar busca</button>' : ''}</div>
            <div class="card" style="padding:6px 12px">${lista.length ? `<table class="ct"><tr><th>Cliente</th><th>Número</th><th>Plano</th><th>Vale até</th><th>Conta</th></tr>
            ${lista.map((c) => `<tr data-c="${c.id}"><td><b>${esc(c.nome || '(sem nome)')}</b><br><small style="color:var(--suave)">${esc(c.email)}</small></td><td><code>${esc(c.numero)}</code></td>
                <td>${plano(c.plano)}</td><td>${c.plano ? dia(c.plano.valido_ate) : '—'}</td><td>${c.status === 'ativa' ? '<span class="ch g">ativa</span>' : '<span class="ch r">bloqueada</span>'}${c.tester ? ' <span class="ch">tester</span>' : ''}</td></tr>`).join('')}</table>`
            : '<div class="ct-vazio">Ninguém encontrado.</div>'}</div>`);
        const b = $('#ct-busca'); if (b) b.value = S.busca || '';
        if ($('#limpar')) $('#limpar').onclick = () => { S.busca = ''; telaClientes(); };
        document.querySelectorAll('[data-c]').forEach((tr) => tr.onclick = () => { S.cliente = tr.dataset.c; telaCliente(S.cliente); });
    }
    async function telaCliente(id) {
        pintar('<p class="dica">Abrindo a ficha…</p>');
        let f;
        try { f = await rpc('equipe_ficha', { p_conta: id }); } catch (e) { return pintar(`<p class="ct-erro">${esc(e.message)}</p>`); }
        if (!f) return pintar('<div class="ct-vazio">Cliente não encontrado.</div>');
        const ativa = (f.assinaturas || []).find((a) => a.status === 'ativa' && Date.parse(a.valido_ate) > Date.now());
        const diasFalta = ativa ? Math.max(0, Math.ceil((Date.parse(ativa.valido_ate) - Date.now()) / 864e5)) : 0;
        const ultimoPago = (f.pagamentos || []).find((p) => p.status === 'pago');
        const linhaTempo = [].concat(
            (f.pagamentos || []).map((p) => ({ em: p.em, c: p.status === 'pago' ? 'var(--verde)' : 'var(--amarelo)', t: (p.status === 'pago' ? 'Pagou ' : 'Cobrança ' + p.status + ' · ') + reais(p.valor) + ' · ' + p.plano, s: p.metodo + (p.parcelas > 1 ? ' ' + p.parcelas + 'x' : '') + (p.cupom ? ' · cupom ' + p.cupom : '') })),
            (f.chamados || []).map((c) => ({ em: c.em, c: 'var(--roxo)', t: 'Conversa sobre ' + c.tema, s: c.status })),
            [{ em: f.criado_em, c: '#7c7c8c', t: 'Conta criada', s: '' }]).sort((a, b) => Date.parse(b.em) - Date.parse(a.em)).slice(0, 12);
        pintar(`<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap"><button class="b gh" id="voltar">‹ Clientes</button>
            <div class="av" style="width:72px;height:72px;font-size:28px">${esc((f.nome || '?').charAt(0).toUpperCase())}</div>
            <div><h1>${esc(f.nome || '(sem nome)')}</h1><div class="sub">Nº ${esc(f.numero)} · ${esc(f.email)} · cliente desde ${dia(f.criado_em)}
                ${f.tester ? ' · <span class="ch g">tester</span>' : ''}${f.equipe ? ' · <span class="ch">equipe</span>' : ''}${f.status !== 'ativa' ? ' · <span class="ch r">bloqueada</span>' : ''}</div></div>
            <div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">
                ${f.whatsapp ? `<a class="b" href="https://wa.me/55${esc(String(f.whatsapp).replace(/\D/g, '').replace(/^55/, ''))}" target="_blank" rel="noopener">📱 WhatsApp</a>` : ''}
                <button class="b" id="dar">🎁 Dar dias</button><button class="b" id="casa">🏠 Trocar casa</button>
                <button class="b x" id="bloq">${f.status === 'ativa' ? '⛔ Bloquear' : '🔓 Desbloquear'}</button></div></div>
        <div class="grid" style="grid-template-columns:1fr 1fr 1fr">
            <div class="card"><div class="sec" style="margin-bottom:10px">Plano</div>${ativa ? `<div style="font:900 italic 22px Inter">${esc(ativa.plano)}</div>
                <div class="sub">${{ fidelidade: ativa.renova ? 'cartão · renova sozinho' : 'cartão · renovação cancelada', prepago: 'pago à vista', teste: 'teste grátis', cortesia: 'cortesia' }[ativa.tipo] || ativa.tipo}</div>
                <div style="display:flex;gap:16px;align-items:center;margin-top:16px"><div class="ring" style="background:conic-gradient(#2ee6a6 0 ${Math.min(100, Math.round(diasFalta / 30 * 100))}%,var(--vidro-forte) 0 100%)"><b>${diasFalta}d</b></div>
                <div>${ultimoPago ? `<b style="font-size:18px">${reais(ultimoPago.valor)}</b>${ultimoPago.cupom ? `<div class="sub" style="margin:0">cupom ${esc(ultimoPago.cupom)}</div>` : ''}` : ''}<div class="sub" style="margin:0">vale até ${dia(ativa.valido_ate)}</div></div></div>`
                : '<div class="ct-vazio" style="padding:14px">Sem plano ativo.</div>'}</div>
            <div class="card"><div class="sec" style="margin-bottom:10px">Casa e aparelhos</div>
                ${(f.aparelhos || []).map((a) => `<div class="edit"><span>${a.tipo === 'tv' ? '📺' : a.tipo === 'celular' ? '📱' : '💻'} ${esc(a.nome || a.tipo)} · ${esc(a.app)}${a.principal ? ' · principal' : ''}</span><b>${esc(a.ip || '')} · ${ha(a.ultimo_uso)}</b></div>`).join('') || '<div class="ct-vazio" style="padding:14px">Nenhum aparelho.</div>'}
                <div class="sub" style="font-size:12.5px">IPs da casa: ${esc((f.casa_ips || []).join(', ') || '—')}</div></div>
            <div class="card"><div class="sec" style="margin-bottom:10px">Perfis</div><div style="display:flex;gap:14px;flex-wrap:wrap">
                ${(f.perfis || []).map((p) => `<div style="text-align:center"><div class="av" style="width:52px;height:52px;margin:0 auto 6px;background:${esc(p.cor)}">${esc((p.nome || '?').charAt(0).toUpperCase())}</div><small>${esc(p.nome)}${p.kids ? ' · Kids' : ''}</small></div>`).join('') || '<span class="sub">Ainda não criou perfis.</span>'}</div></div></div>
        <div class="card"><div class="sec" style="margin-bottom:12px">Linha do tempo</div><div class="tl">
            ${linhaTempo.map((x) => `<div style="--c:${x.c}"><b>${esc(x.t)}</b><small>${quando(x.em)}${x.s ? ' · ' + esc(x.s) : ''}</small></div>`).join('')}</div></div>`);
        $('#voltar').onclick = () => { S.cliente = null; telaClientes(); };
        $('#dar').onclick = async () => {
            const d = prompt('Quantos dias de cortesia? (1 a 365)', '7'); if (!d) return;
            const plano = prompt('Qual plano? (tvzine, tvzine_mensal, cartoonzine…)', S.app === 'CZ' ? 'cartoonzine' : 'tvzine'); if (!plano) return;
            try { const r = await rpc('equipe_dar_dias_conta', { p_conta: id, p_plano: plano.trim(), p_dias: +d }); aviso('🎁 Pronto: ' + r, 'ok'); telaCliente(id); } catch (e) { aviso(e.message, 'erro'); }
        };
        $('#casa').onclick = async () => { if (!confirm('Liberar a casa? As TVs saem e a próxima TV que entrar vira a principal.')) return; try { await rpc('equipe_trocar_casa', { p_conta: id }); aviso('🏠 Casa liberada.', 'ok'); telaCliente(id); } catch (e) { aviso(e.message, 'erro'); } };
        $('#bloq').onclick = async () => { const b = f.status === 'ativa'; if (b && !confirm('Bloquear esta conta?')) return; try { await rpc('equipe_bloquear_conta', { p_conta: id, p_bloquear: b }); telaCliente(id); } catch (e) { aviso(e.message, 'erro'); } };
    }

    // ------------------------------------------------------------------ 🧩 APPS E PLANOS
    async function telaApps() {
        pintar('<p class="dica">Carregando…</p>');
        let apps;
        try { apps = await rpc('equipe_apps'); } catch (e) { return pintar(`<p class="ct-erro">${esc(e.message)}</p>`); }
        const a = apps.find((x) => x.sigla === S.app) || apps[0];
        const cor = a.sigla === 'TZ' ? '#22d3ee' : '#b44bff';
        const marca = a.sigla === 'TZ' ? 'TV<span style="color:#22d3ee">ZINE</span>' : a.sigla === 'CZ' ? 'CARTOON<span style="color:#22d3ee">ZINE</span>' : esc(a.nome);
        const CICLO = { prepago: ['/ 30 dias', 'Pix · acaba sozinho'], mensal: ['/ mês', 'cartão · cobra sozinho'], anual: ['/ ano', 'Pix ou cartão parcelado'] };
        pintar(`<div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap"><div class="mk" style="width:60px;height:60px;font-size:18px;margin:0;background:linear-gradient(135deg,${cor},#0e7490)">${esc(a.sigla)}</div>
            <div><h1>${marca}</h1><div class="sub">${a.planos.length} planos · ${a.ativo ? '<span class="ch g">● no ar</span>' : '<span class="ch r">desligado</span>'}</div></div>
            <div style="margin-left:auto;display:flex;gap:8px">${apps.map((x) => `<button class="b${x.sigla === a.sigla ? ' p' : ' gh'}" data-app2="${x.sigla}">${esc(x.nome)}</button>`).join('')}</div></div>
        ${!a.planos.length ? '<div class="ct-vazio">Este app ainda não tem planos à venda.</div>' : `<div class="grid" style="grid-template-columns:repeat(${Math.min(3, a.planos.length)},1fr);margin-top:8px">
            ${a.planos.map((p) => `<div class="pl${p.ciclo === 'mensal' ? ' dest' : ''}" data-plano="${esc(p.codigo)}">${p.ciclo === 'mensal' ? '<span class="tag">MAIS ESCOLHIDO</span>' : ''}
                <h3>${esc(p.nome.replace(/^(TVZINE|Cartoonzine)\s*/i, '') || p.nome)}</h3>
                <div class="preco">${p.preco_de ? `<s style="font-size:16px;color:#7c7c8c">${reais(p.preco_de).replace('R$ ', '')}</s> ` : ''}${p.preco ? reais(p.preco) : '<span style="color:var(--amarelo);font-size:22px">sem preço</span>'} <small>${(CICLO[p.ciclo] || [''])[0]}</small></div>
                <div class="sub">${(CICLO[p.ciclo] || ['', ''])[1]}${p.apps.length > 1 ? ' · libera todos os apps' : ''}</div>
                <div class="edit" style="margin-top:12px"><span>Preço (R$)</span><input class="in" data-k="preco" value="${p.preco ? Number(p.preco).toFixed(2).replace('.', ',') : ''}" placeholder="0,00"></div>
                <div class="edit"><span>Preço riscado ("de")</span><input class="in" data-k="preco_de" value="${p.preco_de ? Number(p.preco_de).toFixed(2).replace('.', ',') : ''}" placeholder="—"></div>
                <div class="edit"><span>TVs</span><input class="in" data-k="telas" value="${p.telas}" inputmode="numeric"></div>
                ${p.ciclo === 'anual' ? `<div class="edit"><span>Parcelas no cartão</span><input class="in" data-k="parcelas" value="${p.parcelas_max}" inputmode="numeric"></div>` : ''}
                <div class="edit"><span>À venda</span><div class="sw${p.ativo ? '' : ' off'}" data-k="ativo" role="switch" tabindex="0" aria-checked="${p.ativo}"></div></div>
                <div class="edit"><span>Vendidos neste mês</span><b>${p.vendidos_mes}</b></div></div>`).join('')}</div>`}
        <div class="grid" style="grid-template-columns:1fr 1fr">
            <div class="card" style="display:flex;gap:16px;align-items:center"><div style="font-size:30px">🎁</div><div style="flex:1"><b>Teste grátis</b><div class="sub" style="margin:0">horas de teste (0 = sem teste)</div></div>
                <input class="in" id="horas" value="${a.teste_horas}" inputmode="numeric" style="width:70px"></div>
            <div class="card" style="display:flex;gap:16px;align-items:center"><div style="font-size:30px">🧑‍💼</div><div style="flex:1"><b>Aprovação humana do teste</b><div class="sub" style="margin:0">a equipe aprova cada pedido</div></div>
                <div class="sw${a.teste_aprovacao ? '' : ' off'}" id="aprov" role="switch" tabindex="0"></div></div></div>
        <div style="display:flex;gap:10px;justify-content:flex-end"><span class="sub" style="margin:auto 0">As mudanças valem na hora para quem abrir a tela de planos.</span><button class="b p" id="publicar">Publicar mudanças</button></div>`);
        document.querySelectorAll('[data-app2]').forEach((b) => b.onclick = () => { S.app = b.dataset.app2; telaApps(); });
        document.querySelectorAll('.sw').forEach((s) => s.onclick = () => s.classList.toggle('off'));
        $('#publicar').onclick = async () => {
            const b = $('#publicar'); b.disabled = true; b.textContent = 'Publicando…';
            try {
                for (const el of document.querySelectorAll('[data-plano]')) {
                    const v = (k) => { const i = el.querySelector(`[data-k="${k}"]`); return i ? i.value : ''; };
                    await rpc('equipe_salvar_plano', { p_codigo: el.dataset.plano, p_preco: num(v('preco')), p_preco_de: num(v('preco_de')), p_telas: +v('telas') || null,
                        p_parcelas: +v('parcelas') || null, p_ativo: !el.querySelector('[data-k="ativo"]').classList.contains('off') });
                }
                await rpc('equipe_salvar_app', { p_sigla: a.sigla, p_ativo: null, p_teste_horas: +$('#horas').value || 0, p_teste_aprovacao: !$('#aprov').classList.contains('off') });
                aviso('✅ Publicado. Já vale no app.', 'ok'); telaApps();
            } catch (e) { aviso(e.message, 'erro'); b.disabled = false; b.textContent = 'Publicar mudanças'; }
        };
    }

    // ------------------------------------------------------------------ 🎟️ CUPONS
    async function telaCupons() {
        pintar('<p class="dica">Carregando…</p>');
        let lotes, apps;
        try { [lotes, apps] = await Promise.all([rpc('equipe_cupons'), rpc('equipe_apps')]); } catch (e) { return pintar(`<p class="ct-erro">${esc(e.message)}</p>`); }
        const planos = apps.flatMap((a) => a.planos.filter((p) => p.ciclo !== 'prepago').map((p) => ({ ...p, app: a.nome })));
        pintar(`<div><h1>Nova promoção</h1><div class="sub">O preço do cupom só aparece no app depois que a pessoa digita o código.</div></div>
        <div class="grid" style="grid-template-columns:1.5fr 1fr;align-items:start">
            <div class="card"><div class="sec" style="margin-bottom:14px">1 · Quem ganha</div>
                <div class="opt" style="grid-template-columns:1fr 1fr"><div class="op on" data-tipo="publico" role="button" tabindex="0"><div style="font-size:24px">📣</div><b>Código público</b><span>Um código para muita gente (Instagram, amigos). Ex.: NATAL27</span></div>
                <div class="op" data-tipo="unico" role="button" tabindex="0"><div style="font-size:24px">🔑</div><b>Códigos únicos</b><span>Cada pessoa recebe o seu, de 1 uso. Ex.: empresa, parceiros</span></div></div>
                <div class="sec" style="margin:18px 0 12px">2 · Nome e código</div>
                <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px"><label class="sub" style="margin:0">Nome da campanha<input class="in w" id="c-nome" placeholder="natal"></label>
                <label class="sub" style="margin:0" id="l-cod">Código<input class="in w" id="c-cod" placeholder="NATAL27"></label>
                <label class="sub" style="margin:0" id="l-lim">Limite de pessoas<input class="in w" id="c-lim" placeholder="sem limite" inputmode="numeric"></label>
                <label class="sub" style="margin:0" id="l-qtd" hidden>Quantos códigos<input class="in w" id="c-qtd" value="20" inputmode="numeric"></label></div>
                <div class="sec" style="margin:18px 0 12px">3 · Qual desconto (deixe vazio o plano que não entra)</div>
                <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px">${planos.map((p) => `<label class="op" style="display:block"><span>${esc(p.nome)}</span><div style="display:flex;align-items:center;gap:8px;margin-top:6px">R$<input class="in w" data-pl="${esc(p.codigo)}" placeholder="${p.preco ? Number(p.preco).toFixed(2).replace('.', ',') : 'sem preço'}"></div><span style="font-size:12px">cheio: ${p.preco ? reais(p.preco) : '—'}</span></label>`).join('')}</div>
                <div class="sec" style="margin:18px 0 12px">4 · Por quanto tempo</div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><label class="sub" style="margin:0">Cobranças do mensal com desconto<input class="in w" id="c-meses" placeholder="vazio = para sempre" inputmode="numeric"></label>
                <label class="sub" style="margin:0">Código vale até (data)<input class="in w" id="c-ate" type="date"></label></div>
                <p class="ct-erro" id="c-erro"></p>
                <div style="display:flex;justify-content:flex-end"><button class="b p" id="criar">🎟️ Criar promoção</button></div>
                <div id="c-codigos"></div></div>
            <div class="card"><div class="sec" style="margin-bottom:8px">Campanhas</div>
                ${lotes.map((l) => { const pub = (l.publicos || [])[0]; const usados = pub ? pub.usaram : l.unicos_usados, total = pub ? pub.limite : l.unicos;
                    return `<div style="padding:12px 0;border-top:1px solid var(--borda)"><div style="display:flex;align-items:center;gap:8px"><b>${esc(pub ? pub.codigo : l.nome)}</b><span class="ch ${pub ? 'g' : ''}">${pub ? 'público' : 'únicos'}</span>${l.ativo ? '' : '<span class="ch r">pausado</span>'}</div>
                    <div class="sub" style="margin:4px 0;font-size:12.5px">${Object.entries(l.precos || {}).map(([k, v]) => esc(k.replace('_', ' ')) + ' ' + reais(v)).join(' · ')}${l.meses ? ' · ' + l.meses + ' cobranças' : ' · para sempre'}${l.valido_ate ? ' · até ' + dia(l.valido_ate) : ''}</div>
                    <div style="height:8px;border-radius:4px;background:var(--vidro-forte);overflow:hidden"><i style="display:block;height:100%;width:${total ? Math.min(100, Math.round(usados / total * 100)) : 0}%;background:linear-gradient(90deg,#2ee6a6,#2e8bff)"></i></div>
                    <div style="display:flex;gap:6px;align-items:center;margin-top:8px"><span class="sub" style="margin:0;font-size:12.5px;flex:1">${usados} de ${total || '∞'} usados</span>
                    ${pub ? '' : `<button class="b gh" data-cod="${esc(l.nome)}">📋 Códigos</button>`}<button class="b gh" data-pausa="${esc(l.nome)}" data-ativo="${l.ativo}">${l.ativo ? '⏸ Pausar' : '▶ Reativar'}</button></div></div>`; }).join('') || '<div class="ct-vazio">Nenhuma campanha ainda.</div>'}</div></div>`);
        let tipo = 'publico';
        document.querySelectorAll('[data-tipo]').forEach((o) => o.onclick = () => {
            tipo = o.dataset.tipo; document.querySelectorAll('[data-tipo]').forEach((x) => x.classList.toggle('on', x === o));
            $('#l-cod').hidden = $('#l-lim').hidden = tipo !== 'publico'; $('#l-qtd').hidden = tipo === 'publico';
        });
        $('#criar').onclick = async () => {
            const precos = {}; document.querySelectorAll('[data-pl]').forEach((i) => { const v = num(i.value); if (v) precos[i.dataset.pl] = v; });
            const e = $('#c-erro'); e.textContent = '';
            if (!$('#c-nome').value.trim()) return (e.textContent = 'Dê um nome à campanha.');
            if (!Object.keys(precos).length) return (e.textContent = 'Coloque o preço com desconto de pelo menos um plano.');
            if (tipo === 'publico' && !$('#c-cod').value.trim()) return (e.textContent = 'Escolha o código (ex.: NATAL27).');
            try {
                const r = await rpc('equipe_criar_campanha', { p_nome: $('#c-nome').value, p_precos: precos, p_meses: +$('#c-meses').value || null,
                    p_valido_ate: $('#c-ate').value ? $('#c-ate').value + 'T23:59:00-03:00' : null, p_publico: tipo === 'publico', p_codigo: $('#c-cod').value, p_limite: +$('#c-lim').value || null, p_quantidade: +$('#c-qtd').value || 20 });
                aviso('🎟️ Promoção criada!', 'ok'); await telaCupons();
                if (tipo !== 'publico') mostrarCodigos(r.codigos.map((c) => ({ codigo: c, usado: false })));
            } catch (x) { e.textContent = x.message; }
        };
        document.querySelectorAll('[data-pausa]').forEach((b) => b.onclick = async () => { try { await rpc('equipe_pausar_lote', { p_nome: b.dataset.pausa, p_ativo: b.dataset.ativo !== 'true' }); telaCupons(); } catch (e) { aviso(e.message, 'erro'); } });
        document.querySelectorAll('[data-cod]').forEach((b) => b.onclick = async () => { try { mostrarCodigos(await rpc('equipe_codigos', { p_lote: b.dataset.cod, p_mais: 0 }), b.dataset.cod); } catch (e) { aviso(e.message, 'erro'); } });
    }
    function mostrarCodigos(lista, lote) {
        const livres = lista.filter((c) => !c.usado).map((c) => c.codigo);
        $('#c-codigos').innerHTML = `<div class="sec" style="margin:18px 0 10px">Códigos ${lote ? 'de ' + esc(lote) : 'novos'} · ${livres.length} livres</div>
            <div class="codigos">${lista.map((c) => c.usado ? `<s style="color:#7c7c8c">${esc(c.codigo)}</s>` : esc(c.codigo)).join('<br>')}</div>
            <div style="display:flex;gap:8px;margin-top:10px"><button class="b" id="copiar">📋 Copiar os livres</button>${lote ? `<button class="b gh" id="mais">+ Gerar mais 10</button>` : ''}</div>`;
        $('#copiar').onclick = async () => { try { await navigator.clipboard.writeText(livres.join('\n')); aviso('Copiado: ' + livres.length + ' códigos', 'ok'); } catch (e) { aviso('Não deu para copiar', 'erro'); } };
        if ($('#mais')) $('#mais').onclick = async () => { try { mostrarCodigos(await rpc('equipe_codigos', { p_lote: lote, p_mais: 10 }), lote); } catch (e) { aviso(e.message, 'erro'); } };
        $('#c-codigos').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // ------------------------------------------------------------------ 💬 ATENDIMENTO (a aba que já existe)
    function telaAtendimento() {
        pintar('<div id="at-area"></div>');
        if (!window.CZAtendimento) return ($('#at-area').innerHTML = '<p class="ct-erro">atendimento.js não carregou.</p>');
        const A = window.CZAtendimento._A;
        if (S.abrirChamado) { A.aba = 'conversas'; A.chamado = S.abrirChamado; S.abrirChamado = null; }
        window.CZAtendimento.desenhar($('#at-area'), { esc, aviso });
    }

    // ------------------------------------------------------------------ entrada
    const TELAS = { hoje: telaHoje, clientes: telaClientes, apps: telaApps, cupons: telaCupons, atendimento: telaAtendimento };
    function desenhar() {
        clearInterval(S.timer);
        if (window.CZAtendimento && S.tela !== 'atendimento') window.CZAtendimento.parar();
        if (!S.sessao) return telaLogin();
        $('#ct-status').textContent = 'equipe · ' + (S.sessao.email || ''); $('#ct-sair').hidden = false;
        (TELAS[S.tela] || telaHoje)();
    }
    $('#ct-sair').onclick = sair;
    window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (TELAS[t] && t !== S.tela) { S.tela = t; desenhar(); } });
    window.CZCentral = { _S: S, ir };
    desenhar();
})();
