// ============================================================================
// 🛟 ATENDIMENTO — a equipe cuidando dos clientes (banco CZ Central / Supabase)
// Entra com uma conta que tem equipe = true (no Supabase: select public.virar_equipe('seu@email', true);)
//   🎁 Pedidos de teste: já chegam filtrados pelo servidor; aqui você vê IP, WhatsApp,
//      alertas e decide: Aprovar ou Recusar (a resposta aparece no chat do cliente)
//   💬 Conversas: acesso, pagamento, conta e teste — responder, respostas prontas,
//      ficha do cliente, dar dias, bloquear e marcar como resolvido
// Só usa a chave PÚBLICA do Supabase + o login da equipe. Nada de chave secreta aqui.
// ============================================================================
(function () {
    'use strict';
    const URL_PADRAO = 'https://parmvynqtkhxutzpggyj.supabase.co';
    const CHAVE_PADRAO = 'sb_publishable_ZSpHDxccRBeVpTUPcWZyvw_k_w9r3Sr';
    const TEMA = { acesso: '🔑 Acesso', pagamento: '💳 Pagamento', conta: '👤 Conta', teste: '🎁 Teste' };
    const STATUS = { aberto: 'Esperando', respondendo: 'Respondido', resolvido: 'Resolvido' };
    const A = { api: null, area: null, sessao: null, aba: 'pedidos', filtroPed: 'pendente', filtroConv: 'abertas', chamado: null, timer: null, pendentes: 0, prontas: null };
    const ls = {
        get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
        set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ok */ } },
        del(k) { try { localStorage.removeItem(k); } catch (e) { /* ok */ } }
    };
    const $ = (s, r) => (r || document).querySelector(s);
    const esc = (s) => A.api.esc(s);
    const cfg = () => ({ url: ls.get('czs-at-url', URL_PADRAO), chave: ls.get('czs-at-chave', CHAVE_PADRAO) });
    const quando = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
    const ha = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 60 ? 'há ' + m + ' min' : m < 1440 ? 'há ' + Math.round(m / 60) + ' h' : 'há ' + Math.round(m / 1440) + ' dia(s)'; };
    const zap = (n) => { const d = String(n || '').replace(/\D/g, ''); return d.length <= 11 ? '55' + d : d; };

    // ----------------------------------------------------------------- conversa com o Supabase
    async function chamar(caminho, { metodo = 'GET', corpo, semLogin } = {}) {
        const c = cfg();
        if (!semLogin) await renovarSePreciso();
        const r = await fetch(c.url + caminho, {
            method: metodo,
            headers: { apikey: c.chave, 'Content-Type': 'application/json', ...(semLogin || !A.sessao ? {} : { Authorization: 'Bearer ' + A.sessao.access_token }) },
            body: corpo ? JSON.stringify(corpo) : undefined
        });
        const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) { /* */ }
        if (!r.ok) {
            if (r.status === 401 && !semLogin) { sair(); }
            throw new Error((d && (d.message || d.msg || d.error_description || d.error)) || ('Erro ' + r.status));
        }
        return d;
    }
    const rpc = (f, a) => chamar('/rest/v1/rpc/' + f, { metodo: 'POST', corpo: a || {} });
    async function renovarSePreciso() {
        if (!A.sessao || A.sessao.expira_em - Date.now() > 120000) return;
        const d = await chamar('/auth/v1/token?grant_type=refresh_token', { metodo: 'POST', corpo: { refresh_token: A.sessao.refresh_token }, semLogin: true });
        guardarSessao(d);
    }
    function guardarSessao(d) {
        A.sessao = { access_token: d.access_token, refresh_token: d.refresh_token, expira_em: Date.now() + (d.expires_in || 3600) * 1000, email: (d.user && d.user.email) || (A.sessao && A.sessao.email) || '' };
        ls.set('czs-at-sessao', A.sessao);
    }
    function sair() { parar(); A.sessao = null; ls.del('czs-at-sessao'); desenhar(); }
    const parar = () => { clearInterval(A.timer); A.timer = null; };

    // ----------------------------------------------------------------- login da equipe
    function telaLogin(msg) {
        const c = cfg();
        A.area.innerHTML = `<div class="at-login painel">
            <h2>🛟 Atendimento</h2>
            <p class="dica">Entre com a sua conta <b>CZ ID da equipe</b> (a mesma do app). Para colocar alguém na equipe, rode no Supabase:
            <code>select public.virar_equipe('email@da.pessoa', true);</code></p>
            <label class="rot">E-mail<input class="campo" id="at-email" type="email" autocomplete="username"></label>
            <label class="rot">Senha<input class="campo" id="at-senha" type="password" autocomplete="current-password"></label>
            <p class="at-erro">${esc(msg || '')}</p>
            <button class="btn principal" id="at-entrar">Entrar</button>
            <details class="dica" style="margin-top:14px"><summary>Servidor</summary>
                <label class="rot">URL do Supabase<input class="campo" id="at-url" value="${esc(c.url)}"></label>
                <label class="rot">Chave pública (publishable)<input class="campo" id="at-chave" value="${esc(c.chave)}"></label></details>
        </div>`;
        const entrar = async () => {
            ls.set('czs-at-url', $('#at-url').value.trim() || URL_PADRAO); ls.set('czs-at-chave', $('#at-chave').value.trim() || CHAVE_PADRAO);
            const b = $('#at-entrar'); b.disabled = true; b.textContent = 'Entrando…';
            try {
                const d = await chamar('/auth/v1/token?grant_type=password', { metodo: 'POST', corpo: { email: $('#at-email').value.trim(), password: $('#at-senha').value }, semLogin: true });
                guardarSessao(d);
                if (!(await rpc('sou_equipe'))) { A.sessao = null; ls.del('czs-at-sessao'); return telaLogin('Esta conta não é da equipe.'); }
                desenhar();
            } catch (e) { telaLogin(/invalid/i.test(e.message) ? 'E-mail ou senha errados.' : e.message); }
        };
        $('#at-entrar').onclick = entrar;
        $('#at-senha').onkeydown = (e) => { if (e.key === 'Enter') entrar(); };
    }

    // ----------------------------------------------------------------- moldura
    function moldura(miolo) {
        A.area.innerHTML = `<div class="at">
            <div class="at-topo">
                <h2>🛟 Atendimento <small>${esc(A.sessao.email)}</small></h2>
                <div class="at-abas">
                    <button class="btn mini ${A.aba === 'pedidos' ? 'ativo-sel' : 'fantasma'}" data-aba="pedidos">🎁 Pedidos de teste${A.pendentes ? ` <span class="at-num">${A.pendentes}</span>` : ''}</button>
                    <button class="btn mini ${A.aba === 'conversas' ? 'ativo-sel' : 'fantasma'}" data-aba="conversas">💬 Conversas</button>
                    <button class="btn mini fantasma" id="at-sair">Sair</button>
                </div>
            </div>
            <div id="at-miolo">${miolo}</div></div>`;
        A.area.querySelectorAll('[data-aba]').forEach((b) => b.onclick = () => { A.aba = b.dataset.aba; A.chamado = null; desenhar(); });
        $('#at-sair').onclick = sair;
    }

    // ----------------------------------------------------------------- 🎁 pedidos de teste
    async function telaPedidos() {
        moldura('<p class="dica">Carregando…</p>');
        let lista = [];
        try { lista = await rpc('equipe_pedidos_teste', { p_status: A.filtroPed }); } catch (e) { return moldura(`<p class="at-erro">${esc(e.message)}</p>`); }
        if (A.filtroPed === 'pendente') A.pendentes = lista.length;
        moldura(`<div class="at-filtros">${['pendente', 'aprovado', 'recusado', 'usado', 'todos'].map((f) =>
                `<button class="btn mini ${A.filtroPed === f ? 'ativo-sel' : 'fantasma'}" data-fped="${f}">${{ pendente: '⏳ Esperando', aprovado: '✅ Aprovados', recusado: '✖ Recusados', usado: '▶ Já testaram', todos: 'Todos' }[f]}</button>`).join('')}
                <span class="dica">Os filtros automáticos (CPF, WhatsApp, aparelho, conta e IP do dia) já barraram os repetidos. Aqui chega só o que passou.</span></div>
            ${!lista.length ? '<p class="dica" style="margin-top:20px">Nenhum pedido aqui. ✨</p>' : `<div class="at-pedidos">${lista.map(painelPedido).join('')}</div>`}`);
        A.area.querySelectorAll('[data-fped]').forEach((b) => b.onclick = () => { A.filtroPed = b.dataset.fped; telaPedidos(); });
        A.area.querySelectorAll('[data-ap]').forEach((b) => b.onclick = () => decidir(+b.dataset.ap, true));
        A.area.querySelectorAll('[data-rec]').forEach((b) => b.onclick = () => decidir(+b.dataset.rec, false));
        A.area.querySelectorAll('[data-conv]').forEach((b) => b.onclick = () => { A.aba = 'conversas'; A.chamado = +b.dataset.conv; desenhar(); });
        parar(); A.timer = setInterval(() => { if (A.aba === 'pedidos' && A.filtroPed === 'pendente' && document.getElementById('at-miolo')) telaPedidos(); else parar(); }, 30000);
    }
    function painelPedido(p) {
        const alertas = (p.alertas || []).concat(p.outros_pedidos_mesmo_cpf > 0 ? ['Mesmo CPF em ' + p.outros_pedidos_mesmo_cpf + ' outro(s) pedido(s)'] : []);
        const risco = alertas.length >= 2 ? 'alto' : alertas.length ? 'medio' : 'baixo';
        return `<div class="painel at-ped risco-${risco}">
            <div class="at-ped-topo"><b>${esc(p.nome || '(sem nome)')}</b><span class="dica">TZID-${esc(p.numero)} · ${esc(p.email)}</span>
                <span class="cm-pill ${risco === 'baixo' ? 'ok' : 'alerta'}">${risco === 'baixo' ? '✓ sem alertas' : '⚠ ' + alertas.length + ' alerta(s)'}</span></div>
            <div class="at-ped-dados">
                <span>📱 <a href="https://wa.me/${zap(p.whatsapp)}" target="_blank" rel="noopener">${esc(p.whatsapp)}</a></span>
                <span>🌐 IP <code>${esc(p.ip || '—')}</code>${p.outras_contas_no_ip ? ` · <b class="at-alerta">${p.outras_contas_no_ip} outra(s) conta(s) nesse IP</b>` : ''}</span>
                <span>🕒 pediu ${ha(p.criado_em)} · conta criada ${ha(p.conta_criada_em)}</span>
                <span>📺 ${p.aparelhos} aparelho(s) na conta</span>
            </div>
            ${alertas.length ? `<div class="cm-pills">${alertas.map((a) => `<span class="cm-pill alerta">⚠ ${esc(a)}</span>`).join('')}</div>` : ''}
            ${p.motivo ? `<p class="dica">Motivo: ${esc(p.motivo)}</p>` : ''}
            <div class="cm-lin" style="margin-top:10px">
                ${p.status === 'pendente' ? `<button class="btn mini principal" data-ap="${p.id}">✅ Aprovar</button><button class="btn mini perigo" data-rec="${p.id}">✖ Recusar</button>` : `<span class="cm-pill">${esc(p.status)}${p.decidido_em ? ' · ' + quando(p.decidido_em) : ''}</span>`}
                ${p.chamado_id ? `<button class="btn mini fantasma" data-conv="${p.chamado_id}">💬 Conversa</button>` : ''}
            </div></div>`;
    }
    async function decidir(id, aprovar) {
        let motivo = '';
        if (!aprovar) { motivo = prompt('Motivo (o cliente vê no chat). Pode deixar em branco:', 'Identificamos um cadastro repetido.'); if (motivo === null) return; }
        try { await rpc('equipe_decidir_teste', { p_pedido: id, p_aprovar: aprovar, p_motivo: motivo }); A.api.aviso(aprovar ? '✅ Aprovado. O cliente já vê no app.' : 'Pedido recusado.', 'ok'); }
        catch (e) { A.api.aviso(e.message, 'erro'); }
        telaPedidos();
    }

    // ----------------------------------------------------------------- 💬 conversas
    async function telaConversas() {
        if (A.chamado) return telaConversa(A.chamado);
        moldura('<p class="dica">Carregando…</p>');
        let lista = [];
        const filtro = A.filtroConv === 'abertas' ? '&status=neq.resolvido' : A.filtroConv === 'resolvidas' ? '&status=eq.resolvido' : '';
        try { lista = await chamar('/rest/v1/chamados?select=id,nome,email,tema,status,app,ultima_msg_em&order=ultima_msg_em.desc&limit=100' + filtro); }
        catch (e) { return moldura(`<p class="at-erro">${esc(e.message)}</p>`); }
        moldura(`<div class="at-filtros">${['abertas', 'resolvidas', 'todas'].map((f) => `<button class="btn mini ${A.filtroConv === f ? 'ativo-sel' : 'fantasma'}" data-fconv="${f}">${{ abertas: '📥 Abertas', resolvidas: '✔ Resolvidas', todas: 'Todas' }[f]}</button>`).join('')}</div>
            ${!lista.length ? '<p class="dica" style="margin-top:20px">Nenhuma conversa aqui. ✨</p>' : `<div class="at-lista">${lista.map((c) => `
                <button class="at-item painel" data-ch="${c.id}"><b>${esc(TEMA[c.tema] || c.tema)}</b><span>${esc(c.nome || c.email)}<small class="dica"> · ${esc(c.app)} · ${ha(c.ultima_msg_em)}</small></span>
                <em class="cm-pill ${c.status === 'aberto' ? 'alerta' : c.status === 'resolvido' ? 'ok' : ''}">${esc(STATUS[c.status] || c.status)}</em></button>`).join('')}</div>`}`);
        A.area.querySelectorAll('[data-fconv]').forEach((b) => b.onclick = () => { A.filtroConv = b.dataset.fconv; telaConversas(); });
        A.area.querySelectorAll('[data-ch]').forEach((b) => b.onclick = () => { A.chamado = +b.dataset.ch; telaConversa(A.chamado); });
        parar(); A.timer = setInterval(() => { if (A.aba === 'conversas' && !A.chamado && document.getElementById('at-miolo')) telaConversas(); else parar(); }, 20000);
    }
    async function telaConversa(id) {
        parar();
        let msgs = [], ficha = null, ch = null;
        try {
            [msgs, ficha, ch] = await Promise.all([
                chamar('/rest/v1/mensagens?select=id,autor,autor_nome,texto,criado_em&chamado_id=eq.' + id + '&order=id'),
                rpc('ficha_cliente', { p_chamado: id }).catch(() => null),
                chamar('/rest/v1/chamados?select=id,tema,status,nome,email,app&id=eq.' + id).then((d) => d[0])
            ]);
            if (!A.prontas) A.prontas = await chamar('/rest/v1/respostas_prontas?select=titulo,texto&order=ordem').catch(() => []);
        } catch (e) { return moldura(`<p class="at-erro">${esc(e.message)}</p>`); }
        const f = ficha || {};
        moldura(`<div class="at-conv">
            <div class="at-chat painel">
                <div class="cm-lin"><button class="btn mini fantasma" id="at-voltar">‹ Conversas</button><b>${esc(TEMA[ch.tema] || ch.tema)} · ${esc(ch.nome || ch.email)}</b>
                    <span class="cm-pill">${esc(STATUS[ch.status] || ch.status)}</span></div>
                <div class="at-msgs" id="at-msgs">${msgs.map((m) => `<div class="at-m ${esc(m.autor)}"><small>${esc(m.autor === 'equipe' ? (m.autor_nome || 'Equipe') : m.autor === 'sistema' ? 'Sistema' : (m.autor_nome || 'Cliente'))} · ${quando(m.criado_em)}</small><p>${esc(m.texto)}</p></div>`).join('')}</div>
                <select class="campo mini" id="at-pronta"><option value="">⚡ Resposta pronta…</option>${(A.prontas || []).map((p, i) => `<option value="${i}">${esc(p.titulo)}</option>`).join('')}</select>
                <div class="cm-lin"><textarea class="campo" id="at-txt" rows="2" placeholder="Responder ao cliente…"></textarea><button class="btn principal" id="at-enviar">Enviar</button></div>
                <div class="cm-lin">${ch.status === 'resolvido' ? '<button class="btn mini fantasma" id="at-reabrir">↺ Reabrir</button>' : '<button class="btn mini" id="at-resolver">✔ Marcar como resolvido</button>'}</div>
            </div>
            <div class="at-ficha painel">
                <h3 class="vit-h">Ficha do cliente</h3>
                ${f.sem_conta ? `<p class="dica">Sem conta (${esc(f.email)}).</p>` : `
                <p><b>${esc(f.nome)}</b><br><span class="dica">TZID-${esc(f.numero)} · ${esc(f.email)}</span><br><span class="dica">conta ${esc(f.status)}${f.tester ? ' · tester' : ''} · desde ${quando(f.criado_em)}</span></p>
                <h3 class="vit-h">Planos</h3>${(f.assinaturas || []).map((a) => `<p class="dica">${esc(a.plano)} · ${esc(a.tipo)} · ${esc(a.status)} · até ${quando(a.valido_ate)}</p>`).join('') || '<p class="dica">Nenhum.</p>'}
                <h3 class="vit-h">Aparelhos</h3>${(f.aparelhos || []).map((a) => `<p class="dica">${esc(a.app)} · ${esc(a.nome || a.tipo)} · ${ha(a.ultimo_uso)}</p>`).join('') || '<p class="dica">Nenhum.</p>'}
                <h3 class="vit-h">Ações rápidas</h3>
                <div class="cm-lin"><select class="campo mini" id="at-plano"><option value="tvzine">TVZINE</option><option value="tvzine_mensal">TVZINE Mensal</option><option value="cartoonzine">Cartoonzine</option></select>
                    <input class="campo mini" id="at-dias" type="number" min="1" max="365" value="7" style="width:70px"><button class="btn mini" id="at-dar">🎁 Dar dias</button></div>
                <div class="cm-lin"><button class="btn mini perigo" id="at-bloq">${f.status === 'bloqueada' ? '🔓 Desbloquear' : '⛔ Bloquear conta'}</button></div>`}
            </div></div>`);
        const box = $('#at-msgs'); if (box) box.scrollTop = box.scrollHeight;
        $('#at-voltar').onclick = () => { A.chamado = null; telaConversas(); };
        $('#at-pronta').onchange = (e) => { const p = (A.prontas || [])[+e.target.value]; if (p) $('#at-txt').value = p.texto; };
        const enviar = async () => { const t = $('#at-txt').value.trim(); if (!t) return; try { await rpc('enviar_mensagem', { p_chamado: id, p_texto: t }); telaConversa(id); } catch (e) { A.api.aviso(e.message, 'erro'); } };
        $('#at-enviar').onclick = enviar;
        $('#at-txt').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); } };
        const st = async (s) => { try { await rpc('mudar_status_chamado', { p_chamado: id, p_status: s }); telaConversa(id); } catch (e) { A.api.aviso(e.message, 'erro'); } };
        if ($('#at-resolver')) $('#at-resolver').onclick = () => st('resolvido');
        if ($('#at-reabrir')) $('#at-reabrir').onclick = () => st('aberto');
        if ($('#at-dar')) $('#at-dar').onclick = async () => { try { await rpc('equipe_dar_dias', { p_chamado: id, p_plano: $('#at-plano').value, p_dias: +$('#at-dias').value }); A.api.aviso('🎁 Dias dados.', 'ok'); telaConversa(id); } catch (e) { A.api.aviso(e.message, 'erro'); } };
        if ($('#at-bloq')) $('#at-bloq').onclick = async () => { const bloq = f.status !== 'bloqueada'; if (bloq && !confirm('Bloquear a conta deste cliente?')) return; try { await rpc('equipe_bloquear', { p_chamado: id, p_bloquear: bloq }); telaConversa(id); } catch (e) { A.api.aviso(e.message, 'erro'); } };
        // a resposta do cliente aparece sozinha (sem apagar o que você está escrevendo)
        let ultimo = msgs.length ? msgs[msgs.length - 1].id : 0;
        A.timer = setInterval(async () => {
            if (A.chamado !== id || !document.getElementById('at-msgs')) return parar();
            try {
                const d = await chamar('/rest/v1/mensagens?select=id&chamado_id=eq.' + id + '&order=id.desc&limit=1');
                if (d[0] && d[0].id !== ultimo && !$('#at-txt').value.trim()) { ultimo = d[0].id; telaConversa(id); }
            } catch (e) { /* tenta de novo */ }
        }, 8000);
    }

    // ----------------------------------------------------------------- entrada
    function desenhar() {
        if (!A.area) return;
        parar();
        if (!A.sessao) return telaLogin();
        if (A.aba === 'conversas') return telaConversas();
        return telaPedidos();
    }
    function desenharTela(area, api) {
        A.area = area; A.api = api;
        if (!A.sessao) A.sessao = ls.get('czs-at-sessao', null);
        desenhar();
    }
    window.CZAtendimento = { desenhar: desenharTela, parar, _A: A };

    const css = document.createElement('style');
    css.textContent = `
    .at-login { max-width: 460px; margin: 30px auto; padding: 24px; } .at-login h2 { margin: 0 0 8px; } .at-login .rot { display: flex; flex-direction: column; gap: 6px; margin: 12px 0; font-size: 13px; }
    .at-login code, .at-ped code { background: rgba(255,255,255,.06); padding: 2px 6px; border-radius: 6px; font-size: 12px; }
    .at-erro { color: var(--erro, #ff5470); min-height: 18px; font-size: 13px; }
    .at-topo { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; } .at-topo h2 { margin: 0; } .at-topo small { font-size: 12px; color: var(--suave); font-weight: 500; }
    .at-abas, .at-filtros { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; } .at-filtros { margin-bottom: 14px; } .at-filtros .dica { margin: 0 0 0 8px; }
    .at-num { display: inline-block; min-width: 18px; padding: 0 5px; border-radius: 99px; background: var(--rosa, #ff3d8b); color: #fff; font-size: 11px; line-height: 18px; text-align: center; }
    .at-pedidos { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 12px; }
    .at-ped { padding: 16px; border-left: 3px solid var(--verde, #2ee6a6); } .at-ped.risco-medio { border-left-color: var(--amarelo, #ffb000); } .at-ped.risco-alto { border-left-color: var(--erro, #ff5470); }
    .at-ped-topo { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; margin-bottom: 10px; } .at-ped-topo b { font-size: 16px; }
    .at-ped-dados { display: flex; flex-direction: column; gap: 5px; font-size: 13px; } .at-ped-dados a { color: var(--verde, #2ee6a6); } .at-alerta { color: var(--amarelo, #ffb000); }
    .at-lista { display: flex; flex-direction: column; gap: 8px; }
    .at-item { display: flex; align-items: center; gap: 14px; text-align: left; padding: 12px 16px; cursor: pointer; color: inherit; font: inherit; width: 100%; } .at-item b { width: 130px; } .at-item span { flex: 1; }
    .at-conv { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 14px; align-items: start; }
    .at-chat { padding: 14px; display: flex; flex-direction: column; gap: 10px; } .at-ficha { padding: 14px; } .at-ficha p { margin: 0 0 6px; }
    .at-msgs { height: 46vh; overflow: auto; display: flex; flex-direction: column; gap: 8px; padding: 6px; background: rgba(0,0,0,.2); border-radius: 10px; }
    .at-m { max-width: 78%; padding: 8px 12px; border-radius: 12px; background: rgba(255,255,255,.06); align-self: flex-start; } .at-m p { margin: 2px 0 0; white-space: pre-wrap; } .at-m small { color: var(--suave); font-size: 11px; }
    .at-m.equipe { align-self: flex-end; background: rgba(46, 139, 255, .18); } .at-m.sistema { align-self: center; background: transparent; border: 1px dashed var(--borda); font-size: 13px; }
    .at-chat textarea { flex: 1; }
    @media (max-width: 900px) { .at-conv { grid-template-columns: 1fr; } }
    `;
    (document.head || document.documentElement).appendChild(css);
})();
