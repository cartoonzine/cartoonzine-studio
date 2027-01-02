/**
 * Cartoonzine Studio — painel
 *
 * Três jeitos de salvar (o resto do painel é igual nos três):
 *   - Local:   node tools/painel.mjs  -> grava direto em conteudo/ do seu PC
 *   - GitHub:  aberto no GitHub Pages -> cada "Salvar" vira um commit (token pessoal)
 *   - Demo:    só para experimentar; fica no navegador
 */
(function () {
    'use strict';
    const C = window.StudioCore;
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const guardar = {
        ler(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
        gravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem storage: tudo bem */ } },
        apagar(k) { try { localStorage.removeItem(k); } catch (e) { /* idem */ } }
    };

    let avisoTimer;
    function aviso(msg, tipo = '') {
        const a = $('#aviso');
        a.className = 'aviso ' + tipo;
        a.textContent = msg;
        a.hidden = false;
        clearTimeout(avisoTimer);
        avisoTimer = setTimeout(() => { a.hidden = true; }, tipo === 'ruim' ? 9000 : 4500);
    }

    // ==================================================================
    // Repositórios
    // ==================================================================
    class RepoLocal {
        constructor() { this.modo = 'local'; this.rotulo = 'Local · salvando no seu PC'; this.usaProxy = true; }
        async iniciar() {
            const r = await fetch('/api/info', { cache: 'no-store' });
            if (!r.ok) throw new Error('servidor local não respondeu');
            const j = await r.json();
            if (j.modo !== 'local') throw new Error('não é o servidor do Studio');
            this.config = j.config;
            return this;
        }
        async indice() { return (await fetch('/api/indice', { cache: 'no-store' })).json(); }
        async lerTexto(caminho) {
            const r = await fetch('/' + caminho, { cache: 'no-store' });
            if (!r.ok) throw new Error('não consegui abrir ' + caminho);
            return r.text();
        }
        async ler(caminho) {
            const r = await fetch('/api/arquivo?caminho=' + encodeURIComponent(caminho), { cache: 'no-store' });
            if (!r.ok) throw new Error('não consegui abrir ' + caminho);
            return r.json();
        }
        async salvar(mudancas) {
            const r = await fetch('/api/salvar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mudancas }) });
            const j = await r.json();
            if (!r.ok) throw new Error(j.erro || 'erro ao salvar');
            if (j.publicados == null) return 'Salvo no seu PC. Faça commit/push para ir pro ar.';
            return `Salvo no seu PC. ${j.publicados} itens publicados em dist/` + (j.erros ? ` (${j.erros} com erro)` : '') + '. Faça commit/push para ir pro ar.';
        }
    }

    class RepoGitHub {
        constructor({ repo, branch, token }) {
            this.modo = 'github'; this.repo = repo; this.branch = branch || 'main'; this.token = token;
            this.rotulo = 'GitHub · ' + repo;
        }
        async api(rota, opts = {}) {
            const r = await fetch('https://api.github.com/repos/' + this.repo + rota, Object.assign({}, opts, {
                headers: Object.assign({
                    Authorization: 'Bearer ' + this.token,
                    Accept: 'application/vnd.github+json',
                    'X-GitHub-Api-Version': '2022-11-28'
                }, opts.headers || {})
            }));
            if (!r.ok) {
                let msg = r.status + '';
                try { msg = (await r.json()).message || msg; } catch (e) { /* sem corpo */ }
                const erro = new Error(r.status === 401 ? 'Token inválido ou expirado' : r.status === 404 ? 'Não achei o repositório/arquivo (confira o nome e se o token tem acesso)' : 'GitHub: ' + msg);
                erro.status = r.status;
                throw erro;
            }
            return r;
        }
        async lerTexto(caminho) {
            const r = await this.api('/contents/' + caminho.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(this.branch),
                { headers: { Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
            return r.text();
        }
        async iniciar() {
            this.config = JSON.parse(await this.lerTexto('studio.config.json'));
            return this;
        }
        async indice() {
            const arvore = await (await this.api('/git/trees/' + encodeURIComponent(this.branch) + '?recursive=1', { cache: 'no-store' })).json();
            const caminhos = (arvore.tree || []).filter(t => t.type === 'blob' && /^conteudo\/.+\.json$/.test(t.path) && !/\/_/.test(t.path)).map(t => t.path);
            let publicado = [];
            try { publicado = JSON.parse(await this.lerTexto('dist/indice-painel.json')); } catch (e) { /* 1º uso: ainda não tem build */ }
            const porCaminho = new Map(publicado.map(p => [p.caminho, p]));
            // O índice do build pode estar uns minutos atrasado: o que ele ainda não conhece aparece pelo nome do arquivo
            return caminhos.map(c => porCaminho.get(c) || { caminho: c, nome: c.split('/').pop().replace(/\.json$/, '').replace(/-/g, ' '), pendente: true });
        }
        async ler(caminho) { return JSON.parse(await this.lerTexto(caminho)); }
        async salvar(mudancas, mensagem) {
            for (let tentativa = 0; tentativa < 2; tentativa++) {
                try {
                    const ref = await (await this.api('/git/ref/heads/' + encodeURIComponent(this.branch), { cache: 'no-store' })).json();
                    const base = ref.object.sha;
                    const commitBase = await (await this.api('/git/commits/' + base)).json();
                    const tree = [];
                    for (const m of mudancas) {
                        if (m.base64) {      // imagem (🎨 ScreenScraper manual): vira blob primeiro
                            const b = await (await this.api('/git/blobs', { method: 'POST', body: JSON.stringify({ content: m.base64, encoding: 'base64' }) })).json();
                            tree.push({ path: m.caminho, mode: '100644', type: 'blob', sha: b.sha });
                        } else tree.push(m.conteudo == null
                            ? { path: m.caminho, mode: '100644', type: 'blob', sha: null }
                            : { path: m.caminho, mode: '100644', type: 'blob', content: m.conteudo });
                    }
                    const novaArvore = await (await this.api('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: commitBase.tree.sha, tree }) })).json();
                    const commit = await (await this.api('/git/commits', { method: 'POST', body: JSON.stringify({ message: mensagem, tree: novaArvore.sha, parents: [base] }) })).json();
                    await this.api('/git/refs/heads/' + encodeURIComponent(this.branch), { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
                    return 'Commit feito no GitHub. O robô publica os DBs em 1–2 minutos.';
                } catch (e) {
                    // 422 = alguém (o robô do build?) commitou no meio do caminho: tenta de novo em cima do mais novo
                    if (e.status !== 422 || tentativa) throw e;
                }
            }
        }
    }

    class RepoDemo {
        constructor() { this.modo = 'demo'; this.rotulo = 'Demonstração · nada vai pro ar'; }
        async iniciar() {
            const r = await fetch('../studio.config.json', { cache: 'no-store' });
            if (!r.ok) throw new Error('não achei o studio.config.json');
            this.config = await r.json();
            this.arquivos = guardar.ler('czs-demo') || {
                'conteudo/cartoons/exemplo-caverna-do-dragao.json': C.serializar({
                    nome: 'Exemplo: Caverna do Dragão', ano: 1983, generos: ['Aventura', 'Fantasia'],
                    descricao: 'Item de demonstração. Os links abaixo são fictícios.',
                    temporadas: [{ numero: 1, episodios: [
                        { numero: 1, titulo: 'A Noite Sem Amanhã', links: ['https://exemplo.com/caverna/s01e01.mp4'] },
                        { numero: 2, links: ['https://exemplo.com/caverna/s01e02.mp4'] }] }]
                }),
                'conteudo/canais/br/exemplo-canal.json': C.serializar({ nome: 'Exemplo: Canal Aberto', links: ['https://exemplo.com/canal.m3u8'], pais: 'BR', idioma: 'Português', categoria: 'TV Aberta' })
            };
            return this;
        }
        async indice() { return Object.entries(this.arquivos).map(([c, t]) => C.resumoItem(c, JSON.parse(t))); }
        async ler(c) { if (!this.arquivos[c]) throw new Error('não existe'); return JSON.parse(this.arquivos[c]); }
        async lerTexto(c) { if (c === 'studio.config.json') return this.arquivos[c] || JSON.stringify(this.config, null, 2); return this.arquivos[c]; }
        async salvar(mudancas) {
            for (const m of mudancas) { if (m.conteudo == null) delete this.arquivos[m.caminho]; else this.arquivos[m.caminho] = m.conteudo; }
            guardar.gravar('czs-demo', this.arquivos);
            return 'Salvo (demonstração — fica só neste navegador).';
        }
    }

    /** Wikipedia/Internet Archive: no modo local passa pelo servidor (evita bloqueio de CORS). */
    function fetchExterno(url, init) {
        // TMDB e OMDb aceitam o navegador direto; archive.org/Wikipedia passam pelo servidor local quando ele existe
        if (estado.repo && estado.repo.usaProxy && /^https:\/\/([^/]*\.)?(archive\.org|wikipedia\.org|screenscraper\.fr|steamgriddb\.com)\//.test(url)) {
            const aut = init && init.headers && (init.headers.Authorization || init.headers.authorization);
            return fetch('/api/proxy?url=' + encodeURIComponent(url), aut ? { headers: { 'X-Proxy-Authorization': aut } } : undefined);
        }
        return fetch(url, init);
    }

    // ==================================================================
    // Chaves do TMDB e do OMDb (ficam só neste navegador)
    // ==================================================================
    function chaves() { return guardar.ler('czs-chaves') || {}; }

    function mostrarChaves() {
        const ch = chaves();
        const fundo = document.createElement('div');
        fundo.className = 'fundo-modal';
        fundo.innerHTML = `
          <div class="gaveta" role="dialog" aria-modal="true" aria-labelledby="ch-t" style="max-width:640px">
            <h2 id="ch-t">Chaves de busca</h2>
            <p class="dica">Ficam guardadas só neste navegador. Sem elas o Studio usa a Wikipedia.</p>
            <div class="painel" style="margin-top:14px">
              <label class="rot" for="ch-tmdb">TMDB — sinopse em português, capas e episódios</label>
              <input class="campo" id="ch-tmdb" type="password" autocomplete="off" placeholder="Token de leitura da API (eyJ…) ou Chave da API" value="${esc(ch.tmdb || '')}">
              <div class="dica">Grátis: crie uma conta em <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">themoviedb.org → Configurações → API</a> e copie o "Token de leitura da API".</div>
              <label class="rot" for="ch-omdb" style="margin-top:14px">OMDb — nota do IMDb</label>
              <input class="campo" id="ch-omdb" type="password" autocomplete="off" placeholder="Chave do OMDb" value="${esc(ch.omdb || '')}">
              <div class="dica">Grátis: peça em <a href="https://www.omdbapi.com/apikey.aspx" target="_blank" rel="noopener">omdbapi.com/apikey.aspx</a> (plano FREE) e confirme pelo e-mail.</div>
              <label class="rot" for="ch-steamgrid" style="margin-top:14px">SteamGridDB — logo, capa e banner dos jogos</label>
              <input class="campo" id="ch-steamgrid" type="password" autocomplete="off" placeholder="Chave da API do SteamGridDB" value="${esc(ch.steamgrid || '')}">
              <div class="dica">Grátis: em <a href="https://www.steamgriddb.com/profile/preferences/api" target="_blank" rel="noopener">steamgriddb.com → Preferences → API</a>. Usada para baixar o logo dos jogos automaticamente.</div>
              <label class="rot" style="margin-top:14px">ScreenScraper — capa, logo, banner, vídeo e dados dos jogos (o robô do GitHub baixa os arquivos; aqui é só o teste)</label>
              <div class="dica" style="margin-bottom:8px">Login = seu usuário/senha do site. Dev ID / Dev password: peça no <a href="https://www.screenscraper.fr/forum.php" target="_blank" rel="noopener">fórum do ScreenScraper</a> (apps gratuitos). <a href="https://www.screenscraper.fr/webapi2.php" target="_blank" rel="noopener">doc da API</a>.</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                <input class="campo" id="ch-ss-dev" type="text" autocomplete="off" placeholder="Dev ID" value="${esc((ch.screenscraper && ch.screenscraper.dev) || '')}">
                <input class="campo" id="ch-ss-devpass" type="password" autocomplete="off" placeholder="Dev password" value="${esc((ch.screenscraper && ch.screenscraper.devSenha) || '')}">
                <input class="campo" id="ch-ss-user" type="text" autocomplete="off" placeholder="Usuário (ssid)" value="${esc((ch.screenscraper && ch.screenscraper.user) || '')}">
                <input class="campo" id="ch-ss-pass" type="password" autocomplete="off" placeholder="Senha (sspassword)" value="${esc((ch.screenscraper && ch.screenscraper.senha) || '')}">
              </div>
            </div>
            <div class="caixa-erros" id="ch-msg"></div>
            <div class="linha-acoes">
              <button class="btn principal" id="ch-salvar">Salvar e testar</button>
              <button class="btn fantasma" id="ch-fechar">Fechar</button>
            </div>
          </div>`;
        document.body.appendChild(fundo);
        const fechar = () => fundo.remove();
        $('#ch-fechar', fundo).onclick = fechar;
        fundo.addEventListener('mousedown', ev => { if (ev.target === fundo) fechar(); });
        $('#ch-salvar', fundo).onclick = async () => {
            const b = $('#ch-salvar', fundo);
            const ss = { dev: $('#ch-ss-dev', fundo).value.trim(), devSenha: $('#ch-ss-devpass', fundo).value.trim(), user: $('#ch-ss-user', fundo).value.trim(), senha: $('#ch-ss-pass', fundo).value.trim() };
            const novo = { tmdb: $('#ch-tmdb', fundo).value.trim(), omdb: $('#ch-omdb', fundo).value.trim(), steamgrid: $('#ch-steamgrid', fundo).value.trim(), screenscraper: ss };
            guardar.gravar('czs-chaves', novo);
            b.disabled = true; b.textContent = 'Testando…';
            const res = [];
            try {
                if (novo.tmdb) {
                    const r = await C.completarItem({ nome: 'Popeye', links: ['https://exemplo.com/x.mp4'] }, { tmdb: novo.tmdb, fetchFn: fetchExterno });
                    res.push(r.achados.length ? '✅ TMDB funcionando (' + r.achados[0] + ')' : '❌ TMDB: ' + (r.avisos[0] || 'não respondeu'));
                }
                if (novo.omdb) {
                    const n = await C.buscarNotaIMDb('tt0111161', novo.omdb, fetchExterno).then(x => x, e => ({ erro: e.message }));
                    res.push(n && n.notaImdb ? '✅ OMDb funcionando (nota de teste: ' + n.notaImdb + ')' : '❌ OMDb: ' + ((n && n.erro) || 'sem resposta — confirmou a chave pelo e-mail?'));
                }
                if (novo.steamgrid) {
                    const url = await C.buscarLogoSteamGrid('Sonic the Hedgehog', novo.steamgrid, fetchExterno).then(x => x, e => ({ erro: e.message }));
                    if (url && typeof url === 'string') res.push('✅ SteamGridDB funcionando (logo de teste encontrado)');
                    else if (url && url.erro && /failed to fetch|networkerror|load failed/i.test(url.erro) && !(estado.repo && estado.repo.usaProxy))
                        res.push('ℹ SteamGridDB: o site não aceita pedidos direto do navegador (Studio online). A chave fica salva aqui, mas quem busca os logos é o robô do GitHub: cadastre ela no segredo STEAMGRID_KEY do repositório.');
                    else if (url && url.erro) res.push('❌ SteamGridDB: ' + url.erro);
                    else res.push('❌ SteamGridDB: respondeu, mas sem logo no teste');
                }
                if (ss.dev && ss.user && ss.dev.toLowerCase() === ss.user.toLowerCase()) {
                    res.push('❌ ScreenScraper: o Dev ID está igual ao seu usuário. Dev ID / Dev password são a credencial de DESENVOLVEDOR (pedida no fórum do ScreenScraper), não o seu login. Seu login vai só nos dois campos de baixo.');
                } else if (!ss.dev && (ss.user || ss.senha)) {
                    res.push('❌ ScreenScraper: falta o Dev ID e a Dev password (peça no fórum do ScreenScraper). Só o login do site não basta.');
                } else if (ss.dev) {
                    const r = await C.buscarScreenScraper('Sonic The Hedgehog', ss, fetchExterno).then(x => x, e => ({ erro: e.message }));
                    if (r && r.erro) res.push('❌ ScreenScraper: ' + r.erro);
                    else if (r && (r.logo || r.video)) res.push('✅ ScreenScraper funcionando (' + [r.logo ? 'logo' : '', r.video ? 'vídeo' : ''].filter(Boolean).join(' + ') + ')');
                    else res.push('❌ ScreenScraper: respondeu, mas sem mídia no teste');
                }
            } catch (e) { res.push('❌ ' + e.message); }
            b.disabled = false; b.textContent = 'Salvar e testar';
            const box = $('#ch-msg', fundo);
            box.style.borderColor = res.every(x => !x.startsWith('❌')) ? 'rgba(46,230,166,.45)' : '';
            box.style.background = res.every(x => !x.startsWith('❌')) ? 'rgba(46,230,166,.08)' : '';
            box.style.color = res.every(x => !x.startsWith('❌')) ? 'var(--texto)' : '';
            box.innerHTML = res.length ? res.map(esc).join('<br>') : 'Chaves apagadas deste navegador.';
            if (estado.aba === 'rapido') desenharArea();
        };
    }

    // ==================================================================
    // Estado
    // ==================================================================
    const estado = { repo: null, config: null, indice: [], col: null, aba: 'itens', busca: '', tela: 'colecoes',
        filtro: 'todos', pais: '', estante: '', idiomaLivro: '', idiomaCZ: '', audioV: '', marca: '', selecionando: false, sel: new Set(), ultimoSel: -1 };

    const colecaoAtual = () => estado.config.colecoes.find(c => c.id === estado.col) || estado.config.colecoes[0];
    const itensDaColecao = id => estado.indice.filter(i => i.caminho.startsWith('conteudo/' + id + '/'));

    const telaDoHash = () => location.hash === '#vitrine' ? 'vitrine' : location.hash === '#prateleira' ? 'prateleira' : location.hash === '#linkedit' || location.hash === '#sidechain' ? 'linkedit' : location.hash === '#multicopy' ? 'multicopy' : location.hash === '#czcloud' ? 'czcloud' : location.hash === '#chatmestre' ? 'chatmestre' : location.hash === '#atendimento' ? 'atendimento' : 'colecoes';

    async function conectar(repo) {
        estado.repo = await repo.iniciar();
        estado.config = repo.config;
        estado.col = guardar.ler('czs-col') || estado.config.colecoes[0].id;
        if (!estado.config.colecoes.some(c => c.id === estado.col)) estado.col = estado.config.colecoes[0].id;
        $('#status').textContent = repo.rotulo;
        $('#status').className = 'chip ok';
        $('#btn-sair').hidden = repo.modo === 'local';
        $('#btn-publicacao').hidden = false;
        $('#btn-chaves').hidden = false;
        $('#btn-vitrine').hidden = false;
        $('#btn-prateleira').hidden = false;
        $('#btn-linkedit').hidden = false;
        $('#btn-sidechain').hidden = false;
        $('#btn-multicopy').hidden = false;
        $('#btn-czcloud').hidden = false;
        $('#btn-chatmestre').hidden = false;
        $('#btn-atendimento').hidden = false;
        $('#btn-colecoes').hidden = false;
        estado.tela = telaDoHash();
        await recarregarIndice();
        desenharApp();
    }

    async function recarregarIndice() {
        try { estado.indice = await estado.repo.indice(); }
        catch (e) { aviso('Não consegui listar o conteúdo: ' + e.message, 'ruim'); estado.indice = []; }
    }

    // ==================================================================
    // Tela de conexão
    // ==================================================================
    function telaConectar(erro) {
        const salvo = guardar.ler('czs-github') || {};
        const m = /^([^.]+)\.github\.io$/.exec(location.hostname);
        const repoPadrao = salvo.repo || (m ? m[1] + '/' + (location.pathname.split('/')[1] || 'cartoonzine-studio') : 'cartoonzine/cartoonzine-studio');
        $('#raiz').innerHTML = `
        <section class="conectar">
          <h1>Cartoonzine Studio</h1>
          <p class="lead">Adicione cartoons, animes, filmes, séries, canais, rádios e jogos. O Studio organiza tudo e gera os DBs que o cartoonzine-cloud lê.</p>
          ${erro ? `<div class="caixa-erros">${esc(erro)}</div><br>` : ''}
          <div class="opcoes">
            <div class="painel opcao">
              <h3>🐙 Conectar ao GitHub</h3>
              <p>Cada "Salvar" vira um commit no repositório e o robô publica os DBs sozinho. Precisa de um <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">token de acesso</a> com permissão <b>Contents: Read and write</b> só neste repositório.</p>
              <form class="form" id="f-github">
                <div><label class="rot" for="g-repo">Repositório</label><input class="campo" id="g-repo" value="${esc(repoPadrao)}" required></div>
                <div><label class="rot" for="g-branch">Branch</label><input class="campo" id="g-branch" value="${esc(salvo.branch || 'main')}" required></div>
                <div class="cheio"><label class="rot" for="g-token">Token</label><input class="campo" id="g-token" type="password" autocomplete="off" placeholder="github_pat_…" required>
                  <div class="dica">O token fica guardado só neste navegador. Use "Sair" para apagá-lo.</div></div>
                <div class="cheio"><button class="btn principal" type="submit">Conectar</button></div>
              </form>
            </div>
            <div class="painel opcao">
              <h3>💻 Usar no meu PC</h3>
              <p>Na pasta do repositório, rode <code>node tools/painel.mjs</code> e abra <code>http://localhost:4321</code>. Salva direto nos arquivos, sem token.</p>
            </div>
            <div class="painel opcao">
              <h3>🧪 Só experimentar</h3>
              <p>Modo demonstração: tudo fica neste navegador e nada vai para o ar.</p>
              <button class="btn" id="btn-demo">Abrir demonstração</button>
            </div>
          </div>
        </section>`;
        $('#f-github').addEventListener('submit', async ev => {
            ev.preventDefault();
            const dados = { repo: $('#g-repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''), branch: $('#g-branch').value.trim(), token: $('#g-token').value.trim() };
            try {
                await conectar(new RepoGitHub(dados));
                guardar.gravar('czs-github', dados);
            } catch (e) { telaConectar(e.message); }
        });
        $('#btn-demo').addEventListener('click', async () => {
            try { await conectar(new RepoDemo()); } catch (e) { telaConectar('Demonstração: ' + e.message + ' (abra o painel por um servidor, não pelo arquivo direto)'); }
        });
    }

    // ==================================================================
    // App
    // ==================================================================
    function desenharApp() {
        const cfg = estado.config;
        $('#raiz').innerHTML = `
        <div class="app${estado.tela === 'linkedit' ? ' tela-cheia' : ''}">
          <nav class="lateral" aria-label="Coleções">
            <h2>Coleções</h2>
            ${cfg.colecoes.map(c => `
              <button class="colecao ${c.id === estado.col && estado.tela === 'colecoes' ? 'ativa' : ''}" data-col="${esc(c.id)}">
                <span class="ic" aria-hidden="true">${esc(c.icone || '•')}</span>
                <span class="nm">${esc(c.nome)}</span>
                <span class="ct">${itensDaColecao(c.id).length}</span>
              </button>`).join('')}
          </nav>
          <section class="principal-area" id="area"></section>
        </div>`;
        $$('.colecao').forEach(b => b.addEventListener('click', () => {
            if (estado.tela === 'vitrine' && !sairDaVitrineOk()) return;
            estado.col = b.dataset.col; estado.busca = ''; estado.filtro = 'todos'; estado.pais = ''; estado.estante = ''; estado.idiomaLivro = ''; estado.audioV = guardar.ler('czs-audio-' + b.dataset.col) || ''; estado.idiomaCZ = guardar.ler('czs-idioma-' + b.dataset.col) || ''; estado.marca = ''; estado.mostrar = PASSO_LISTA; estado.selecionando = false; estado.sel.clear(); guardar.gravar('czs-col', estado.col);
            if (estado.tela !== 'colecoes') { estado.tela = 'colecoes'; history.replaceState(null, '', location.pathname + location.search); }
            desenharApp();
        }));
        $('#btn-vitrine').classList.toggle('ativo', estado.tela === 'vitrine');
        $('#btn-prateleira').classList.toggle('ativo', estado.tela === 'prateleira');
        $('#btn-linkedit').classList.toggle('ativo', estado.tela === 'linkedit' && location.hash !== '#sidechain');
        $('#btn-sidechain').classList.toggle('ativo', estado.tela === 'linkedit' && location.hash === '#sidechain');
        $('#btn-multicopy').classList.toggle('ativo', estado.tela === 'multicopy');
        $('#btn-czcloud').classList.toggle('ativo', estado.tela === 'czcloud');
        $('#btn-chatmestre').classList.toggle('ativo', estado.tela === 'chatmestre');
        $('#btn-atendimento').classList.toggle('ativo', estado.tela === 'atendimento');
        if (estado.tela !== 'atendimento' && window.CZAtendimento) window.CZAtendimento.parar();
        if (estado.tela !== 'czcloud' && window.CZCloud) window.CZCloud.parar();
        $('#btn-colecoes').classList.toggle('ativo', estado.tela === 'colecoes');
        if (estado.tela !== 'linkedit' && window.CZLinkEdit) window.CZLinkEdit.parar();     // saiu do Link Edit: o visualizador para
        try {
        if (estado.tela === 'vitrine') desenharVitrine();
        else if (estado.tela === 'atendimento') window.CZAtendimento.desenhar($('#area'), { esc, aviso });
        else if (estado.tela === 'chatmestre') window.CZChatMestre.desenhar($('#area'), { esc, aviso, guardar, C, config: () => estado.config, indice: () => estado.indice, ler: (c) => estado.repo.ler(c) });
        else if (estado.tela === 'czcloud') window.CZCloud.desenhar($('#area'), { RepoGitHub, esc, aviso, guardar, lerStudio: (c) => estado.repo ? estado.repo.ler(c) : Promise.reject(new Error('sem repositório')), config: () => estado.config, token: () => (estado.repo && estado.repo.token) || (guardar.ler('czs-github') || {}).token || '' });
        else if (estado.tela === 'multicopy') window.CZMultiCopy.desenhar($('#area'), { C, esc, aviso, config: () => estado.config, indice: () => estado.indice, ler: (c) => estado.repo.ler(c), gravar: (m, msg) => gravar(m, msg), local: () => !!(estado.repo && estado.repo.usaProxy) });
        else if (estado.tela === 'linkedit') window.CZLinkEdit.desenhar($('#area'), { aviso, esc, navbarSim, NAVBAR_SIM, local: () => !!(estado.repo && estado.repo.usaProxy), C, config: () => estado.config, indice: () => estado.indice, ler: (c) => estado.repo.ler(c), gravar: (m, msg) => gravar(m, msg), temTmdb: () => !!chaves().tmdb, completar: (it) => C.completarItem(it, { tmdb: chaves().tmdb, omdb: chaves().omdb, wiki: true, fetchFn: fetchExterno, tipoColecao: 'video' }) });
        else if (estado.tela === 'prateleira') window.CZPrateleira.desenhar($('#area'), {
            RepoGitHub, aviso, esc, guardar,
            indice: () => estado.indice,
            consolesWeb: () => estado.config.consolesWeb || [],
            cadastrarWeb: async (bruto, botao) => {      // grava a ficha na coleção Jogos Web (local, demo ou GitHub)
                const col = estado.config.colecoes.find(c => c.id === 'jogos-web');
                if (!col) throw new Error('coleção Jogos Web não existe');
                const item = C.normalizarItem(bruto, col);
                const base = C.caminhoItem(col, item);
                const pasta = base.slice(0, base.lastIndexOf('/') + 1);
                const nomes = new Set(estado.indice.map(i => i.caminho).filter(c => c.startsWith(pasta) && !c.slice(pasta.length).includes('/'))
                    .map(c => c.slice(pasta.length).replace(/\.json$/, '')));
                const destino = C.caminhoItem(col, item, C.slugLivre(C.slugify(item.nome), nomes));
                await gravar([{ caminho: destino, conteudo: C.serializar(item) }], `Studio: adiciona "${item.nome}" em Jogos Web (Prateleira)`, botao);
            }
        });
        else desenharArea();
        } catch (e) {     // uma aba quebrou: mostra o erro em vez de tela vazia
            console.error(e);
            const a = $('#area'); if (a) a.innerHTML = `<div class="painel" style="margin:20px;padding:18px"><h2>⚠️ Esta aba não abriu</h2><p class="dica">Tire um print desta mensagem e mande para o Claude:</p><pre style="white-space:pre-wrap">${esc(String(e && e.stack || e))}</pre></div>`;
        }
    }

    // aba "Cópias": coleções cujos itens têm links (filmes, canais, rádios)
    const temCopias = (col) => ['video', 'canal', 'canal24h', 'radio'].includes(col.tipo);
    const nCopias = (col) => itensDaColecao(col.id).filter(i => i.links > 1).length;
    function desenharArea() {
        const col = colecaoAtual();
        const tipo = C.TIPOS[col.tipo];
        const n = itensDaColecao(col.id).length;
        $('#area').innerHTML = `
          <div class="cab">
            <div>
              <h1>${esc(col.icone || '')} ${esc(col.nome)}</h1>
              <div class="sub">${n} ${n === 1 ? 'item' : 'itens'} · ${esc(col.consoles === 'consolesWeb' ? 'Jogo web' : (tipo ? tipo.rotulo : col.tipo))} · vai para ${esc(col.app || 'cartoonzine')}</div>
            </div>
            <div class="espaco"></div>
            <div class="abas" role="tablist">
              <button class="aba ${estado.aba === 'itens' ? 'ativa' : ''}" data-aba="itens" role="tab">Itens</button>
              <button class="aba ${estado.aba === 'rapido' ? 'ativa' : ''}" data-aba="rapido" role="tab">⚡ Adicionar rápido</button>
              ${temCopias(col) ? `<button class="aba ${estado.aba === 'copias' ? 'ativa' : ''}" data-aba="copias" role="tab" title="Títulos com mais de um link: escolha a principal e as reservas">🎞️ Cópias${nCopias(col) ? ` <span class="ct">${nCopias(col)}</span>` : ''}</button>` : ''}
            </div>
            ${col.consoles === 'consolesWeb' ? '<button class="btn" id="btn-novo-sistema" title="Cria um DB novo de sistema (vira um card no app)">+ Novo sistema</button>' : ''}
            <button class="btn principal" id="btn-novo">+ Novo</button>
          </div>
          <div id="conteudo-aba"></div>`;
        // 📌 a navbar (topo) é fixa: mede a altura de verdade para o cabeçalho encostar nela sem fresta
        const topo = document.querySelector('.topo');
        if (topo && window.ResizeObserver && !topo._medido) { topo._medido = true; new ResizeObserver(() => document.documentElement.style.setProperty('--topo-h', topo.offsetHeight + 'px')).observe(topo); }
        // 📌 cabeçalho e barra de ferramentas fixos: rolando os cards, os botões continuam à mão
        const cabFixo = $('#area .cab');
        if (cabFixo && window.ResizeObserver) { const ro = new ResizeObserver(() => $('#area').style.setProperty('--cab-h', cabFixo.offsetHeight + 'px')); ro.observe(cabFixo); }
        $$('.aba').forEach(b => b.addEventListener('click', () => { estado.aba = b.dataset.aba; desenharArea(); }));
        $('#btn-novo').addEventListener('click', () => abrirEditor(null));
        const bSis = $('#btn-novo-sistema'); if (bSis) bSis.addEventListener('click', () => abrirNovoSistema());
        if (estado.aba === 'copias' && !temCopias(col)) estado.aba = 'itens';
        if (estado.aba === 'rapido') desenharRapido();
        else if (estado.aba === 'copias' && window.CZCopias) window.CZCopias.desenhar($('#conteudo-aba'), { C, col, indice: () => estado.indice, ler: (c) => estado.repo.ler(c), gravar: (m, msg) => gravar(m, msg), esc, aviso, local: () => !!(estado.repo && estado.repo.usaProxy) });
        else desenharLista();
    }

    // 🏷️ Marca / universo (Turma da Mônica, DC Comics, Marvel…): filtro da lista + sugestões do campo
    const temMarca = (col) => !!(C.TIPOS[col.tipo] && C.TIPOS[col.tipo].campos.some(c => c.k === 'marca'));
    function marcasEmUso() {
        const s = new Set((estado.indice || []).map(i => i.marca).filter(Boolean));
        estado.config._marcasEmUso = [...s];
        return s;
    }
    function filtroMarcas(col) {
        if (!temMarca(col)) return '';
        const todos = itensDaColecao(col.id), conta = new Map();
        todos.forEach(i => { const k = i.marca || '—'; conta.set(k, (conta.get(k) || 0) + 1); });
        marcasEmUso();
        const ks = [...conta.keys()].filter(k => k !== '—').sort((a, b) => a.localeCompare(b, 'pt'));
        if (!ks.length && !estado.marca) return `<select class="campo filtro-marca" aria-label="Marca / universo" title="Marca / universo: preencha no item (ou em ☑ Selecionar vários) para filtrar aqui"><option value="">🏷️ Marca: nenhuma ainda</option></select>`;
        return `<select class="campo filtro-marca" aria-label="Marca / universo"><option value="">🏷️ Todas as marcas (${todos.length})</option>${ks.map(k => `<option value="${esc(k)}" ${estado.marca === k ? 'selected' : ''}>${esc(k)} (${conta.get(k)})</option>`).join('')}${conta.get('—') ? `<option value="—" ${estado.marca === '—' ? 'selected' : ''}>❔ Sem marca (${conta.get('—')})</option>` : ''}</select>`;
    }
    // filtros da lista: todos · rascunhos · publicados · (jogos) sem licença conferida
    const semLicenca = i => !i.licenca || i.licenca === 'nao-verificada';
    function filtrarItens(col) {
        const alvo = C.normText(estado.busca);
        const f = estado.filtro;
        return itensDaColecao(col.id)
            .filter(i => !alvo || C.normText(i.nome).includes(alvo) || C.normText(i.caminho).includes(alvo))
            .filter(i => !estado.pais || !temPaises(col) || (estado.pais === '—' ? !i.pais : i.pais === estado.pais))
            .filter(i => !estado.idiomaLivro || col.tipo !== 'livro' || (estado.idiomaLivro === '—' ? !i.idioma : i.idioma === estado.idiomaLivro))
            .filter(i => !estado.marca || (estado.marca === '—' ? !i.marca : i.marca === estado.marca))
            .filter(i => !estado.audioV || col.tipo !== 'video' || (estado.audioV === '—' ? !i.audio : i.audio === estado.audioV))
            .filter(i => !estado.idiomaCZ || !ehColecaoCZ(col) || idiomaCZDe(col, i) === estado.idiomaCZ)
            .filter(i => !estado.estante || col.tipo !== 'livro' || (estado.estante === '—' ? !i.categoria : C.traduzirCategoria(i.categoria || '') === estado.estante || i.categoria === estado.estante))
            .filter(i => f === 'todos' || (f === 'rascunhos' ? i.rascunho : f === 'publicados' ? !i.rascunho : f === 'semlicenca' ? semLicenca(i) : f === 'sopc' ? !!i.soPC : f.startsWith('console:') ? i.console === f.slice(8) : f.startsWith('pubconsole:') ? !i.rascunho && i.console === f.slice(11) : true))
            .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt', { numeric: true }));
    }

    // Rolagem infinita: quando o aviso "role para carregar mais" aparece na tela, desenha mais um lote
    // (a página continua leve porque nunca desenha a coleção inteira de uma vez; as capas já são lazy).
    const PASSO_LISTA = 300, PASSO_VITRINE = 60;
    const observadores = new Map();
    function rolarParaMais(alvo, carregar, chave = 'lista') {
        if (observadores.has(chave)) { observadores.get(chave).disconnect(); observadores.delete(chave); }
        if (!alvo || !('IntersectionObserver' in window)) return;
        const obs = new IntersectionObserver(ent => {
            if (!ent.some(e => e.isIntersecting)) return;
            obs.disconnect(); observadores.delete(chave);
            const y = window.scrollY;
            carregar();
            window.scrollTo(0, y);                              // continua de onde estava
        }, { rootMargin: '600px 0px' });
        obs.observe(alvo);
        observadores.set(chave, obs);
    }

    // Canais (TVzine) e Rádios: uma aba por país (os de "paisesPrioridade" primeiro, mesmo vazios) para cada
    // idioma ficar no seu lugar. No app continua um link só com todos (canais.json) + um por país.
    const temPaises = (col) => col && (col.tipo === 'canal' || col.tipo === 'radio');
    const IDIOMA_DO_PAIS = { BR: 'Português', PT: 'Português (Portugal)', AO: 'Português (Portugal)', MZ: 'Português (Portugal)', US: 'Inglês', GB: 'Inglês', CA: 'Inglês', AU: 'Inglês',
        AR: 'Espanhol', BO: 'Espanhol', CL: 'Espanhol', CO: 'Espanhol', EC: 'Espanhol', MX: 'Espanhol', PE: 'Espanhol', PY: 'Espanhol', UY: 'Espanhol', VE: 'Espanhol', ES: 'Espanhol',
        FR: 'Francês', IT: 'Italiano', DE: 'Alemão', JP: 'Japonês', KR: 'Coreano' };
    function barraPaises(col) {
        if (!temPaises(col)) return '';
        const todos = itensDaColecao(col.id);
        const conta = new Map();
        todos.forEach(i => { const k = i.pais || '—'; conta.set(k, (conta.get(k) || 0) + 1); });
        const prio = (estado.config.paisesPrioridade || []).filter(p => C.PAISES[p]);
        const outros = [...conta.keys()].filter(k => k !== '—' && !prio.includes(k)).sort((a, b) => conta.get(b) - conta.get(a) || a.localeCompare(b));
        if (estado.pais && estado.pais !== '—' && !prio.includes(estado.pais) && !outros.includes(estado.pais)) outros.unshift(estado.pais);
        const chip = (k, rot, tit) => `<button class="chip-pais${estado.pais === k ? ' on' : ''}${k && !conta.get(k) ? ' vazio' : ''}" data-pais="${esc(k)}" title="${esc(tit || rot)}">${rot} <small>${k ? conta.get(k) || 0 : todos.length}</small></button>`;
        const resto = Object.keys(C.PAISES).filter(p => !prio.includes(p) && !outros.includes(p)).sort((a, b) => C.PAISES[a].localeCompare(C.PAISES[b], 'pt'));
        return `<div class="barra-paises" role="tablist" aria-label="Países">
            ${chip('', '🌐 Todos', 'Todos os países')}
            ${prio.map(p => chip(p, C.bandeira(p) + ' ' + esc(C.PAISES[p]))).join('')}
            ${outros.length ? '<span class="sep-paises" aria-hidden="true"></span>' + outros.map(p => chip(p, C.bandeira(p) + ' ' + esc(C.PAISES[p] || p))).join('') : ''}
            ${conta.get('—') ? chip('—', '❔ Sem país', 'Canais sem país: não aparecem no seletor de países do app') : ''}
            <select class="campo mini" id="pais-outro" aria-label="Ir para outro país"><option value="">+ outro país…</option>${resto.map(p => `<option value="${p}">${C.bandeira(p)} ${esc(C.PAISES[p])}</option>`).join('')}</select>
          </div>`;
    }

    // 📚 Bookzine: as ESTANTES (os mesmos tipos de leitura do app), separadas pelos 4 grupos do hub
    const ICONE_GRUPO_LIVRO = { 'Leitura': '📖', 'Quadrinhos e Revistas': '💬', 'Cultura e Hobbies': '🎮', 'Conhecimento': '🎓' };
    function barraEstantes(col) {
        if (!col || col.tipo !== 'livro') return '';
        // cada idioma tem as suas estantes: as contagens são só do idioma escolhido lá em cima
        const il = estado.idiomaLivro;
        const todos = itensDaColecao(col.id).filter(i => !il || (il === '—' ? !i.idioma : i.idioma === il)), conta = new Map();
        todos.forEach(i => { const k = i.categoria ? (C.traduzirCategoria(i.categoria) || i.categoria) : '—'; conta.set(k, (conta.get(k) || 0) + 1); });
        const grupos = estado.config.gruposLivros || { Estantes: estado.config.categoriasLivros || [] };
        const conhecidas = new Set(Object.values(grupos).flat());
        const soltas = [...conta.keys()].filter(k => k !== '—' && !conhecidas.has(k));
        const chip = (k, rot) => `<button class="chip-pais chip-estante${estado.estante === k ? ' on' : ''}${k && !conta.get(k) ? ' vazio' : ''}" data-estante="${esc(k)}">${esc(rot)} <small>${k ? conta.get(k) || 0 : todos.length}</small></button>`;
        const nomeIl = il ? ((IDIOMAS_SISTEMA.find(x => x[0] === il) || [, il === '—' ? '❔ Sem idioma' : il])[1]) : '';
        return `<div class="barra-estantes" role="tablist" aria-label="Estantes">
            ${il ? `<div class="estantes-idioma">Estantes em <b>${esc(nomeIl)}</b></div>` : ''}
            <div class="estantes-topo">${chip('', '📚 Todas')}${conta.get('—') ? chip('—', '❔ Sem estante') : ''}${soltas.map(k => chip(k, k)).join('')}</div>
            ${Object.entries(grupos).map(([g, ests]) => {
                const n = ests.reduce((t, e) => t + (conta.get(e) || 0), 0);
                return `<div class="estantes-grupo${n ? '' : ' vazio'}"><b>${ICONE_GRUPO_LIVRO[g] || '📚'} ${esc(g)} <small>${n}</small></b><div>${ests.map(e => chip(e, e)).join('')}</div></div>`;
            }).join('')}
          </div>`;
    }

    // 🌐 Bookzine: os idiomas do sistema (os 8 do app, com bandeira) + os outros que aparecerem nos livros
    const IDIOMAS_SISTEMA = [['Português', '🇧🇷 Português (Brasil)'], ['Português (Portugal)', '🇵🇹 Português (Portugal)'], ['Espanhol', '🌎 Español'], ['Inglês', '🌐 English'],
        ['Francês', '🇫🇷 Français'], ['Italiano', '🇮🇹 Italiano'], ['Alemão', '🇩🇪 Deutsch']];
    function barraIdiomasLivro(col) {
        if (!col || col.tipo !== 'livro') return '';
        const todos = itensDaColecao(col.id), conta = new Map();
        todos.forEach(i => { const k = i.idioma || '—'; conta.set(k, (conta.get(k) || 0) + 1); });
        const sistema = new Set(IDIOMAS_SISTEMA.map(x => x[0]));
        const outros = [...conta.keys()].filter(k => k !== '—' && !sistema.has(k)).sort((a, b) => conta.get(b) - conta.get(a));
        const chip = (k, rot) => `<button class="chip-pais${estado.idiomaLivro === k ? ' on' : ''}${k && !conta.get(k) ? ' vazio' : ''}" data-idioma-livro="${esc(k)}">${esc(rot)} <small>${k ? conta.get(k) || 0 : todos.length}</small></button>`;
        return `<div class="barra-paises" role="tablist" aria-label="Idiomas">
            ${chip('', '🌐 Todos os idiomas')}
            ${IDIOMAS_SISTEMA.map(([k, r]) => chip(k, r)).join('')}
            ${outros.length ? '<span class="sep-paises" aria-hidden="true"></span>' + outros.map(k => chip(k, k)).join('') : ''}
            ${conta.get('—') ? chip('—', '❔ Sem idioma') : ''}
          </div>`;
    }

    // ➕ CZ+ (YouToon, Desenhos 24H, YouCine, Cine IA): cada idioma tem a SUA lista no app, então a coleção
    //    trabalha um idioma por vez — a barra filtra, e "+ Novo" / "⚡ Adicionar rápido" já vêm no idioma escolhido.
    const ehColecaoCZ = col => !!col && col.tipo === 'canal24h';
    const BANDEIRA_IDIOMA = { 'Português': '🇧🇷', 'Português (Portugal)': '🇵🇹', 'Espanhol': '🌎', 'Inglês': '🌐', 'Francês': '🇫🇷', 'Italiano': '🇮🇹', 'Alemão': '🇩🇪', 'Japonês': '🇯🇵' };
    const idiomaCZDe = (col, i) => i.idioma || (col.padroes && col.padroes.idioma) || 'Português';
    function idiomasCZ(col) {
        const daLista = col.listasPorIdioma ? (estado.config[col.listasPorIdioma] || []).map(l => l.nome) : [];
        return daLista.length ? daLista : ['Português', 'Espanhol', 'Inglês', 'Português (Portugal)'];
    }
    function barraIdiomasCZ(col) {
        if (!ehColecaoCZ(col)) return '';
        const todos = itensDaColecao(col.id), conta = new Map();
        todos.forEach(i => { const k = idiomaCZDe(col, i); conta.set(k, (conta.get(k) || 0) + 1); });
        const base = idiomasCZ(col), extras = [...conta.keys()].filter(k => !base.includes(k));
        if (estado.idiomaCZ && !base.includes(estado.idiomaCZ) && !conta.has(estado.idiomaCZ)) estado.idiomaCZ = '';
        const chip = (k, rot) => `<button class="chip-pais${estado.idiomaCZ === k ? ' on' : ''}${k && !conta.get(k) ? ' vazio' : ''}" data-idioma-cz="${esc(k)}">${esc(rot)} <small>${k ? conta.get(k) || 0 : todos.length}</small></button>`;
        const lista = col.listasPorIdioma && estado.idiomaCZ ? (estado.config[col.listasPorIdioma] || []).find(l => l.nome === estado.idiomaCZ) : null;
        return `<div class="barra-paises barra-idiomas-cz" role="tablist" aria-label="Idioma da lista">
            ${chip('', '🌐 Todos os idiomas')}
            ${base.concat(extras).map(k => chip(k, (BANDEIRA_IDIOMA[k] || '🗣️') + ' ' + k)).join('')}
            ${estado.idiomaCZ ? `<span class="idioma-cz-dica">Trabalhando em <b>${esc(estado.idiomaCZ)}</b>${lista ? ' · lista ' + esc(col.id + '/' + C.slugify(lista.codigo) + '.json') : ''} · o que você adicionar já entra neste idioma</span>` : ''}
          </div>`;
    }

    // 🗣️ catálogo (Cartoons, Animes, Filmes, Séries, Filmes Torrent…): o "idioma" do vídeo é o ÁUDIO dele.
    //    A barra filtra para a manutenção (ex.: achar o que ainda não tem áudio marcado) e + Novo / ⚡ Adicionar rápido
    //    já vêm com o áudio escolhido. O app continua com um card só por obra.
    const AUDIOS_V = [['Dublado', '🇧🇷 Dublado'], ['Legendado', '💬 Legendado'], ['Dual Áudio', '🔀 Dual Áudio'], ['Original', '🎬 Original']];
    function barraAudio(col) {
        if (!col || col.tipo !== 'video') return '';
        const todos = itensDaColecao(col.id), conta = new Map();
        todos.forEach(i => { const k = i.audio || '—'; conta.set(k, (conta.get(k) || 0) + 1); });
        const chip = (k, rot) => `<button class="chip-pais${estado.audioV === k ? ' on' : ''}${k && !conta.get(k) ? ' vazio' : ''}" data-audio-v="${esc(k)}">${esc(rot)} <small>${k ? conta.get(k) || 0 : todos.length}</small></button>`;
        return `<div class="barra-paises barra-idiomas-cz" role="tablist" aria-label="Áudio">
            ${chip('', '🗣️ Todos os áudios')}${AUDIOS_V.map(([k, r]) => chip(k, r)).join('')}${conta.get('—') ? chip('—', '❔ Sem áudio marcado') : ''}
            ${estado.audioV && estado.audioV !== '—' ? `<span class="idioma-cz-dica">Trabalhando em <b>${esc(estado.audioV)}</b> · o que você adicionar já entra com este áudio</span>` : ''}
          </div>`;
    }

    function desenharLista() {
        const col = colecaoAtual();
        const largo = col.tipo === 'canal' || col.tipo === 'radio' || col.tipo === 'canal24h';
        const consoles = new Map(C.todosConsoles(estado.config).map(c => [c.id, c.nome]));
        const itens = filtrarItens(col);
        const total = itensDaColecao(col.id).length;
        const MAX = estado.mostrar || PASSO_LISTA;               // rolagem infinita: cresce de 300 em 300 ao chegar no fim
        const sel = estado.sel;
        // tira da seleção o que não existe mais (ex.: excluído ou movido)
        const existe = new Set(itensDaColecao(col.id).map(i => i.caminho));
        [...sel].forEach(c => { if (!existe.has(c)) sel.delete(c); });
        const consolesUsados = col.tipo === 'jogo' ? [...new Set(itensDaColecao(col.id).map(i => i.console).filter(Boolean))] : [];
        const opcoesFiltro = [['todos', 'Todos'], ['rascunhos', 'Só rascunhos'], ['publicados', 'Só publicados']]
            .concat(col.tipo === 'jogo' ? [['semlicenca', 'Sem licença conferida'], ['sopc', 'Só PC']] : [])
            .concat(consolesUsados.map(c => ['console:' + c, 'Console: ' + (consoles.get(c) || c)]))
            .concat(consolesUsados.map(c => ['pubconsole:' + c, 'Só publicados: ' + (consoles.get(c) || c)]));   // ✅ publicados de um console
        $('#conteudo-aba').innerHTML = `
          ${barraPaises(col)}
          ${barraIdiomasLivro(col)}
          ${barraAudio(col)}
          ${barraIdiomasCZ(col)}
          ${barraEstantes(col)}
          <div class="barra-lista">
            <input class="busca" type="search" placeholder="Buscar em ${esc(col.nome)}…" value="${esc(estado.busca)}" aria-label="Buscar">
            ${total ? `<select class="campo filtro-lista" aria-label="Filtrar">${opcoesFiltro.map(([v, r]) => `<option value="${esc(v)}" ${estado.filtro === v ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
            ${filtroMarcas(col)}
            ${col.tipo === 'jogo' ? `<button class="btn" id="btn-cards-app" title="Em quais aparelhos (Smart TV, TV Box, PC, celular) cada card de console/sistema aparece no app — ou desligar o card de vez">🎛️ Cards no app</button>` : ''}
            ${col.tipo === 'jogo' && total ? `<button class="btn" id="btn-estilo" title="Escolha o estilo das artes do ScreenScraper para cada console (capa japonesa, logo HD…). O robô segue nas próximas rodadas.">🎨 Estilo das artes</button>` : ''}
            <button class="btn ${estado.selecionando ? 'ativo-sel' : ''}" id="btn-selecionar" title="Escolha vários itens para mudar todos de uma vez (licença, console, publicar…)">☑ ${estado.selecionando ? 'Selecionando' : 'Selecionar vários'}</button>` : ''}
          </div>
          ${!total ? `<div class="vazio"><b>Nada aqui ainda</b>Use <b style="display:inline">⚡ Adicionar rápido</b> para colar vários links de uma vez, ou <b style="display:inline">+ Novo</b> para preencher um formulário.</div>` : ''}
          ${total && !itens.length ? `<div class="vazio">Nada encontrado${estado.busca ? ` para "${esc(estado.busca)}"` : ' com este filtro'}.</div>` : ''}
          <div class="grade ${estado.selecionando ? 'selecionando' : ''}">${itens.slice(0, MAX).map((i, idx) => {
              const lic = col.tipo === 'jogo' && C.consoleWeb && C.consoleWeb(i.console, estado.config) ? (semLicenca(i) ? 'licença ?' : 'licença ' + i.licenca) : '';
              const meta = [i.nota ? '⭐ ' + i.nota : '', i.ano, i.eps ? i.eps + ' ep.' : '', i.console ? consoles.get(i.console) || i.console : '', i.pais, i.categoria, lic, i.soPC ? '🖥 só PC' : ''].filter(Boolean).join(' · ');
              const marcado = estado.selecionando && sel.has(i.caminho);
              return `<button class="card ${largo ? 'largo' : ''} ${marcado ? 'marcado' : ''}" data-caminho="${esc(i.caminho)}" data-idx="${idx}" ${estado.selecionando ? `aria-pressed="${marcado}"` : ''}>
                ${estado.selecionando ? `<span class="marca" aria-hidden="true">${marcado ? '✓' : ''}</span>` : ''}
                ${i.bannerOk ? '<i class="led on card-led" title="Banner do topo ajustado"></i>' : ''}${i.rascunho ? '<span class="selo rasc">rascunho</span>' : ''}${i.auto ? '<span class="selo auto">auto</span>' : ''}
                <div class="img">${i.capa ? `<img src="${esc(i.capa)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : esc(col.icone || '🎬')}</div>
                <div class="info"><div class="t">${esc(i.nome)}</div><div class="m">${esc(meta || (i.pendente ? 'publicando…' : ' '))}</div></div>
              </button>`;
          }).join('')}</div>
          ${itens.length > MAX ? `<p class="dica" id="lista-mais">Mostrando ${MAX} de ${itens.length} · role para carregar mais…</p>` : ''}
          ${estado.selecionando ? `
          <div class="barra-massa" role="region" aria-label="Seleção">
            <b id="sel-n">${sel.size} ${sel.size === 1 ? 'selecionado' : 'selecionados'}</b>
            <button class="btn mini" id="sel-todos">Todos da lista (${itens.length})</button>
            <button class="btn mini fantasma" id="sel-limpar" ${sel.size ? '' : 'disabled'}>Limpar</button>
            <span class="dica">Dica: Shift + clique escolhe um intervalo</span>
            <div class="espaco"></div>
            <button class="btn principal" id="sel-aplicar" ${sel.size ? '' : 'disabled'}>Mudar ${sel.size || ''} de uma vez…</button>
            <button class="btn perigo mini" id="sel-excluir" ${sel.size ? '' : 'disabled'} title="Apaga os itens selecionados (pede confirmação)">🗑 Excluir…</button>
            <button class="btn fantasma mini" id="sel-sair">Sair da seleção</button>
          </div>` : ''}`;
        rolarParaMais($('#lista-mais'), () => { estado.mostrar = MAX + PASSO_LISTA; desenharLista(); });
        const busca = $('.busca');
        busca.addEventListener('input', () => {
            estado.busca = busca.value; estado.mostrar = PASSO_LISTA;
            const pos = busca.selectionStart;
            desenharLista();
            const nova = $('.busca'); nova.focus(); nova.setSelectionRange(pos, pos);
        });
        $$('[data-pais]').forEach(b => b.addEventListener('click', () => { estado.pais = b.dataset.pais; estado.mostrar = PASSO_LISTA; estado.ultimoSel = -1; desenharLista(); }));
        $$('[data-idioma-cz]').forEach(b => b.addEventListener('click', () => { estado.idiomaCZ = b.dataset.idiomaCz; guardar.gravar('czs-idioma-' + col.id, estado.idiomaCZ); estado.mostrar = PASSO_LISTA; estado.ultimoSel = -1; estado.sel.clear(); desenharLista(); }));
        const bCards = $('#btn-cards-app'); if (bCards) bCards.onclick = () => abrirCardsApp(col);
        $$('[data-audio-v]').forEach(b => b.addEventListener('click', () => { estado.audioV = b.dataset.audioV; guardar.gravar('czs-audio-' + col.id, estado.audioV); estado.mostrar = PASSO_LISTA; estado.ultimoSel = -1; estado.sel.clear(); desenharLista(); }));
        $$('[data-idioma-livro]').forEach(b => b.addEventListener('click', () => { estado.idiomaLivro = b.dataset.idiomaLivro; estado.mostrar = PASSO_LISTA; estado.ultimoSel = -1; desenharLista(); }));
        $$('[data-estante]').forEach(b => b.addEventListener('click', () => { estado.estante = b.dataset.estante; estado.mostrar = PASSO_LISTA; estado.ultimoSel = -1; desenharLista(); }));
        const outroPais = $('#pais-outro');
        if (outroPais) outroPais.addEventListener('change', () => { if (outroPais.value) { estado.pais = outroPais.value; estado.mostrar = PASSO_LISTA; desenharLista(); } });
        const fm = $('.filtro-marca');
        if (fm) fm.addEventListener('change', () => { estado.marca = fm.value; estado.mostrar = PASSO_LISTA; estado.ultimoSel = -1; desenharLista(); });
        const filtro = $('.filtro-lista');
        if (filtro) filtro.addEventListener('change', () => { estado.filtro = filtro.value; estado.mostrar = PASSO_LISTA; estado.ultimoSel = -1; desenharLista(); });
        const bEst = $('#btn-estilo');
        if (bEst) bEst.addEventListener('click', () => abrirEstiloArtes(col));
        const bSel = $('#btn-selecionar');
        if (bSel) bSel.addEventListener('click', () => { estado.selecionando = !estado.selecionando; if (!estado.selecionando) estado.sel.clear(); estado.ultimoSel = -1; desenharLista(); });
        $$('.card').forEach(c => c.addEventListener('click', ev => {
            if (!estado.selecionando) { abrirEditor(c.dataset.caminho); return; }
            const idx = +c.dataset.idx;
            if (ev.shiftKey && estado.ultimoSel >= 0) {
                const [a, b] = [Math.min(idx, estado.ultimoSel), Math.max(idx, estado.ultimoSel)];
                const ligar = !sel.has(c.dataset.caminho);
                itens.slice(a, b + 1).forEach(i => { if (ligar) sel.add(i.caminho); else sel.delete(i.caminho); });
            } else if (sel.has(c.dataset.caminho)) sel.delete(c.dataset.caminho); else sel.add(c.dataset.caminho);
            estado.ultimoSel = idx;
            const rolagem = window.scrollY;
            desenharLista();
            window.scrollTo(0, rolagem);
            const mesmo = document.querySelector(`.card[data-idx="${idx}"]`); if (mesmo) mesmo.focus({ preventScroll: true });
        }));
        if (estado.selecionando) {
            $('#sel-todos').onclick = () => { const todos = itens.every(i => sel.has(i.caminho)); itens.forEach(i => todos ? sel.delete(i.caminho) : sel.add(i.caminho)); desenharLista(); };
            $('#sel-limpar').onclick = () => { sel.clear(); estado.ultimoSel = -1; desenharLista(); };
            $('#sel-sair').onclick = () => { estado.selecionando = false; sel.clear(); desenharLista(); };
            $('#sel-aplicar').onclick = () => abrirMassa(col, [...sel]);
            $('#sel-excluir').onclick = () => excluirMassa(col, [...sel], $('#sel-excluir'));
        }
    }

    // ==================================================================
    // 🌐 + Novo sistema (Jogos Web): um DB novo, que vira um card no app sozinho
    //   Grava uma linha em consolesWeb no studio.config.json (sem mexer no resto do arquivo).
    //   O cloud lê os sistemas que o Studio publica e o hub do app cria o card pelo catálogo.
    // ==================================================================
    // ==================================================================
    // 🎛️ CARDS NO APP — em quais aparelhos cada card de jogos aparece (ou desligado de vez).
    //   Grava cards-jogos.json (ajustes) e dist/cards-jogos.json (o que o app lê): vale na hora, sem build.
    // ==================================================================
    const NOMES_APARELHO = { tv: '📺 Smart TV', tvbox: '📦 TV Box', pc: '🖥️ PC', celular: '📱 Celular' };
    async function abrirCardsApp(colAtual) {
        let ajustes = {};
        try { const t = await estado.repo.lerTexto('cards-jogos.json'); if (t) ajustes = JSON.parse(t); } catch (e) { /* ainda não existe */ }
        ajustes.cards = ajustes.cards || {};
        const cfg = estado.config;
        const contar = () => {
            const n = {};
            cfg.colecoes.filter(c => c.tipo === 'jogo').forEach(c => itensDaColecao(c.id).forEach(i => { if (i.console && !i.rascunho) n[i.console] = (n[i.console] || 0) + 1; }));
            return n;
        };
        const contagens = contar();
        const retro = (cfg.consoles || []).map(c => Object.assign({ origem: 'retro' }, c));
        const web = (cfg.consolesWeb || []).map(c => Object.assign({ origem: 'web' }, c));
        let aba = colAtual && colAtual.consoles === 'consolesWeb' ? 'web' : 'retro';
        const A = C.APARELHOS_APP;
        const de = id => { const a = ajustes.cards[id] || {}; return { ligado: a.ligado !== false, aparelhos: Array.isArray(a.aparelhos) ? a.aparelhos : A.slice(), motivo: a.motivo || '' }; };
        const fundo = document.createElement('div');
        fundo.className = 'fundo-modal';
        const linhas = () => {
            const lista = aba === 'retro' ? retro : aba === 'web' ? web : retro.concat(web).filter(c => !de(c.id).ligado || de(c.id).aparelhos.length < A.length);
            if (!lista.length) return '<div class="vazio">Nenhum card desligado ou limitado.</div>';
            return lista.map(c => {
                const d = de(c.id), n = contagens[c.id] || 0;
                const vazioWeb = c.origem === 'web' && !n && ajustes.esconderVaziosWeb !== false;
                return `<div class="ca-linha${d.ligado ? '' : ' off'}" data-id="${esc(c.id)}">
                    <div class="ca-nome"><b>${esc(c.nome)}</b><small>${n} publicado${n === 1 ? '' : 's'}${vazioWeb ? ' · escondido (sem jogos)' : ''}</small></div>
                    ${A.map(a => `<button class="ca-ap${d.aparelhos.includes(a) ? ' on' : ''}" data-ap="${a}" title="${esc(NOMES_APARELHO[a])}">${esc(NOMES_APARELHO[a])}</button>`).join('')}
                    <button class="ca-liga${d.ligado ? ' on' : ''}" data-liga="1">${d.ligado ? '⏻ Ligado' : '⏻ Desligado'}</button>
                    <input class="campo ca-motivo" data-motivo="1" placeholder="motivo (em teste, sem jogos, não roda…)" value="${esc(d.motivo)}" list="ca-motivos">
                  </div>`;
            }).join('');
        };
        const desenhar = () => {
            fundo.innerHTML = `
              <div class="gaveta gaveta-larga" role="dialog" aria-modal="true" aria-labelledby="ca-titulo">
                <h2 id="ca-titulo">🎛️ Cards de jogos no app</h2>
                <div class="caminho">em quais aparelhos cada card aparece · desligado some de todos · vale na hora, sem esperar o build</div>
                <div class="ca-abas">
                  <button class="chip-pais${aba === 'retro' ? ' on' : ''}" data-aba="retro">🕹️ Jogos retrô (${retro.length})</button>
                  <button class="chip-pais${aba === 'web' ? ' on' : ''}" data-aba="web">🌐 Jogos web (${web.length})</button>
                  <button class="chip-pais${aba === 'off' ? ' on' : ''}" data-aba="off">⛔ Desligados ou limitados</button>
                  <label class="ca-vazios"><input type="checkbox" id="ca-vazios" ${ajustes.esconderVaziosWeb !== false ? 'checked' : ''}> esconder sistemas web sem nenhum jogo publicado</label>
                </div>
                <datalist id="ca-motivos"><option value="em teste"><option value="sem jogos"><option value="não roda neste aparelho"><option value="pesado demais"><option value="manutenção"></datalist>
                <div class="ca-lista">${linhas()}</div>
                <div class="caixa-erros" id="ca-erros"></div>
                <div class="linha-acoes">
                  <button class="btn principal" id="ca-salvar">Salvar e publicar</button>
                  <div class="espaco"></div>
                  <button class="btn fantasma" id="ca-fechar">Fechar</button>
                </div>
              </div>`;
            $('#ca-fechar', fundo).onclick = fechar;
            $$('[data-aba]', fundo).forEach(b => b.onclick = () => { aba = b.dataset.aba; desenhar(); });
            $('#ca-vazios', fundo).onchange = e => { ajustes.esconderVaziosWeb = e.target.checked; desenhar(); };
            $$('.ca-linha', fundo).forEach(l => {
                const id = l.dataset.id, cur = () => (ajustes.cards[id] = Object.assign(de(id), ajustes.cards[id] ? { nome: ajustes.cards[id].nome } : {}));
                $$('[data-ap]', l).forEach(b => b.onclick = () => { const c = cur(); const a = b.dataset.ap; c.aparelhos = c.aparelhos.includes(a) ? c.aparelhos.filter(x => x !== a) : A.filter(x => x === a || c.aparelhos.includes(x)); desenhar(); });
                $('[data-liga]', l).onclick = () => { const c = cur(); c.ligado = !c.ligado; desenhar(); };
                $('[data-motivo]', l).oninput = e => { cur().motivo = e.target.value; };
            });
            $('#ca-salvar', fundo).onclick = salvar;
        };
        async function salvar() {
            const btn = $('#ca-salvar', fundo);
            try {
                btn.disabled = true; btn.textContent = 'Publicando…';
                // só guarda o que foge do padrão (ligado em todos os aparelhos, sem motivo)
                const limpo = {};
                Object.entries(ajustes.cards).forEach(([id, a]) => {
                    const padrao = a.ligado !== false && (!a.aparelhos || a.aparelhos.length === A.length) && !a.motivo;
                    if (!padrao) limpo[id] = Object.assign(a.nome ? { nome: a.nome } : {}, a.ligado === false ? { ligado: false } : {}, a.aparelhos && a.aparelhos.length < A.length ? { aparelhos: a.aparelhos } : {}, a.motivo ? { motivo: a.motivo } : {});
                });
                const arq = { _comentario: 'Cards de jogos no app (Studio → Jogos → 🎛️ Cards no app). Aparelhos: tv (Smart TV), tvbox (TV Box / Android TV), pc, celular. Card sem linha aqui = ligado em todos. O app lê dist/cards-jogos.json.',
                    esconderVaziosWeb: ajustes.esconderVaziosWeb !== false, cards: limpo };
                const publicado = C.cardsJogosPublicar(cfg, arq, contar());
                await estado.repo.salvar([
                    { caminho: 'cards-jogos.json', conteudo: JSON.stringify(arq, null, 2) + '\n' },
                    { caminho: 'dist/cards-jogos.json', conteudo: JSON.stringify(publicado, null, 1) + '\n' }
                ], 'Studio: cards de jogos no app (aparelhos / ligado)');
                aviso('🎛️ Cards de jogos publicados — o app segue em poucos minutos.', 'ok');
                fechar();
            } catch (e) { $('#ca-erros', fundo).textContent = 'Não deu para salvar: ' + e.message; btn.disabled = false; btn.textContent = 'Salvar e publicar'; }
        }
        const fechar = () => { fundo.remove(); document.removeEventListener('keydown', teclas); };
        const teclas = ev => { if (ev.key === 'Escape') fechar(); };
        document.addEventListener('keydown', teclas);
        fundo.addEventListener('mousedown', ev => { if (ev.target === fundo) fechar(); });
        document.body.appendChild(fundo);
        desenhar();
    }

    function abrirNovoSistema() {
        const grupos = [...new Set((estado.config.consolesWeb || []).map(c => c.grupo).filter(Boolean))];
        const fundo = document.createElement('div');
        fundo.className = 'fundo-modal';
        fundo.innerHTML = `
          <div class="gaveta" role="dialog" aria-modal="true" aria-labelledby="ns-titulo">
            <h2 id="ns-titulo">Novo sistema em Jogos Web</h2>
            <div class="caminho">vira um DB próprio no Studio, uma fonte no cloud e um card no hub de games do app</div>
            <div class="caixa-erros" id="ns-erros"></div>
            <form class="form" id="ns-form" style="margin-top:16px" novalidate>
              <div class="cheio"><label class="rot" for="ns-nome">Nome do sistema</label><input class="campo" id="ns-nome" placeholder="ex.: Game Boy Advance" autocomplete="off"></div>
              <div><label class="rot" for="ns-grupo">Grupo</label><input class="campo" id="ns-grupo" list="ns-grupos" value="Outros" autocomplete="off"><datalist id="ns-grupos">${grupos.map(g => `<option value="${esc(g)}">`).join('')}</datalist>
                <div class="dica">só organiza a ordem no app (${esc(grupos.join(', '))})</div></div>
              <div><label class="rot" for="ns-prefixo">Prefixo dos ids (opcional)</label><input class="campo" id="ns-prefixo" maxlength="5" placeholder="automático" autocomplete="off"></div>
              <div class="cheio dica" id="ns-previa"></div>
            </form>
            <div class="linha-acoes">
              <button class="btn principal" id="ns-criar">Criar sistema</button>
              <div class="espaco"></div>
              <button class="btn fantasma" id="ns-fechar">Cancelar</button>
            </div>
          </div>`;
        document.body.appendChild(fundo);
        const fechar = () => { fundo.remove(); document.removeEventListener('keydown', teclas); };
        const teclas = ev => { if (ev.key === 'Escape') fechar(); };
        document.addEventListener('keydown', teclas);
        fundo.addEventListener('mousedown', ev => { if (ev.target === fundo) fechar(); });
        $('#ns-fechar', fundo).onclick = fechar;
        const ler = () => ({ nome: $('#ns-nome', fundo).value, grupo: $('#ns-grupo', fundo).value, prefixoId: $('#ns-prefixo', fundo).value });
        const previa = () => {
            try { const { sistema } = C.novoSistemaWeb(estado.config, ler()); $('#ns-previa', fundo).textContent = `id: ${sistema.id} · prefixo: ${sistema.prefixoId} · pasta: conteudo/jogos-web/${sistema.id}/ · DB: dist/jogos/${sistema.id}.json`; }
            catch (e) { $('#ns-previa', fundo).textContent = $('#ns-nome', fundo).value.trim() ? e.message : ''; }
        };
        $$('input', fundo).forEach(i => i.addEventListener('input', previa));
        $('#ns-nome', fundo).focus();
        $('#ns-criar', fundo).onclick = async () => {
            const btn = $('#ns-criar', fundo), erros = $('#ns-erros', fundo);
            try {
                const { sistema, config } = C.novoSistemaWeb(estado.config, ler());
                btn.disabled = true; btn.textContent = 'Criando…';
                const texto = await estado.repo.lerTexto('studio.config.json');
                const novo = C.inserirSistemaNoTexto(texto, sistema);
                await estado.repo.salvar([{ caminho: 'studio.config.json', conteudo: novo }], `Studio: novo sistema em Jogos Web — ${sistema.nome}`);
                estado.config = config; if (estado.repo.config) estado.repo.config = config;
                if (estado.repo.arquivos) estado.repo.arquivos['studio.config.json'] = novo;
                fechar();
                desenharApp();
                aviso(`Sistema "${sistema.nome}" criado. Os jogos dele vão para conteudo/jogos-web/${sistema.id}/ e o card aparece no app quando tiver jogo publicado.`, 'ok');
            } catch (e) {
                btn.disabled = false; btn.textContent = 'Criar sistema';
                erros.textContent = e.message; erros.style.display = 'block';
            }
        };
    }

    // ==================================================================
    // 🗑 Excluir vários de uma vez — 2 confirmações: o aviso e digitar a quantidade (evita apagar sem querer)
    async function excluirMassa(col, caminhos, btn) {
        const n = caminhos.length;
        if (!n) return;
        const nomes = caminhos.slice(0, 5).map(c => '• ' + ((estado.indice.find(i => i.caminho === c) || {}).nome || c)).join('\n');
        if (!confirm(`⚠ EXCLUIR ${n} ${n === 1 ? 'item' : 'itens'} de "${col.nome}"?\n\n${nomes}${n > 5 ? `\n… e mais ${n - 5}` : ''}\n\nEles somem do Studio e do app no próximo build. (Dá para recuperar pelo histórico do GitHub, mas dá trabalho.)`)) return;
        const r = prompt(`Para confirmar, digite a quantidade de itens que serão excluídos: ${n}`);
        if (r === null) return;
        if (String(r).trim() !== String(n)) { aviso('Número diferente — nada foi excluído.', 'ruim'); return; }
        try {
            await gravar(caminhos.map(caminho => ({ caminho, conteudo: null })), `Studio: exclui ${n} ${n === 1 ? 'item' : 'itens'} de ${col.nome}`, btn, { quieto: true });
            estado.sel.clear(); estado.selecionando = false; estado.ultimoSel = -1;
            aviso(`🗑 ${n} ${n === 1 ? 'item excluído' : 'itens excluídos'} de ${col.nome}.`, 'ok');
            desenharApp();
        } catch (e) { /* gravar já avisou */ }
    }

    // ☑ Mudar vários de uma vez (licença, console, peso, controle, publicar/rascunho)
    //   Lê cada item, aplica só o que foi escolhido, confere (jogo web sem licença não publica)
    //   e grava TUDO num commit só. Trocar o console move o arquivo para a pasta do console novo.
    // ==================================================================
    const NAO_MUDAR = '__igual__';
    function camposMassa(col) {
        const l = [];
        if (col.tipo === 'jogo') {
            const lic = { livre: 'livre (jogo/código aberto ou gratuito)', autorizada: 'autorizada (demo oficial ou o dono liberou)', 'precisa-original': 'precisa-original (o jogador carrega os arquivos)', 'nao-verificada': 'não verificada' };
            l.push({ k: 'licenca', rotulo: 'Licença', opcoes: (C.LICENCAS_WEB || []).map(v => [v, lic[v] || v]) });
            l.push({ k: 'console', rotulo: col.consoles === 'consolesWeb' ? 'Sistema (move o arquivo para a pasta dele)' : 'Console (move o arquivo para a pasta dele)', opcoes: C.consolesDaColecao(col, estado.config).map(c => [c.id, c.nome]) });
            l.push({ k: 'peso', rotulo: 'Peso', opcoes: (C.PESOS_WEB || []).map(v => [v, v]).concat([['', '(apagar)']]) });
            l.push({ k: 'controles', rotulo: 'Controle', opcoes: (C.CONTROLES_WEB || []).map(v => [v, v]).concat([['', '(apagar)']]) });
            l.push({ k: 'soPC', rotulo: 'Só PC (não aparece na TV)', opcoes: [['sim', '☑ Só PC'], ['', '☐ TV e PC']] });
        }
        // 📚 Bookzine: pôr vários livros/gibis na estante certa de uma vez
        if (col.tipo === 'livro') l.push({ k: 'categoria', rotulo: 'Estante', opcoes: (estado.config.categoriasLivros || []).map(v => [v, v]) });
        if (col.tipo === 'livro') l.push({ k: 'idioma', rotulo: 'Idioma', opcoes: C.opcoesDe('idiomas', estado.config).map(o => [o.v, o.r]) });
        if (temMarca(col)) { marcasEmUso(); l.push({ k: 'marca', rotulo: 'Marca / universo (ex.: Turma da Mônica, DC Comics, Marvel Comics)', livre: true, opcoes: C.opcoesDe('marcas', estado.config).map(o => [o.v, o.r]) }); }
        l.push({ k: '_situacao', rotulo: 'Situação', opcoes: [['publicar', 'Publicar (tirar do rascunho)'], ['rascunho', 'Voltar para rascunho']] });
        return l;
    }
    // 🎨 Estilo das artes por console → estilos-artes.json (o robô midia-jogos lê e refaz as artes que ele mesmo pôs)
    const ARQ_ESTILOS = 'estilos-artes.json';
    async function abrirEstiloArtes(col) {
        let estilos = {};
        try { estilos = await estado.repo.ler(ARQ_ESTILOS) || {}; } catch (e) { /* ainda não existe */ }
        const consoles = (estado.config.consoles || []).filter(c => c && c.id);
        const daCol = estado.indice.filter(i => i.caminho.startsWith('conteudo/' + col.id + '/'));
        const conta = id => daCol.filter(i => i.console === id).length;
        const usados = consoles.filter(c => conta(c.id)).sort((a, b) => conta(b.id) - conta(a.id));
        const filtroAtual = String(estado.filtro || '').startsWith('console:') ? estado.filtro.slice(8) : String(estado.filtro || '').startsWith('pubconsole:') ? estado.filtro.slice(11) : '';
        let atual = (usados.find(c => c.id === filtroAtual) || usados[0] || {}).id;
        if (!atual) { aviso('Nenhum jogo com console definido nesta coleção.', 'ruim'); return; }
        const nomeConsole = id => (consoles.find(c => c.id === id) || {}).nome || id;
        const opcoesDe = (campo, alvo) => {
            const a = C.ARTES_SS[campo], out = [['', alvo === 'console' ? '(regra padrão)' : '(igual ao console)'], ['-', '🚫 nunca pôr']];
            for (const [t, r] of Object.entries(a.tipos)) {
                out.push([t, r + ' · qualquer região']);
                for (const [rg, rr] of Object.entries(C.REGIOES_SS)) out.push([t + ':' + rg, r + ' · ' + rr]);
            }
            return out;
        };
        // alvo: 'console' (todos) | 'grupo' (selecionados) | 'jogo' (um só)
        // grupo próprio da janela: começa com o que foi marcado nos cards e dá para marcar/desmarcar aqui mesmo
        const grupoSel = new Set([...estado.sel].filter(c => daCol.some(i => i.caminho === c)));
        let buscaGrupo = '';
        const selDoConsole = () => [...grupoSel].filter(c => (daCol.find(i => i.caminho === c) || {}).console === atual);
        let alvo = selDoConsole().length ? 'grupo' : 'console';
        let jogo = '', itemJogo = null, jeuPrevia = null, itemGrupo = null, salvoMsg = '';
        const fundo = document.createElement('div');
        fundo.className = 'fundo-modal';
        const jogosDoConsole = () => daCol.filter(i => i.console === atual);
        const estiloAtual = () => alvo === 'console' ? C.estiloDoConsole(estilos, atual) : alvo === 'jogo' && itemJogo ? (itemJogo._estiloArtes || {}) : alvo === 'grupo' && itemGrupo ? (itemGrupo._estiloArtes || {}) : {};
        // grupo: mostra o estilo que os selecionados já têm (o do 1º) e deixa ver as artes de um deles
        const carregarGrupo = async () => { const c = selDoConsole()[0]; itemGrupo = c ? await estado.repo.ler(c).catch(() => null) : null; };
        const listaJogos = () => alvo === 'grupo' ? jogosDoConsole().filter(i => selDoConsole().includes(i.caminho)) : jogosDoConsole();
        const desenhar = () => {
            const e = estiloAtual(), nSel = selDoConsole().length;
            if (!jogo || !listaJogos().some(i => i.caminho === jogo)) jogo = (listaJogos()[0] || {}).caminho || '';
            fundo.innerHTML = `
          <div class="gaveta" role="dialog" aria-modal="true" aria-labelledby="e-titulo">
            <h2 id="e-titulo">🎨 Estilo das artes</h2>
            <div class="form" style="margin-top:10px">
              <div class="cheio"><label class="rot" for="e-console">1. Console</label>
                <select class="campo" id="e-console">${usados.map(c => `<option value="${esc(c.id)}" ${c.id === atual ? 'selected' : ''}>${esc(c.nome)} (${conta(c.id)} jogos)${estilos[c.id] ? ' · 🎨' : ''}</option>`).join('')}</select></div>
              <div class="cheio"><label class="rot">2. Aplicar em</label>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button type="button" class="btn ${alvo === 'console' ? 'principal' : ''}" data-alvo="console">🎮 Todos (${conta(atual)})</button>
                  <button type="button" class="btn ${alvo === 'grupo' ? 'principal' : ''}" data-alvo="grupo" title="Um grupo de jogos: marque na lista abaixo (já vem com os que você marcou nos cards)">☑ Selecionados (<span class="e-nsel">${nSel}</span>)</button>
                  <button type="button" class="btn ${alvo === 'jogo' ? 'principal' : ''}" data-alvo="jogo">🎯 Um jogo</button>
                </div>
                <div class="dica" style="margin-top:4px">${alvo === 'console' ? 'O estilo vale para todos os jogos deste console (menos os que têm estilo próprio).'
                    : alvo === 'grupo' ? 'Marque os jogos do grupo na lista abaixo. Eles ganham este estilo próprio (passa por cima do estilo do console).'
                    : 'Só o jogo escolhido abaixo. Clique nas miniaturas para fixar a arte exata.'}</div></div>
              ${alvo === 'grupo' ? `<div class="cheio"><label class="rot" for="e-busca-g">3. Jogos do grupo · <span class="e-nsel">${nSel}</span> marcados</label>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px"><input class="campo" id="e-busca-g" type="search" placeholder="Filtrar por nome (ex.: Mega Man)" value="${esc(buscaGrupo)}" style="flex:1;min-width:180px">
                  <button type="button" class="btn mini" id="e-g-todos">Marcar os da lista</button><button type="button" class="btn mini fantasma" id="e-g-nenhum">Desmarcar todos</button></div>
                <div id="e-g-lista" style="max-height:230px;overflow:auto;border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:6px 10px"></div></div>` : ''}
              ${listaJogos().length || alvo === 'grupo' ? `<div class="cheio"><label class="rot" for="e-jogo">${alvo === 'jogo' ? '3. Jogo' : alvo === 'grupo' ? '👁 Ver as artes de um dos marcados' : '👁 Jogo de exemplo (para ver as artes)'}</label>
                <div style="display:flex;gap:8px;flex-wrap:wrap"><select class="campo" id="e-jogo" style="flex:1;min-width:200px">${listaJogos().slice(0, 600).map(i => `<option value="${esc(i.caminho)}" ${i.caminho === jogo ? 'selected' : ''}>${esc(i.nome || i.caminho)}</option>`).join('')}</select>
                <button type="button" class="btn" id="e-ver">👁 Ver artes</button></div></div>` : ''}
              ${Object.entries(C.ARTES_SS).map(([campo, a]) => {
                  const fx = alvo === 'jogo' && itemJogo && itemJogo._artesFixas && itemJogo._artesFixas[campo];
                  return `<div class="cheio"><label class="rot">${esc(a.rotulo)}${a.dica ? ` <span class="dica" style="font-weight:400">— ${esc(a.dica)}</span>` : ''}${fx ? ` · 📌 fixada: ${esc((a.tipos[fx.tipo] || fx.tipo) + ' ' + (C.REGIOES_SS[fx.regiao] || fx.regiao || ''))} <button type="button" class="btn mini" data-soltar="${campo}">soltar</button>` : ''}</label>
                <div style="display:flex;gap:6px;flex-wrap:wrap">${[0, 1, 2].map(n => `<select class="campo" data-campo="${campo}" data-n="${n}" style="flex:1;min-width:170px" aria-label="${esc(a.rotulo)} opção ${n + 1}">
                  ${opcoesDe(campo, alvo).map(([v, r]) => `<option value="${esc(v)}" ${((e[campo] || [])[n] || '') === v ? 'selected' : ''}>${n + 1}ª: ${esc(r)}</option>`).join('')}</select>`).join('')}</div></div>`;
              }).join('')}
              <div class="cheio" style="margin-top:6px"><label class="rot">⚙️ No app (ajustes da imagem)</label>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  ${[['fundoImagem', 'Fundo do topo', [['', '(sem mudar)'], ['capa', '🖼️ capa'], ['banner', '🎞️ banner (se tiver)']]],
                     ['posFundo', 'Altura da imagem no fundo', [['', '(sem mudar)'], ['0', 'topo'], ['25', '25%'], ['50', 'meio'], ['75', '75%'], ['100', 'base']]],
                     ['bannerSkin', 'Skin do banner', [['', '(sem mudar)'], ...C.SKINS_BANNER.map(x => [x, x])]],
                     ['bannerFx', 'Efeito do banner', [['', '(sem mudar)'], ...C.FX_BANNER.map(x => [x, x])]]].map(([k, rot, ops]) => {
                      const v = appAtual()[k]; const vs = v == null ? '' : String(v);
                      return `<label style="flex:1;min-width:150px;font-size:12px">${esc(rot)}<select class="campo" data-app="${k}">${ops.map(([ov, or]) => `<option value="${esc(ov)}" ${ov === vs ? 'selected' : ''}>${esc(or)}</option>`).join('')}</select></label>`;
                  }).join('')}
                </div>
                <div class="dica" style="margin-top:4px">${alvo === 'console' ? 'Vale para os jogos deste console que não têm ajuste próprio (o build aplica).' : 'Grava direto nos jogos (passa por cima do console).'}</div></div>
            </div>
            <div class="dica" style="margin-top:6px">Até 3 opções em ordem: o robô usa a 1ª que o jogo tiver; sem nenhuma, não põe essa arte (fica a que já tem, como a do SteamGridDB). ${alvo === 'jogo' ? 'Clicar numa miniatura <b>fixa</b> aquela arte neste jogo.' : 'Clicar numa miniatura a coloca como 1ª opção.'} Borda verde = o que o robô pegaria. Artes que você pôs à mão nunca são trocadas.</div>
            <div id="e-artes" style="margin-top:8px"></div>
            ${salvoMsg ? `<div class="aviso-inline" style="margin-top:10px;padding:10px 12px;border-radius:10px;border:1px solid rgba(46,230,166,.45);background:rgba(46,230,166,.08)">${esc(salvoMsg)}</div>` : ''}
            <div class="caixa-erros" id="e-erros"></div>
            <div class="linha-acoes">
              <button class="btn" id="e-preset" title="Capa 2D, logo PNG transparente, cartucho, caixa 3D e tela de prévia (mix) na região da ROM · banner fanart e vídeo completo mundiais · fundo do topo = banner. Preenche e já salva em: ${alvo === 'console' ? 'todos do console' : alvo === 'grupo' ? 'os marcados' : 'este jogo'}">⭐ Padrão Cartoonzine (1 clique)</button>
              <button class="btn principal" id="e-salvar">${alvo === 'console' ? `Salvar para todos de ${esc(nomeConsole(atual))}` : alvo === 'grupo' ? `Salvar nos ${nSel} selecionados` : 'Salvar neste jogo'}</button>
              <button class="btn fantasma" id="e-padrao" title="${alvo === 'console' ? 'Apaga o estilo deste console' : 'Tira o estilo próprio (volta a seguir o console)'}">${alvo === 'console' ? 'Voltar ao padrão' : 'Seguir o console'}</button>
              <div class="espaco"></div>
              <button class="btn ${lupa.on ? 'principal' : 'fantasma'}" id="e-lupa" title="Lupa: janela flutuante que mostra grande a arte em foco (passe o mouse ou use Tab) · tecla U">🔍 Lupa</button>
              <button class="btn fantasma" id="e-fechar">Fechar</button>
            </div>
          </div>`;
            ligar();
            desenharArtes();
        };
        const appAtual = () => alvo === 'console' ? ((estilos[atual] || {}).app || {}) : alvo === 'jogo' ? (itemJogo || {}) : (itemGrupo || {});
        const lerApp = () => {
            const o = {};
            $$('select[data-app]', fundo).forEach(x => { if (x.value !== '') o[x.dataset.app] = x.dataset.app === 'posFundo' ? +x.value : x.value; });
            return o;
        };
        const mexerApp = (it, app) => {      // grupo / jogo: grava os ajustes no próprio jogo
            for (const [k, v] of Object.entries(app)) {
                if (k === 'fundoImagem') { if (v === 'banner' || v === 'capa') it.fundoImagem = v; else delete it.fundoImagem; }
                else it[k] = v;
            }
        };
        const lerSelects = () => {
            const e = {};
            for (const campo of Object.keys(C.ARTES_SS)) {
                const v = $$(`select[data-campo="${campo}"]`, fundo).map(x => x.value).filter(Boolean);
                if (v.length) e[campo] = v.slice(0, v.indexOf('-') >= 0 ? v.indexOf('-') + 1 : 3);
            }
            return e;
        };
        const itemDaTela = () => {      // como o robô veria o jogo de exemplo com o que está na tela
            const base = Object.assign({}, itemJogo || {}, { console: atual });
            if (alvo === 'console') return Object.assign(base, { _estiloArtes: Object.assign({}, C.ESTILOS_PADRAO[atual] || {}, lerSelects()), _artesFixas: base._artesFixas });
            return Object.assign(base, { _estiloArtes: lerSelects() });
        };
        const estilosDaTela = () => alvo === 'console' ? Object.assign({}, estilos, { [atual]: {} }) : estilos;
        // 🔍 LUPA (igual à do Link Edit): janela flutuante, arrasta pelo topo e redimensiona no canto; mostra grande a arte em foco
        const GUARDA_LUPA_E = 'cz-lupa-estilo';
        const lupa = (() => { try { return Object.assign({ on: false, x: 0, y: 0, w: 380, h: 520 }, JSON.parse(localStorage.getItem(GUARDA_LUPA_E) || '{}')); } catch (e) { return { on: false, x: 0, y: 0, w: 380, h: 520 }; } })();
        const guardarLupaE = () => { try { localStorage.setItem(GUARDA_LUPA_E, JSON.stringify(lupa)); } catch (e) { /* */ } };
        let lupaMidia = null;
        const lupaJanela = () => {
            let el = document.getElementById('cz-lupa-estilo');
            if (el) return el;
            el = document.createElement('div'); el.id = 'cz-lupa-estilo'; el.className = 'cz-lupa';
            el.innerHTML = `<div class="cz-lupa-topo" title="Arraste para mover"><b>🔍 Lupa</b><div class="cz-lupa-modos"></div><button class="cz-lupa-x" title="Fechar (U)">✕</button></div>
              <div class="cz-lupa-img"><img alt="" referrerpolicy="no-referrer"><video muted loop playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain" hidden></video><span class="cz-lupa-sem"></span></div>
              <div class="cz-lupa-pe"><b class="cz-lupa-nome"></b><small class="cz-lupa-meta"></small></div>`;
            document.body.appendChild(el);
            const vw = window.innerWidth, vh = window.innerHeight;
            if (!lupa.x && !lupa.y) { lupa.x = 24; lupa.y = 90; }
            Object.assign(el.style, { left: Math.max(0, Math.min(vw - 160, lupa.x)) + 'px', top: Math.max(0, Math.min(vh - 80, lupa.y)) + 'px', width: lupa.w + 'px', height: lupa.h + 'px' });
            el.querySelector('.cz-lupa-x').onclick = () => alternarLupaE(false);
            const topo = el.querySelector('.cz-lupa-topo');
            topo.addEventListener('pointerdown', (e) => {
                if (e.target.closest('button')) return;
                e.preventDefault();
                const x0 = e.clientX - el.offsetLeft, y0 = e.clientY - el.offsetTop;
                const mover = (ev) => { el.style.left = Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - x0)) + 'px'; el.style.top = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - y0)) + 'px'; };
                const fim = () => { window.removeEventListener('pointermove', mover); window.removeEventListener('pointerup', fim); lupa.x = el.offsetLeft; lupa.y = el.offsetTop; guardarLupaE(); };
                window.addEventListener('pointermove', mover); window.addEventListener('pointerup', fim);
            });
            if (window.ResizeObserver) new ResizeObserver(() => { if (el.offsetWidth > 50) { lupa.w = el.offsetWidth; lupa.h = el.offsetHeight; guardarLupaE(); } }).observe(el);
            return el;
        };
        const atualizarLupaE = (m, rotulo) => {
            if (m !== undefined) lupaMidia = m ? { m, rotulo } : null;
            if (!lupa.on) return;
            const el = lupaJanela(), img = el.querySelector('img'), vid = el.querySelector('video'), sem = el.querySelector('.cz-lupa-sem');
            if (!lupaMidia) { img.hidden = true; vid.hidden = true; vid.removeAttribute('src'); sem.textContent = jeuPrevia ? 'Passe o mouse numa arte' : 'Clique em 👁 Ver artes'; el.querySelector('.cz-lupa-nome').textContent = ''; el.querySelector('.cz-lupa-meta').textContent = ''; return; }
            const md = lupaMidia.m;
            sem.textContent = '';
            if (/^video/.test(md.type)) {
                img.hidden = true; vid.hidden = false;
                if (vid.getAttribute('src') !== md.url) { vid.src = md.url; vid.play().catch(() => {}); }
            } else {
                vid.hidden = true; vid.pause(); vid.removeAttribute('src');
                let u = md.url; try { const x = new URL(md.url); x.searchParams.set('maxwidth', '1280'); x.searchParams.set('maxheight', '1280'); u = x.toString(); } catch (e) { /* */ }
                img.hidden = false; if (img.getAttribute('src') !== u) img.src = u;
                img.onerror = () => { img.hidden = true; sem.textContent = 'a imagem não abriu'; };
            }
            el.querySelector('.cz-lupa-nome').textContent = lupaMidia.rotulo;
            el.querySelector('.cz-lupa-meta').textContent = ((itemJogo && itemJogo.nome) || '') + (md.resolution ? ' · ' + md.resolution : '');
        };
        const alternarLupaE = (on) => {
            lupa.on = on == null ? !lupa.on : on; guardarLupaE();
            if (!lupa.on) { const el = document.getElementById('cz-lupa-estilo'); if (el) el.remove(); }
            else atualizarLupaE();
            const b = $('#e-lupa', fundo); if (b) { b.classList.toggle('principal', lupa.on); b.classList.toggle('fantasma', !lupa.on); }
        };
        const desenharArtes = () => {
            const box = $('#e-artes', fundo);
            if (!box || !jeuPrevia) { if (box) box.innerHTML = ''; return; }
            const escolha = C.midiasDoJogo(jeuPrevia, estilosDaTela(), itemDaTela());
            const fixas = (alvo === 'jogo' && itemJogo && itemJogo._artesFixas) || {};
            const mini = (u, w, h) => { try { const x = new URL(u); x.searchParams.set('maxwidth', w); x.searchParams.set('maxheight', h); return x.toString(); } catch (er) { return u; } };
            box.innerHTML = Object.entries(C.ARTES_SS).map(([campo, a]) => {
                const ms = (jeuPrevia.medias || []).filter(m => a.tipos[m.type] && m.url);
                if (!ms.length) return `<div class="rot" style="margin-top:10px">${esc(a.rotulo)}</div><div class="dica">nenhuma no ScreenScraper</div>`;
                const alto = campo === 'capa' ? 120 : 70;
                return `<div class="rot" style="margin-top:10px">${esc(a.rotulo)}</div><div style="display:flex;gap:8px;flex-wrap:wrap">${ms.map((m, k) => {
                    const ok = escolha[campo] && escolha[campo].url === m.url;
                    const fx = fixas[campo] && ((fixas[campo].md5 && fixas[campo].md5 === m.md5) || (!fixas[campo].md5 && fixas[campo].tipo === m.type && (fixas[campo].regiao || 'wor') === (m.region || 'wor')));
                    const img = /^video/.test(m.type) ? `<div style="height:${alto}px;width:100px;display:flex;align-items:center;justify-content:center;font-size:28px">▶</div>`
                        : `<img src="${esc(mini(m.url, 300, 300))}" alt="" loading="lazy" referrerpolicy="no-referrer" style="height:${alto}px;max-width:220px;object-fit:contain;display:block">`;
                    return `<button type="button" class="btn" data-arte="${esc(campo)}" data-k="${k}" title="${esc(a.tipos[m.type] + ' · ' + (C.REGIOES_SS[m.region || 'wor'] || m.region))}" style="padding:4px;flex-direction:column;height:auto;${ok ? 'outline:3px solid #22c55e;' : ''}">${img}<span style="font-size:11px">${fx ? '📌 ' : ''}${esc(a.tipos[m.type])} · ${esc(C.REGIOES_SS[m.region || 'wor'] || m.region || '')}</span></button>`;
                }).join('')}</div>`;
            }).join('');
            $$('[data-arte]', box).forEach(b => {
                const ver = () => { const campo = b.dataset.arte; const m = (jeuPrevia.medias || []).filter(x => C.ARTES_SS[campo].tipos[x.type] && x.url)[+b.dataset.k]; if (m) atualizarLupaE(m, C.ARTES_SS[campo].rotulo + ' · ' + b.title); };
                b.addEventListener('mouseenter', ver); b.addEventListener('focus', ver);
            });
            $$('[data-arte]', box).forEach(b => b.onclick = () => {
                const campo = b.dataset.arte;
                const m = (jeuPrevia.medias || []).filter(x => C.ARTES_SS[campo].tipos[x.type] && x.url)[+b.dataset.k];
                if (!m) return;
                if (alvo === 'jogo' && itemJogo) {     // 📌 fixa a arte exata neste jogo (sem URL: tipo, região e md5)
                    itemJogo._artesFixas = Object.assign({}, itemJogo._artesFixas || {}, { [campo]: { tipo: m.type, regiao: m.region || 'wor', md5: m.md5 || '' } });
                    desenhar();
                } else {
                    const sel = $(`select[data-campo="${campo}"][data-n="0"]`, fundo);
                    if (sel) { sel.value = m.type + ':' + (m.region || 'wor'); desenharArtes(); }
                }
            });
        };
        const carregarJogo = async (verArtes) => {
            itemJogo = jogo ? await estado.repo.ler(jogo).catch(() => null) : null;
            if (!verArtes) return;
            const box = $('#e-artes', fundo), bt = $('#e-ver', fundo);
            const ss = chaves().screenscraper;
            if (!ss || !ss.dev) { box.innerHTML = '<div class="dica">Preencha o ScreenScraper em 🔑 Chaves (Dev ID, Dev password, usuário e senha) para ver as artes aqui.</div>'; return; }
            if (bt) { bt.disabled = true; bt.textContent = 'Buscando…'; }
            try {
                const it = itemJogo || {};
                jeuPrevia = it._ssId > 0 ? await C.jeuPorIdScreenScraper(it._ssId, ss, fetchExterno) : await C.buscarJogoScreenScraper(it.nome, ss, fetchExterno, atual);
                if (!jeuPrevia) box.innerHTML = '<div class="dica">Esse jogo não foi encontrado no ScreenScraper. Tente outro.</div>';
                else desenhar();
            } catch (er) { box.innerHTML = `<div class="dica">Não deu: ${esc(er.message)}</div>`; }
            finally { const b2 = $('#e-ver', fundo); if (b2) { b2.disabled = false; b2.textContent = '👁 Ver artes'; } }
        };
        const salvarEstilos = (msg, btn) => gravar([{ caminho: ARQ_ESTILOS, conteudo: JSON.stringify(estilos, null, 2) + '\n' }], msg, btn, { quieto: true });
        const salvarItens = async (caminhos, mexer, msg, btn) => {
            const mud = [];
            for (const c of caminhos) { const it = c === jogo && itemJogo ? Object.assign({}, itemJogo) : await estado.repo.ler(c); mexer(it); mud.push({ caminho: c, conteudo: C.serializar(it) }); }
            await gravar(mud, msg, btn, { quieto: true });
        };
        const filtradosGrupo = () => { const b = C.normText(buscaGrupo || ''); return jogosDoConsole().filter(i => !b || C.normText(i.nome || '').includes(b)); };
        const desenharListaGrupo = () => {
            const box = $('#e-g-lista', fundo);
            if (!box) return;
            const fs = filtradosGrupo();
            box.innerHTML = fs.slice(0, 400).map(i => `<label style="display:flex;gap:8px;align-items:center;padding:3px 0;cursor:pointer"><input type="checkbox" data-g="${esc(i.caminho)}" ${grupoSel.has(i.caminho) ? 'checked' : ''}> ${esc(i.nome || i.caminho)}</label>`).join('')
                + (fs.length > 400 ? `<div class="dica">… e mais ${fs.length - 400}: filtre pelo nome</div>` : '') + (!fs.length ? '<div class="dica">Nenhum jogo com esse nome.</div>' : '');
            $$('[data-g]', box).forEach(cb => cb.onchange = () => { if (cb.checked) grupoSel.add(cb.dataset.g); else grupoSel.delete(cb.dataset.g); contarGrupo(); });
        };
        const contarGrupo = () => {
            const n = selDoConsole().length;
            $$('.e-nsel', fundo).forEach(x => { x.textContent = n; });
            const bs = $('#e-salvar', fundo); if (bs && alvo === 'grupo') bs.textContent = `Salvar nos ${n} selecionados`;
            const sj = $('#e-jogo', fundo);     // "ver artes" só entre os marcados
            if (sj && alvo === 'grupo') { const l = listaJogos(); sj.innerHTML = l.slice(0, 600).map(i => `<option value="${esc(i.caminho)}" ${i.caminho === jogo ? 'selected' : ''}>${esc(i.nome || i.caminho)}</option>`).join(''); if (!l.some(i => i.caminho === jogo)) jogo = (l[0] || {}).caminho || ''; }
        };
        const ligar = () => {
            $('#e-console', fundo).onchange = async ev => { atual = ev.target.value; jogo = ''; itemJogo = null; jeuPrevia = null; salvoMsg = ''; if (alvo === 'grupo' && !selDoConsole().length) alvo = 'console'; if (alvo === 'grupo') await carregarGrupo(); desenhar(); };
            $$('[data-alvo]', fundo).forEach(b => b.onclick = async () => { alvo = b.dataset.alvo; salvoMsg = ''; jeuPrevia = null; if (alvo === 'grupo') await carregarGrupo(); if (alvo === 'jogo' && !itemJogo) await carregarJogo(false); desenhar(); });
            const sj = $('#e-jogo', fundo);
            if (sj) sj.onchange = async ev => { jogo = ev.target.value; jeuPrevia = null; await carregarJogo(false); desenhar(); };
            const bv = $('#e-ver', fundo);
            if (bv) bv.onclick = () => { if (!jogo) { const b = $('#e-artes', fundo); if (b) b.innerHTML = '<div class="dica">Marque pelo menos um jogo na lista acima.</div>'; return; } carregarJogo(true); };
            $$('select[data-campo]', fundo).forEach(x => x.addEventListener('change', desenharArtes));
            $$('[data-soltar]', fundo).forEach(b => b.onclick = () => { if (itemJogo && itemJogo._artesFixas) { delete itemJogo._artesFixas[b.dataset.soltar]; desenhar(); } });
            $('#e-fechar', fundo).onclick = fechar;
            $('#e-lupa', fundo).onclick = () => alternarLupaE();
            $('#e-preset', fundo).onclick = () => {      // ⭐ preenche tudo com o padrão e salva no alvo escolhido
                const P = C.PRESET_CARTOONZINE;
                for (const campo of Object.keys(C.ARTES_SS)) {
                    const v = P[campo] || [];
                    $$(`select[data-campo="${campo}"]`, fundo).forEach((sel, n) => { sel.value = v[n] || ''; if (sel.value !== (v[n] || '')) sel.value = ''; });
                }
                $$('select[data-app]', fundo).forEach(sel => { const v = P.app[sel.dataset.app]; sel.value = v == null ? '' : String(v); });
                desenharArtes();
                $('#e-salvar', fundo).click();
            };
            const bg = $('#e-busca-g', fundo);
            if (bg) {
                bg.oninput = () => { buscaGrupo = bg.value; desenharListaGrupo(); };
                $('#e-g-todos', fundo).onclick = () => { filtradosGrupo().forEach(i => grupoSel.add(i.caminho)); desenharListaGrupo(); contarGrupo(); };
                $('#e-g-nenhum', fundo).onclick = () => { selDoConsole().forEach(c => grupoSel.delete(c)); desenharListaGrupo(); contarGrupo(); };
                desenharListaGrupo();
            }
            const agora = new Date().toISOString();
            $('#e-salvar', fundo).onclick = async ev => {
                const btn = ev.currentTarget, e = lerSelects();
                try {
                    if (alvo === 'console') {
                        const app = lerApp(), antes = estilos[atual] || {};
                        const mudouArtes = JSON.stringify(Object.keys(C.ARTES_SS).map(k => e[k] || null)) !== JSON.stringify(Object.keys(C.ARTES_SS).map(k => antes[k] || null));
                        estilos[atual] = Object.assign({ versao: mudouArtes || !antes.versao ? agora : antes.versao }, e, Object.keys(app).length ? { app } : {});
                        await salvarEstilos(`Studio: estilo das artes de ${atual}`, btn);
                        salvoMsg = `✅ Estilo de ${nomeConsole(atual)} salvo (${new Date().toLocaleTimeString().slice(0, 5)}). O robô aplica na próxima rodada (workflow ou 05:17).`;
                    } else if (alvo === 'grupo') {
                        const cs = selDoConsole();
                        if (!cs.length) { salvoMsg = ''; const er = $('#e-erros', fundo); er.textContent = 'Marque pelo menos um jogo na lista do grupo.'; er.style.display = 'block'; return; }
                        const app = lerApp();
                        await salvarItens(cs, it => { if (Object.keys(e).length) it._estiloArtes = e; else delete it._estiloArtes; it._estiloArtesEm = agora; mexerApp(it, app); }, `Studio: estilo das artes em ${cs.length} jogos de ${atual}`, btn);
                        itemGrupo = Object.assign({}, itemGrupo || {}, { _estiloArtes: e }); mexerApp(itemGrupo, app);
                        salvoMsg = `✅ Estilo salvo nos ${cs.length} jogos selecionados (${new Date().toLocaleTimeString().slice(0, 5)}). O robô aplica na próxima rodada.`;
                    } else {
                        if (!jogo) return;
                        const fixas = (itemJogo && itemJogo._artesFixas) || {}, appJ = lerApp();
                        await salvarItens([jogo], it => {
                            if (Object.keys(e).length) it._estiloArtes = e; else delete it._estiloArtes;
                            if (Object.keys(fixas).length) it._artesFixas = fixas; else delete it._artesFixas;
                            it._estiloArtesEm = agora;
                            mexerApp(it, appJ);
                        }, `Studio: artes escolhidas para ${(itemJogo && itemJogo.nome) || jogo}`, btn);
                        itemJogo = await estado.repo.ler(jogo).catch(() => itemJogo);
                        salvoMsg = `✅ Artes de ${(itemJogo && itemJogo.nome) || 'este jogo'} salvas (${new Date().toLocaleTimeString().slice(0, 5)}). O robô aplica na próxima rodada.`;
                    }
                    desenhar();
                } catch (er) { /* gravar já avisou */ }
            };
            $('#e-padrao', fundo).onclick = async ev => {
                const btn = ev.currentTarget, agora2 = new Date().toISOString();
                try {
                    if (alvo === 'console') {
                        if (!estilos[atual]) { aviso('Este console já está no padrão.', ''); return; }
                        delete estilos[atual];
                        await salvarEstilos(`Studio: estilo das artes de ${atual} volta ao padrão`, btn);
                    } else {
                        const cs = alvo === 'grupo' ? selDoConsole() : [jogo].filter(Boolean);
                        if (!cs.length) return;
                        await salvarItens(cs, it => { delete it._estiloArtes; delete it._artesFixas; it._estiloArtesEm = agora2; }, `Studio: ${cs.length} jogos voltam a seguir o estilo do console`, btn);
                        if (alvo === 'jogo') itemJogo = await estado.repo.ler(jogo).catch(() => null);
                        if (alvo === 'grupo') itemGrupo = null;
                    }
                    salvoMsg = '✅ Pronto: voltou a seguir o ' + (alvo === 'console' ? 'padrão.' : 'estilo do console.');
                    desenhar();
                } catch (er) { /* gravar já avisou */ }
            };
        };
        const fechar = () => { fundo.remove(); document.removeEventListener('keydown', teclas); const l = document.getElementById('cz-lupa-estilo'); if (l) l.remove(); };
        const teclas = ev => {
            if (ev.key === 'Escape') fechar();
            else if ((ev.key === 'u' || ev.key === 'U') && !/^(INPUT|SELECT|TEXTAREA)$/.test((ev.target && ev.target.tagName) || '')) { ev.preventDefault(); alternarLupaE(); }
        };
        document.addEventListener('keydown', teclas);
        fundo.addEventListener('mousedown', ev => { if (ev.target === fundo) fechar(); });
        if (alvo === 'grupo') await carregarGrupo();
        desenhar();
        document.body.appendChild(fundo);
        if (lupa.on) atualizarLupaE(null);
    }

    function abrirMassa(col, caminhos) {
        if (!caminhos.length) return;
        const campos = camposMassa(col);
        const fundo = document.createElement('div');
        fundo.className = 'fundo-modal';
        fundo.innerHTML = `
          <div class="gaveta" role="dialog" aria-modal="true" aria-labelledby="m-titulo">
            <h2 id="m-titulo">Mudar ${caminhos.length} ${caminhos.length === 1 ? 'item' : 'itens'} de uma vez</h2>
            <div class="caminho">${esc(col.nome)} · só o que você escolher muda; o resto de cada item fica como está</div>
            <form class="form" id="m-form" style="margin-top:16px" novalidate>
              ${campos.map(c => c.livre ? `<div class="cheio"><label class="rot" for="m-${c.k}">${esc(c.rotulo)}</label>
                <input class="campo" id="m-${c.k}" data-k="${esc(c.k)}" list="m-${c.k}-l" placeholder="— não mudar — (digite ou escolha · (apagar) tira)"><datalist id="m-${c.k}-l"><option value="(apagar)">${c.opcoes.map(([v]) => `<option value="${esc(v)}">`).join('')}</datalist></div>` : `<div class="cheio"><label class="rot" for="m-${c.k}">${esc(c.rotulo)}</label>
                <select class="campo" id="m-${c.k}" data-k="${esc(c.k)}"><option value="${NAO_MUDAR}">— não mudar —</option>${c.opcoes.map(([v, r]) => `<option value="${esc(v)}">${esc(r)}</option>`).join('')}</select></div>`).join('')}
              ${col.tipo === 'jogo' ? `<div class="cheio dica">Jogo web só é publicado com licença <b>livre</b>, <b>autorizada</b> ou <b>precisa-original</b>. Os que não puderem ficam como rascunho e aparecem no resumo.</div>` : ''}
            </form>
            ${col.tipo === 'jogo' ? `<details class="m-fonte" style="margin-top:14px"><summary class="rot" style="cursor:pointer">🔗 Trocar a fonte dos links (outra coleção do archive.org)</summary>
              <div class="dica" style="margin:6px 0 8px">Cole o link ou o nome da coleção nova. Cada jogo procura o arquivo de mesmo nome lá (com ou sem a região: USA/US, Europe/EU…). Capa, nome e dados ficam; só o link muda. Coleção com cadeado 🔒 é recusada.</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="campo" id="m-fonte" placeholder="https://archive.org/details/nova-colecao  ou  nova-colecao" style="flex:1;min-width:240px">
              <button type="button" class="btn" id="m-fonte-ir">Procurar e trocar</button></div>
              <div class="dica" id="m-fonte-res" style="margin-top:8px"></div></details>` : ''}
            <div class="caixa-erros" id="m-erros"></div>
            <div class="linha-acoes">
              <button class="btn principal" id="m-aplicar">Aplicar em ${caminhos.length}</button>
              <div class="espaco"></div>
              <button class="btn fantasma" id="m-fechar">Cancelar</button>
            </div>
            <details style="margin-top:18px"><summary class="dica" style="cursor:pointer">Ver os ${caminhos.length} selecionados</summary>
              <pre class="json">${esc(caminhos.map(c => (estado.indice.find(i => i.caminho === c) || {}).nome || c).join('\n'))}</pre></details>
          </div>`;
        document.body.appendChild(fundo);
        const fechar = () => { fundo.remove(); document.removeEventListener('keydown', teclas); };
        const teclas = ev => { if (ev.key === 'Escape') fechar(); };
        document.addEventListener('keydown', teclas);
        fundo.addEventListener('mousedown', ev => { if (ev.target === fundo) fechar(); });
        $('#m-fechar', fundo).onclick = fechar;
        // escolheu uma licença boa: já sugere publicar
        const selLic = $('#m-licenca', fundo), selSit = $('#m-_situacao', fundo);
        if (selLic) selLic.addEventListener('change', () => { if (['livre', 'autorizada', 'precisa-original'].includes(selLic.value) && selSit.value === NAO_MUDAR) selSit.value = 'publicar'; });
        $('select', fundo)?.focus();
        const btFonte = $('#m-fonte-ir', fundo);
        if (btFonte) btFonte.onclick = () => trocarFonteArchive(col, caminhos, fundo, fechar);
        $('#m-aplicar', fundo).onclick = async () => {
            const escolhas = {};
            $$('select[data-k]', fundo).forEach(s => { if (s.value !== NAO_MUDAR) escolhas[s.dataset.k] = s.value; });
            $$('input[data-k]', fundo).forEach(s => { const v = s.value.trim(); if (v) escolhas[s.dataset.k] = v === '(apagar)' ? '' : v; });
            if (!Object.keys(escolhas).length) { $('#m-erros', fundo).innerHTML = 'Escolha pelo menos uma mudança.'; $('#m-erros', fundo).style.display = 'block'; return; }
            const btn = $('#m-aplicar', fundo);
            try {
                const r = await aplicarMassa(col, caminhos, escolhas, (n) => { btn.disabled = true; btn.textContent = `Lendo ${n}/${caminhos.length}…`; });
                if (!r.mudancas.length) {
                    btn.disabled = false; btn.textContent = 'Aplicar em ' + caminhos.length;
                    if (r.naoPublicados.length) { $('#m-erros', fundo).innerHTML = esc(`${r.naoPublicados.length === caminhos.length ? (caminhos.length === 1 ? 'Não pôde ser publicado' : 'Nenhum pôde ser publicado') : r.naoPublicados.length + ' não podem ser publicados'}: ${r.naoPublicados[0].msg}`); $('#m-erros', fundo).style.display = 'block'; return; }
                    aviso('Nada mudou: os itens já estavam assim.', 'ok'); fechar(); return;
                }
                await gravar(r.mudancas, `Studio: ${r.alterados} em ${col.nome} mudados de uma vez (${Object.keys(escolhas).map(k => k.replace('_situacao', 'situação')).join(', ')})`, btn);
                fechar();
                estado.sel.clear(); estado.selecionando = false;
                desenharArea();
                const partes = [`${r.alterados} ${r.alterados === 1 ? 'item mudado' : 'itens mudados'}`];
                if (r.publicados) partes.push(`${r.publicados} publicados`);
                if (r.movidos) partes.push(`${r.movidos} mudaram de console`);
                if (r.naoPublicados.length) partes.push(`${r.naoPublicados.length} ficaram como rascunho (${r.naoPublicados[0].msg})`);
                aviso(partes.join(' · '), r.naoPublicados.length ? '' : 'ok');
            } catch (e) {
                btn.disabled = false; btn.textContent = 'Tentar de novo';
                $('#m-erros', fundo).innerHTML = esc('Não deu: ' + e.message); $('#m-erros', fundo).style.display = 'block';
            }
        };
    }

    /** Aplica as escolhas e devolve as mudanças (sem gravar). Exposto para os testes. */
    // 🔗 troca o link dos jogos selecionados pelo arquivo de mesmo nome em outra coleção do archive.org
    async function trocarFonteArchive(col, caminhos, fundo, fechar) {
        const ent = $('#m-fonte', fundo).value.trim(), res = $('#m-fonte-res', fundo), btn = $('#m-fonte-ir', fundo);
        const id = C.idDoArchive(ent) || (/^[\w.-]+$/.test(ent) ? ent : '');
        if (!id) { res.textContent = 'Cole o link ou o nome (identificador) da coleção do archive.org.'; return; }
        btn.disabled = true; btn.textContent = 'Abrindo a coleção…';
        try {
            const r = await fetchExterno('https://archive.org/metadata/' + encodeURIComponent(id));
            if (!r.ok) throw new Error('o archive.org respondeu ' + r.status);
            const meta = await r.json();
            if (!meta || !meta.metadata) throw new Error('"' + id + '" não existe no archive.org');
            const pasta = C.pastaDoArchive(ent);
            const rs = C.restricaoArchive(meta, pasta);
            if (rs.restrito) throw new Error('🔒 essa coleção também é RESTRITA (pede login) — os jogos não abririam no app');
            const brutos = [];
            for (let i = 0; i < caminhos.length; i++) { btn.textContent = `Lendo ${i + 1}/${caminhos.length}…`; brutos.push(await estado.repo.ler(caminhos[i])); }
            const pares = C.parearArquivosArchive(brutos, meta, id, { pasta });
            const mudancas = [], sem = [];
            let exatos = 0;
            pares.forEach((p, i) => {
                const b = brutos[i];
                if (!p) { sem.push(b.nome || caminhos[i]); return; }
                if ((b.links || [])[0] === p.link) return;
                if (p.jeito === 'exato') exatos++;
                const novo = Object.assign({}, b, { links: [p.link], _romArquivo: p.arquivo.split('/').pop() });
                mudancas.push({ caminho: caminhos[i], conteudo: C.serializar(novo) });
            });
            if (!mudancas.length) { res.innerHTML = esc(`Nenhum jogo achou o arquivo nessa coleção (${sem.length} sem par).`); return; }
            if (!confirm(`Achei ${mudancas.length} de ${caminhos.length} jogos na coleção "${id}" (${exatos} com o nome idêntico, ${mudancas.length - exatos} pelo nome sem a região).\n${sem.length ? sem.length + ' ficam com o link antigo.\n' : ''}\nTrocar os links agora?`)) { res.textContent = 'Cancelado.'; return; }
            btn.textContent = 'Salvando…';
            await gravar(mudancas, `Studio: ${mudancas.length} jogos em ${col.nome} trocaram de fonte (archive.org/${id})`, btn);
            fechar(); estado.sel.clear(); estado.selecionando = false; desenharArea();
            aviso(`🔗 ${mudancas.length} jogos com link novo${sem.length ? ` · ${sem.length} sem par na coleção nova (continuam com o link antigo)` : ''}.`, sem.length ? '' : 'ok');
        } catch (e) { res.innerHTML = esc('Não deu: ' + e.message); }
        finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Procurar e trocar'; } }
    }

    async function aplicarMassa(col, caminhos, escolhas, progresso) {
        const lidos = new Array(caminhos.length);
        let feitos = 0, prox = 0;
        const trabalhar = async () => {
            while (prox < caminhos.length) {
                const i = prox++;
                lidos[i] = await estado.repo.ler(caminhos[i]);
                feitos++; if (progresso) progresso(feitos);
            }
        };
        await Promise.all(Array.from({ length: Math.min(6, caminhos.length) }, trabalhar));
        const ocupados = new Set(estado.indice.map(i => i.caminho));
        const r = { mudancas: [], alterados: 0, publicados: 0, movidos: 0, naoPublicados: [] };
        caminhos.forEach((caminho, i) => {
            const bruto = lidos[i];
            const item = C.normalizarItem(bruto, col);
            for (const [k, v] of Object.entries(escolhas)) {
                if (k === '_situacao') continue;
                if (k === 'soPC') { if (v === 'sim') item.soPC = true; else delete item.soPC; continue; }
                if (v === '') delete item[k]; else item[k] = v;
            }
            if (escolhas._situacao === 'rascunho') item._rascunho = true;
            if (escolhas._situacao === 'publicar') {
                const teste = Object.assign({}, item); delete teste._rascunho;
                const { erros } = C.validarItem(C.normalizarItem(teste, col), col, estado.config);
                if (erros.length) { item._rascunho = true; r.naoPublicados.push({ caminho, msg: erros[0] }); }
                else { if (item._rascunho) r.publicados++; delete item._rascunho; }
            }
            const final = C.normalizarItem(item, col);
            let destino = caminho;
            if (C.caminhoItem(col, final).split('/').slice(0, -1).join('/') !== caminho.split('/').slice(0, -1).join('/')) {
                const pasta = C.caminhoItem(col, final).replace(/[^/]+$/, '');
                const nomes = new Set([...ocupados].filter(c => c.startsWith(pasta) && !c.slice(pasta.length).includes('/')).map(c => c.slice(pasta.length).replace(/\.json$/, '')));
                const slugAtual = caminho.split('/').pop().replace(/\.json$/, '');
                destino = C.caminhoItem(col, final, C.slugLivre(slugAtual, nomes));
                ocupados.add(destino); ocupados.delete(caminho);
            }
            const texto = C.serializar(final);
            if (destino === caminho && texto === C.serializar(C.normalizarItem(bruto, col))) return;
            r.alterados++;
            if (destino !== caminho) { r.movidos++; r.mudancas.push({ caminho, conteudo: null }); }
            r.mudancas.push({ caminho: destino, conteudo: texto });
        });
        return r;
    }

    // ==================================================================
    // Formulário (gerado a partir de StudioCore.TIPOS)
    // ==================================================================
    // barra do app desenhada por cima do topo (📱 Simular navbar) — o topo do app começa embaixo dela
    const NAVBAR_SIM = '<div class="nav-sim" aria-hidden="true"><span class="ns-logo"><i>⚡</i><b>CARTOONZINE</b></span><span class="ns-menu"><em class="on">CARTOONS</em><em>ANIMES</em><em>DESENHOS 24H</em><em>FILMES</em><em>SÉRIES</em><s></s><em class="d" style="--c:#ec4899">GAMES</em><s></s><em class="d" style="--c:#22d3ee">IPTV</em><em class="d" style="--c:#8b5cf6">RADIOKÊ</em><em class="d" style="--c:#eab308">LIVROS</em><s></s><em class="d" style="--c:#f97316">LOJA</em></span><span class="ns-dir"><u>🔍</u><span class="ns-conta"><i>M</i>MINHA CONTA</span><u class="ns-sair">⇥</u></span></div>';
    const navbarSim = () => { try { return localStorage.getItem('cz-navbar-sim') !== '0'; } catch (e) { return true; } };
    function campoHtml(c, valor, prefixo = 'f', item) {
        const id = prefixo + '-' + c.k;
        const obr = c.obrigatorio ? ' <span class="obr">*</span>' : '';
        const dica = c.dica ? `<div class="dica">${esc(c.dica)}</div>` : '';
        const rot = `<label class="rot" for="${id}">${esc(c.rotulo)}${obr}</label>`;
        switch (c.tipo) {
            case 'textarea':
                return `<div class="cheio">${rot}<textarea class="campo" id="${id}" data-k="${c.k}" rows="4">${esc(valor || '')}</textarea>${dica}</div>`;
            case 'links': {
                // jogos: botão "Link test" abre o link numa janela para ver se o jogo carrega antes de editar
                const teste = prefixo === 'f' && colecaoAtual().tipo === 'jogo'
                    ? `<div class="linha-teste-link"><button type="button" class="btn fantasma" data-teste-link="${id}">🔗 Link test</button><span class="dica">abre o link numa janela para ver se o jogo abre ou está quebrado</span></div>` : '';
                return `<div class="cheio">${rot}<textarea class="campo" id="${id}" data-k="${c.k}" rows="2" placeholder="https://…  (um por linha)">${esc((valor || []).join('\n'))}</textarea>${teste}${dica}</div>`;
            }
            case 'lista':
                return `<div>${rot}<input class="campo" id="${id}" data-k="${c.k}" value="${esc((valor || []).join(', '))}">${dica}</div>`;
            case 'bool':
                return `<div><label class="check"><input type="checkbox" id="${id}" data-k="${c.k}" ${valor ? 'checked' : ''}> ${esc(c.rotulo)}</label>${dica}</div>`;
            case 'escolha': {
                if (c.opcoesDe === 'marcas') marcasEmUso();
                const ops = c.opcoes ? c.opcoes.map(v => ({ v, r: v || '—' })) : C.opcoesDe(c.opcoesDe, estado.config, colecaoAtual());
                if (c.livre) {
                    return `<div>${rot}<input class="campo" id="${id}" data-k="${c.k}" list="${id}-l" value="${esc(valor || '')}">
                      <datalist id="${id}-l">${ops.map(o => `<option value="${esc(o.v)}">`).join('')}</datalist>${dica}</div>`;
                }
                const tem = ops.some(o => o.v === valor);
                return `<div>${rot}<select class="campo" id="${id}" data-k="${c.k}">
                    ${c.opcoes ? '' : '<option value="">— escolha —</option>'}
                    ${!tem && valor ? `<option value="${esc(valor)}" selected>${esc(valor)}</option>` : ''}
                    ${ops.map(o => `<option value="${esc(o.v)}" ${o.v === valor ? 'selected' : ''}>${esc(o.r)}</option>`).join('')}
                  </select>${dica}</div>`;
            }
            case 'numero':
                return `<div>${rot}<input class="campo" id="${id}" data-k="${c.k}" type="number" inputmode="numeric" value="${esc(valor || '')}">${dica}</div>`;
            case 'url':
                return `<div>${rot}<input class="campo" id="${id}" data-k="${c.k}" type="url" placeholder="https://…" value="${esc(valor || '')}">${dica}
                  ${c.imagem && valor ? `<img class="previa-img" src="${esc(valor)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</div>`;
            case 'temporadas':
                return `<div class="cheio" id="temporadas-box"></div>`;
            case 'seletorFundo': {
                // vazio = automático: com banner aparece 🎞️ Banner marcado; 🖼️ Capa só quando escolhida à mão
                const ban = valor === 'banner' || (valor !== 'capa' && !!(item && item.banner)), ok = !!(item && item.bannerOk);
                return `<div class="cheio">${rot}<div class="pos-topo"><div class="seg-fundo" role="radiogroup" aria-label="${esc(c.rotulo)}">
                    <label><input type="radio" name="${id}" data-k="${c.k}" value="capa" ${ban ? '' : 'checked'}><span>🖼️ Capa</span></label>
                    <label><input type="radio" name="${id}" data-k="${c.k}" value="banner" ${ban ? 'checked' : ''}><span>🎞️ Banner</span></label>
                  </div><div class="pos-ferr"><label class="pos-ok" title="Marque quando o banner do topo estiver no lugar: o card ganha a bolinha verde"><input type="checkbox" class="pos-ok-in" ${ok ? 'checked' : ''}><i class="led"></i>Banner ajustado</label><label class="pos-nav" title="Mostra a barra do app por cima do topo, para posicionar a imagem"><input type="checkbox" class="pos-nav-in" ${navbarSim() ? 'checked' : ''}>📱 Simular navbar</label></div></div>${dica}</div>`;
            }
            case 'posicao': {
                // prévia do fundo do topo do app (mesmo corte e degradê); ligarPosicoes() desenha e cuida do arraste
                const n = Number.isFinite(parseFloat(valor)) ? Math.round(parseFloat(valor)) : '';
                return `<div class="cheio pos-campo" data-de="${esc(c.de || 'capa')}">${rot}
                  <div class="pos-quadro" title="Arraste a imagem para cima ou para baixo"><div class="pos-img"></div><div class="pos-degrade"></div>${NAVBAR_SIM}<span class="pos-sem">Coloque a imagem (capa ou banner) para ajustar</span></div>
                  <div class="dica pos-aviso" hidden>Este item ainda não tem banner: o app usa a capa.</div>
                  <div class="pos-linha"><span class="dica">topo</span><input type="range" class="pos-barra" min="0" max="100" step="1" value="${n === '' ? 50 : n}" aria-label="${esc(c.rotulo)}"><span class="dica">pé</span>
                    <input class="campo pos-num" id="${id}" data-k="${c.k}" type="number" min="0" max="100" inputmode="numeric" placeholder="centro" value="${n}"><span class="dica">%</span>
                    <button type="button" class="btn fantasma pos-centro">Centro</button></div>${dica}</div>`;
            }
            default:
                return `<div>${rot}<input class="campo" id="${id}" data-k="${c.k}" value="${esc(valor || '')}">${dica}</div>`;
        }
    }

    function lerCampos(raiz, campos) {
        const out = {};
        for (const c of campos) {
            if (c.tipo === 'seletorFundo') {
                const r = raiz.querySelector(`[data-k="${c.k}"]:checked`);
                // 'capa' só fica gravado se houver banner (senão é o automático: quando o banner chegar, ele vira o fundo)
                const temBanner = !!((raiz.querySelector('[data-k="banner"]:not([type="radio"])') || {}).value || '').trim();
                if (r && r.value === 'banner') out[c.k] = 'banner';
                else if (r && r.value === 'capa' && temBanner) out[c.k] = 'capa';
                const ok = raiz.querySelector('.pos-ok-in'); if (ok && ok.checked) out.bannerOk = true;
                continue;
            }
            const e = raiz.querySelector(`[data-k="${c.k}"]`);
            if (!e) continue;
            if (c.tipo === 'bool') { if (e.checked) out[c.k] = true; continue; }
            const v = e.value.trim();
            if (!v) continue;
            if (c.tipo === 'links') out[c.k] = v.split(/\s+/).filter(Boolean);
            else if (c.tipo === 'lista') out[c.k] = C.lista(v);
            else if (c.tipo === 'numero') out[c.k] = parseInt(v, 10);
            else if (c.tipo === 'posicao') { const n = parseInt(v, 10); if (Number.isFinite(n)) out[c.k] = Math.max(0, Math.min(100, n)); }
            else out[c.k] = v;
        }
        return out;
    }

    // ------------------------------------------------------------------
    // Posição da capa no fundo do topo (campo "posicao"): prévia + barra + arrastar
    // ------------------------------------------------------------------
    function ligarPosicoes(form) {
        const lim = (n) => Math.max(0, Math.min(100, Math.round(n)));
        const pintar = () => form.querySelectorAll('.pos-campo').forEach(b => {
            // a imagem escolhida no seletor (Capa | Banner); banner vazio = usa a capa, igual ao app
            const valor = (k) => { const e = form.querySelector(`[data-k="${k}"]:not([type="radio"])`); return e ? e.value.trim() : ''; };
            const escolha = form.querySelector('[data-k="fundoImagem"]:checked');
            const querBanner = escolha && escolha.value === 'banner';
            const url = (querBanner && valor('banner')) || valor(b.dataset.de);
            const aviso = b.querySelector('.pos-aviso');
            if (aviso) aviso.hidden = !(querBanner && !valor('banner'));
            const num = b.querySelector('.pos-num'), barra = b.querySelector('.pos-barra'), img = b.querySelector('.pos-img');
            const y = num.value === '' ? 50 : lim(parseFloat(num.value) || 0);
            img.style.backgroundImage = url ? `url("${url.replace(/"/g, '%22')}")` : 'none';
            img.style.backgroundPosition = `center ${y}%`;
            barra.value = y;
            b.classList.toggle('pos-vazio', !url);
        });
        const marcarOk = () => { const ok = form.querySelector('.pos-ok-in'); if (ok) ok.checked = true; };
        const navbar = () => { const n = form.querySelector('.pos-nav-in'); form.classList.toggle('com-navbar', !n || n.checked); };
        if (!form._posLigado) {
            form._posLigado = true;
            form.addEventListener('input', (e) => {
                if (e.target.classList && e.target.classList.contains('pos-barra')) e.target.closest('.pos-campo').querySelector('.pos-num').value = e.target.value;
                if (e.target.classList && (e.target.classList.contains('pos-barra') || e.target.classList.contains('pos-num'))) marcarOk();
                if (e.target.classList && e.target.classList.contains('pos-nav-in')) { try { localStorage.setItem('cz-navbar-sim', e.target.checked ? '1' : '0'); } catch (x) { /* */ } navbar(); }
                pintar();
            });
            form.addEventListener('click', (e) => {
                const bt = e.target.closest && e.target.closest('.pos-centro');
                if (bt) { bt.closest('.pos-campo').querySelector('.pos-num').value = ''; marcarOk(); pintar(); }
            });
            form.addEventListener('pointerdown', (e) => {
                const q = e.target.closest && e.target.closest('.pos-quadro');
                if (!q || q.closest('.pos-campo').classList.contains('pos-vazio')) return;
                e.preventDefault();
                const num = q.closest('.pos-campo').querySelector('.pos-num');
                const y0 = e.clientY, v0 = num.value === '' ? 50 : lim(parseFloat(num.value) || 0);
                try { q.setPointerCapture(e.pointerId); } catch (err) { /* */ }
                q.classList.add('arrastando');
                // arrastar para baixo puxa a imagem para baixo → aparece a parte de CIMA (porcentagem menor)
                const mover = (ev) => { num.value = lim(v0 - (ev.clientY - y0) / q.clientHeight * 100); marcarOk(); pintar(); };
                const fim = () => { q.classList.remove('arrastando'); q.removeEventListener('pointermove', mover); q.removeEventListener('pointerup', fim); q.removeEventListener('pointercancel', fim); };
                q.addEventListener('pointermove', mover); q.addEventListener('pointerup', fim); q.addEventListener('pointercancel', fim);
            });
        }
        navbar();
        pintar();
    }

    // ------------------------------------------------------------------
    // Editor de temporadas
    // ------------------------------------------------------------------
    function editorTemporadas(box, temporadas) {
        let temps = JSON.parse(JSON.stringify(temporadas || []));
        function desenhar() {
            const total = temps.reduce((n, t) => n + t.episodios.length, 0);
            box.innerHTML = `
              <label class="rot">Temporadas e episódios ${total ? `<span class="dica" style="display:inline">· ${temps.length} temp. · ${total} ep.</span>` : ''}</label>
              <div class="dica">Filme ou desenho avulso? Deixe sem temporadas e use o campo de link lá em cima.</div>
              ${temps.map((t, ti) => `
                <div class="temporada">
                  <header><b>Temporada <input class="campo" style="width:70px;display:inline-block;padding:4px 8px" type="number" value="${t.numero}" data-tnum="${ti}" aria-label="Número da temporada"></b>
                    ${t.capa ? `<img src="${esc(t.capa)}" alt="" style="width:30px;height:44px;object-fit:cover;border-radius:4px;vertical-align:middle" onerror="this.style.display='none'">` : ''}
                    <input class="campo" style="width:220px;display:inline-block;padding:4px 8px" value="${esc(t.capa || '')}" placeholder="🖼 Capa da temporada (opcional)" data-tcapa="${ti}" aria-label="Capa da temporada" title="Imagem vertical da temporada. Vazio = o ✨ Preencher automaticamente busca no TMDB; sem capa, o app usa a da série">
                    <button type="button" class="btn mini" data-addep="${ti}">+ Episódio</button>
                    <button type="button" class="btn mini perigo" data-deltemp="${ti}">Remover</button></header>
                  ${t.episodios.map((e, ei) => `
                    <div class="ep">
                      <input class="campo" type="number" value="${e.numero}" data-en="${ti}:${ei}" aria-label="Número do episódio">
                      <input class="campo tit" value="${esc(e.titulo || '')}" placeholder="Título (opcional)" data-et="${ti}:${ei}" aria-label="Título do episódio">
                      <input class="campo" value="${esc((e.links || []).join(' '))}" placeholder="https://… (link; reservas separados por espaço)" data-el="${ti}:${ei}" aria-label="Link do episódio">
                      <button type="button" class="x" data-delep="${ti}:${ei}" aria-label="Remover episódio">×</button>
                    </div>`).join('')}
                </div>`).join('')}
              <div class="linha-acoes" style="margin-top:10px">
                <button type="button" class="btn mini" id="add-temp">+ Temporada</button>
                <button type="button" class="btn mini" id="colar-eps">📋 Colar vários episódios</button>
                <button type="button" class="btn mini" id="pasta-eps" title="Link de uma PASTA do archive.org (…/download/item/Temporada 2/): vira uma temporada com todos os episódios dela">📂 Temporada por pasta (archive.org)</button>
              </div>
              <div id="pasta-box" hidden style="margin-top:10px">
                <textarea class="campo" id="pasta-txt" rows="3" placeholder="Cole o link de cada pasta, um por linha. Ex.:&#10;https://archive.org/download/20230428_20230428_1814/G-Force%20Parte%2001/&#10;https://archive.org/download/20230428_20230428_1814/G-Force%20Parte%2002/"></textarea>
                <div class="dica">Cada pasta vira uma temporada. O número sai do nome da pasta (Parte 02 → temporada 2, Temporada 3 → 3); sem número, entra depois da última. O link do item inteiro também serve: as pastas numeradas viram as temporadas.</div>
                <div class="linha-acoes"><button type="button" class="btn mini principal" id="pasta-ok">Importar temporada(s)</button></div>
              </div>
              <div id="colar-box" hidden style="margin-top:10px">
                <textarea class="campo" id="colar-txt" rows="5" placeholder="Cole links (um por linha), mensagens do @CZStreamBot ou 'Nome S01E03 | link'. Temporada/episódio saem do nome do arquivo; sem número, entram em ordem."></textarea>
                <div class="linha-acoes"><button type="button" class="btn mini principal" id="colar-ok">Adicionar episódios</button></div>
              </div>`;
            const sync = () => {
                $$('[data-tnum]', box).forEach(i => { temps[+i.dataset.tnum].numero = parseInt(i.value, 10) || 1; });
                $$('[data-tcapa]', box).forEach(i => { const v = i.value.trim(); if (v) temps[+i.dataset.tcapa].capa = v; else delete temps[+i.dataset.tcapa].capa; });
                $$('[data-en]', box).forEach(i => { const [a, b] = i.dataset.en.split(':'); temps[a].episodios[b].numero = parseInt(i.value, 10) || 1; });
                $$('[data-et]', box).forEach(i => { const [a, b] = i.dataset.et.split(':'); const v = i.value.trim(); if (v) temps[a].episodios[b].titulo = v; else delete temps[a].episodios[b].titulo; });
                $$('[data-el]', box).forEach(i => { const [a, b] = i.dataset.el.split(':'); temps[a].episodios[b].links = i.value.split(/\s+/).filter(Boolean); });
            };
            box.oninput = sync;
            $$('[data-addep]', box).forEach(b => b.onclick = () => {
                sync(); const t = temps[+b.dataset.addep];
                t.episodios.push({ numero: t.episodios.reduce((m, e) => Math.max(m, e.numero), 0) + 1, links: [] });
                desenhar();
            });
            $$('[data-deltemp]', box).forEach(b => b.onclick = () => {
                sync(); const t = temps[+b.dataset.deltemp];
                if (t.episodios.length && !confirm(`Remover a temporada ${t.numero} e seus ${t.episodios.length} episódios?`)) return;
                temps.splice(+b.dataset.deltemp, 1); desenhar();
            });
            $$('[data-delep]', box).forEach(b => b.onclick = () => { sync(); const [a, i] = b.dataset.delep.split(':'); temps[a].episodios.splice(i, 1); desenhar(); });
            $('#add-temp', box).onclick = () => { sync(); temps.push({ numero: temps.reduce((m, t) => Math.max(m, t.numero), 0) + 1, episodios: [] }); desenhar(); };
            $('#colar-eps', box).onclick = () => { $('#colar-box', box).hidden = false; $('#colar-txt', box).focus(); };
            $('#pasta-eps', box).onclick = () => { $('#pasta-box', box).hidden = false; $('#pasta-txt', box).focus(); };
            $('#pasta-ok', box).onclick = async () => {
                sync();
                const links = $('#pasta-txt', box).value.split(/\s*\n\s*/).map(x => x.trim()).filter(u => C.idDoArchive(u));
                if (!links.length) { aviso('Cole o link de uma pasta do archive.org (…/download/<item>/<pasta>/).', 'ruim'); return; }
                const bt = $('#pasta-ok', box); bt.disabled = true; bt.textContent = 'Importando…';
                const feitos = [];
                try {
                    for (const u of links) {
                        const pasta = C.pastaDoArchive(u);
                        let tn = pasta ? C.temporadaDaPasta(pasta) : null;
                        // pasta sem número: depois da última temporada (a mesma pasta de novo só completa: link repetido não entra)
                        if (pasta && !tn) tn = temps.filter(t => t.episodios.length).reduce((m, t) => Math.max(m, t.numero), 0) + 1;
                        const it = await C.importarArchive(u, fetchExterno, pasta ? { pasta, temporada: tn } : {});
                        const novas = it.temporadas && it.temporadas.length ? it.temporadas
                            : (it.links && it.links.length ? [{ numero: tn || 1, episodios: [{ numero: 1, links: it.links }] }] : []);
                        if (!novas.length) { feitos.push(`${pasta || u}: nenhum vídeo`); continue; }
                        temps = C.mesclarItem({ temporadas: temps }, { temporadas: novas }).temporadas;
                        novas.forEach(t => feitos.push(`T${t.numero}: ${t.episodios.length} ep.`));
                    }
                    temps.sort((a, b) => a.numero - b.numero);
                    aviso('Importado do archive.org — ' + feitos.join(' · ') + '. Confira antes de salvar.', 'ok');
                    desenhar();
                } catch (e) { aviso('Não deu para importar: ' + e.message, 'ruim'); bt.disabled = false; bt.textContent = 'Importar temporada(s)'; }
            };
            $('#colar-ok', box).onclick = () => {
                sync();
                const entradas = C.lerTextoColado($('#colar-txt', box).value);
                if (!entradas.length) { aviso('Não achei nenhum link no texto.', 'ruim'); return; }
                const novo = { temporadas: [] };
                const ultima = temps.length ? temps[temps.length - 1].numero : 1;
                const colocar = (tn, en, e, titulo) => {
                    let t = novo.temporadas.find(x => x.numero === tn);
                    if (!t) { t = { numero: tn, episodios: [] }; novo.temporadas.push(t); }
                    t.episodios.push(C.limparVazios({ numero: en, titulo, links: e.links }));
                };
                // 1º os que dizem o número (S01E03, 1x03, Episódio 3)...
                const semNumero = [];
                for (const e of entradas) {
                    if (e.episodio !== undefined) colocar(e.temporada || 1, e.episodio, e, e.tituloEpisodio);
                    else semNumero.push(e);
                }
                // ...depois os outros, em ordem, depois do último episódio da última temporada
                const ocupados = [].concat(temps, novo.temporadas).filter(t => t.numero === ultima).flatMap(t => t.episodios.map(e => e.numero));
                let proximo = ocupados.length ? Math.max(...ocupados) + 1 : 1;
                for (const e of semNumero) colocar(ultima, proximo++, e, e.nome);
                temps = C.mesclarItem({ temporadas: temps }, novo).temporadas;
                aviso(`${entradas.length} episódio(s) adicionados.`, 'ok');
                desenhar();
            };
        }
        desenhar();
        return () => { box.oninput && box.oninput(); return temps.filter(t => t.episodios.length); };
    }

    // ------------------------------------------------------------------
    // Gaveta do editor
    // ------------------------------------------------------------------
    /**
     * Jogos: atalhos para ajustar as artes à mão.
     *  • "Ver no ScreenScraper": a página do jogo no site (todas as caixas, logos, fanarts, telas…);
     *    sem o número do jogo (_ssId), uma busca pelo nome.
     *  • "Arquivos baixados": o release "midia-jogos" com tudo que o robô baixou.
     *  • miniaturas das artes atuais do jogo (clique abre a imagem / o vídeo).
     */
    function barraJogo(item) {
        const repo = (estado.repo && estado.repo.repo) || 'cartoonzine/cartoonzine-studio';
        const ssUrl = item._ssId > 0
            ? 'https://www.screenscraper.fr/gameinfos.php?gameid=' + encodeURIComponent(item._ssId)
            : 'https://www.google.com/search?q=' + encodeURIComponent('site:screenscraper.fr ' + (item.nome || ''));
        const artes = [['capa', 'Capa'], ['logo', 'Logo'], ['banner', 'Banner'], ['previa', 'Tela de prévia'], ['video', 'Vídeo (snap)']]
            .filter(([k]) => item[k]);
        const mini = ([k, rotulo]) => {
            const u = esc(item[k]);
            const vis = k === 'video'
                ? '<span style="display:flex;align-items:center;justify-content:center;height:100%;font-size:26px">▶</span>'
                : `<img src="${u}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:${k === 'logo' ? 'contain' : 'cover'}">`;
            return `<a href="${u}" target="_blank" rel="noopener" title="${esc(rotulo)} — abrir em outra aba"
                       style="display:flex;flex-direction:column;gap:4px;width:${k === 'capa' ? 70 : 120}px;text-decoration:none;color:inherit">
                       <span style="display:block;height:96px;border-radius:8px;overflow:hidden;background:${k === 'logo' ? 'repeating-conic-gradient(#2a2d36 0 25%, #1c1f27 0 50%) 0 0/14px 14px' : '#111'};border:1px solid rgba(255,255,255,.12)">${vis}</span>
                       <small class="dica" style="text-align:center">${esc(rotulo)}</small></a>`;
        };
        return `
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">
              <button type="button" class="btn mini principal" id="ed-ss" title="Abre ao lado as artes do ScreenScraper deste jogo: clique numa e ela entra no campo na hora">🎨 ScreenScraper manual</button>
              <a class="btn mini" style="text-decoration:none" href="${esc(ssUrl)}" target="_blank" rel="noopener" title="Abre a página do jogo no ScreenScraper (faça login lá para baixar as imagens)">🔎 ${item._ssId > 0 ? 'Ver no ScreenScraper' : 'Procurar no ScreenScraper'}</a>
              <a class="btn mini fantasma" style="text-decoration:none" href="https://github.com/${esc(repo)}/releases/tag/midia-jogos" target="_blank" rel="noopener" title="Tudo que o robô baixou do ScreenScraper — e onde você pode anexar imagens suas">📦 Arquivos baixados</a>
            </div>
            ${artes.length ? `<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:12px;align-items:flex-start">${artes.map(mini).join('')}</div>` : ''}
            <div class="dica" style="margin-top:8px">Para trocar uma arte: baixe a imagem no ScreenScraper, anexe em "Arquivos baixados" (✏️ Edit → arraste o arquivo → Update release), copie o link do arquivo e cole no campo abaixo. O robô nunca troca um link que você pôs à mão.</div>`;
    }
    /**
     * 🎨 ScreenScraper manual (editor do jogo): painel ao lado com as artes do jogo no ScreenScraper.
     * Clicou numa imagem → o Studio baixa, guarda no repositório (midia/jogos/…) e põe o link no campo NA HORA
     * (como colar um link). O link do ScreenScraper (tem senha) nunca é salvo. Vídeo, ou se o download falhar:
     * a arte fica 📌 fixada no jogo e o robô baixa na próxima rodada.
     */
    const CAMPO_DO_FORM = { capa: 'capa', logo: 'bannerLogo', banner: 'banner', previa: 'previa', cartucho: 'cartucho', caixa3d: 'caixa3d', video: 'video' };
    async function abrirPainelSS(fundo, form, item, col, caminho) {
        let painel = $('.gaveta-ss', fundo);
        if (painel) { painel.remove(); return; }
        painel = document.createElement('div');
        painel.className = 'gaveta gaveta-ss';
        painel.innerHTML = `<h2>🎨 ScreenScraper</h2><div class="caminho">${esc(item.nome || '')}</div><div class="dica" style="margin:8px 0">Clique numa arte: ela entra no campo <b>na hora</b>; a imagem (e o vídeo) é guardada junto quando você Salvar (1 commit só; o vídeo demora um pouco mais). Borda verde = escolhida.</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px"><button type="button" class="btn principal" id="ss-tudo" title="Escolhe sozinho capa, logo, banner, tela de prévia, cartucho, caixa 3D e vídeo pelo 🎨 Estilo das artes do console">⚡ Colocar tudo (pelo estilo)</button></div><div id="ss-corpo"><div class="dica">Buscando no ScreenScraper…</div></div>
            <div class="linha-acoes"><button type="button" class="btn fantasma" id="ss-fechar">Fechar o painel</button></div>`;
        fundo.insertBefore(painel, fundo.firstChild);
        $('#ss-fechar', painel).onclick = () => painel.remove();
        const corpo = $('#ss-corpo', painel);
        const ss = chaves().screenscraper;
        if (!ss || !ss.dev) { corpo.innerHTML = '<div class="dica">Preencha o ScreenScraper em 🔑 Chaves (Dev ID, Dev password, usuário e senha).</div>'; return; }
        let jeu = null;
        try { jeu = item._ssId > 0 ? await C.jeuPorIdScreenScraper(item._ssId, ss, fetchExterno) : await C.buscarJogoScreenScraper(item.nome, ss, fetchExterno, item.console); }
        catch (e) { corpo.innerHTML = `<div class="dica">Não deu: ${esc(e.message)}</div>`; return; }
        if (!jeu) { corpo.innerHTML = '<div class="dica">Esse jogo não foi achado no ScreenScraper pelo nome. Confira o nome ou use "Ver no ScreenScraper".</div>'; return; }
        const valorCampo = (campo) => { const el = $(`[data-k="${CAMPO_DO_FORM[campo]}"]`, form); return el ? el.value : ''; };
        const mini = (u, w, h) => { try { const x = new URL(u); x.searchParams.set('maxwidth', w); x.searchParams.set('maxheight', h); return x.toString(); } catch (er) { return u; } };
        const desenhar = () => {
            corpo.innerHTML = Object.entries(C.ARTES_SS).map(([campo, a]) => {
                const ms = (jeu.medias || []).filter(m => a.tipos[m.type] && m.url);
                const atualMd5 = item['_ssMd5_' + campo];
                if (!ms.length) return `<div class="rot" style="margin-top:12px">${esc(a.rotulo)}</div><div class="dica">nenhuma no ScreenScraper</div>`;
                const alto = campo === 'capa' || campo === 'cartucho' || campo === 'caixa3d' ? 120 : 70;
                return `<div class="rot" style="margin-top:12px">${esc(a.rotulo)}</div><div style="display:flex;gap:8px;flex-wrap:wrap">${ms.map((m, k) => {
                    const ok = (pend[campo] && pend[campo].m === m) || (!pend[campo] && atualMd5 && m.md5 === atualMd5);
                    const img = /^video/.test(m.type) ? `<div style="height:${alto}px;width:100px;display:flex;align-items:center;justify-content:center;font-size:28px">▶</div>`
                        : `<img src="${esc(mini(m.url, 300, 300))}" alt="" loading="lazy" referrerpolicy="no-referrer" style="height:${alto}px;max-width:200px;object-fit:contain;display:block">`;
                    return `<button type="button" class="btn" data-c="${campo}" data-k="${k}" style="padding:4px;flex-direction:column;height:auto;${ok ? 'outline:3px solid #22c55e;' : ''}">${img}<span style="font-size:11px">${esc(a.tipos[m.type])} · ${esc(C.REGIOES_SS[m.region || 'wor'] || m.region || '')}</span></button>`;
                }).join('')}</div>`;
            }).join('') + '<div id="ss-msg" class="dica" style="margin-top:12px"></div>';
            $$('[data-c]', corpo).forEach(b => b.onclick = () => escolher(b));
        };
        const msg = (t) => { const el = $('#ss-msg', corpo); if (el) el.textContent = t; };
        const fixar = (campo, m, motivo) => {
            item._artesFixas = Object.assign({}, item._artesFixas || {}, { [campo]: { tipo: m.type, regiao: m.region || 'wor', md5: m.md5 || '' } });
            item._estiloArtesEm = new Date().toISOString();
            msg(`📌 ${C.ARTES_SS[campo].rotulo}: ${motivo} Ficou fixada no jogo — salve, e o robô baixa essa arte na próxima rodada.`);
        };
        // ⚡ RÁPIDO: o clique só põe o link no campo (na hora) e começa a baixar em segundo plano;
        //    as imagens vão para o GitHub junto com o jogo quando você clica em Salvar (um commit só).
        const pend = fundo._ssPend || (fundo._ssPend = {});          // campo → { url, arq, p (Promise do base64), m } — sobrevive a fechar/abrir o painel
        const modoGit = estado.repo && estado.repo.modo === 'github';
        const baseArq = (caminho || ('conteudo/' + col.id + '/' + C.slugify(item.nome || 'jogo') + '.json')).replace(/^conteudo\//, '').replace(/\.json$/, '');
        const baixar = async (campo, m) => {
            const tam = campo === 'banner' || campo === 'previa' ? [1920, 1080] : campo === 'logo' ? [800, 400] : [600, 900];
            const r = await fetchExterno(mini(m.url, tam[0], tam[1]));
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const blob = await r.blob();
            if (blob.size < 1024) throw new Error('veio vazio');
            if (blob.size > 45 * 1024 * 1024) throw new Error('vídeo grande demais para o navegador (' + Math.round(blob.size / 1048576) + ' MB)');
            return new Promise((ok, falha) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = falha; fr.readAsDataURL(blob); });
        };
        const aplicar = (campo, m, silencioso) => {
            const el = $(`[data-k="${CAMPO_DO_FORM[campo]}"]`, form);
            if (!el || !modoGit) { fixar(campo, m, 'neste modo o Studio não guarda arquivos.'); return false; }
            const ehVideo = /^video/.test(m.type);
            const ext = ehVideo ? 'mp4' : /png/i.test(m.format || '') ? 'png' : /jpe?g/i.test(m.format || '') ? 'jpg' : /webp/i.test(m.format || '') ? 'webp' : 'png';
            const arq = `midia/jogos/${baseArq}--${campo}-${String(m.md5 || Date.now()).slice(0, 6)}.${ext}`;
            const [dono, nomeRepo] = String(estado.repo.repo).split('/');
            // 🎬 vídeo: pelo GitHub Pages (entrega como vídeo de verdade; o raw manda como arquivo genérico)
            const url = ehVideo ? `https://${dono}.github.io/${nomeRepo}/${arq.split('/').map(encodeURIComponent).join('/')}`
                : `https://raw.githubusercontent.com/${estado.repo.repo}/${estado.repo.branch}/${arq.split('/').map(encodeURIComponent).join('/')}`;
            const p = baixar(campo, m); p.catch(() => {});
            pend[campo] = { url, arq, p, m };
            el.value = url;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            let pv = el.parentElement.querySelector('.previa-img');
            if (ehVideo) { if (pv) pv.remove(); }
            else {
                if (!pv) { pv = document.createElement('img'); pv.className = 'previa-img'; pv.referrerPolicy = 'no-referrer'; el.insertAdjacentElement('afterend', pv); }
                pv.src = mini(m.url, 600, 600);                   // prévia na hora (só na tela; o link com senha não é salvo)
            }
            const det = el.closest('details'); if (det) det.open = true;
            item['_ssMd5_' + campo] = m.md5 || '';
            if (item._artesFixas) delete item._artesFixas[campo];
            if (!silencioso) msg(`✅ ${C.ARTES_SS[campo].rotulo} no campo. Vai para o GitHub junto quando você Salvar.`);
            return true;
        };
        const escolher = (b) => {
            const campo = b.dataset.c, m = (jeu.medias || []).filter(x => C.ARTES_SS[campo].tipos[x.type] && x.url)[+b.dataset.k];
            if (!m) return;
            aplicar(campo, m);
            desenhar();
        };
        $('#ss-tudo', painel).onclick = async () => {
            let estilos = {};
            try { estilos = await estado.repo.ler('estilos-artes.json') || {}; } catch (e) { /* padrão */ }
            const esc2 = C.midiasDoJogo(jeu, estilos, Object.assign({}, item, { console: item.console || (($('[data-k="console"]', form) || {}).value) }));
            const feitos = [];
            for (const campo of Object.keys(C.ARTES_SS)) {
                const m = esc2[campo]; if (!m) continue;
                const el = $(`[data-k="${CAMPO_DO_FORM[campo]}"]`, form);
                if (el && el.value && !/screenscraper|steamgriddb|archive\.org\/services\/img|\/releases\/download\/midia-jogos/i.test(el.value) && !pend[campo]) continue;   // não troca o que você pôs à mão
                if (aplicar(campo, m, true)) feitos.push(C.ARTES_SS[campo].rotulo);
            }
            desenhar();
            msg(feitos.length ? `⚡ ${feitos.join(' · ')} — no jogo. Clique em Salvar.` : 'Nada novo: o jogo já tem as artes (ou o ScreenScraper não tem).');
        };
        // chamado pelo Salvar do editor: espera os downloads e devolve os arquivos para o mesmo commit
        fundo._ssPendentes = async (novo) => {
            const out = [];
            for (const [campo, pd] of Object.entries(pend)) {
                const k = CAMPO_DO_FORM[campo];
                if (novo[k] !== pd.url) continue;                      // trocou de ideia (apagou/colou outro link)
                try { out.push({ caminho: pd.arq, base64: await pd.p }); }
                catch (e) {                                            // não baixou: fica fixada para o robô
                    delete novo[k];
                    novo._artesFixas = Object.assign({}, novo._artesFixas || {}, { [campo]: { tipo: pd.m.type, regiao: pd.m.region || 'wor', md5: pd.m.md5 || '' } });
                    novo._estiloArtesEm = new Date().toISOString();
                    aviso(`📌 ${C.ARTES_SS[campo].rotulo}: não deu para baixar aqui — o robô baixa na próxima rodada.`, '');
                }
            }
            return out;
        };
        desenhar();
    }
    // ---------- 🎬 vídeos: ▶ testar e ⚠ "já existe" (Studio, Sidechain) ----------
    let indiceObras = null;
    async function obrasDoSidechain() {
        if (indiceObras) return indiceObras;
        try { indiceObras = await estado.repo.ler('listas/indice-obras.json'); } catch (e) { indiceObras = { tmdb: {}, nome: {} }; }
        return indiceObras || (indiceObras = { tmdb: {}, nome: {} });
    }
    function chaveTmdb(t, col) {
        const m = String(t || '').match(/(movie|tv)\D+(\d+)/i);
        if (m) return m[1].toLowerCase() + ':' + m[2];
        const d = String(t || '').match(/^\d+$/);
        return d ? (/serie|anime|cartoon|desenho/i.test(col.id) ? 'tv:' : 'movie:') + d[0] : '';
    }
    function ligarVideoEditor(fundo, form, lerItem, col, caminho, salvarDesligado, fechar) {
        // ▶ testador (o mesmo do Sidechain)
        const det = $('#ed-teste', fundo), tela = $('#ed-teste-tela', fundo), lista = $('#ed-teste-links', fundo);
        const T = window.CZLinkEdit && CZLinkEdit.testador;
        const pintarLinks = () => {
            const it = lerItem(), ls = (it.links || []).filter(Boolean);
            if (!T) { lista.innerHTML = '<span class="dica">O testador vem do Link Edit (recarregue a página com Ctrl+F5).</span>'; return; }
            if (!ls.length) { lista.innerHTML = '<span class="dica">Coloque o link do vídeo no campo de link para testar. (Série: teste pelos episódios no Link Edit.)</span>'; return; }
            lista.innerHTML = ls.map((u, i) => { let h = ''; try { h = new URL(u).host; } catch (e) { h = u.slice(0, 30); } return `<button type="button" class="btn mini" data-tocar="${i}">▶ ${i === 0 ? 'principal' : 'reserva ' + i} · ${esc(h)}</button>`; }).join('');
            $$('[data-tocar]', lista).forEach(b => b.onclick = () => {
                if (!tela.firstElementChild) tela.innerHTML = T.html(it.nome || '');
                T.tocar(tela.querySelector('.le-tv'), ls[+b.dataset.tocar], it.nome || '');
            });
        };
        det.addEventListener('toggle', () => { if (det.open) pintarLinks(); else if (T) T.parar(tela); });
        form.addEventListener('change', () => { if (det.open) pintarLinks(); });

        // ⚠ já existe?
        const caixa = $('#ed-dup', fundo);
        let tempo = 0;
        const checar = async () => {
            const it = lerItem();
            const nome = C.normText(it.nome || ''), ano = it.ano || '', kT = chaveTmdb(it.tmdb, col), links = new Set((it.links || []).filter(Boolean));
            if (!nome && !kT && !links.size) { caixa.hidden = true; return; }
            const noStudio = estado.indice.filter(r => r.caminho !== caminho && /^conteudo\//.test(r.caminho) && !/^conteudo\/lixeira\//.test(r.caminho) && (
                (kT && r.tmdb && chaveTmdb(r.tmdb, { id: (r.caminho.split('/')[1] || '') }) === kT) ||
                (nome && C.normText(r.nome || '') === nome && (!ano || !r.ano || String(r.ano) === String(ano))) ||
                (links.size && (r.lks || []).some(l => links.has(l)))));
            const ob = await obrasDoSidechain();
            const sc = (kT && ob.tmdb[kT]) || (nome && (ob.nome[nome + '|' + ano] || (!ano && Object.keys(ob.nome).find(k => k.startsWith(nome + '|')) && ob.nome[Object.keys(ob.nome).find(k => k.startsWith(nome + '|'))])));
            if (!noStudio.length && !sc) { caixa.hidden = true; return; }
            const nomeCol = (c) => ((estado.config.colecoes || []).find(x => x.id === c.split('/')[1]) || {}).nome || c.split('/')[1];
            caixa.hidden = false;
            caixa.innerHTML = `<b>⚠ Esse vídeo já existe</b>
              ${noStudio.slice(0, 4).map(r => `<div class="dup-linha">📚 ${esc(nomeCol(r.caminho))} › ${esc(r.nome || '')}${r.ano ? ' (' + esc(r.ano) + ')' : ''} <button type="button" class="btn mini" data-abrir="${esc(r.caminho)}">Abrir</button></div>`).join('')}
              ${sc ? `<div class="dup-linha">🔗 Sidechain: ${esc(sc[0])}${sc[1] ? ' · grupo ' + esc(sc[1]) : ''}</div>` : ''}
              <div class="dup-acoes">
                ${noStudio.length && links.size ? `<button type="button" class="btn mini" id="dup-reserva" title="Não cria outro card: os links deste vão para o existente, desligados (reserva guardada no Studio; ligue no 🧬 Multi Copy quando precisar)">🧬 Guardar o link como reserva desligada em "${esc(noStudio[0].nome || '')}"</button>` : ''}
                <button type="button" class="btn mini fantasma" id="dup-desligado" title="Salva este item como rascunho: fica no Studio, mas não vai para o app">💤 Salvar desligado (rascunho)</button>
              </div>`;
            $$('[data-abrir]', caixa).forEach(b => b.onclick = () => { fechar(); abrirEditorDe(b.dataset.abrir); });
            const bR = $('#dup-reserva', caixa);
            if (bR) bR.onclick = async () => {
                bR.disabled = true;
                try {
                    const alvo = noStudio[0].caminho, ex = await estado.repo.ler(alvo);
                    const ja = new Set([...(ex.links || []), ...(ex.linksDesativados || [])]);
                    const novos = [...links].filter(l => !ja.has(l));
                    if (!novos.length) { aviso('Esses links já estão no item existente.', ''); bR.disabled = false; return; }
                    ex.linksDesativados = (ex.linksDesativados || []).concat(novos);
                    await gravar([{ caminho: alvo, conteudo: C.serializar(ex) }], `Studio: ${novos.length} link(s) de reserva (desligados) em "${ex.nome || alvo}"`, bR);
                    aviso(`🧬 ${novos.length} link(s) guardados como reserva desligada em "${ex.nome || ''}". Ligue no 🧬 Multi Copy quando precisar.`, 'ok');
                    fechar();
                } catch (e) { bR.disabled = false; }
            };
            $('#dup-desligado', caixa).onclick = () => salvarDesligado();
        };
        form.addEventListener('input', () => { clearTimeout(tempo); tempo = setTimeout(checar, 500); });
        form.addEventListener('change', () => { clearTimeout(tempo); tempo = setTimeout(checar, 200); });
        if (!caminho) setTimeout(checar, 300); else setTimeout(checar, 800);
    }

    // abre o editor de um item de QUALQUER coleção (troca para a coleção dele antes)
    function abrirEditorDe(caminhoItem) {
        const id = String(caminhoItem).split('/')[1];
        if (id && id !== estado.col && estado.config.colecoes.some(c => c.id === id)) { estado.col = id; estado.aba = 'itens'; desenharApp(); }
        abrirEditor(caminhoItem);
    }
    async function abrirEditor(caminho) {
        const col = colecaoAtual();
        const tipo = C.TIPOS[col.tipo];
        let item = {};
        // novo canal dentro da aba de um país: já vem com o país (e o idioma de lá)
        if (!caminho && temPaises(col) && estado.pais && estado.pais !== '—') item = { pais: estado.pais, idioma: IDIOMA_DO_PAIS[estado.pais] };
        if (!caminho && col.tipo === 'video' && estado.audioV && estado.audioV !== '—') item = Object.assign({}, item, { audio: estado.audioV });   // 🗣️ no áudio da barra
        if (!caminho && ehColecaoCZ(col) && estado.idiomaCZ) item = Object.assign({}, item, { idioma: estado.idiomaCZ });   // ➕ CZ+: no idioma da barra
        if (caminho) {
            try { item = C.normalizarItem(await estado.repo.ler(caminho), col); }
            catch (e) { aviso(e.message, 'ruim'); return; }
        }
        const fundo = document.createElement('div');
        fundo.className = 'fundo-modal';
        const normais = tipo.campos.filter(c => !c.avancado);
        const avancados = tipo.campos.filter(c => c.avancado);
        fundo.innerHTML = `
          <div class="gaveta" role="dialog" aria-modal="true" aria-labelledby="ed-titulo">
            <h2 id="ed-titulo">${caminho ? esc(item.nome || 'Editar') : 'Novo em ' + esc(col.nome)}</h2>
            <div class="caminho">${caminho ? esc(caminho) : 'o arquivo é criado ao salvar'}</div>
            ${col.tipo === 'jogo' ? barraJogo(item) : ''}
            ${col.tipo === 'video' ? `<div id="ed-dup" class="ed-dup" hidden></div>
            <details class="ed-teste" id="ed-teste" style="margin-top:12px"><summary class="rot" style="cursor:pointer">▶ Testar o vídeo</summary>
              <div id="ed-teste-links" style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0"></div><div id="ed-teste-tela"></div></details>` : ''}
            <div class="caixa-erros" id="ed-erros"></div>
            <form class="form" id="ed-form" style="margin-top:16px" novalidate>
              ${normais.map(c => campoHtml(c, item[c.k], 'f', item)).join('')}
              ${avancados.length ? `<details class="avancado cheio"><summary>Opções avançadas</summary><div class="form" style="margin-top:12px">${avancados.map(c => campoHtml(c, item[c.k], 'f', item)).join('')}</div></details>` : ''}
            </form>
            <div class="linha-acoes">
              <button class="btn principal" id="ed-salvar">Salvar</button>
              <button class="btn" id="ed-auto" title="Busca sinopse, capas, episódios e nota (TMDB/IMDb; sem chave usa a Wikipedia) e importa vídeos de links do archive.org">✨ Preencher automaticamente</button>
              <button class="btn fantasma" id="ed-rasc">Salvar como rascunho</button>
              <div class="espaco"></div>
              ${caminho ? '<button class="btn perigo" id="ed-excluir">Excluir</button>' : ''}
              <button class="btn fantasma" id="ed-fechar">Fechar</button>
            </div>
            <details id="ed-json-box" style="margin-top:20px"><summary class="dica" style="cursor:pointer">Ver o que o app vai receber (JSON)</summary><pre class="json" id="ed-json"></pre></details>
          </div>`;
        document.body.appendChild(fundo);
        const form = $('#ed-form', fundo);
        let lerTemps = () => item.temporadas;
        const boxT = $('#temporadas-box', fundo);
        if (boxT) lerTemps = editorTemporadas(boxT, item.temporadas);
        ligarPosicoes(form);
        const lerItem = () => {
            // começa do item como está (guarda nota do IMDb, fonte, _origem…) e troca o que o formulário mostra
            const novo = Object.assign({}, item);
            delete novo._rascunho;
            for (const c of tipo.campos) delete novo[c.k];
            delete novo.bannerOk;
            Object.assign(novo, lerCampos(form, tipo.campos));
            const t = lerTemps();
            if (t && t.length) novo.temporadas = t;
            return C.normalizarItem(novo, col);
        };
        const atualizarJson = () => {
            const it = lerItem();
            $('#ed-json', fundo).textContent = JSON.stringify(C.paraCloud(it, col, '…', estado.config), null, 2);
        };
        $('#ed-json-box', fundo).addEventListener('toggle', atualizarJson);

        const fechar = () => { const tv = $('#ed-teste-tela', fundo); if (tv && window.CZLinkEdit && CZLinkEdit.testador) CZLinkEdit.testador.parar(tv); fundo.remove(); document.removeEventListener('keydown', teclas); };
        const teclas = ev => { if (ev.key === 'Escape') fechar(); };
        document.addEventListener('keydown', teclas);
        fundo.addEventListener('mousedown', ev => { if (ev.target === fundo) fechar(); });
        $('#ed-fechar', fundo).onclick = fechar;
        const bSS = $('#ed-ss', fundo);
        if (bSS) bSS.onclick = () => abrirPainelSS(fundo, form, item, col, caminho);
        if (col.tipo === 'video') ligarVideoEditor(fundo, form, lerItem, col, caminho, () => salvar(true), fechar);
        $('input,textarea,select', form)?.focus();

        async function salvar(rascunho) {
            const novo = lerItem();
            if (rascunho) novo._rascunho = true;
            if (novo.tmdb !== item.tmdb) delete novo._tmdbPorBusca;      // TMDB escrito/trocado à mão: não é mais chute
            const { erros } = C.validarItem(novo, col, estado.config);
            if (erros.length && !rascunho) {
                $('#ed-erros', fundo).innerHTML = '<b>Falta pouco:</b><br>' + erros.map(esc).join('<br>') + '<br><span class="dica">Ou use "Salvar como rascunho" para terminar depois.</span>';
                return;
            }
            if (!novo.nome) { $('#ed-erros', fundo).textContent = 'Coloque pelo menos o nome.'; return; }
            // 🧬 Multi Copy: o vídeo novo já existe na coleção? junta como cópia (1 card no app) ou cria mesmo assim
            if (!caminho && col.tipo === 'video' && !rascunho) {
                const m = C.acharMesmoVideo(estado.indice, col, novo);
                if (m) {
                    const quer = await perguntarJaExiste(m, novo, col);
                    if (!quer) return;
                    if (quer === 'juntar') {
                        try {
                            const atual = C.normalizarItem(await estado.repo.ler(m.r.caminho), col);
                            const extra = Object.assign({}, novo); delete extra._rascunho; delete extra.nome;
                            const junto = C.mesclarItem(atual, extra);
                            await gravar([{ caminho: m.r.caminho, conteudo: C.serializar(C.normalizarItem(junto, col)) }], `Studio: junta um link novo em "${atual.nome}" como cópia (Multi Copy)`, $('#ed-salvar', fundo));
                            aviso(`🧬 Juntado em "${atual.nome}" como cópia — no app continua 1 card.`, 'ok');
                            fechar();
                        } catch (e) { $('#ed-erros', fundo).textContent = 'Não deu para juntar: ' + e.message; }
                        return;
                    }
                }
            }
            const imgsSS = fundo._ssPendentes ? await fundo._ssPendentes(novo) : [];   // 🎨 imagens escolhidas no painel do ScreenScraper
            const mudancas = imgsSS.slice();
            let destino = caminho;
            const sub = col.subpasta;
            if (!caminho || (sub && novo[sub] !== item[sub])) {
                const base = C.caminhoItem(col, novo);
                const pasta = base.slice(0, base.lastIndexOf('/') + 1);
                const nomes = new Set(estado.indice.map(i => i.caminho)
                    .filter(c => c.startsWith(pasta) && !c.slice(pasta.length).includes('/'))
                    .map(c => c.slice(pasta.length).replace(/\.json$/, '')));
                destino = C.caminhoItem(col, novo, C.slugLivre(C.slugify(novo.nome), nomes));
                if (caminho) mudancas.push({ caminho, conteudo: null });
            }
            mudancas.push({ caminho: destino, conteudo: C.serializar(novo) });
            await gravar(mudancas, `Studio: ${caminho ? 'edita' : 'adiciona'} "${novo.nome}" em ${col.nome}`, $('#ed-salvar', fundo));
            fechar();
        }
        $('#ed-salvar', fundo).onclick = () => salvar(false);
        $('#ed-rasc', fundo).onclick = () => salvar(true);
        if (caminho) $('#ed-excluir', fundo).onclick = async () => {
            if (!confirm(`Excluir "${item.nome}"? Ele sai do app no próximo build.`)) return;
            await gravar([{ caminho, conteudo: null }], `Studio: remove "${item.nome}" de ${col.nome}`, $('#ed-excluir', fundo));
            fechar();
        };
        $('#ed-auto', fundo).onclick = async () => {
            const b = $('#ed-auto', fundo);
            b.disabled = true; b.textContent = 'Buscando…';
            try {
                let atual = lerItem();
                // o link inteiro (não só o id): link de PASTA do archive.org importa só os vídeos dela
                const arch = (atual.links || []).find(u => C.idDoArchive(u)) || atual.archive;
                const achados = [];
                if (arch) {
                    const doArchive = await C.importarArchive(arch, fetchExterno, { torrent: !!col.torrent, livro: col.tipo === 'livro' });
                    const linksSemArchive = (atual.links || []).filter(u => !C.idDoArchive(u) || /\.(mp4|mkv|webm|ogv)$/i.test(u));
                    atual = C.mesclarItem(Object.assign({}, atual, { links: linksSemArchive }), doArchive);
                    if (!atual.nome) atual.nome = doArchive.nome;
                    achados.push('Internet Archive: ' + (col.tipo === 'livro' ? (atual.links || []).length + ' arquivo(s) de leitura' : C.contarEpisodios(atual) ? C.contarEpisodios(atual) + ' episódios' : '1 vídeo'));
                }
                let avisosAuto = [];
                if (atual.nome && (col.tipo === 'video' || col.tipo === 'jogo')) {
                    const ch = chaves();
                    const r = await C.completarItem(atual, { tmdb: ch.tmdb, omdb: ch.omdb, steamgrid: ch.steamgrid, screenscraper: ch.screenscraper, wiki: true, fetchFn: fetchExterno, tipoColecao: col.tipo });
                    atual = r.item; achados.push(...r.achados); avisosAuto = r.avisos;
                }
                delete atual.archive;
                item = Object.assign({}, item, atual);
                // redesenha o formulário com o que foi achado
                form.innerHTML = normais.map(c => campoHtml(c, item[c.k], 'f', item)).join('') +
                    (avancados.length ? `<details class="avancado cheio"><summary>Opções avançadas</summary><div class="form" style="margin-top:12px">${avancados.map(c => campoHtml(c, item[c.k], 'f', item)).join('')}</div></details>` : '');
                const nb = $('#temporadas-box', fundo);
                if (nb) lerTemps = editorTemporadas(nb, item.temporadas);
                ligarPosicoes(form);
                const extra = avisosAuto.length ? ' ⚠ ' + avisosAuto.join(' ') : '';
                aviso((achados.length ? 'Preenchido: ' + achados.join(' · ') + '. Confira antes de salvar.' : 'Não achei nada novo para este nome.') + extra, achados.length ? 'ok' : (avisosAuto.length ? 'ruim' : ''));
            } catch (e) { aviso('Não deu para buscar: ' + e.message, 'ruim'); }
            b.disabled = false; b.textContent = '✨ Preencher automaticamente';
        };
    }

    async function gravar(mudancas, mensagem, botao, op) {
        const txt = botao ? botao.textContent : '';
        if (botao) { botao.disabled = true; botao.textContent = 'Salvando…'; }
        try {
            const msg = await estado.repo.salvar(mudancas, mensagem);
            mudancas.forEach(m => { vit.cache.delete(m.caminho); vit.originais.delete(m.caminho); });   // a Vitrine relê o que mudou
            // índice: o local/demo é recalculado; no GitHub atualiza na hora com o que acabou de ir
            if (estado.repo.modo === 'github') {
                for (const m of mudancas) {
                    estado.indice = estado.indice.filter(i => i.caminho !== m.caminho);
                    if (m.conteudo != null) estado.indice.push(C.resumoItem(m.caminho, JSON.parse(m.conteudo)));
                }
            } else await recarregarIndice();
            if (!(op && op.quieto)) { aviso(msg, 'ok'); desenharApp(); }
        } catch (e) {
            aviso('Não salvou: ' + e.message, 'ruim');
            throw e;
        } finally {
            if (botao) { botao.disabled = false; botao.textContent = txt; }
        }
    }

    // ==================================================================
    // 🎬 Vitrine — o banner da home do Cartoonzine
    //   Lista os itens com destaque (de todas as coleções que vão para o banner),
    //   deixa ordenar, tirar e adicionar, e publica tudo num commit só.
    //   A ordem desta lista vira o "destaqueOrdem" (1, 2, 3…) de cada item.
    //   PRÉVIA: o banner de verdade do app (painel/vitrine/cz-banner.js) numa "TV" 1920×1080.
    // ==================================================================
    const TIPOS_VITRINE = ['video', 'jogo', 'canal24h'];        // o que o app mostra no banner (DB.videos + DB.games)
    const vit = {
        lista: null, base: null, busca: '', col: '', soBanner: false, focar: null,
        cache: new Map(),                                         // caminho -> item (arquivo) já lido, para a prévia
        originais: new Map(),                                     // caminho -> item como está salvo (para comparar os ajustes)
        ajustes: new Map(),                                       // caminho -> { campo: valor novo ('' = apagar) } ainda não publicados
        aberto: null,                                             // caminho com o painel "Aparência" aberto
        prev: { mostrar: guardar.ler('czs-vit-previa') !== false, auto: true, idx: 0, token: 0, timer: null }
    };

    const colDoCaminho = c => estado.config.colecoes.find(x => x.id === String(c).split('/')[1]);

    // ---------- 🔀 obras do SIDECHAIN na Vitrine ----------
    // O que passa pelo Sidechain vai direto para o Cloud (listas/sc-*.json), sem virar item do Studio.
    // O robô escreve um índice leve (listas/vitrine-sidechain.json) e aqui cada obra vira um item "virtual"
    // com caminho sidechain/<coleção>/<chave>.json. Pôr no banner grava sidechain/destaques.json, e o robô
    // marca destaque: true nessas obras na próxima rodada (os itens do Studio continuam do jeito de sempre).
    const ARQ_DEST_SC = 'sidechain/destaques.json';
    vit.sc = { estado: 'nada', itens: [], porCaminho: new Map(), em: '' };
    const ehSC = c => String(c).startsWith('sidechain/');
    const caminhoSC = (col, k) => 'sidechain/' + col + '/' + encodeURIComponent(k) + '.json';
    async function carregarVitrineSC() {
        if (vit.sc.estado !== 'nada') return;
        vit.sc.estado = 'lendo';
        try {
            const [ind, dest] = await Promise.all([
                estado.repo.ler('listas/vitrine-sidechain.json'),
                estado.repo.ler(ARQ_DEST_SC).catch(() => ({ itens: [] }))
            ]);
            const ordem = new Map(((dest && dest.itens) || []).map(d => [caminhoSC(d.colecao, d.k), d.ordem || 1e6]));
            const img = (x) => (x && x[0] === '~' ? (ind.img || 'https://image.tmdb.org/t/p/') + x.slice(1) : x) || undefined;
            vit.sc.itens = (ind.itens || []).map(([k, col, nome, ano, im, temBanner, eps, capa, banner, pos, bgBanner]) => {
                const caminho = caminhoSC(col, k), o = ordem.get(caminho);
                // capa/banner separados e o fundo do topo (🖼️ Banner fixo) só vêm no índice novo do robô
                return { caminho, nome, ano: ano || undefined, capa: img(capa) || img(im), banner: img(banner) || (temBanner ? img(im) : undefined), eps: eps || undefined,
                    posFundo: pos == null ? undefined : pos, fundoImagem: bgBanner ? 'banner' : undefined,   // (o 🖼️ Banner fixo lê o 'capa' escolhido à mão do sidechain/fundos.json)
                    destaque: o ? true : undefined, destaqueOrdem: o && o < 1e6 ? o : undefined, _sc: { k, col } };
            });
            vit.sc.porCaminho = new Map(vit.sc.itens.map(i => [i.caminho, i]));
            // destaque gravado de uma obra que sumiu das listas: continua na Vitrine (para dar para tirar)
            for (const d of (dest && dest.itens) || []) {
                const c = caminhoSC(d.colecao, d.k);
                if (!vit.sc.porCaminho.has(c)) { const v = { caminho: c, nome: d.nome || d.k, destaque: true, destaqueOrdem: d.ordem, _sc: { k: d.k, col: d.colecao, sumiu: true } }; vit.sc.itens.push(v); vit.sc.porCaminho.set(c, v); }
            }
            vit.sc.em = ind.em || '';
            vit.sc.estado = 'ok';
        } catch (e) { vit.sc.estado = 'sem'; vit.sc.erro = e.message; }
        if (estado.tela === 'vitrine' && !mudancasVitrine().length) { vit.lista = null; desenharVitrine(); }
        else if (estado.tela === 'vitrine') desenharResultadosVitrine();
    }
    const indiceVit = () => vit.sc.itens.length ? estado.indice.concat(vit.sc.itens) : estado.indice;
    const itemVit = c => vit.sc.porCaminho.get(c) || estado.indice.find(i => i.caminho === c);
    const colsVitrine = () => estado.config.colecoes.filter(c => TIPOS_VITRINE.includes(c.tipo));
    const naVitrine = i => { const c = colDoCaminho(i.caminho); return !!c && TIPOS_VITRINE.includes(c.tipo); };
    const ordemVitrine = (a, b) => (a.destaqueOrdem || 1e9) - (b.destaqueOrdem || 1e9) || String(a.nome).localeCompare(String(b.nome), 'pt', { numeric: true });

    function lerVitrineDoIndice() {
        const dest = indiceVit().filter(i => i.destaque && naVitrine(i)).sort(ordemVitrine);
        vit.lista = dest.map(i => i.caminho);
        vit.base = new Map(dest.map(i => [i.caminho, i.destaqueOrdem || null]));
    }
    /** O que mudou em relação ao que está publicado: [{caminho, ordem|null}] (null = sai do banner) */
    function mudancasVitrine() {
        if (!vit.lista) return [];
        const porCaminho = new Map();
        vit.lista.forEach((c, i) => { if (!vit.base.has(c) || vit.base.get(c) !== i + 1) porCaminho.set(c, { caminho: c, ordem: i + 1 }); });
        for (const c of vit.base.keys()) if (!vit.lista.includes(c)) porCaminho.set(c, { caminho: c, ordem: null });
        // ajustes de aparência (imagem, logo, vídeo, skin, efeito): não mexem na ordem
        for (const [c, aj] of vit.ajustes) if (Object.keys(aj).length) porCaminho.set(c, Object.assign(porCaminho.get(c) || { caminho: c }, { aj }));
        return [...porCaminho.values()];
    }
    const limparAjustes = () => { vit.ajustes = new Map(); vit.aberto = null; };
    function sairDaVitrineOk() {
        if (window.CZBannerFixo) window.CZBannerFixo.sair();          // 🖼️ Banner fixo: grava o que ficou na fila
        const n = mudancasVitrine().length;
        if (!n || confirm(`A Vitrine tem ${n} mudança(s) não publicada(s). Sair mesmo assim?`)) { vit.lista = null; limparAjustes(); return true; }
        return false;
    }

    // ---------- esqueleto (montado uma vez; a prévia não recarrega a cada mudança) ----------
    function montarVitrine() {
        const cols = colsVitrine();
        $('#area').innerHTML = `
          <div id="vit-raiz">
            <div class="cab" id="vit-cab"></div>
            ${abasVitrineHtml()}
            <div class="vit-duo">
            <section class="painel vit-bloco vit-previa-bloco">
              <div class="vit-previa-topo">
                <h2 class="vit-h">Prévia do banner <span class="vit-contador" id="vit-contador"></span></h2>
                <div class="espaco"></div>
                <div class="vit-controles" id="vit-controles" ${vit.prev.mostrar ? '' : 'hidden'}>
                  <button type="button" class="btn mini" id="vp-ant" title="Destaque anterior" aria-label="Destaque anterior">◀</button>
                  <button type="button" class="btn mini" id="vp-auto" title="Pausar/continuar a troca automática">${vit.prev.auto ? '⏸ Pausar' : '▶ Rodar'}</button>
                  <button type="button" class="btn mini" id="vp-prox" title="Próximo destaque" aria-label="Próximo destaque">▶</button>
                  <select class="campo mini" id="vp-skin" aria-label="Skin do banner" title="Skin do banner (no app: Daileon Dashboard)"></select>
                  <select class="campo mini" id="vp-fx" aria-label="Efeito de imagem" title="Efeito de imagem"></select>
                  <label class="check mini"><input type="checkbox" id="vp-video"> prévia em vídeo</label>
                </div>
                <button type="button" class="btn mini fantasma" id="vp-mostrar">${vit.prev.mostrar ? 'Esconder prévia' : 'Mostrar prévia'}</button>
              </div>
              <div class="vit-tela" id="vit-tela" ${vit.prev.mostrar ? '' : 'hidden'}>
                <div class="vit-tela-vazia" id="vit-tela-vazia" hidden>O banner está vazio. Marque itens na busca abaixo.</div>
              </div>
              <p class="dica" style="margin:10px 0 0" ${vit.prev.mostrar ? '' : 'hidden'} id="vp-dica">É o banner de verdade do app, numa TV Full HD. Skin, efeito e vídeo aqui só mudam a prévia — no app eles ficam no Daileon Dashboard de cada aparelho. Clique numa linha da lista para ver aquele destaque.</p>
            </section>
            <section class="painel vit-bloco vit-lista-bloco">
              <h2 class="vit-h">No banner agora</h2>
              <div class="vit-rolagem" id="vit-lista-box"></div>
              <p class="dica vit-lista-dica">Arraste ou use ↑ ↓ para mudar a ordem. Destaques escritos à mão no DB legacy (no seu PC) não aparecem aqui, mas continuam no banner. Obras 🔀 do Sidechain entram no banner na próxima rodada do robô do Sidechain.</p>
            </section>
            </div>
            <section class="painel vit-bloco">
              <h2 class="vit-h">Adicionar ao banner</h2>
              <div class="vit-filtros">
                <input class="busca campo" id="vit-busca" type="search" placeholder="Buscar filme, desenho, série, jogo…" value="${esc(vit.busca)}" aria-label="Buscar itens">
                <select class="campo" id="vit-col" aria-label="Coleção">
                  <option value="">Todas as coleções</option>
                  ${cols.map(c => `<option value="${esc(c.id)}" ${vit.col === c.id ? 'selected' : ''}>${esc(c.icone || '')} ${esc(c.nome)}</option>`).join('')}
                </select>
                <select class="campo" id="vit-origem" aria-label="De onde" title="Itens do Studio, obras do Sidechain (as que vão direto para o Cloud) ou os dois">
                  <option value="" ${!vit.origem ? 'selected' : ''}>Studio + Sidechain</option>
                  <option value="studio" ${vit.origem === 'studio' ? 'selected' : ''}>Só do Studio</option>
                  <option value="sc" ${vit.origem === 'sc' ? 'selected' : ''}>🔀 Só do Sidechain</option>
                </select>
                <label class="check"><input type="checkbox" id="vit-sobanner" ${vit.soBanner ? 'checked' : ''}> só com imagem de banner</label>
              </div>
              <div id="vit-resultados"></div>
            </section>
          </div>`;
        ligarAbasVitrine();
        const busca = $('#vit-busca');
        busca.addEventListener('input', () => { vit.busca = busca.value; vit.mostrar = PASSO_VITRINE; desenharResultadosVitrine(); });
        $('#vit-col').onchange = e => { vit.col = e.target.value; vit.mostrar = PASSO_VITRINE; desenharResultadosVitrine(); };
        $('#vit-origem').onchange = e => { vit.origem = e.target.value; vit.mostrar = PASSO_VITRINE; desenharResultadosVitrine(); };
        $('#vit-sobanner').onchange = e => { vit.soBanner = e.target.checked; vit.mostrar = PASSO_VITRINE; desenharResultadosVitrine(); };
        $('#vp-mostrar').onclick = () => {
            vit.prev.mostrar = !vit.prev.mostrar; guardar.gravar('czs-vit-previa', vit.prev.mostrar);
            ['#vit-tela', '#vit-controles', '#vp-dica'].forEach(s => { $(s).hidden = !vit.prev.mostrar; });
            $('#vp-mostrar').textContent = vit.prev.mostrar ? 'Esconder prévia' : 'Mostrar prévia';
            if (vit.prev.mostrar) criarTelaPrevia(); else removerTelaPrevia();
        };
        if (vit.prev.mostrar) criarTelaPrevia();
    }

    // abas da Vitrine: 🎞️ Banner principal (a home) | 🖼️ Banner fixo (o fundo do topo das categorias)
    vit.aba = guardar.ler('czs-vit-aba') === 'fixo' ? 'fixo' : 'principal';
    const abasVitrineHtml = () => `<div class="vit-abas" role="tablist" aria-label="O que editar">
        <button type="button" role="tab" class="vit-aba ${vit.aba === 'principal' ? 'on' : ''}" data-vaba="principal" aria-selected="${vit.aba === 'principal'}">🎞️ Banner principal</button>
        <button type="button" role="tab" class="vit-aba ${vit.aba === 'fixo' ? 'on' : ''}" data-vaba="fixo" aria-selected="${vit.aba === 'fixo'}">🖼️ Banner fixo</button>
      </div>`;
    function ligarAbasVitrine() {
        $$('[data-vaba]').forEach(b => b.onclick = () => {
            const a = b.dataset.vaba; if (a === vit.aba) return;
            if (vit.aba === 'fixo' && window.CZBannerFixo) window.CZBannerFixo.sair();
            if (vit.aba === 'principal') removerTelaPrevia();
            vit.aba = a; guardar.gravar('czs-vit-aba', a);
            $('#area').innerHTML = '';
            desenharVitrine();
        });
    }
    const apiBannerFixo = () => ({
        estado, C, esc, aviso, guardar, colDoCaminho, caminhoSC,
        salvar: (mudancas, msg) => gravar(mudancas, msg, null, { quieto: true }),
        lerSC: async () => { vit.sc.estado === 'nada' && await carregarVitrineSC(); return vit.sc; },
        editarItem: (c) => { const col = colDoCaminho(c); if (col) { estado.col = col.id; abrirEditor(c); } }
    });
    function desenharVitrine() {
        if (vit.aba === 'fixo' && window.CZBannerFixo) {
            if (!$('#bfx-raiz')) {
                $('#area').innerHTML = `<div class="cab"><div><h1>🎬 Vitrine</h1><p class="dica" style="margin:4px 0 0">Banner da home e banner fixo das categorias · com a aparência real do app</p></div></div>${abasVitrineHtml()}<div id="bfx-raiz"></div>`;
                ligarAbasVitrine();
            }
            window.CZBannerFixo.desenhar($('#bfx-raiz'), apiBannerFixo());
            return;
        }
        // sem mudanças pendentes, a lista sempre espelha o que está salvo (ex.: depois de editar um item)
        if (!vit.lista || !mudancasVitrine().length) lerVitrineDoIndice();
        if (!$('#vit-raiz')) montarVitrine();
        desenharCabVitrine();
        carregarVitrineSC();
        const porCaminho = new Map(indiceVit().map(i => [i.caminho, i]));
        if (vit.aberto && !vit.lista.includes(vit.aberto)) vit.aberto = null;
        const linha = (c, i) => {
            const it = porCaminho.get(c) || { caminho: c, nome: c.split('/').pop().replace(/\.json$/, '') };
            const aberto = vit.aberto === c;
            return `<li class="vit-linha ${i === vit.prev.idx && vit.prev.mostrar ? 'no-ar' : ''} ${aberto ? 'aberta' : ''}" draggable="${aberto ? 'false' : 'true'}" data-caminho="${esc(c)}" data-i="${i}" title="Clique para ver na prévia">
                <span class="vit-pega" aria-hidden="true">⋮⋮</span>
                <span class="vit-pos">${String(i + 1).padStart(2, '0')}</span>
                ${partesLinha(c, it)}
                <span class="vit-acoes">
                  ${ehSC(c) ? `<span class="vit-sc-selo" title="Obra do Sidechain: vai para o banner na próxima rodada do robô do Sidechain. Imagem e dados vêm da lista (para mudar: Link Edit → Sidechain)">🔀 Sidechain</span>` : `<button type="button" class="btn mini ${aberto ? 'principal' : 'fantasma'}" data-ajustar="${esc(c)}" title="Aparência no banner: imagem, logo, vídeo, skin e efeito" aria-expanded="${aberto}">🎛</button>
                  <button type="button" class="btn mini fantasma" data-editar="${esc(c)}" title="Editar o item completo">✎</button>`}
                  <button type="button" class="btn mini" data-sobe="${i}" ${i === 0 ? 'disabled' : ''} title="Subir" aria-label="Subir ${esc(it.nome)}">↑</button>
                  <button type="button" class="btn mini" data-desce="${i}" ${i === vit.lista.length - 1 ? 'disabled' : ''} title="Descer" aria-label="Descer ${esc(it.nome)}">↓</button>
                  <button type="button" class="btn mini perigo" data-tirar="${esc(c)}" title="Tirar do banner" aria-label="Tirar ${esc(it.nome)} do banner">✕</button>
                </span>
                ${aberto ? htmlAjustes(c) : ''}
              </li>`;
        };
        $('#vit-lista-box').innerHTML = vit.lista.length ? `<ol class="vit-lista">${vit.lista.map(linha).join('')}</ol>`
            : `<div class="vazio" style="margin-top:6px"><b>Nenhum item do Studio no banner</b>Marque itens na busca abaixo para colocá-los no banner.</div>`;
        ligarAjustes();
        desenharResultadosVitrine();
        ligarAcoesLista();
    }

    function desenharCabVitrine() {
        const pend = mudancasVitrine().length;
        $('#vit-cab').innerHTML = `
            <div>
              <h1>🎬 Vitrine</h1>
              <div class="sub">Banner da home do Cartoonzine · ${vit.lista.length} ${vit.lista.length === 1 ? 'destaque' : 'destaques'} · a ordem desta lista é a ordem do carrossel</div>
            </div>
            <div class="espaco"></div>
            ${pend ? `<span class="chip vit-pend">${pend} ${pend === 1 ? 'mudança' : 'mudanças'} para publicar</span>
              <button class="btn fantasma" id="vit-desfazer">Desfazer</button>` : ''}
            <button class="btn principal" id="vit-publicar" ${pend ? '' : 'disabled'}>Publicar vitrine</button>`;
        const desf = $('#vit-desfazer');
        if (desf) desf.onclick = () => { limparAjustes(); lerVitrineDoIndice(); desenharVitrine(); };
        $('#vit-publicar').onclick = publicarVitrine;
    }

    function ligarAcoesLista() {
        // ---- ações da lista ----
        const mover = (de, para) => {
            if (para < 0 || para >= vit.lista.length || de === para) return;
            const [c] = vit.lista.splice(de, 1);
            vit.lista.splice(para, 0, c);
            if (vit.prev.idx === de) vit.prev.idx = para;            // a prévia acompanha o item que se mexeu
        };
        $$('[data-sobe]').forEach(b => b.onclick = ev => { ev.stopPropagation(); const i = +b.dataset.sobe; mover(i, i - 1); vit.focar = `[data-sobe="${i - 1}"]`; desenharVitrine(); });
        $$('[data-desce]').forEach(b => b.onclick = ev => { ev.stopPropagation(); const i = +b.dataset.desce; mover(i, i + 1); vit.focar = `[data-desce="${i + 1}"]`; desenharVitrine(); });
        $$('[data-tirar]').forEach(b => b.onclick = ev => { ev.stopPropagation(); vit.lista = vit.lista.filter(c => c !== b.dataset.tirar); desenharVitrine(); });
        $$('[data-editar]').forEach(b => b.onclick = ev => {
            ev.stopPropagation();
            const col = colDoCaminho(b.dataset.editar);
            if (!col) return;
            estado.col = col.id;
            abrirEditor(b.dataset.editar);
        });
        $$('.vit-linha').forEach(li => li.addEventListener('click', ev => {
            if (ev.target.closest('button, input, select, label, .vit-ajustes')) return;
            vit.prev.idx = +li.dataset.i;
            irNaPrevia(vit.prev.idx);
        }));
        // arrastar e soltar
        let arrastando = null;
        $$('.vit-linha').forEach(li => {
            li.addEventListener('dragstart', ev => { arrastando = +li.dataset.i; li.classList.add('arrastando'); ev.dataTransfer.effectAllowed = 'move'; try { ev.dataTransfer.setData('text/plain', li.dataset.caminho); } catch (e) { /* */ } });
            li.addEventListener('dragend', () => { li.classList.remove('arrastando'); $$('.vit-linha.alvo').forEach(x => x.classList.remove('alvo')); });
            li.addEventListener('dragover', ev => { if (arrastando === null) return; ev.preventDefault(); $$('.vit-linha.alvo').forEach(x => x.classList.remove('alvo')); li.classList.add('alvo'); });
            li.addEventListener('drop', ev => { ev.preventDefault(); if (arrastando === null) return; mover(arrastando, +li.dataset.i); arrastando = null; desenharVitrine(); });
        });
        $$('[data-ajustar]').forEach(b => b.onclick = ev => {
            ev.stopPropagation();
            const c = b.dataset.ajustar;
            if (vit.aberto === c) { vit.aberto = null; vit.focar = `[data-ajustar="${CSS.escape(c)}"]`; desenharVitrine(); return; }
            abrirAjustes(c);
        });
        if (vit.focar) {
            // a seta do topo/fim fica desligada: o foco vai para a outra seta da mesma linha
            let f = $(vit.focar);
            if (f && f.disabled) f = f.closest('.vit-linha')?.querySelector('[data-sobe]:not(:disabled), [data-desce]:not(:disabled)');
            if (f) f.focus();
            vit.focar = null;
        }
        agendarPrevia();
    }

    // ---------- 🎛 Aparência de cada destaque (imagem, logo, vídeo, skin, efeito) ----------
    const CAMPOS_AJUSTE = ['banner', 'bannerLogo', 'bannerVideo', 'bannerSkin', 'bannerFx'];
    const SKINS_AJUSTE = { '': 'A do aparelho (padrão)', cinema: 'Cinema', arcade: 'Arcade CRT', poster: 'Pôster', vintage: 'Vintage CRT' };
    const FX_AJUSTE = { '': 'O do aparelho (padrão)', none: 'Nenhum', crt: 'CRT Tubo', vhs: 'VHS', scan: 'Scanlines', cinema: 'Cinema (faixas)', neon: 'Neon', bw: 'P&B Retrô' };

    async function lerOriginal(c) {
        if (vit.originais.has(c)) return vit.originais.get(c);
        if (!vit.cache.has(c)) vit.cache.set(c, estado.repo.ler(c).catch(() => null));
        const bruto = await vit.cache.get(c);
        vit.originais.set(c, bruto || {});
        return vit.originais.get(c);
    }
    /** valor que vale agora para o campo: o ajuste ainda não publicado, ou o que está salvo */
    function valorAjuste(c, k) {
        const aj = vit.ajustes.get(c);
        if (aj && k in aj) return aj[k];
        const o = vit.originais.get(c);
        return (o && o[k]) || '';
    }
    function mudarAjuste(c, k, v) {
        v = String(v == null ? '' : v).trim();
        const orig = ((vit.originais.get(c) || {})[k]) || '';
        const aj = Object.assign({}, vit.ajustes.get(c));
        if (v === orig) delete aj[k]; else aj[k] = v;
        if (Object.keys(aj).length) vit.ajustes.set(c, aj); else vit.ajustes.delete(c);
    }
    /** item salvo + ajustes ainda não publicados ('' apaga o campo) */
    function comAjustes(c, bruto) {
        const aj = vit.ajustes.get(c);
        if (!aj) return bruto;
        const out = Object.assign({}, bruto);
        for (const [k, v] of Object.entries(aj)) { if (v) out[k] = v; else delete out[k]; }
        return out;
    }

    // miniatura + nome + avisos de uma linha (redesenhados no lugar quando um ajuste muda)
    function partesLinha(c, it) {
        const col = colDoCaminho(c) || {};
        const temBanner = vit.originais.has(c) ? !!valorAjuste(c, 'banner') : !!it.banner;
        const img = (vit.originais.has(c) && valorAjuste(c, 'banner')) || it.banner || it.capa;
        const ajustado = vit.ajustes.has(c);
        const meta = [esc(col.icone || '') + ' ' + esc(col.nome || ''), it.ano, it.console, it.eps && ehSC(c) ? it.eps + ' ep.' : ''].filter(Boolean).join(' · ') + (it._sc && it._sc.sumiu ? ' · <span class="vit-alerta">não está mais nas listas do Sidechain</span>' : '');
        return `<span class="vit-img">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : esc(col.icone || '🎬')}</span>
                <span class="vit-txt"><b>${esc(it.nome)}</b><small>${meta}${!temBanner ? ' · <span class="vit-alerta">sem imagem de banner</span>' : ''}${!vit.base.has(c) ? ' · <span class="vit-novo">novo</span>' : ''}${ajustado ? ' · <span class="vit-ajustado">aparência alterada</span>' : ''}</small></span>`;
    }
    function atualizarPartesLinha(c) {
        const li = $(`.vit-linha[data-caminho="${CSS.escape(c)}"]`);
        if (!li) return;
        const it = itemVit(c) || { nome: c };
        const tmp = document.createElement('div');
        tmp.innerHTML = partesLinha(c, it);
        li.querySelector('.vit-img').replaceWith(tmp.children[0]);
        li.querySelector('.vit-txt').replaceWith(tmp.children[0]);
    }

    function htmlAjustes(c) {
        if (!vit.originais.has(c)) return `<div class="vit-ajustes"><p class="dica" style="margin:0">Abrindo o item…</p></div>`;
        const v = k => esc(valorAjuste(c, k));
        const col = colDoCaminho(c) || {};
        const opcoes = (mapa, atual) => Object.entries(mapa).map(([k, n]) => `<option value="${k}" ${atual === k ? 'selected' : ''}>${esc(n)}</option>`).join('');
        const imgBanner = valorAjuste(c, 'banner'), logo = valorAjuste(c, 'bannerLogo');
        return `<div class="vit-ajustes" data-aj="${esc(c)}">
            <div class="vit-aj-grade">
              <div class="vit-aj-campo cheio">
                <label class="rot" for="aj-banner">Imagem do banner</label>
                <div class="vit-aj-linha">
                  <input class="campo" id="aj-banner" data-ajk="banner" type="url" placeholder="https://… (imagem larga, de preferência 1920×1080)" value="${v('banner')}">
                  <span class="vit-aj-mini largo">${imgBanner ? `<img src="${esc(imgBanner)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
                </div>
                <div class="dica">Vazio = usa a capa${col.tipo === 'video' ? ' (vertical, fica cortada)' : ''}.</div>
              </div>
              <div class="vit-aj-campo cheio">
                <label class="rot" for="aj-logo">Logo do título (PNG)</label>
                <div class="vit-aj-linha">
                  <input class="campo" id="aj-logo" data-ajk="bannerLogo" type="url" placeholder="https://… (PNG com fundo transparente)" value="${v('bannerLogo')}">
                  <span class="vit-aj-mini logo">${logo ? `<img src="${esc(logo)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
                </div>
                <div class="dica">Vazio = o app busca o logo sozinho ou escreve o nome.</div>
              </div>
              <div class="vit-aj-campo cheio">
                <label class="rot" for="aj-video">Vídeo da prévia</label>
                <input class="campo" id="aj-video" data-ajk="bannerVideo" type="url" placeholder="https://… (trailer ou trecho .mp4 / .m3u8)" value="${v('bannerVideo')}">
                <div class="dica">Toca por cima do banner depois de alguns segundos. Vazio = ${col.tipo === 'jogo' ? 'o vídeo snap do jogo' : 'o próprio vídeo'}.</div>
              </div>
              <div class="vit-aj-campo">
                <label class="rot" for="aj-skin">Skin</label>
                <select class="campo" id="aj-skin" data-ajk="bannerSkin">${opcoes(SKINS_AJUSTE, valorAjuste(c, 'bannerSkin'))}</select>
              </div>
              <div class="vit-aj-campo">
                <label class="rot" for="aj-fx">Efeito de imagem</label>
                <select class="campo" id="aj-fx" data-ajk="bannerFx">${opcoes(FX_AJUSTE, valorAjuste(c, 'bannerFx'))}</select>
              </div>
            </div>
            <div class="linha-acoes vit-aj-acoes">
              <span class="dica">Aparece na prévia na hora e vai junto no "Publicar vitrine". Skin e efeito escolhidos aqui valem só para este destaque, em todos os aparelhos.</span>
              <div class="espaco"></div>
              ${vit.ajustes.has(c) ? '<button type="button" class="btn mini fantasma" data-ajdesfazer>Desfazer deste item</button>' : ''}
              <button type="button" class="btn mini" data-ajfechar>Fechar</button>
            </div>
          </div>`;
    }

    function ligarAjustes() {
        const box = $('.vit-ajustes[data-aj]');
        if (!box) return;
        const c = box.dataset.aj;
        const aplicar = () => {
            desenharCabVitrine();
            atualizarPartesLinha(c);
            const i = vit.lista.indexOf(c);
            if (i >= 0) vit.prev.idx = i;                            // a prévia mostra o destaque que está sendo ajustado
            agendarPrevia(400);
            const acoes = box.querySelector('.vit-aj-acoes');
            const tem = vit.ajustes.has(c), botao = acoes.querySelector('[data-ajdesfazer]');
            if (tem && !botao) acoes.querySelector('[data-ajfechar]').insertAdjacentHTML('beforebegin', '<button type="button" class="btn mini fantasma" data-ajdesfazer>Desfazer deste item</button>');
            if (!tem && botao) botao.remove();
            ligarBotoesAjuste();
        };
        $$('[data-ajk]', box).forEach(el => {
            el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
                mudarAjuste(c, el.dataset.ajk, el.value);
                // miniatura ao lado do campo
                const mini = el.parentNode.querySelector('.vit-aj-mini');
                if (mini) mini.innerHTML = el.value.trim() ? `<img src="${esc(el.value.trim())}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
                aplicar();
            });
        });
        const ligarBotoesAjuste = () => {
            const d = box.querySelector('[data-ajdesfazer]');
            if (d) d.onclick = () => { vit.ajustes.delete(c); vit.focar = '#aj-banner'; desenharVitrine(); };
            box.querySelector('[data-ajfechar]').onclick = () => { vit.aberto = null; vit.focar = `[data-ajustar="${CSS.escape(c)}"]`; desenharVitrine(); };
        };
        ligarBotoesAjuste();
        box.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.stopPropagation(); box.querySelector('[data-ajfechar]').click(); } });
    }

    async function abrirAjustes(c) {
        vit.aberto = c;
        const i = vit.lista.indexOf(c);
        if (i >= 0) { vit.prev.idx = i; irNaPrevia(i); }
        desenharVitrine();
        await lerOriginal(c);
        if (vit.aberto !== c) return;
        vit.focar = '#aj-banner';
        desenharVitrine();
        // a lista rola por dentro: traz a linha aberta para o topo da coluna
        const caixa = $('#vit-lista-box'), li = $(`.vit-linha[data-caminho="${CSS.escape(c)}"]`);
        if (caixa && li) caixa.scrollTop = li.offsetTop - 6;      // a caixa é "position: relative": offsetTop já é dentro dela
    }

    function desenharResultadosVitrine() {
        const box = $('#vit-resultados');
        if (!box) return;
        const alvo = C.normText(vit.busca);
        const MAX = vit.mostrar || PASSO_VITRINE;
        const achados = indiceVit()
            .filter(i => naVitrine(i) && !i.rascunho)
            .filter(i => vit.origem !== 'studio' || !ehSC(i.caminho))
            .filter(i => vit.origem !== 'sc' || ehSC(i.caminho))
            .filter(i => !vit.col || colDoCaminho(i.caminho).id === vit.col)
            .filter(i => !vit.soBanner || i.banner)
            .filter(i => !alvo || C.normText(i.nome).includes(alvo) || C.normText(i.caminho).includes(alvo))
            .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt', { numeric: true }));
        const naLista = new Set(vit.lista);
        const stSC = vit.sc.estado === 'lendo' ? '<p class="dica">🔀 Lendo as obras do Sidechain…</p>' : vit.sc.estado === 'sem' ? '<p class="dica">🔀 Obras do Sidechain ainda não disponíveis (o robô do Sidechain cria listas/vitrine-sidechain.json na próxima rodada).</p>' : '';
        box.innerHTML = stSC + (!achados.length ? `<div class="vazio" style="margin-top:12px">Nada encontrado${vit.busca ? ' para "' + esc(vit.busca) + '"' : ''}.</div>` : `
          <div class="grade vit-grade">${achados.slice(0, MAX).map(i => {
              const col = colDoCaminho(i.caminho) || {};
              const img = i.banner || i.capa;
              const on = naLista.has(i.caminho);
              return `<button type="button" class="card largo vit-card ${on ? 'on' : ''}" data-alternar="${esc(i.caminho)}" aria-pressed="${on}" title="${on ? 'Tirar do banner' : 'Colocar no banner'}">
                <span class="vit-marca" aria-hidden="true">${on ? '✓' : ''}</span>
                <div class="img">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : esc(col.icone || '🎬')}</div>
                <div class="info"><div class="t">${ehSC(i.caminho) ? '<span class="vit-sc-mini" title="Do Sidechain">🔀</span> ' : ''}${esc(i.nome)}</div><div class="m">${esc([col.nome, i.ano, i.eps && ehSC(i.caminho) ? i.eps + ' ep.' : ''].filter(Boolean).join(' · '))}${!i.banner ? ' · sem banner' : ''}</div></div>
              </button>`;
          }).join('')}</div>
          ${achados.length > MAX ? `<p class="dica" id="vit-mais">Mostrando ${MAX} de ${achados.length} · role para carregar mais…</p>` : ''}`);
        rolarParaMais($('#vit-mais', box), () => { vit.mostrar = MAX + PASSO_VITRINE; desenharResultadosVitrine(); }, 'vitrine');
        $$('[data-alternar]', box).forEach(b => b.onclick = () => {
            const c = b.dataset.alternar;
            if (vit.lista.includes(c)) vit.lista = vit.lista.filter(x => x !== c);
            else { vit.lista.push(c); vit.prev.idx = vit.lista.length - 1; }   // o novo aparece na prévia
            vit.focar = `[data-alternar="${CSS.escape(c)}"]`;
            desenharVitrine();
        });
    }

    async function publicarVitrine() {
        const muds = mudancasVitrine();
        if (!muds.length) return;
        const botao = $('#vit-publicar');
        botao.disabled = true; botao.textContent = 'Preparando…';
        let mudancas, mudsSC = [];
        try {
            // muda SÓ o destaque/ordem de cada arquivo; o resto do item fica exatamente como estava
            mudsSC = muds.filter(m => ehSC(m.caminho));
            mudancas = await Promise.all(muds.filter(m => !ehSC(m.caminho)).map(async m => {
                const bruto = await estado.repo.ler(m.caminho);
                const novo = Object.assign({}, bruto);
                if (m.ordem) { novo.destaque = true; novo.destaqueOrdem = m.ordem; }
                else if (m.ordem === null) { delete novo.destaque; delete novo.destaqueOrdem; }
                if (m.aj) for (const [k, v] of Object.entries(m.aj)) { if (v) novo[k] = v; else delete novo[k]; }
                return { caminho: m.caminho, conteudo: C.serializar(novo) };
            }));
            // 🔀 obras do Sidechain: um arquivo só com todas as que estão no banner (na ordem da lista)
            if (mudsSC.length) {
                const itens = vit.lista.map((c, i) => [c, i + 1]).filter(([c]) => ehSC(c)).map(([c, ordem]) => {
                    const v = vit.sc.porCaminho.get(c) || {}; const sc = v._sc || {};
                    return { colecao: sc.col, k: sc.k, nome: v.nome, ordem };
                }).filter(d => d.colecao && d.k);
                mudancas.push({ caminho: ARQ_DEST_SC, conteudo: JSON.stringify({ versao: 1, em: new Date().toISOString(), itens }, null, 1) + '\n' });
            }
        } catch (e) {
            aviso('Não consegui ler os itens: ' + e.message, 'ruim');
            botao.disabled = false; botao.textContent = 'Publicar vitrine';
            return;
        }
        botao.textContent = 'Publicar vitrine';
        const antes = vit.lista.slice(), fica = antes.length, ajustesAntes = vit.ajustes, abertoAntes = vit.aberto;
        try {
            vit.lista = null;                                         // depois de salvar, a lista volta a espelhar o índice
            vit.ajustes = new Map();
            // as obras do Sidechain não estão no índice do Studio: atualiza o destaque delas aqui
            const scAntes = vit.sc.itens.map(v => [v, v.destaque, v.destaqueOrdem]);
            antes.forEach((c, i) => { const v = vit.sc.porCaminho.get(c); if (v) { v.destaque = true; v.destaqueOrdem = i + 1; } });
            vit.sc.itens.forEach(v => { if (!antes.includes(v.caminho)) { v.destaque = undefined; v.destaqueOrdem = undefined; } });
            try {
                await gravar(mudancas, `Studio: vitrine do banner (${fica} ${fica === 1 ? 'destaque' : 'destaques'}, ${mudancas.length} ${mudancas.length === 1 ? 'item alterado' : 'itens alterados'})`, botao);
            } catch (e) { scAntes.forEach(([v, d, o]) => { v.destaque = d; v.destaqueOrdem = o; }); throw e; }
            if (mudsSC.length) aviso(`🔀 ${mudsSC.length} obra(s) do Sidechain: o banner muda no app depois da próxima rodada do robô do Sidechain (e do Cloud).`, 'ok');
        } catch (e) {
            vit.lista = antes; vit.ajustes = ajustesAntes; vit.aberto = abertoAntes;   // não salvou: tudo continua na tela
        }
    }

    // ---------- PRÉVIA: o banner do app numa TV 1920×1080 ----------
    const SKINS_PREVIA = { auto: 'Skin: automática', cinema: 'Skin: Cinema', arcade: 'Skin: Arcade CRT', poster: 'Skin: Pôster', vintage: 'Skin: Vintage CRT' };
    const FX_PREVIA = { auto: 'Efeito: automático', none: 'Efeito: nenhum', crt: 'Efeito: CRT', vhs: 'Efeito: VHS', scan: 'Efeito: Scanlines', cinema: 'Efeito: Cinema', neon: 'Efeito: Neon', bw: 'Efeito: P&B' };

    /** Item do Studio -> o formato que o app recebe do cloud (o mesmo que o banner lê) */
    function itemParaApp(caminho, bruto, i) {
        const col = colDoCaminho(caminho);
        const it = C.normalizarItem(bruto, col);
        const chave = caminho.replace(/^conteudo\//, '').replace(/\.json$/, '');
        const o = C.paraCloud(it, col, chave, estado.config);
        const genero = Array.isArray(o.genre) ? o.genre.slice(0, 2).join(' · ') : o.genre;
        return Object.assign({}, o, {
            id: 'studio:' + chave, slug: chave,
            cat: col.nome, genre: genero,
            thumb: o.thumb || o.logo,
            nota: o.imdbRating,
            categoryType: col.tipo === 'canal24h' ? 'live' : o.categoryType,
            destaque: true, destaqueOrdem: i + 1,
            _jogo: col.tipo === 'jogo'
        });
    }
    /** obra do Sidechain na prévia: só o que o índice leve traz (nome, ano, imagem) */
    function itemSCParaApp(c, i) {
        const v = vit.sc.porCaminho.get(c); if (!v) return null;
        const col = colDoCaminho(c) || {};
        return { id: 'sc:' + v._sc.k, slug: 'sc-' + i, title: v.nome, year: v.ano, cat: col.nome, thumb: v.capa, bannerThumb: v.banner || v.capa,
            categoryType: col.tipo === 'canal24h' ? 'live' : (v.eps ? 'series' : 'vod'), serie: v.eps ? v.nome : undefined, destaque: true, destaqueOrdem: i + 1 };
    }
    async function itensParaPrevia() {
        const lista = vit.lista.slice();
        const lidos = await Promise.all(lista.map(async c => {
            if (ehSC(c)) return null;
            if (!vit.cache.has(c)) vit.cache.set(c, estado.repo.ler(c).catch(() => null));
            return vit.cache.get(c);
        }));
        return lista.map((c, i) => (ehSC(c) ? itemSCParaApp(c, i) : lidos[i] ? itemParaApp(c, comAjustes(c, lidos[i]), i) : null)).filter(Boolean);
    }

    function criarTelaPrevia() {
        const tela = $('#vit-tela');
        if (!tela || $('#vit-frame')) return;
        const banner = new URL('vitrine/cz-banner.js', location.href).href;
        const f = document.createElement('iframe');
        f.id = 'vit-frame'; f.title = 'Prévia do banner da home';
        f.setAttribute('tabindex', '-1');
        f.srcdoc = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
          <link href="https://fonts.googleapis.com/css2?family=Saira:wght@500;700;800;900&family=Saira+Condensed:ital,wght@1,900&family=Press+Start+2P&display=swap" rel="stylesheet">
          <style>
            html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:#000;color:#fff}
          </style></head><body>
          <div id="czn-box"></div>
          <script src="${esc(new URL('vitrine/cz-navbar-sim.js', location.href).href)}"><\/script>
          <script>try { document.getElementById('czn-box').innerHTML = CZNavbarSim.html(); } catch (e) {}<\/script>
          <div id="app"></div>
          <script>
            window.state = {}; window.DB = { videos: [], games: [] };
            window.setView = function (v, id) { try { parent.__czsVitrineBotao && parent.__czsVitrineBotao(v, id); } catch (e) {} };
          <\/script>
          <script src="${esc(banner)}"><\/script>
          <script>
            document.getElementById('app').innerHTML = CZBanner.html();
            window.addEventListener('cz:banner:change', function (e) { try { parent.__czsVitrineMudou && parent.__czsVitrineMudou(e.detail); } catch (x) {} });
            try { parent.__czsVitrinePronta && parent.__czsVitrinePronta(); } catch (x) {}
          <\/script></body></html>`;
        tela.appendChild(f);
        // escala a TV de 1920 px para a largura do painel
        const escalar = () => { const w = tela.clientWidth; if (w) f.style.transform = `scale(${w / 1920})`; };
        escalar();
        if (window.ResizeObserver) { vit.prev.ro = new ResizeObserver(escalar); vit.prev.ro.observe(tela); }
        montarControlesPrevia();
    }
    function removerTelaPrevia() {
        const f = $('#vit-frame');
        if (f) { try { f.contentWindow.CZBanner.parar(); } catch (e) { /* */ } f.remove(); }
        if (vit.prev.ro) { vit.prev.ro.disconnect(); vit.prev.ro = null; }
        $$('.vit-linha.no-ar').forEach(l => l.classList.remove('no-ar'));
    }
    const bannerDaPrevia = () => { try { const f = $('#vit-frame'); return f && f.contentWindow && f.contentWindow.CZBanner; } catch (e) { return null; } };

    function montarControlesPrevia() {
        // a skin/efeito/vídeo da prévia ficam guardados neste navegador (não vão para o app)
        const cfg = Object.assign({ skin: 'auto', fx: 'auto', preview: true }, guardar.ler('cz_banner_cfg') || {});
        $('#vp-skin').innerHTML = Object.entries(SKINS_PREVIA).map(([k, n]) => `<option value="${k}" ${cfg.skin === k ? 'selected' : ''}>${n}</option>`).join('');
        $('#vp-fx').innerHTML = Object.entries(FX_PREVIA).map(([k, n]) => `<option value="${k}" ${cfg.fx === k ? 'selected' : ''}>${n}</option>`).join('');
        $('#vp-video').checked = cfg.preview !== false;
        const mudar = patch => { const b = bannerDaPrevia(); if (b) b.setConfig(patch); };
        $('#vp-skin').onchange = e => mudar({ skin: e.target.value });
        $('#vp-fx').onchange = e => mudar({ fx: e.target.value });
        $('#vp-video').onchange = e => mudar({ preview: e.target.checked });
        $('#vp-ant').onclick = () => { const b = bannerDaPrevia(); if (b) b.anterior(); };
        $('#vp-prox').onclick = () => { const b = bannerDaPrevia(); if (b) b.proximo(); };
        $('#vp-auto').onclick = () => {
            vit.prev.auto = !vit.prev.auto;
            const b = bannerDaPrevia(); if (b) b.auto(vit.prev.auto);
            $('#vp-auto').textContent = vit.prev.auto ? '⏸ Pausar' : '▶ Rodar';
        };
    }

    // ganchos chamados de dentro da TV da prévia
    window.__czsVitrinePronta = () => agendarPrevia(0);
    window.__czsVitrineMudou = d => {
        if (!d) return;
        vit.prev.idx = d.index;
        const cont = $('#vit-contador'); if (cont) cont.textContent = d.total ? `${String(d.index + 1).padStart(2, '0')} / ${String(d.total).padStart(2, '0')}` : '';
        $$('.vit-linha').forEach(l => l.classList.toggle('no-ar', +l.dataset.i === d.index));
    };
    window.__czsVitrineBotao = (view, id) => aviso(`No app, este botão abre o ${view === 'emulator' ? 'emulador' : 'player'} (${id}). Aqui é só a prévia.`);

    function irNaPrevia(i) { const b = bannerDaPrevia(); if (b && b.total()) b.ir(i); }

    /** Atualiza a prévia com a lista atual (espera um instante para juntar cliques seguidos) */
    function agendarPrevia(ms = 250) {
        clearTimeout(vit.prev.timer);
        vit.prev.timer = setTimeout(atualizarPrevia, ms);
    }
    async function atualizarPrevia() {
        const b = bannerDaPrevia(), f = $('#vit-frame');
        if (!b || !f || !vit.lista) return;
        const token = ++vit.prev.token;
        const itens = await itensParaPrevia();
        if (token !== vit.prev.token || !$('#vit-frame')) return;      // a lista mudou no meio do caminho
        const w = f.contentWindow;
        w.DB = { videos: itens.filter(x => !x._jogo), games: itens.filter(x => x._jogo) };
        $('#vit-tela-vazia').hidden = !!itens.length;
        f.style.visibility = itens.length ? '' : 'hidden';
        w.state.bannerIndex = Math.min(vit.prev.idx, Math.max(0, itens.length - 1));
        b.iniciar();
        if (!vit.prev.auto) b.auto(false);
        if (!itens.length) window.__czsVitrineMudou({ index: 0, total: 0 });
    }

    // ==================================================================
    // Adição rápida
    // ==================================================================
    const rapido = { texto: '', previa: null, arquivos: [], existentes: guardar.ler('czs-existentes') || 'trocar' };   // jogos que já existem: trocar | pular | juntar

    function desenharRapido() {
        const col = colecaoAtual();
        const tipo = C.TIPOS[col.tipo];
        const camposPadrao = { video: ['audio', 'marca'], canal: ['pais', 'idioma', 'categoria'], radio: ['pais', 'idioma', 'cidade'], jogo: ['console', 'marca'], canal24h: ['idioma'], livro: ['categoria', 'idioma', 'formato', 'marca'] }[col.tipo] || [];
        marcasEmUso();
        const padroes = tipo.campos.filter(c => camposPadrao.includes(c.k));
        const salvos = Object.assign({}, guardar.ler('czs-padroes-' + col.id) || {});
        // 📚 com uma estante escolhida na lista, ela já vem como a estante dos itens colados
        if (col.tipo === 'livro' && estado.estante && estado.estante !== '—') salvos.categoria = estado.estante;
        if (col.tipo === 'livro' && estado.idiomaLivro && estado.idiomaLivro !== '—') salvos.idioma = estado.idiomaLivro;
        if (ehColecaoCZ(col) && estado.idiomaCZ) salvos.idioma = estado.idiomaCZ;   // ➕ CZ+: os itens colados entram no idioma da barra
        if (col.tipo === 'video' && estado.audioV && estado.audioV !== '—') salvos.audio = estado.audioV;   // 🗣️ itens colados com o áudio da barra
        if (estado.marca && estado.marca !== '—') salvos.marca = estado.marca;   // 🏷️ com uma marca no filtro, ela já vem nos itens colados
        $('#conteudo-aba').innerHTML = `
          <div class="painel rapido">
            <label class="rot" for="r-texto">Cole aqui</label>
            <textarea class="campo" id="r-texto" placeholder="Exemplos:
Popeye o Marinheiro (1933) | https://…/popeye.mp4 | https://…/capa.jpg
https://…/Naruto%20S01E01.mp4
https://archive.org/details/algum_desenho
(ou uma lista M3U inteira, ou as mensagens do @CZStreamBot)">${esc(rapido.texto)}</textarea>
            <div class="exemplos"><span>Nome | link | capa</span><span>links soltos</span><span>lista M3U</span><span>mensagens do @CZStreamBot</span><span>archive.org</span><span>"Série S01E02" vira episódio</span></div>
            <div class="linha-acoes r-arquivos-linha">
              <label class="btn fantasma" for="r-arquivo" style="cursor:pointer">📂 Abrir lista em arquivo</label>
              <input type="file" id="r-arquivo" multiple accept=".txt,.m3u,.m3u8,.json,.csv,.tsv,.lpl,.xml" hidden>
              <span class="dica">TXT · JSON · CSV/TSV · M3U · RetroArch .lpl · gamelist.xml — ou arraste os arquivos para a caixa acima</span>
            </div>
            <div id="r-arquivos" class="r-arquivos"></div>
            <details class="r-opcoes"${salvos._base ? ' open' : ''}><summary>Lista com caminhos locais (./roms/jogo.sfc)?</summary>
              <label class="rot" for="r-base">Endereço base dos arquivos</label>
              <input class="campo" id="r-base" placeholder="https://archive.org/download/minha-colecao/" value="${esc(salvos._base || '')}">
              <div class="dica">Completa os caminhos relativos das listas do RetroArch/EmulationStation. Links completos (https://…) ficam como estão.</div>
            </details>
            ${padroes.length ? `<div class="padroes">${padroes.map(c => campoHtml(Object.assign({}, c, { obrigatorio: false }), salvos[c.k], 'r')).join('')}</div>
              <div class="dica">Esses valores valem para todos os itens colados que não trouxerem o seu próprio.</div>` : ''}
            <div class="linha-acoes">
              ${col.tipo === 'video' ? `<label class="check"><input type="checkbox" id="r-wiki" ${salvos._wiki ? 'checked' : ''}> Buscar sinopse, capas e episódios ${chaves().tmdb ? '(TMDB' + (chaves().omdb ? ' + nota IMDb' : '') + ')' : '(Wikipedia — <a href="#" id="r-chaves">ponha a chave do TMDB</a> para mais)'}</label>` : '<input type="checkbox" id="r-wiki" hidden>'}
              ${['livro', 'jogo', 'video'].includes(col.tipo) ? `<label class="check" title="Link de um item ou de uma PASTA do archive.org (…/download/item/pasta/): cada arquivo vira um item. Desmarcado: o item inteiro vira um só (no vídeo, uma série).">
                <input type="checkbox" id="r-pasta" ${(salvos._pasta !== undefined ? salvos._pasta : col.tipo !== 'video') ? 'checked' : ''}> 📂 archive.org: cada arquivo da pasta vira um item (${col.tipo === 'livro' ? 'livros, gibis' : col.tipo === 'jogo' ? 'ROMs' : 'filmes'})</label>` : ''}
              <label class="check"><input type="checkbox" id="r-rasc" ${(salvos._rasc !== undefined ? salvos._rasc : col.tipo === 'jogo') ? 'checked' : ''}> Salvar tudo como <b>rascunho</b> (confira e publique depois — filtro "Só rascunhos")</label>
              ${col.tipo === 'jogo' && chaves().steamgrid ? `<label class="check"><input type="checkbox" id="r-artes" ${salvos._artes ? 'checked' : ''}> Buscar capas agora (SteamGridDB, mais lento)</label>` : ''}
              <div class="espaco"></div>
              <button class="btn principal" id="r-analisar">Analisar</button>
            </div>
          </div>
          ${col.tipo === 'jogo' ? `<div class="dica" style="margin-top:8px">${col.consoles === 'consolesWeb'
                ? '🌐 Jogos web em massa: cada linha vira um <b>rascunho</b> com a licença por conferir. Depois use o filtro "Só rascunhos" e "☑ Mudar vários" para conferir licença e publicar.'
                : '🕹️ ROMs em massa: o console vem da extensão (.sfc, .gba, .md…); para .zip, .bin, .iso e .chd escolha o console acima. Sem nome na lista, o nome sai do arquivo e o robô troca pelo <b>nome oficial</b> identificando a ROM no ScreenScraper — e baixa capa, logo, banner, tela e vídeo.'}</div>` : ''}
          <div id="r-previa"></div>`;
        $('#r-texto').addEventListener('input', e => { rapido.texto = e.target.value; });
        const lerArquivos = async (files) => {
            for (const f of Array.from(files || [])) {
                if (f.size > 20 * 1024 * 1024) { aviso(f.name + ': arquivo grande demais (máx. 20 MB)', 'ruim'); continue; }
                rapido.arquivos = rapido.arquivos.filter(a => a.nome !== f.name).concat([{ nome: f.name, texto: await f.text(), tam: f.size }]);
            }
            desenharArquivos();
        };
        const desenharArquivos = () => {
            $('#r-arquivos').innerHTML = rapido.arquivos.map((a, i) => `<span class="r-arq">📄 ${esc(a.nome)} <small>${a.tam < 1024 ? a.tam + ' B' : Math.round(a.tam / 1024) + ' KB'}</small><button type="button" data-tira="${i}" aria-label="Tirar ${esc(a.nome)}">✕</button></span>`).join('');
            $$('[data-tira]').forEach(b => b.onclick = () => { rapido.arquivos.splice(+b.dataset.tira, 1); desenharArquivos(); });
        };
        desenharArquivos();
        $('#r-arquivo').addEventListener('change', e => { lerArquivos(e.target.files); e.target.value = ''; });
        const caixa = $('#r-texto');
        caixa.addEventListener('dragover', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); caixa.classList.add('soltando'); } });
        caixa.addEventListener('dragleave', () => caixa.classList.remove('soltando'));
        caixa.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); caixa.classList.remove('soltando'); lerArquivos(e.dataTransfer.files); } });
        $('#r-analisar').addEventListener('click', () => analisarRapido(col, padroes));
        const linkChaves = $('#r-chaves');
        if (linkChaves) linkChaves.addEventListener('click', ev => { ev.preventDefault(); mostrarChaves(); });
        if (rapido.previa && rapido.previa.col === col.id) desenharPrevia(col);
    }

    async function analisarRapido(col, padroes) {
        const btn = $('#r-analisar');
        const pad = lerCampos($('#conteudo-aba'), padroes.map(c => Object.assign({}, c)));
        const wiki = $('#r-wiki').checked;
        const rasc = $('#r-rasc').checked, artes = !!($('#r-artes') && $('#r-artes').checked), base = $('#r-base').value.trim();
        const cadaArquivo = !!($('#r-pasta') && $('#r-pasta').checked);
        guardar.gravar('czs-padroes-' + col.id, Object.assign({}, pad, { _wiki: wiki, _rasc: rasc, _artes: artes, _base: base, _pasta: cadaArquivo }));
        const entradas = rapido.texto.trim() ? C.lerTextoColado(rapido.texto) : [];
        for (const a of rapido.arquivos) {
            try { entradas.push(...C.lerListaArquivo(a.nome, a.texto, { base })); }
            catch (e) { aviso(e.message, 'ruim'); }
        }
        // link do archive.org colado no "Endereço base" (e nada na caixa de cima): entende como o link a importar
        if (!entradas.length && !rapido.arquivos.length && C.idDoArchive(base)) {
            entradas.push(...C.lerTextoColado(base));
            rapido.texto = base; $('#r-texto').value = base; $('#r-base').value = '';
            guardar.gravar('czs-padroes-' + col.id, Object.assign({}, guardar.ler('czs-padroes-' + col.id) || {}, { _base: '' }));
            aviso('O link estava no "Endereço base" (que é só para listas com caminhos ./roms/…): passei para a caixa "Cole aqui".', 'ok');
        }
        if (!entradas.length) { aviso('Não achei nenhum link no texto colado nem nos arquivos.', 'ruim'); return; }
        btn.disabled = true;
        // 📂 archive.org (item ou PASTA com vários arquivos): cada arquivo vira um item
        if (cadaArquivo) {
            const tipoArq = col.tipo === 'jogo' ? 'jogo' : col.tipo === 'livro' ? 'livro' : 'video';
            const abertas = [];
            for (let i = entradas.length - 1; i >= 0; i--) {
                const e = entradas[i], u = (e.links || [])[0] || '';
                if (!e.archive || !C.idDoArchive(u)) continue;
                btn.textContent = 'Abrindo a pasta do archive.org…';
                try {
                    const its = await C.importarItensArchive(u, fetchExterno, { tipo: tipoArq });
                    // 🔒 coleção com cadeado: no app os arquivos dão 401 (pedem login) e não abrem
                    const rs = its.restricao || {};
                    let fechada = rs.restrito;
                    if (!fechada && its.length && tipoArq === 'jogo') {                // o archive.org nem sempre marca: testa 1 arquivo de verdade
                        try {
                            const l0 = (its[0].links || [])[0];
                            const st = estado.repo && estado.repo.usaProxy
                                ? ((await (await fetch('/api/checar-link?url=' + encodeURIComponent(l0))).json()).status)   // painel local: o servidor testa (só 1 byte)
                                : (await fetch(l0, { headers: { Range: 'bytes=0-0' } })).status;
                            if (st === 401 || st === 403) fechada = true;
                        } catch (er) { /* sem teste: segue */ }
                    }
                    if (fechada) {
                        entradas.splice(i, 1);
                        aviso(`🔒 ${C.pastaDoArchive(u) || e.archive}: coleção RESTRITA no archive.org (os arquivos pedem login). No app os jogos não abririam (erro 401), então nada dela foi importado.`, 'ruim');
                        continue;
                    }
                    if (rs.removidos) aviso(`🔒 ${rs.removidos} arquivo(s) com cadeado ficaram de fora (no app não abririam).`, '');
                    if (!its.length) continue;                                     // nada do tipo: segue como antes (o item inteiro)
                    entradas.splice(i, 1, ...its.slice(0, 3000));
                    abertas.push(`${C.pastaDoArchive(u) || e.archive}: ${its.length} arquivo(s)${its.length > 3000 ? ' (os 3.000 primeiros)' : ''}`);
                } catch (err) { aviso('archive.org: ' + err.message, 'ruim'); }
            }
            if (abertas.length) aviso('📂 ' + abertas.join(' · '), 'ok');
        }
        let itens = C.agruparEntradas(entradas, { series: col.tipo === 'video' });
        const linhas = [];
        for (let i = 0; i < itens.length; i++) {
            btn.textContent = `Analisando ${i + 1}/${itens.length}…`;
            let it = itens[i];
            const avisos = [];
            if (it.categoria) it.categoria = C.traduzirCategoria(it.categoria);
            // jogos: console pela extensão da ROM / pelo sistema da lista, nome limpo do arquivo
            if (col.tipo === 'jogo') { const r = C.prepararJogoEmMassa(it, col, estado.config, pad.console); it = r.item; avisos.push(...r.avisos); }
            for (const [k, v] of Object.entries(pad)) if (it[k] === undefined || it[k] === '') it[k] = v;
            if (col.tipo !== 'video') delete it.audio;
            if (rasc) it._rascunho = true;
            if (it.archive && !(it.links || []).length) {
                try {
                    const a = await C.importarArchive(it.archive, fetchExterno, { torrent: !!col.torrent, livro: col.tipo === 'livro' });
                    const nomeManual = it.nome !== it.archive ? it.nome : null;
                    it = C.mesclarItem(a, Object.assign({}, it, { nome: nomeManual || a.nome }));
                    delete it.archive;
                } catch (e) { avisos.push('archive.org: ' + e.message); }
            }
            // com link do TMDB/IMDb colado, busca sempre; sem link, só se a caixinha estiver marcada
            if (col.tipo === 'video' && it.nome && (wiki || it.tmdb || it.imdb)) {
                const ch = chaves();
                const r = await C.completarItem(it, { tmdb: ch.tmdb, omdb: ch.omdb, wiki, fetchFn: fetchExterno, tipoColecao: col.tipo });
                it = r.item; avisos.push(...r.avisos);
            } else if (col.tipo === 'jogo' && artes && it.nome && chaves().steamgrid && (!it.logo || !it.capa || !it.banner)) {
                const r = await C.completarItem(it, { steamgrid: chaves().steamgrid, screenscraper: chaves().screenscraper, fetchFn: fetchExterno, tipoColecao: 'jogo' });
                it = r.item; avisos.push(...r.avisos);
            }
            const normal = C.normalizarItem(it, col);
            const { erros } = C.validarItem(normal, col, estado.config);
            const existente = acharExistente(col, normal);
            linhas.push({ item: normal, erros, avisos, existente, incluir: !erros.length });
        }
        btn.disabled = false; btn.textContent = 'Analisar';
        rapido.previa = { col: col.id, linhas };
        desenharPrevia(col);
    }

    /** 🧬 "Já existe!": juntar como cópia, criar mesmo assim ou voltar → 'juntar' | 'criar' | null */
    function perguntarJaExiste(m, novo, col) {
        return new Promise(ok => {
            const d = document.createElement('div');
            d.className = 'mc-dlg-fundo';
            const r = m.r, n = (r.lks || []).length;
            d.innerHTML = `<div class="mc-dlg" role="dialog" aria-modal="true">
              <h3>🧬 ${m.nivel === 'certeza' ? 'Já existe!' : 'Parece que já existe'}</h3>
              <div class="mc-dlg-item">${r.capa ? `<img src="${esc(r.capa)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div><b>${esc(r.nome)}</b>${r.ano ? ` (${esc(r.ano)})` : ''}<br><span class="dica">${esc(col.nome)} · ${n} cópia${n === 1 ? '' : 's'} · ${esc(m.motivo)}</span></div></div>
              <p class="dica">Juntando, o link novo vira mais uma cópia desse item: no app continua <b>1 card</b> e, se a ativa cair, o player troca sozinho.</p>
              <div class="mc-dlg-bt"><button class="btn principal" data-r="juntar">Juntar como cópia</button><button class="btn" data-r="criar">Criar mesmo assim</button><button class="btn fantasma" data-r="">Voltar</button></div>
            </div>`;
            const fim = (v) => { d.remove(); ok(v || null); };
            d.addEventListener('click', ev => { const b = ev.target.closest('[data-r]'); if (b) fim(b.dataset.r); else if (ev.target === d) fim(null); });
            document.body.appendChild(d);
            d.querySelector('[data-r="juntar"]').focus();
        });
    }
    function acharExistente(col, item) {
        if (col.tipo === 'video') { const m = C.acharMesmoVideo(estado.indice, col, item); if (m) return Object.assign({ _mc: m.motivo }, m.r); }   // 🧬 mesmo TMDB/IMDb/link/nome
        if (col.tipo === 'jogo') {   // 🎮 mesmo arquivo de ROM (mesmo nome, com ou sem a região) = o mesmo jogo, mesmo que o nome do card tenha mudado
            const arq = item._romArquivo || (item.links || [])[0];
            if (arq) {
                const daCol = estado.indice.filter(i => i.caminho.startsWith('conteudo/' + col.id + '/') && (i.lks || []).length);
                const k = C.chaveArquivoRom(arq), k2 = C.chaveArquivoRom(arq, true);
                const exato = daCol.find(i => i.lks.some(l => C.chaveArquivoRom(l) === k));
                if (exato) return exato;
                const soltos = daCol.filter(i => i.lks.some(l => C.chaveArquivoRom(l, true) === k2));
                if (soltos.length === 1) return soltos[0];
            }
        }
        const alvo = C.normText(item.nome);
        const sub = col.subpasta;
        return estado.indice.find(i => i.caminho.startsWith('conteudo/' + col.id + '/') && C.normText(i.nome) === alvo && C.normText(i.versao || '') === C.normText(item.versao || '') &&
            (!sub || i.caminho.split('/')[2] === C.slugify(C.valorSubpasta(col, item) || 'outros'))) || null;
    }

    function desenharPrevia(col) {
        const { linhas } = rapido.previa;
        const ok = linhas.filter(l => l.incluir).length;
        const resumo = l => {
            const eps = C.contarEpisodios(l.item);
            if (eps) return `série · ${l.item.temporadas.length} temp. · ${eps} ep.`;
            return { video: 'filme/avulso', canal: [l.item.pais, l.item.categoria].filter(Boolean).join(' · ') || 'canal', radio: l.item.pais || 'rádio', jogo: l.item.console || 'jogo',
                canal24h: col.subpasta === 'idioma' ? 'canal · ' + (C.valorSubpasta(col, l.item) || '—') : 'canal 24h',
                livro: [l.item.categoria, l.item.formato || C.formatoDoLink((l.item.links || [])[0]), l.item.idioma].filter(Boolean).join(' · ') || 'livro' }[col.tipo];
        };
        $('#r-previa').innerHTML = `
          <div class="painel" style="margin-top:16px">
            <div class="linha-acoes" style="margin-top:0">
              <b>${linhas.length} encontrados</b><span class="dica">${ok} prontos para salvar</span>
              <div class="espaco"></div>
              <button class="btn principal" id="r-salvar" ${ok ? '' : 'disabled'}>Salvar ${ok} ${ok === 1 ? 'item' : 'itens'}</button>
            </div>
            ${col.tipo === 'jogo' && linhas.some(l => l.incluir && l.existente) ? `<div class="linha-acoes" style="margin-top:8px">
              <label class="rot" for="r-existentes">🧬 ${linhas.filter(l => l.incluir && l.existente).length} já existem no Studio:</label>
              <select class="campo" id="r-existentes" style="max-width:420px">
                <option value="trocar" ${rapido.existentes === 'trocar' ? 'selected' : ''}>🔗 Trocar o link pelo novo (mantém capa e dados)</option>
                <option value="pular" ${rapido.existentes === 'pular' ? 'selected' : ''}>⏭ Ignorar (só adiciona os jogos que faltam)</option>
                <option value="juntar" ${rapido.existentes === 'juntar' ? 'selected' : ''}>➕ Juntar como cópia (fica com os dois links)</option>
              </select>
              <span class="dica">Os que não existem entram como jogos novos.</span></div>` : ''}
            <div class="tabela-rolagem"><table class="tabela">
              <thead><tr><th style="width:36px"><span class="sr">Incluir</span></th><th>Nome</th><th>O que é</th><th>Destino</th></tr></thead>
              <tbody>${linhas.map((l, i) => `
                <tr>
                  <td><input type="checkbox" data-inc="${i}" ${l.incluir ? 'checked' : ''} ${l.erros.length ? 'disabled' : ''} aria-label="Incluir ${esc(l.item.nome)}"></td>
                  <td><input class="campo" data-nome="${i}" value="${esc(l.item.nome)}" aria-label="Nome">
                    ${l.erros.length ? `<div class="erros">${l.erros.map(esc).join('<br>')}</div>` : ''}
                    ${l.avisos.length ? `<div class="dica">${l.avisos.map(esc).join('<br>')}</div>` : ''}</td>
                  <td>${esc(resumo(l))}${l.item.ano ? ' · ' + l.item.ano : ''}</td>
                  <td>${l.erros.length ? '<span class="tag erro">com erro</span>' : l.existente ? `<span class="tag junta" title="${esc(l.existente.caminho)}">🧬 junta com "${esc(l.existente.nome)}"${l.existente._mc ? ' · ' + esc(l.existente._mc) : ''}</span>` : '<span class="tag novo">novo</span>'}${!l.erros.length && l.item._rascunho && !l.existente ? ' <span class="selo rasc">rascunho</span>' : ''}${l.item._nomeDoArquivo ? ' <span class="selo auto" title="O robô troca pelo nome oficial quando identificar a ROM">nome do arquivo</span>' : ''}</td>
                </tr>`).join('')}</tbody>
            </table></div>
          </div>`;
        $$('[data-inc]').forEach(c => c.onchange = () => { linhas[+c.dataset.inc].incluir = c.checked; desenharPrevia(col); });
        $$('[data-nome]').forEach(c => c.onchange = () => {
            const l = linhas[+c.dataset.nome];
            l.item.nome = c.value.trim();
            delete l.item._nomeDoArquivo;            // nome escrito à mão: o robô não troca
            l.erros = C.validarItem(l.item, col, estado.config).erros;
            l.existente = acharExistente(col, l.item);
            l.incluir = !l.erros.length;
            desenharPrevia(col);
        });
        const rEx = $('#r-existentes');
        if (rEx) rEx.onchange = () => { rapido.existentes = rEx.value; guardar.gravar('czs-existentes', rEx.value); };
        $('#r-salvar').onclick = () => salvarRapido(col);
    }

    async function salvarRapido(col) {
        const btn = $('#r-salvar');
        const escolhidos = rapido.previa.linhas.filter(l => l.incluir);
        const mudancas = [];
        const ocupados = new Set(estado.indice.map(i => i.caminho));
        try {
            btn.disabled = true; btn.textContent = 'Preparando…';
            const porCaminho = new Map(); // dois colados com o mesmo nome viram um só
            for (const l of escolhidos) {
                const existente = l.existente || null;
                if (existente && col.tipo === 'jogo' && rapido.existentes === 'pular') continue;   // ⏭ já tem: não mexe
                if (existente) {
                    const atual = porCaminho.get(existente.caminho) || C.normalizarItem(await estado.repo.ler(existente.caminho), col);
                    // juntar com um item que já existe nunca o devolve para rascunho nem troca o nome dele
                    if (col.tipo === 'jogo' && rapido.existentes !== 'juntar' && (l.item.links || []).length) {
                        // 🔗 trocar a fonte: só o link (e o nome do arquivo da ROM) mudam; capa, nome, dados e rascunho ficam
                        const novo = Object.assign({}, atual, { links: l.item.links.slice() });
                        if (l.item._romArquivo) novo._romArquivo = l.item._romArquivo;
                        porCaminho.set(existente.caminho, novo);
                        continue;
                    }
                    const extra = Object.assign({}, l.item); delete extra._rascunho; delete extra._nomeDoArquivo;
                    porCaminho.set(existente.caminho, C.mesclarItem(atual, extra));
                    continue;
                }
                const novoNoLote = [...porCaminho.entries()].find(([c, it]) => !ocupados.has(c) && C.mesmoNomeEVersao(it, l.item) && C.caminhoItem(col, it).split('/').slice(0, -1).join('/') === C.caminhoItem(col, l.item).split('/').slice(0, -1).join('/'));
                if (novoNoLote) { porCaminho.set(novoNoLote[0], C.mesclarItem(novoNoLote[1], l.item)); continue; }
                const base = C.caminhoItem(col, l.item);
                const pasta = base.slice(0, base.lastIndexOf('/') + 1);
                const nomesNaPasta = new Set([...ocupados, ...porCaminho.keys()].filter(c => c.startsWith(pasta) && !c.slice(pasta.length).includes('/')).map(c => c.slice(pasta.length).replace(/\.json$/, '')));
                const caminho = C.caminhoItem(col, l.item, C.slugLivre(C.slugify(l.item.nome), nomesNaPasta));
                porCaminho.set(caminho, l.item);
            }
            for (const [caminho, item] of porCaminho) mudancas.push({ caminho, conteudo: C.serializar(item) });
            const emRasc = escolhidos.filter(l => l.item._rascunho && !l.existente).length;
            if (!mudancas.length) { aviso('⏭ Nada novo: todos os jogos dessa lista já estão no Studio.', 'ok'); btn.disabled = false; btn.textContent = 'Salvar'; return; }
            await gravar(mudancas, `Studio: +${mudancas.length} em ${col.nome} (adição ${rapido.arquivos.length || mudancas.length > 30 ? 'em massa' : 'rápida'}${emRasc ? ', ' + emRasc + ' como rascunho' : ''})`, btn);
            const juntados = escolhidos.filter(l => l.existente).length;
            if (juntados && col.tipo === 'jogo' && rapido.existentes === 'pular') aviso(`⏭ ${escolhidos.length - juntados} jogos novos adicionados · ${juntados} que já existiam foram ignorados.`, 'ok');
            else if (juntados) aviso(col.tipo === 'jogo' && rapido.existentes !== 'juntar'
                ? `🔗 ${escolhidos.length - juntados} jogos novos · ${juntados} já existiam e trocaram o link (capa e dados mantidos).`
                : `🧬 ${escolhidos.length - juntados} novos · ${juntados} já existiam e viraram cópia (1 card no app).`, 'ok');
            rapido.previa = null; rapido.texto = ''; rapido.arquivos = [];
            estado.aba = 'itens';
            desenharArea();
        } catch (e) {
            btn.disabled = false; btn.textContent = 'Tentar de novo';
        }
    }

    // ==================================================================
    // Links publicados
    // ==================================================================
    // ==================================================================
    // 🔗 Link test: abre o link do jogo numa janela (jogo web roda ali mesmo; ROM só é checada)
    // ==================================================================
    document.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-teste-link]'); if (!b) return;
        const caixa = document.getElementById(b.dataset.testeLink);
        const links = String(caixa ? caixa.value : '').split(/\s*\n\s*/).map(x => x.trim()).filter(Boolean);
        if (!links.length) { aviso('Coloque o link no campo antes de testar.', 'ruim'); if (caixa) caixa.focus(); return; }
        const gaveta = b.closest('.gaveta');
        const sel = gaveta && gaveta.querySelector('[data-k="console"]');
        abrirTesteLink(links, sel ? sel.value : '');
    });
    async function checarLink(u) {
        if (!(estado.repo && estado.repo.usaProxy)) return null;              // online (GitHub Pages) não tem servidor para checar
        try { const r = await fetch('/api/checar-link?url=' + encodeURIComponent(u)); return await r.json(); }
        catch (e) { return { erro: e.message }; }
    }
    function abrirTesteLink(links, consoleId) {
        const web = C.consoleWeb(consoleId, estado.config) || !consoleId && /\.html?(\?|#|$)|\/$/.test(links[0]);
        const fundo = document.createElement('div');
        fundo.className = 'fundo-modal teste-link-fundo';
        fundo.innerHTML = `
          <div class="teste-link" role="dialog" aria-modal="true" aria-labelledby="tl-t">
            <div class="tl-topo">
              <b id="tl-t">🔗 Link test</b>
              ${links.length > 1 ? `<select class="campo" id="tl-qual" aria-label="Qual link">${links.map((u, i) => `<option value="${i}">Link ${i + 1}${i ? ' (reserva)' : ''}</option>`).join('')}</select>` : ''}
              <code class="tl-url" id="tl-url"></code>
              <div class="espaco"></div>
              ${web ? '<button class="btn fantasma" id="tl-recarregar" title="Carregar de novo">↻ Recarregar</button><button class="btn fantasma" id="tl-cheia" title="Tela cheia">⛶</button>' : ''}
              <a class="btn fantasma" id="tl-aba" target="_blank" rel="noopener noreferrer">Abrir em nova aba ↗</a>
              <button class="btn" id="tl-fechar">Fechar</button>
            </div>
            <div class="tl-status" id="tl-status"></div>
            <div class="tl-palco" id="tl-palco"></div>
          </div>`;
        document.body.appendChild(fundo);
        const fechar = () => { fundo.remove(); document.removeEventListener('keydown', tecla, true); };
        const tecla = (e) => { if (e.key === 'Escape' && !document.fullscreenElement) { e.stopPropagation(); fechar(); } };
        document.addEventListener('keydown', tecla, true);
        $('#tl-fechar', fundo).onclick = fechar;
        fundo.addEventListener('mousedown', ev => { if (ev.target === fundo) fechar(); });
        let atual = 0, vez = 0;
        const status = (html, tipo) => { const el = $('#tl-status', fundo); el.className = 'tl-status ' + (tipo || ''); el.innerHTML = html; };
        async function carregar() {
            const minha = ++vez, u = links[atual];
            $('#tl-url', fundo).textContent = u;
            $('#tl-aba', fundo).href = u;
            const palco = $('#tl-palco', fundo);
            if (!/^https?:\/\//i.test(u)) { palco.innerHTML = ''; return status('❌ Isso não é um link http(s) — o jogo não vai abrir no app.', 'ruim'); }
            // duas coisas chegam em qualquer ordem: a página carregando no quadro e a checagem do servidor local
            const est = { carregou: null, chec: undefined };
            const pintar = () => {
                if (minha !== vez || !fundo.isConnected) return;
                const r = est.chec;
                const carregouTxt = est.carregou != null ? `A página carregou em ${est.carregou < 0.1 ? 'menos de 0,1' : est.carregou.toFixed(1).replace('.', ',')} s — veja se o jogo aparece e responde ao teclado/controle (clique nele primeiro).` : '';
                if (r === undefined) return status(web ? (carregouTxt ? '✅ ' + carregouTxt : '⏳ Abrindo o jogo…') : '⏳ Checando o link…', carregouTxt ? 'ok' : '');
                if (r === null) return status(web
                    ? (carregouTxt ? '✅ ' + carregouTxt : '⏳ Abrindo o jogo…') + '<br><span class="dica">Se ficar em branco ou aparecer "recusou a conexão", o site não deixa abrir dentro de outra página: aqui no teste não abre, mas <b>no app do PC abre</b> (o app tira esse bloqueio só no cartucho web). Na TV e no navegador não abre — marque <b>"Só PC"</b> no jogo. A checagem completa (link quebrado, bloqueio) funciona com o painel no PC: node tools/painel.mjs</span>'
                    : 'ℹ Online não dá para checar daqui (o navegador bloqueia). Rode o painel no PC (node tools/painel.mjs) para a checagem completa, ou abra em nova aba.', carregouTxt ? 'ok' : '');
                if (r.erro) return status('❌ O link não respondeu: ' + esc(r.erro), 'ruim');
                const tam = r.tamanho ? ' · ' + (r.tamanho > 1048576 ? (r.tamanho / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(r.tamanho / 1024)) + ' KB') : '';
                const info = `HTTP ${r.status}${r.tipo ? ' · ' + esc(r.tipo) : ''}${tam}${r.final && r.final !== u ? ' · redireciona para <code>' + esc(r.final) + '</code>' : ''}`;
                if (r.status >= 400) return status(`❌ Link quebrado (${info}).`, 'ruim');
                if (web && r.bloqueiaQuadro) return status(`⚠ O link funciona (${info}), mas o site <b>não deixa abrir dentro de outra página</b> (${esc(r.bloqueiaQuadro)}). Por isso aparece "recusou a conexão" aqui no teste. <b>No app do PC ele abre normalmente</b> (o app tira esse bloqueio só no cartucho web); na TV e no navegador não — marque <b>"Só PC"</b> no jogo. Para conferir o jogo agora, use "Abrir em nova aba".`, 'aviso');
                if (web && r.tipo && !/html/i.test(r.tipo)) return status(`⚠ O link responde (${info}), mas não é uma página: o jogo web precisa do link da página (…/index.html).`, 'aviso');
                if (!web && /html/i.test(r.tipo || '')) return status(`⚠ O link responde (${info}), mas é uma página, não o arquivo da ROM.`, 'aviso');
                status(`✅ Link no ar (${info}).` + (carregouTxt ? '<br>' + carregouTxt : web ? '<br>⏳ Abrindo o jogo…' : ''), 'ok');
            };
            if (web) {
                // o quadro já nasce com o link (sem o "about:blank" que dispararia um load falso)
                const q = document.createElement('iframe');
                q.id = 'tl-quadro'; q.title = 'Jogo em teste'; q.allowFullscreen = true; q.referrerPolicy = 'no-referrer-when-downgrade';
                q.setAttribute('allow', 'autoplay; fullscreen; gamepad; pointer-lock; clipboard-write');
                q.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock allow-forms allow-popups allow-modals allow-downloads');
                const t0 = performance.now();
                q.addEventListener('load', () => { est.carregou = (performance.now() - t0) / 1000; pintar(); }, { once: true });
                q.src = u;
                palco.innerHTML = ''; palco.appendChild(q);
            } else {
                palco.innerHTML = '<div class="tl-rom">🕹️ ROM de emulador: o link baixa o arquivo, então aqui ele só é <b>checado</b>.<br>Use "Abrir em nova aba" para baixar e conferir.</div>';
            }
            pintar();
            est.chec = await checarLink(u);
            pintar();
        }
        if ($('#tl-qual', fundo)) $('#tl-qual', fundo).onchange = (e) => { atual = +e.target.value; carregar(); };
        if (web) {
            $('#tl-recarregar', fundo).onclick = carregar;
            $('#tl-cheia', fundo).onclick = () => { const q = $('#tl-quadro', fundo); if (q && q.requestFullscreen) q.requestFullscreen().catch(() => {}); };
        }
        carregar();
    }

    function mostrarPublicacao() {
        const cfg = estado.config;
        const base = cfg.publicacao.baseUrl;
        const fundo = document.createElement('div');
        fundo.className = 'fundo-modal';
        const linhas = cfg.colecoes.map(c => {
            const arqs = c.tipo === 'jogo' ? [`${c.id}.json`, `${c.id}/<console>.json`]
                : c.listasPorIdioma ? [`${c.id}.json`, `${c.id}/idiomas.json`].concat((cfg[c.listasPorIdioma] || []).map(l => `${c.id}/${C.slugify(l.codigo)}.json`))
                : c.tipo === 'livro' ? [`${c.id}.json`, `${c.id}/indice.json`]
                : [`${c.id}.json`].concat(['canal', 'canal24h', 'radio'].includes(c.tipo) ? [`${c.id}.m3u`] : []);
            return `<tr><td>${esc(c.icone || '')} ${esc(c.nome)}</td><td>${arqs.map(a => a.includes('<') ? `<code>${esc(base + a)}</code>` : `<a href="${esc(base + a)}" target="_blank" rel="noopener">${esc(a)}</a>`).join('<br>')}</td></tr>`;
        }).join('');
        fundo.innerHTML = `
          <div class="gaveta" role="dialog" aria-modal="true" aria-labelledby="pub-t">
            <h2 id="pub-t">Links publicados</h2>
            <p class="dica">Estes endereços nunca mudam. O cartoonzine-cloud lê daqui; o TVzine e players IPTV podem usar os .m3u direto.</p>
            <div class="tabela-rolagem"><table class="tabela"><thead><tr><th>Coleção</th><th>Arquivos</th></tr></thead><tbody>${linhas}</tbody></table></div>
            <div class="painel" style="margin-top:18px">
              <b>Ligar ao cartoonzine-cloud (uma vez só)</b>
              <p class="dica">No seu PC, com os dois repositórios lado a lado:</p>
              <pre class="json">node tools/ligar-cloud.mjs ../cartoonzine-cloud/sources.json</pre>
              <p class="dica">Isso preenche as vagas vazias do sources.json (Cartoons VOD, Animes, Desenhos 24 Horas, Rádios, cada console…) com os links acima. Lista completa: <a href="${esc(base)}fontes-cloud.json" target="_blank" rel="noopener">fontes-cloud.json</a> · Resumo: <a href="${esc(base)}index.json" target="_blank" rel="noopener">index.json</a> · Erros: <a href="${esc(base)}relatorio.json" target="_blank" rel="noopener">relatorio.json</a></p>
            </div>
            ${estado.repo.modo === 'github' ? `<p><a href="https://github.com/${esc(estado.repo.repo)}/actions" target="_blank" rel="noopener">Ver o robô publicando (GitHub Actions) →</a></p>` : ''}
            <div class="linha-acoes"><button class="btn" id="pub-fechar">Fechar</button></div>
          </div>`;
        document.body.appendChild(fundo);
        const fechar = () => fundo.remove();
        $('#pub-fechar', fundo).onclick = fechar;
        fundo.addEventListener('mousedown', ev => { if (ev.target === fundo) fechar(); });
    }

    // ==================================================================
    // Início
    // ==================================================================
    $('#btn-publicacao').addEventListener('click', mostrarPublicacao);
    $('#btn-chaves').addEventListener('click', mostrarChaves);
    // 🎬 Vitrine: endereço próprio (…/painel/#vitrine), dá para favoritar e abrir direto
    $('#btn-vitrine').addEventListener('click', () => { if (location.hash !== '#vitrine') location.hash = 'vitrine'; });
    $('#btn-prateleira').addEventListener('click', () => { if (location.hash !== '#prateleira') location.hash = 'prateleira'; });
    $('#btn-linkedit').addEventListener('click', () => { if (location.hash !== '#linkedit') location.hash = 'linkedit'; });
    // 🔀 entrada direta da Sidechain (abre o Link Edit já com a Sidechain aberta)
    $('#btn-sidechain').addEventListener('click', () => { if (location.hash !== '#sidechain') location.hash = 'sidechain'; else if (window.CZLinkEdit && window.CZLinkEdit.sidechain) window.CZLinkEdit.sidechain(); });
    $('#btn-multicopy').addEventListener('click', () => { if (location.hash !== '#multicopy') location.hash = 'multicopy'; });
    $('#btn-czcloud').addEventListener('click', () => { if (location.hash !== '#czcloud') location.hash = 'czcloud'; });
    $('#btn-chatmestre').addEventListener('click', () => { if (location.hash !== '#chatmestre') location.hash = 'chatmestre'; });
    $('#btn-atendimento').addEventListener('click', () => { if (location.hash !== '#atendimento') location.hash = 'atendimento'; });
    // volta para as coleções (de qualquer tela: Link Edit, Vitrine, Prateleira)
    const irParaColecoes = () => {
        if (!estado.repo || estado.tela === 'colecoes') return;
        if (estado.tela === 'vitrine' && !sairDaVitrineOk()) return;
        history.pushState(null, '', location.pathname + location.search);
        estado.tela = 'colecoes';
        desenharApp();
    };
    $('#btn-colecoes').addEventListener('click', irParaColecoes);
    window.CZStudio = Object.assign(window.CZStudio || {}, { irParaColecoes });
    window.addEventListener('hashchange', () => {
        if (!estado.repo) return;
        const quer = telaDoHash();
        if (quer === estado.tela) {
            // Link Edit ↔ Sidechain: a mesma tela; só abre a Sidechain e acende o botão certo
            if (quer === 'linkedit') {
                $('#btn-linkedit').classList.toggle('ativo', location.hash !== '#sidechain');
                $('#btn-sidechain').classList.toggle('ativo', location.hash === '#sidechain');
                if (location.hash === '#sidechain' && window.CZLinkEdit && window.CZLinkEdit.sidechain) window.CZLinkEdit.sidechain();
            }
            return;
        }
        if (estado.tela === 'vitrine' && !sairDaVitrineOk()) { history.replaceState(null, '', '#vitrine'); return; }
        estado.tela = quer;
        desenharApp();
    });
    window.addEventListener('beforeunload', ev => { if (estado.tela === 'vitrine' && mudancasVitrine().length) { ev.preventDefault(); ev.returnValue = ''; } });
    $('#btn-sair').addEventListener('click', () => {
        guardar.apagar('czs-github');
        estado.repo = null;
        $('#status').textContent = 'desconectado'; $('#status').className = 'chip';
        $('#btn-sair').hidden = true; $('#btn-sidechain').hidden = true; $('#btn-publicacao').hidden = true; $('#btn-chaves').hidden = true; $('#btn-vitrine').hidden = true; $('#btn-prateleira').hidden = true; $('#btn-linkedit').hidden = true; $('#btn-multicopy').hidden = true; $('#btn-czcloud').hidden = true; $('#btn-chatmestre').hidden = true; $('#btn-atendimento').hidden = true; $('#btn-colecoes').hidden = true;
        vit.lista = null; limparAjustes();
        telaConectar();
    });

    (async function iniciar() {
        if (location.protocol !== 'file:') {
            try { await conectar(new RepoLocal()); return; } catch (e) { /* não é o servidor local */ }
        }
        const gh = guardar.ler('czs-github');
        if (gh && gh.token) {
            try { await conectar(new RepoGitHub(gh)); return; } catch (e) { return telaConectar(e.message); }
        }
        telaConectar();
    })();
})();
