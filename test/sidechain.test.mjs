/** 🔗 Link Sidechain (core/linkedit-core.js).  Rodar:  node --test test/sidechain.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const L = createRequire(import.meta.url)('../core/linkedit-core.js');

const config = { publicacao: { repo: 'cz/studio' }, colecoes: [
    { id: 'cartoons', nome: 'Cartoons', tipo: 'video', fonteCloud: { nome: 'Cartoons VOD', tipo: 'vod_json', prefixoId: 'VOD_CRT', targetCategory: 'Cartoons' } },
    { id: 'animes', nome: 'Animes', tipo: 'video', fonteCloud: { nome: 'Animes', tipo: 'vod_json', prefixoId: 'LIV_ANI', targetCategory: 'Animes' } },
    { id: 'canais', nome: 'Canais (TVzine)', tipo: 'canal', fonteCloud: { nome: 'TVzine - Canais (Studio)', tipo: 'tvzine_worker', prefixoId: 'TV' } },
    { id: 'desenhos-24h', nome: 'Desenhos 24 Horas', tipo: 'canal24h', fonteCloud: { nome: 'Desenhos 24 Horas', tipo: 'vod_m3u', prefixoId: 'LIV_KID' } },
    { id: 'jogos', nome: 'Jogos', tipo: 'jogo' }
] };
const M3U = `#EXTM3U
#EXTINF:-1 group-title="Cartoons",Pica-Pau S01E01
http://v/pica1.mp4
#EXTINF:-1 group-title="Cartoons",Tom e Jerry S01E01
http://v/tom1.mp4
#EXTINF:-1 group-title="Anime",Naruto S01E01
http://v/naruto1.mp4
#EXTINF:-1 group-title="Anime",Naruto S01E02
http://v/naruto2.mp4
#EXTINF:-1 group-title="Anime",Dragon Ball S01E01
http://v/db1.mp4
`;
const canais = () => L.lerLista(M3U, 'teste').canais;
const vivo = (cs) => cs.map(c => Object.assign(c, { teste: { status: 'vivo' } }));

test('só coleções de vídeo/canal/rádio com fonte no Cloud podem receber envio', () => {
    assert.deepEqual(L.colecoesSidechain(config).map(c => c.id), ['cartoons', 'animes', 'canais', 'desenhos-24h']);
});

test('desvio manual pela CHAVE do item vale mesmo se a lista mudar de ordem; o resto vai pro destino padrão', () => {
    const cs = canais();
    const envio = L.envioPadrao({ id: 'e1', nome: 'Cartoons BR', destino: { colecao: 'cartoons' } });
    cs.filter(c => /naruto|dragon/i.test(c.nome)).forEach(c => { envio.desvios[L.chaveSC(c)] = { colecao: 'animes' }; });
    const { saidas, relatorios } = L.montarSidechain([{ envio, canais: cs.reverse() }], config);
    const por = Object.fromEntries(saidas.map(s => [s.chave, s.itens.map(i => i.nome).sort()]));
    assert.deepEqual(por['sc-cartoons'], ['Pica-Pau S01E01', 'Tom e Jerry S01E01']);
    assert.deepEqual(por['sc-animes'], ['Dragon Ball S01E01', 'Naruto S01E01', 'Naruto S01E02']);
    assert.equal(relatorios.e1.porDestino.Animes, 3);
});

test('regra aprendida: grupo "Anime" → Animes; o sugeridor acha a regra pelos desvios', () => {
    const cs = canais();
    const envio = L.envioPadrao({ id: 'e1', destino: { colecao: 'cartoons' } });
    cs.filter(c => c.grupo === 'Anime').forEach(c => { envio.desvios[L.chaveSC(c)] = { colecao: 'animes' }; });
    const sug = L.sugerirRegras(cs, envio);
    assert.equal(sug.length, 1);
    assert.equal(sug[0].contem, 'Anime'); assert.equal(sug[0].para.colecao, 'animes'); assert.equal(sug[0].n, 3);
    // com a regra, um anime NOVO (nunca desviado à mão) já vai sozinho
    const comRegra = L.envioPadrao({ id: 'e1', destino: { colecao: 'cartoons' }, regras: [{ campo: 'grupo', contem: 'Anime', para: { colecao: 'animes' } }] });
    const novo = L.lerLista('#EXTM3U\n#EXTINF:-1 group-title="Anime",One Piece S01E01\nhttp://v/op1.mp4\n', 't').canais[0];
    const r = L.rotaDe(novo, comRegra);
    assert.equal(r.motivo, 'regra'); assert.equal(r.destino.colecao, 'animes');
});

test('NOVO e modo revisar: item nunca visto fica pendente (não vai pra lugar nenhum) até você decidir', () => {
    const cs = canais();
    const envio = L.envioPadrao({ id: 'e1', destino: { colecao: 'cartoons' }, modo: 'revisar' });
    L.marcarVistos(envio, cs.slice(0, 2));               // a lista antiga só tinha os 2 cartoons
    const { saidas, relatorios } = L.montarSidechain([{ envio, canais: cs }], config);
    assert.equal(relatorios.e1.novos.length, 3);
    assert.equal(relatorios.e1.pendentes.length, 3);
    assert.deepEqual(saidas.map(s => s.chave), ['sc-cartoons']);
    // no modo automático o novo vai pro destino padrão
    envio.modo = 'auto';
    const auto = L.montarSidechain([{ envio, canais: cs }], config);
    assert.equal(auto.saidas[0].itens.length, 5);
    assert.equal(auto.relatorios.e1.novos.length, 3);
});

test('TVzine: o país escolhido MANDA — canal da lista com outro país vai para o país do envio, com idioma e categoria do app', () => {
    const lista = `#EXTM3U
#EXTINF:-1 tvg-id="CartoonNetwork.mx" tvg-country="MX" group-title="KIDS",Cartoon Network MX
http://t/cn.m3u8
#EXTINF:-1 group-title="Noticias",Canal 24 Noticias
http://t/news.m3u8
`;
    const cs = vivo(L.lerLista(lista, 't').canais);
    const envio = L.envioPadrao({ id: 'br', destino: { colecao: 'canais', pais: 'BR', idioma: 'pt-BR' } });
    const { saidas } = L.montarSidechain([{ envio, canais: cs }], config);
    assert.deepEqual(saidas.map(s => s.chave), ['sc-canais-br']);
    const itens = JSON.parse(L.gerarJSON(saidas[0].itens));
    assert.ok(itens.every(i => i.country === 'BR' && i.language === 'pt-BR'));
    assert.equal(itens.find(i => /Cartoon/.test(i.name)).group, 'Infantil');
    // a fonte do Cloud leva o país FIXO (pais + paisExclusivo): o Cloud não adivinha outro
    const f = L.fonteDaSaida(saidas[0], config.colecoes[2], (a) => 'https://x/listas/' + a);
    assert.equal(f.pais, 'br'); assert.equal(f.paisExclusivo, true); assert.equal(f.tipo, 'tvzine_worker');
    assert.equal(f.url, 'https://x/listas/sc-canais-br.json'); assert.equal(f._colecao, 'sidechain');
});

test('TVzine: um desvio pode mandar um canal de idioma para OUTRO país; canal morto sai; vídeo não é testado', () => {
    const lista = `#EXTM3U
#EXTINF:-1 group-title="Kids",Discovery Kids
http://t/dk.m3u8
#EXTINF:-1 group-title="Kids",Canal Morto
http://t/morto.m3u8
`;
    const cs = L.lerLista(lista, 't').canais;
    cs[0].teste = { status: 'vivo' }; cs[1].teste = { status: 'morto' };
    const envio = L.envioPadrao({ id: 'mix', destino: { colecao: 'canais', pais: 'BR', idioma: 'pt-BR' } });
    envio.desvios[L.chaveSC(cs[0])] = { colecao: 'canais', pais: 'MX', idioma: 'es-MX', categoria: 'Infantil' };
    const { saidas, relatorios } = L.montarSidechain([{ envio, canais: cs }], config);
    assert.deepEqual(saidas.map(s => s.chave), ['sc-canais-mx']);
    assert.equal(saidas[0].itens[0].pais, 'MX'); assert.equal(saidas[0].itens[0].idioma, 'es-MX');
    assert.equal(relatorios.mix.mortos, 1);
});

test('o mesmo canal vindo de dois envios vira UM, com o outro link de reserva; ignorar tira da lista', () => {
    const a = vivo(L.lerLista('#EXTM3U\n#EXTINF:-1 tvg-id="Gloob.br",Gloob\nhttp://a/gloob.m3u8\n#EXTINF:-1,Lixo\nhttp://a/lixo.m3u8\n', 'a').canais);
    const b = vivo(L.lerLista('#EXTM3U\n#EXTINF:-1 tvg-id="Gloob.br",Gloob HD\nhttp://b/gloob.m3u8\n', 'b').canais);
    const e1 = L.envioPadrao({ id: 'a', destino: { colecao: 'canais', pais: 'BR' } });
    e1.desvios[L.chaveSC(a[1])] = 'ignorar';
    const e2 = L.envioPadrao({ id: 'b', destino: { colecao: 'canais', pais: 'BR' } });
    const { saidas, relatorios } = L.montarSidechain([{ envio: e1, canais: a }, { envio: e2, canais: b }], config);
    assert.equal(saidas[0].itens.length, 1);
    assert.equal(saidas[0].itens[0].reservas.length, 1);
    assert.equal(relatorios.a.ignorados, 1);
});

test('Desenhos 24H usa o M3U na fonte do Cloud; vistos esquecem quem sumiu há mais de 30 dias', () => {
    const s = { chave: 'sc-desenhos-24h', colecao: 'desenhos-24h', pais: '', idioma: 'es' };
    const f = L.fonteDaSaida(s, config.colecoes[3], (a) => a);
    assert.equal(f.url, 'sc-desenhos-24h.m3u'); assert.equal(f.idioma, 'es'); assert.ok(!f.pais);
    const envio = L.envioPadrao({ vistos: { velho: '2020-01-01', recente: new Date().toISOString().slice(0, 10) } });
    const sairam = L.marcarVistos(envio, canais());
    assert.equal(sairam, 2); assert.ok(!envio.vistos.velho); assert.ok(envio.vistos.recente);
});

test('(antigas Receitas) várias listas, filtros e lista avulsa no mesmo envio', () => {
    const e = L.envioPadrao({ id: 'kids', url: 'http://a/1.m3u', listas: ['http://a/2.m3u', 'http://a/1.m3u', 'lixo'], destino: { colecao: '' }, avulsa: true,
        filtros: { tipos: ['Infantil'] } });
    assert.deepEqual(L.linksDoEnvio(e), ['http://a/1.m3u', 'http://a/2.m3u']);
    const cs = L.lerLista(`#EXTM3U
#EXTINF:-1 group-title="Kids",Gloob
http://t/gloob.m3u8
#EXTINF:-1 group-title="Noticias",CNN
http://t/cnn.m3u8
#EXTINF:-1 group-title="XXX",Adulto
http://t/x.m3u8
`, 't').canais.map(c => Object.assign(c, { teste: { status: 'vivo' } }));
    const { saidas, relatorios, avulsas } = L.montarSidechain([{ envio: e, canais: cs }], config);
    assert.equal(saidas.length, 0, 'sem coleção: nada vai para o Cloud');
    assert.equal(relatorios.kids.filtrados, 2);
    assert.deepEqual(avulsas[0].itens.map(i => i.nome), ['Gloob']);
    // com destino, a avulsa leva o mesmo item já no padrão do app
    e.destino = { colecao: 'canais', pais: 'BR', idioma: 'pt-BR' };
    const r2 = L.montarSidechain([{ envio: e, canais: cs }], config);
    assert.equal(r2.saidas[0].chave, 'sc-canais-br');
    assert.equal(r2.avulsas[0].itens[0].pais, 'BR');
});

const cfgMista = { publicacao: { repo: 'cz/studio' }, colecoes: config.colecoes.concat([
    { id: 'filmes', nome: 'Filmes', tipo: 'video', fonteCloud: { nome: 'Filmes', tipo: 'vod_json', prefixoId: 'VOD_FIL' } },
    { id: 'series', nome: 'Séries', tipo: 'video', fonteCloud: { nome: 'Séries', tipo: 'vod_json', prefixoId: 'VOD_SER' } }]) };
const MISTA = `#EXTM3U
#EXTINF:-1 group-title="Filmes | Ação",Matrix (1999)
http://v/matrix.mp4
#EXTINF:-1 group-title="Filmes | Ação",Duro de Matar (1988)
http://v/duro.mp4
#EXTINF:-1 group-title="Séries | Drama",Lost S01E01
http://v/lost1.mp4
#EXTINF:-1 group-title="Animes",Naruto S01E01
http://v/naruto.mp4
#EXTINF:-1 group-title="Desenhos",Pica-Pau S01E01
http://v/pica.mp4
#EXTINF:-1 group-title="XXX Adultos",Coisa (2020)
http://v/x.mp4
`;

test('lista mista: rotas pelos GRUPOS — sugestões, grupo novo espera, exceção item a item ainda vale', () => {
    const cs = L.lerLista(MISTA, 't').canais;
    const e = L.envioPadrao({ id: 'mx', tipoLista: 'mista' });
    const cols = L.colecoesSidechain(cfgMista);
    const g = L.analisarGrupos(cs, e, cols);
    const sug = Object.fromEntries(g.map(x => [x.grupo, x.sugestao === 'ignorar' ? 'ignorar' : x.sugestao && x.sugestao.colecao]));
    assert.deepEqual(sug, { 'Filmes | Ação': 'filmes', 'Séries | Drama': 'series', Animes: 'animes', Desenhos: 'cartoons', 'XXX Adultos': 'ignorar' });
    assert.equal(L.aplicarSugestoes(e, g), 5);
    assert.equal(e.rotas.length, 5);
    // exceção: o Pica-Pau vai para Animes só ele
    e.desvios[L.chaveSC(cs[4])] = { colecao: 'animes' };
    const { saidas, relatorios } = L.montarSidechain([{ envio: e, canais: cs }], cfgMista);
    const por = Object.fromEntries(saidas.map(s => [s.chave, s.itens.length]));
    assert.deepEqual(por, { 'sc-filmes': 2, 'sc-series': 1, 'sc-animes': 2 });
    assert.equal(relatorios.mx.ignorados + relatorios.mx.filtrados, 1);
    // grupo que aparece depois espera (🔔) — ou vai pela sugestão, se o envio quiser
    const novo = L.lerLista('#EXTM3U\n#EXTINF:-1 group-title="Lançamentos 2026",Filme X (2026)\nhttp://v/fx.mp4\n', 't').canais;
    const r1 = L.montarSidechain([{ envio: e, canais: cs.concat(novo) }], cfgMista).relatorios.mx;
    assert.deepEqual(r1.gruposNovos, { 'Lançamentos 2026': 1 });
    e.gruposNovos = 'sugestao';
    const r2 = L.montarSidechain([{ envio: e, canais: cs.concat(novo) }], cfgMista);
    assert.equal(r2.saidas.find(s => s.chave === 'sc-filmes').itens.length, 3);
    // mover grupo de rota
    L.moverGrupo(e, 'Desenhos', e.rotas.find(r => r.destino.colecao === 'animes').id);
    assert.equal(L.rotaDe(cs[4], Object.assign({}, e, { desvios: {} })).destino.colecao, 'animes');
});

test('migração: envio antigo vira "uma categoria" e os desvios iguais ao destino somem', () => {
    const desvios = {}; for (let i = 0; i < 1000; i++) desvios['k' + i] = { colecao: 'filmes' };
    desvios.outro = { colecao: 'series' }; desvios.fora = 'ignorar';
    const e = L.envioPadrao({ id: 'f', destino: { colecao: 'filmes' }, desvios });
    assert.equal(e.tipoLista, 'unica');
    assert.deepEqual(Object.keys(e.desvios).sort(), ['fora', 'outro']);
    assert.equal(L.envioPadrao({ rotas: [{ destino: { colecao: 'filmes' }, grupos: ['A'] }] }).tipoLista, 'mista');
});

test('🖼 ficha: a do item e a da série (vale para episódio que chegar depois) saem no JSON do Cloud', () => {
    const cs = L.lerLista(MISTA, 't').canais;
    const e = L.envioPadrao({ id: 'fx', tipoLista: 'mista' });
    L.aplicarSugestoes(e, L.analisarGrupos(cs, e, L.colecoesSidechain(cfgMista)));
    const matrix = cs.find(c => /Matrix/.test(c.nome));
    e.ajustes[L.chaveSC(matrix)] = { ficha: { capa: 'https://i/matrix.jpg', fundoImagem: 'banner', banner: 'https://i/mb.jpg', posFundo: 20, destaque: true } };
    const lost = cs.find(c => /Lost/.test(c.nome));
    e.fichasSerie[L.chaveSerie(lost)] = { descricao: 'Ilha misteriosa.', posFundo: 75 };
    const novoEp = L.lerLista('#EXTM3U\n#EXTINF:-1 group-title="Séries | Drama",Lost S01E02\nhttp://v/lost2.mp4\n', 't').canais;
    const { saidas } = L.montarSidechain([{ envio: e, canais: cs.concat(novoEp) }], cfgMista);
    const fil = JSON.parse(L.gerarJSON(saidas.find(s => s.chave === 'sc-filmes').itens)).find(i => /Matrix/.test(i.title));
    assert.equal(fil.thumb, 'https://i/matrix.jpg'); assert.equal(fil.bannerThumb, 'https://i/mb.jpg');
    assert.equal(fil.bgImg, 'banner'); assert.equal(fil.bgPosY, 20); assert.equal(fil.destaque, true);
    const eps = JSON.parse(L.gerarJSON(saidas.find(s => s.chave === 'sc-series').itens));
    assert.equal(eps.length, 2);
    assert.ok(eps.every(i => i.desc === 'Ilha misteriosa.' && i.bgPosY === 75));
    // apagar campo: '' tira
    assert.deepEqual(L.juntarFicha({ capa: 'x', descricao: 'y' }, { capa: '' }), { descricao: 'y' });
});

test('TMDB automático do envio: "só o que falta" mantém a thumb da lista; banner vai para o fundo do topo; nota do IMDb', () => {
    const cs = L.lerLista('#EXTM3U\n#EXTINF:-1 tvg-logo="https://lista/matrix.jpg" group-title="Filmes",Matrix (1999)\nhttp://v/m.mp4\n', 't').canais;
    L.aplicarTMDB(cs[0], { tmdb: 'movie/603', capa: 'https://tmdb/capa.jpg', banner: 'https://tmdb/fundo.jpg', imdb: 'tt0133093', notaImdb: 8.7, votosImdb: 2000000 });
    const e = L.envioPadrao({ id: 't', destino: { colecao: 'filmes' }, tmdb: true });
    const it = () => JSON.parse(L.gerarJSON(L.montarSidechain([{ envio: e, canais: cs }], cfgMista).saidas[0].itens))[0];
    let o = it();
    assert.equal(o.thumb, 'https://lista/matrix.jpg'); assert.equal(o.bannerThumb, 'https://tmdb/fundo.jpg'); assert.equal(o.bgImg, 'banner');
    assert.equal(o.imdbId, 'tt0133093'); assert.equal(o.imdbRating, 8.7); assert.equal(o.rating, 8.7);
    e.tmdbModo = 'tudo'; e.tmdbFundo = false; o = it();
    assert.equal(o.thumb, 'https://tmdb/capa.jpg'); assert.ok(!o.bgImg);   // "🎞 banner no fundo do topo" desmarcado no envio
    e.tmdbFundo = true; e.ajustes[L.chaveSC(cs[0])] = { ficha: { fundoImagem: 'capa' } }; o = it();
    assert.ok(!o.bgImg);                                                    // capa escolhida à mão na Ficha manda
    delete e.ajustes[L.chaveSC(cs[0])]; delete cs[0].ficha; e.tmdbModo = 'falta'; o = it();
    assert.equal(o.bgImg, 'banner');
});

test('robô: só os campos escolhidos do TMDB saem no JSON', () => {
    const cs = L.lerLista('#EXTM3U\n#EXTINF:-1 group-title="Filmes",Matrix (1999)\nhttp://v/m.mp4\n', 't').canais;
    L.aplicarTMDB(cs[0], { tmdb: 'movie/603', capa: 'https://tmdb/capa.jpg', banner: 'https://tmdb/fundo.jpg', descricao: 'Neo.', imdb: 'tt0133093', notaImdb: 8.7 });
    const e = L.envioPadrao({ id: 't', destino: { colecao: 'filmes' }, tmdb: true, tmdbCampos: ['capa', 'imdb'] });
    const o = JSON.parse(L.gerarJSON(L.montarSidechain([{ envio: e, canais: cs }], cfgMista).saidas[0].itens))[0];
    assert.equal(o.thumb, 'https://tmdb/capa.jpg'); assert.equal(o.imdbRating, 8.7);
    assert.ok(!o.bannerThumb && !o.desc && !o.tmdbId);
});

test('tela de prévia: imagem própria do TMDB (ou da ficha) sai como previewThumb', () => {
    const cs = L.lerLista('#EXTM3U\n#EXTINF:-1 group-title="Filmes",Matrix (1999)\nhttp://v/m.mp4\n', 't').canais;
    L.aplicarTMDB(cs[0], L.dadosDoTMDB({ tmdb: 'movie/603', banner: 'https://tmdb/b1.jpg', previa: 'https://tmdb/b2.jpg' }));
    const e = L.envioPadrao({ id: 't', destino: { colecao: 'filmes' } });
    const json = () => JSON.parse(L.gerarJSON(L.montarSidechain([{ envio: e, canais: cs }], cfgMista).saidas[0].itens))[0];
    assert.equal(json().previewThumb, 'https://tmdb/b2.jpg'); assert.equal(json().bannerThumb, 'https://tmdb/b1.jpg');
    e.ajustes[L.chaveSC(cs[0])] = { ficha: { previa: 'https://minha/previa.jpg' } };
    assert.equal(json().previewThumb, 'https://minha/previa.jpg');
});

test('🧬 o que já está na Studio não some: vira reserva do item de lá (pelo TMDB ou pelo nome)', () => {
    const cs = L.lerLista('#EXTM3U\n#EXTINF:-1 group-title="Filmes",Matrix Reloaded (2003)\nhttp://sc/mr.mp4\n#EXTINF:-1 group-title="Filmes",Shrek (2001)\nhttp://sc/shrek.mp4\n', 't').canais;
    L.aplicarTMDB(cs[0], { tmdb: 'movie/604' });
    const studio = L.mapaStudio([{ caminho: 'conteudo/filmes/matrix-2.json', nome: 'Matrix 2', tmdb: 'movie/604' }, { caminho: 'conteudo/filmes/shrek.json', nome: 'Shrek' }]);
    const e = L.envioPadrao({ id: 'x', destino: { colecao: 'filmes' } });
    const { saidas, reservasStudio, relatorios } = L.montarSidechain([{ envio: e, canais: cs }], cfgMista, { studio });
    assert.equal(relatorios.x.naStudio, 2); assert.equal(saidas.length, 0);
    assert.deepEqual(reservasStudio['conteudo/filmes/matrix-2.json'].links, ['http://sc/mr.mp4']);
    assert.deepEqual(reservasStudio['conteudo/filmes/shrek.json'].links, ['http://sc/shrek.mp4']);
});

test('📋 lista pronta (formato do DB oficial): os dados vêm junto, o TMDB vai pelo código e só completa', () => {
    const lista = JSON.stringify([
        { title: 'Matrix (1999)', year: 1999, url: 'http://v/matrix.mp4', mirrors: ['http://v/m2.mkv'], tmdbId: 603, tmdbTipo: 'movie', imdbId: 'tt0133093',
          thumb: 'https://img/capa.jpg', bannerThumb: 'https://img/banner.jpg', previewThumb: 'https://img/previa.jpg', logo: 'https://img/logo.png',
          desc: 'Neo…', genre: ['Ação'], age: '14', runtime: 136, rating: 8.7, audios: ['dublado', 'legendado'], qualidadeMax: 'FHD', group: 'Filmes' },
        { title: 'O Mundo é Ninja', serie: 'Naruto', season: 1, episode: 3, url: 'http://v/n3.mp4', tmdbId: 46260, tmdbTipo: 'tv', thumb: 'https://img/naruto.jpg' }
    ]);
    const [f, ep] = L.lerLista(lista, 't').canais;
    assert.equal(f.natureza, 'filme'); assert.equal(f.video.titulo, 'Matrix'); assert.equal(f.video.ano, 1999);
    assert.equal(ep.natureza, 'episodio'); assert.equal(ep.video.serie, 'Naruto'); assert.equal(ep.video.temporada, 1); assert.equal(ep.video.episodio, 3);
    assert.equal(L.chaveTMDB(f), 'id|movie/603'); assert.equal(L.pedidoTMDB(f).tmdb, 'movie/603');
    assert.equal(L.chaveTMDB(ep), 'id|tv/46260');
    // o TMDB achou outra capa e trouxe o que faltava (nota do IMDb): a capa da lista fica, a nota entra
    L.aplicarTMDB(f, { tmdb: 'movie/603', capa: 'https://tmdb/outra.jpg', notaImdb: 8.7, votosImdb: 2000000, porBusca: true });
    const o = JSON.parse(L.gerarJSON([f]))[0];
    assert.equal(o.thumb, 'https://img/capa.jpg'); assert.equal(o.bannerThumb, 'https://img/banner.jpg'); assert.equal(o.previewThumb, 'https://img/previa.jpg');
    assert.equal(o.logo, 'https://img/logo.png'); assert.equal(o.desc, 'Neo…'); assert.equal(o.tmdbId, '603'); assert.equal(o.imdbId, 'tt0133093');
    assert.equal(o.imdbVotes, 2000000); assert.equal(o.age, '14'); assert.equal(o.runtime, 136);
    assert.deepEqual(o.audios, ['dublado', 'legendado']); assert.equal(o.qualidadeMax, 'FHD');
    assert.ok(!o.tmdbPorNome, 'o código veio da lista: não é chute');
    assert.deepEqual(o.mirrors, ['http://v/m2.mkv']);
    const e = JSON.parse(L.gerarJSON([ep]))[0];
    assert.equal(e.serie, 'Naruto'); assert.equal(e.season, 1); assert.equal(e.episode, 3); assert.equal(e.thumb, 'https://img/naruto.jpg');
});

test('📋 listas comuns continuam iguais (M3U, JSON de canais e JSON simples de vídeo)', () => {
    const m3u = L.lerLista('#EXTM3U\n#EXTINF:-1 tvg-logo="http://l/c.png" group-title="Filmes",Matrix (1999) 1080p\nhttp://v/m.mp4\n#EXTINF:-1 tvg-id="Globo.br",Globo\nhttp://t/g.m3u8\n', 't').canais;
    assert.ok(!m3u[0].lista && !m3u[1].lista);
    assert.equal(m3u[0].natureza, 'filme'); assert.equal(m3u[1].natureza, 'canal');
    const canais = L.lerLista(JSON.stringify([{ name: 'Globo', url: 'http://t/g.m3u8', logo: 'http://l/g.png', group: 'TV Aberta' }]), 't').canais;
    assert.ok(!canais[0].lista); assert.equal(canais[0].logo, 'http://l/g.png'); assert.equal(canais[0].natureza, 'canal');
    const simples = L.lerLista(JSON.stringify([{ name: 'Shrek', url: 'http://v/shrek.mp4', logo: 'http://l/s.jpg' }]), 't').canais;
    assert.ok(!simples[0].lista); assert.equal(simples[0].natureza, 'filme');
    assert.equal(JSON.parse(L.gerarJSON(simples))[0].thumb, 'http://l/s.jpg');
    // M3U com tvg-tmdb: o código entra (sem chute)
    const tm = L.lerLista('#EXTM3U\n#EXTINF:-1 tvg-tmdb="603" group-title="Filmes",Matrix\nhttp://v/m.mp4\n', 't').canais[0];
    assert.equal(L.chaveTMDB(tm), 'id|movie/603');
});

// 🌎 detector de país v2 (canais que antes iam para Internacional)
test('🌎 país v2: bandeira, nome do país no grupo, sigla [XX], domínio — e a chave não muda', () => {
    const c = (nome, grupo, extra) => L.completar(Object.assign({ nome, grupo, url: 'http://a.b/c.m3u8' }, extra));
    assert.equal(c('Venevision', 'Venezuela').pais, 'VE');
    assert.equal(c('Televen', 'VE | Abiertos').pais, 'VE');
    assert.equal(c('🇨🇱 TVN', '').pais, 'CL');
    assert.equal(c('Canal 10', 'Canales Uruguay').pais, 'UY');
    assert.equal(c('Unitel [BO]', '').pais, 'BO');
    assert.equal(c('Ecuavisa', '', { url: 'http://tv.ecuavisa.ec/live.m3u8' }).pais, 'EC');
    assert.equal(c('Canal de', 'Destaques do dia').pais, '');          // "de" solto não é Alemanha
    assert.equal(c('ESPN', 'Esportes').pais, '');
    // o detector antigo continua igual (e manda na chave)
    const g = c('Globo SP', 'Brasil | Abertos');
    assert.equal(g.pais, 'BR'); assert.equal(g.chave, 'n:globo sp|BR'); assert.ok(!g.paisPista);
    // país novo NÃO entra na chave (ajustes, desvios e vistos de antes continuam valendo)
    const v = c('Venevision', 'Venezuela');
    assert.equal(v.chave, 'n:venevision|'); assert.equal(v.paisPista, 'grupo');
});

test('🌎 Sidechain: cada canal para o seu país; relatório conta países, pistas e os sem país; país pelo Studio', () => {
    const lista = `#EXTM3U
#EXTINF:-1 group-title="Venezuela",Venevision
http://v/vv.m3u8
#EXTINF:-1 tvg-country="BR" group-title="Abertos",Globo
http://v/globo.m3u8
#EXTINF:-1 group-title="Noticias",DW Espanol
http://v/dw.m3u8
#EXTINF:-1 group-title="Noticias",Telemundo Local
http://v/tm.m3u8
`;
    const cs = vivo(L.lerLista(lista, 't').canais);
    const envio = L.envioPadrao({ id: 'tv', destino: { colecao: 'canais' } });
    const studio = new Map([['c|telemundo local|US', { colecao: 'canais', nome: 'Telemundo Local', pais: 'US' }]]);
    const { saidas, relatorios } = L.montarSidechain([{ envio, canais: cs }], config, { studio });
    const r = relatorios.tv;
    assert.deepEqual(r.paises, { VE: 1, BR: 1, US: 1 });
    assert.equal(r.semPaisN, 1); assert.equal(r.semPais[0].nome, 'DW Espanol'); assert.equal(r.semPais[0].grupo, 'Noticias');
    assert.equal(r.pistas.grupo, 1); assert.equal(r.pistas.studio, 1);
    const chaves = saidas.map(s => s.chave).sort();
    assert.deepEqual(chaves, ['sc-canais-br', 'sc-canais-mundo', 'sc-canais-us', 'sc-canais-ve']);
    // rota com país força o país (como sempre)
    const forcado = L.montarSidechain([{ envio: L.envioPadrao({ id: 'tv2', destino: { colecao: 'canais', pais: 'PT', idioma: 'pt-PT' } }), canais: cs }], config).relatorios.tv2;
    assert.deepEqual(forcado.paises, { PT: 4 }); assert.equal(forcado.pistas.rota, 4);
});
