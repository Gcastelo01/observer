'use strict';
const $ = s => document.querySelector(s);
function el(tag, props = {}, ...filhos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n[k] = v;
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...filhos.filter(f => f != null && f !== false));
  return n;
}
const escala = { sim: 4000 };               // duração de cada trecho do teste de luz
{ const m = location.hash.match(/trecho=(\d+)/); if (m) escala.sim = +m[1]; }
const doisPontos = m => m.toUpperCase().match(/../g).join(':');
const taxa = b => b * 8 >= 1e6 ? (b * 8 / 1e6).toFixed(1).replace('.', ',') + ' Mb/s' : b * 8 >= 1000 ? Math.round(b * 8 / 1000) + ' kb/s' : b > 0 ? '< 1 kb/s' : 'parado';

function observer(alvo = document.createElementNS('http://www.w3.org/2000/svg', 'svg')) {
  alvo.setAttribute('viewBox', '0 0 96 96'); alvo.setAttribute('class', 'obs'); alvo.setAttribute('aria-hidden', 'true');
  alvo.append(...[...$('#observer').children].map(n => n.cloneNode(true)));
  return alvo;
}
observer($('#emblema'));

// ------------------------------------------------------------ fabricantes
const fabricantes = new Map();
for (const l of $('#fab').textContent.split('\n')) {
  const i = l.lastIndexOf('|');
  if (i < 0) continue;
  const nome = l.slice(0, i);
  for (let k = i + 1; k + 6 <= l.length; k += 6) fabricantes.set(l.slice(k, k + 6), nome);
}
const RX_CAMERA = /hikvision|ezviz|dahua|uniview|reolink|amcrest|foscam|axis communications|vivotek|wyze|arlo tech|ring llc|nest labs|blink by amazon|lorex|swann|geovision|mobotix|hanwha|avigilon|bosch security|imilab|xiaoyi|netvue|jovision|hualai|huaray|hankvision|surveillance|security camera|ip ?cam/i;
const RX_MODULO = /espressif|tuya|bilian|ai-link|gaoshengda|fn-link|altobeam|ogemray|beken|ingenic|goke|hisilicon|realtek|ampak|sercomm/i;
// Nomes de rede usados por minicâmeras baratas antes de serem configuradas.
const RX_REDE = /^(ipc[-_ ]|ip-?cam|hdwificam|lookcam|v380|mv\d{6,}|cloudcam|p2p-?cam|wifi-?cam|spy-?cam|camera[-_ ]|cam[-_]\w|dgo[a-z][-_]|bat[a-z][-_]|acc[a-z][-_])/i;
function fabricante(mac) {
  if (parseInt(mac[1], 16) & 2) return { nome: 'Endereço aleatório', tipo: 'aleatorio' };
  const nome = fabricantes.get(mac.slice(0, 6));
  if (!nome) return { nome: 'Fabricante desconhecido', tipo: 'desconhecido' };
  return { nome, tipo: RX_CAMERA.test(nome) ? 'camera' : RX_MODULO.test(nome) ? 'modulo' : 'comum' };
}

// ------------------------------------------------------------ estado
const COMODOS = ['Entrada', 'Sala', 'Quarto', 'Banheiro', 'Cozinha', 'Outro'];
const CHAVE = 'detector-v1';
let salvo = { comodo: 'Entrada', meus: {}, comodos: {}, lan: null };
try { salvo = Object.assign(salvo, JSON.parse(localStorage.getItem(CHAVE) || '{}')); } catch (e) {}
const comodo = (n = salvo.comodo) => salvo.comodos[n] ||= { sinal: {}, testes: [], checks: {}, notas: '', escuta: 0 };
let tSalvar;
const salvar = () => { clearTimeout(tSalvar); tSalvar = setTimeout(() => { if (!demo) try { localStorage.setItem(CHAVE, JSON.stringify(salvo)); } catch (e) {} }, 300); };

const aps = new Map(), ests = new Map();
let modo = 'idle', canalAgora = 0, demo = false, temTof = false, seguindo = null, teste = null;
let telaAtual = 'escutar', defas = Infinity;

function estacao(mac, bss) {
  let e = ests.get(mac);
  if (!e) ests.set(mac, e = { mac, bss, ch: 0, sub: 0, des: 0, dt: 0, rssi: 0, visto: 0, serie: [], fab: fabricante(mac) });
  if (bss) e.bss = bss;
  return e;
}
const nomeRede = b => aps.get(b)?.ssid || (aps.has(b) ? 'rede oculta' : 'rede ' + doisPontos(b).slice(-8));

// ------------------------------------------------------------ avaliação de cada aparelho
const RODADAS = 3;                          // mínimo de rodadas de luz antes de tirar conclusão
function reacoes(mac, comodos = Object.values(salvo.comodos)) {
  const r = { luz: 0, reagiu: 0, talvez: 0, controle: 0, mov: 0, movFeito: false, coberto: null, forte: false };
  for (const c of comodos) {
    const ps = [];
    let n = 1;
    for (const t of c.testes) {
      const a = t.aparelhos.find(x => x.mac === mac);
      if (!a) continue;
      if (t.tipo === 'luz') { ps.push(a.p); n = Math.max(n, t.total); if (a.v === 'reagiu') r.reagiu++; if (a.v === 'talvez') r.talvez++; }
      if (t.tipo === 'controle' && a.v === 'reagiu') r.controle++;
      if (t.tipo === 'movimento') { r.movFeito = true; if (a.v === 'reagiu') r.mov++; }
      if (t.tipo === 'coberto') r.coberto = a.v;
    }
    // As rodadas só se somam dentro do mesmo cômodo, onde a câmera vê a mesma tela.
    r.luz = Math.max(r.luz, ps.length);
    if (ps.length > 1 && Analise.juntar(ps) * n < .002) r.forte = true;
  }
  r.sumiu = r.reagiu > 0 && !r.controle && r.coberto === 'nao';
  if (r.controle) r.forte = false;
  return r;
}
function proximo(mac) {
  const r = reacoes(mac);
  if (r.sumiu) return 'fotografe o objeto e fale com o Airbnb';
  if (r.controle && (r.reagiu || r.talvez)) return 'repita o teste de luz e a rodada de controle';
  if (r.forte) return 'localize e teste com o objeto coberto';
  if (r.luz < RODADAS) return `teste de luz (${r.luz} de ${RODADAS} rodadas)`;
  if (!r.movFeito) return 'teste de movimento';
  return 'busca visual na etapa Olhar';
}
function avaliar(e) {
  if (salvo.meus[e.mac]) return { nivel: 'meu', pontos: -1, porques: ['marcado como seu'] };
  const q = [];
  let p = 0;
  const t = reacoes(e.mac), up = e.dt ? e.sub / e.dt : 0, parte = e.sub / (e.sub + e.des + 1);
  if (e.fab.tipo === 'camera') { p += 40; q.push('fabricante de câmeras'); }
  if (e.fab.tipo === 'modulo') { p += 10; q.push('módulo comum em aparelhos baratos'); }
  if (up > 8000 && parte > .75) { p += 30; q.push('envia muito e recebe pouco'); }
  const h = salvo.lan?.hosts?.find(h => h.mac === e.mac);
  if (h && nivelHost(h).nivel === 'forte') { p += 50; q.push('oferece vídeo na rede'); }
  if (t.forte) { p += 60; q.push(`acompanhou a luz em ${t.luz} rodadas somadas`); }
  else if (t.reagiu) { p += t.controle ? 20 : 50; q.push(t.controle ? 'combinou também sem luz' : 'reagiu à luz'); }
  else if (t.talvez) { p += 15; q.push('talvez tenha reagido à luz'); }
  if (t.mov) { p += 35; q.push('reagiu ao movimento'); }
  if (t.sumiu) q.push('parou de reagir quando coberto');
  const forte = t.sumiu || t.forte || p >= 90;
  return { nivel: forte ? 'forte' : p >= 30 ? 'suspeito' : 'nada', pontos: p + (forte ? 100 : 0), porques: q };
}
const ROTULO = { forte: 'Indício forte', suspeito: 'Suspeito', nada: 'Sem indício', meu: 'É meu', ok: 'Conferido' };
const selo = (n, txt) => el('span', { class: 'selo ' + n }, txt || ROTULO[n]);

// ------------------------------------------------------------ mensagens da placa
function receber(linha) {
  linha = linha.trim();
  if (linha[0] !== '{') return;
  let m;
  try { m = JSON.parse(linha); } catch (e) { return; }
  if (m.e === 'hello') { temTof = !!m.tof; estadoLigacao(true); desenharTof(); }
  else if (m.e === 'mode') { modo = m.m; canalAgora = m.ch; botoes(); }
  else if (m.e === 'ap') {
    let s = '';
    try { s = new TextDecoder().decode(Uint8Array.from(m.s.match(/../g) || [], h => parseInt(h, 16))).replace(/\0/g, ''); } catch (e) {}
    const a = aps.get(m.b) || {};
    aps.set(m.b, { bss: m.b, ssid: s || a.ssid || '', ch: m.c, lado: m.x, rssi: m.r, visto: Date.now(), fab: a.fab || fabricante(m.b) });
  }
  else if (m.e === 'w') janela(m);
  else if (m.e === 'lan') receberLan(m);
  else if (m.e === 'tof') receberTof(m);
  else if (m.e === 'err') alertar(m.m);
}
function janela(m) {
  const agora = performance.now(), seg = m.dt / 1000;
  // Relógio da placa -> relógio do tablet, pelo menor atraso já visto.
  defas = Math.min(defas + .02, agora - m.t);
  canalAgora = m.ch;
  const vistos = new Set();
  for (const [mac, bss, sub, n, des, rssi] of m.d) {
    // Canais vizinhos vazam um no outro: vale só o canal real da rede do aparelho.
    const real = aps.get(bss)?.ch;
    if (real && real !== m.ch) continue;
    const e = estacao(mac, bss);
    e.ch = m.ch; e.visto = Date.now(); vistos.add(mac);
    e.ultimo = { sub, des };
    if (rssi) {
      e.rssi = e.rssi ? e.rssi * .7 + rssi * .3 : rssi;
      if (modo === 'scan') { const s = comodo().sinal[mac] ||= [0, 0]; s[0] += rssi; s[1]++; }
      if (seguindo === mac) sinalAlvo(rssi, agora);
    }
  }
  for (const e of ests.values()) if (e.ch === m.ch) {
    const u = vistos.has(e.mac) ? e.ultimo : { sub: 0, des: 0 };
    const d = Math.pow(.5, seg / 6);       // média com meia-vida de 6 s de escuta
    e.sub = e.sub * d + u.sub; e.des = e.des * d + u.des; e.dt = e.dt * d + seg;
    e.serie.push([Date.now(), u.sub / seg]);
    while (e.serie.length > 320 || (e.serie[0] && Date.now() - e.serie[0][0] > 60000)) e.serie.shift();
  }
  if (modo === 'scan') { comodo().escuta += seg; salvar(); }
  if (teste) teste.janela(m, m.t - m.dt / 2 + defas);
}

// ------------------------------------------------------------ conexão
let porta = null;
function mandar(t) {
  if (porta) porta.enviar(t + '\n');
  else alertar('Conecte a placa, ou use a demonstração para conhecer o painel.');
  return !!porta;
}
let resto = '';
function pedaco(t) {
  resto += t;
  const l = resto.split('\n');
  resto = l.pop().slice(-20000);
  l.forEach(receber);
}
function estadoLigacao(ok) {
  $('#luz').className = 'ponto' + (demo ? ' demo' : ok ? ' on' : '');
  $('#ligacao').textContent = demo ? 'Demonstração, dados inventados' : ok ? 'En Taro Adun! Placa conectada' : 'Placa desconectada';
  document.body.classList.toggle('on', ok && !demo); document.body.classList.toggle('demo', demo);
  $('#btConectar').hidden = ok && !demo;
  $('#btDemo').textContent = demo ? 'Sair da demonstração' : 'Demonstração';
  $('#btDemo').hidden = ok && !demo;
}
function alertar(t) {
  const a = $('#alerta');
  a.textContent = t; a.hidden = !t;
  clearTimeout(alertar.t);
  if (t) { a.scrollIntoView({ block: 'nearest' }); alertar.t = setTimeout(() => a.hidden = true, 12000); }
}
function perdeu() {
  porta = null; modo = 'idle'; seguindo = null; teste?.cancelar('A placa foi desconectada. O teste foi descartado.');
  if (lanOcupada) { lanOcupada = false; desenharLan(); }
  temTof = false; desenharTof(); estadoLigacao(false); botoes();
}
function limparMemoria() { aps.clear(); ests.clear(); linhas.clear(); $('#lista').replaceChildren(); defas = Infinity; resto = ''; }
async function conectar() {
  if (demo) sairDemo();
  alertar('');
  if (window.Android) { Android.conectar(); return; }
  if (!navigator.serial) { alertar('Este navegador não acessa a placa pelo cabo. No tablet, use o aplicativo. No computador, use o Chrome ou o Edge.'); return; }
  try {
    const p = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303A }] });
    await p.open({ baudRate: 115200, bufferSize: 65536 });
    const w = p.writable.getWriter(), cod = new TextEncoder();
    porta = { enviar: t => w.write(cod.encode(t)).catch(() => {}) };
    ligou();
    const dec = new TextDecoder(), r = p.readable.getReader();
    try { for (;;) { const { value, done } = await r.read(); if (done) break; pedaco(dec.decode(value, { stream: true })); } } catch (e) {}
    r.releaseLock(); w.releaseLock();
    p.close().catch(() => {});
    perdeu();
  } catch (e) { if (e.name !== 'NotFoundError') alertar('Não consegui abrir a placa. Feche o monitor serial do Arduino IDE e tente de novo.'); }
}
function ligou() {
  limparMemoria();
  $('#ligacao').textContent = 'Conversando com a placa…';
  porta.enviar('\nHELLO\n');
  clearTimeout(ligou.t);
  const esta = porta;
  ligou.t = setTimeout(() => { if (porta === esta && $('#luz').className === 'ponto') alertar('A placa não respondeu. Confira se o firmware do detector foi gravado e se o cabo transmite dados.'); }, 5000);
}
// Chamadas pelo aplicativo Android
window.usbDados = b64 => pedaco(decodeURIComponent(escape(atob(b64))));
window.usbEstado = (s, msg) => {
  if (s === 'on') { if (demo) sairDemo(); porta = { enviar: t => Android.enviar(t) }; ligou(); }
  else { if (!demo) perdeu(); if (msg) alertar(msg); }
};

// ------------------------------------------------------------ tela Escutar
const linhas = new Map();
let ordemEm = 0;
function mini(serie) {
  const L = 132, A = 28, ini = Date.now() - 60000;
  const cx = Array(30).fill(null);
  for (const [t, v] of serie) { const i = Math.min(29, Math.floor((t - ini) / 2000)); if (i >= 0) cx[i] = Math.max(cx[i] ?? 0, v); }
  const mx = Math.max(4000, ...cx.map(v => v || 0));
  let d = '', antes = null;
  cx.forEach((v, i) => { if (v == null) v = antes; if (v == null) return; d += (d ? 'L' : 'M') + (i * L / 29).toFixed(1) + ' ' + (A - 2 - v / mx * (A - 4)).toFixed(1); antes = v; });
  return `<svg viewBox="0 0 ${L} ${A}" height="${A}" aria-hidden="true"><path d="${d}" fill="none" stroke="var(--azul)" stroke-width="2" stroke-linejoin="round"/></svg>`;
}
const barraSinal = r => Math.max(3, Math.min(100, (r + 95) * 100 / 65));
function telaEscutar() {
  const vivos = [...ests.values()].filter(e => Date.now() - e.visto < 180000);
  const av = new Map(vivos.map(e => [e.mac, avaliar(e)]));
  const susp = vivos.filter(e => ['forte', 'suspeito'].includes(av.get(e.mac).nivel)).length;
  $('#stats').replaceChildren(...[[vivos.length, vivos.length === 1 ? 'aparelho' : 'aparelhos'], [aps.size, 'redes por perto'], [susp, 'para investigar'],
    [Math.floor(comodo().escuta / 60) + ' min ' + Math.floor(comodo().escuta % 60) + ' s', 'de escuta neste cômodo']].map(([v, t]) => el('div', {}, el('b', {}, String(v)), el('span', {}, t))));
  const ruins = [...aps.values()].filter(a => RX_REDE.test(a.ssid) || a.fab.tipo === 'camera');
  $('#apsSuspeitos').replaceChildren(...ruins.map(a => el('div', { class: 'nota', style: 'margin-bottom:8px' }, el('b', {}, a.ssid || 'Rede oculta'), ` é uma rede típica de câmera (canal ${a.ch}, sinal ${a.rssi} dBm, ${a.fab.nome}). Pode ser de um vizinho: compare o sinal entre os cômodos.`)));
  if (!vivos.length) {
    linhas.clear();
    if (telaEscutar.vazio === modo + !!porta && $('#lista .vazio')) return;
    telaEscutar.vazio = modo + !!porta;
    $('#lista').replaceChildren(el('div', { class: 'vazio' }, observer(), modo === 'scan' ? 'Escutando. Os aparelhos aparecem conforme transmitem.' : porta ? 'Toque em “Começar a escutar”.' : 'O Observer aguarda energia. Conecte a placa pelo cabo USB, ou abra a demonstração.'));
    return;
  }
  if ($('#lista .vazio')) $('#lista').replaceChildren();
  for (const e of vivos) {
    let l = linhas.get(e.mac);
    if (!l) {
      const n = el('button', { class: 'lin', onclick: () => ficha(e.mac) });
      n.innerHTML = '<span><span class="nome"></span><span class="sub"></span><span class="chips"></span></span><span class="num tx"></span><span class="mini"></span><span class="num"><span class="sg"></span><div class="barra"><i></i></div></span><span class="av"></span>';
      linhas.set(e.mac, l = { n, q: s => n.querySelector(s) });
      $('#lista').append(n);
    }
    const a = av.get(e.mac);
    l.q('.nome').textContent = salvo.meus[e.mac] || e.fab.nome;
    l.q('.sub').textContent = doisPontos(e.mac) + ' em ' + nomeRede(e.bss) + ', canal ' + e.ch;
    l.q('.chips').replaceChildren(...a.porques.map(t => el('span', {}, t)), ...(['forte', 'suspeito'].includes(a.nivel) ? [el('b', { style: 'color:var(--tinta);font-weight:500;width:100%' }, 'Próximo passo: ' + proximo(e.mac))] : []));
    l.q('.tx').textContent = taxa(e.dt ? e.sub / e.dt : 0);
    l.q('.mini').innerHTML = mini(e.serie);
    l.q('.sg').textContent = e.rssi ? Math.round(e.rssi) + ' dBm' : 'só recebendo';
    l.q('.barra i').style.width = (e.rssi ? barraSinal(e.rssi) : 0) + '%';
    l.q('.av').replaceChildren(selo(a.nivel));
  }
  for (const [mac, l] of linhas) if (!av.has(mac)) { l.n.remove(); linhas.delete(mac); }
  // Reordena só de vez em quando, para a lista não pular debaixo do dedo.
  if (Date.now() - ordemEm > 5000 || linhas.size !== telaEscutar.n) {
    ordemEm = Date.now(); telaEscutar.n = linhas.size;
    vivos.sort((a, b) => av.get(b.mac).pontos - av.get(a.mac).pontos || b.sub - a.sub);
    vivos.forEach((e, i) => { const n = linhas.get(e.mac).n; if ($('#lista').children[i] !== n) $('#lista').insertBefore(n, $('#lista').children[i]); });
  }
}
function ficha(mac) {
  const e = ests.get(mac), d = $('#ficha'), a = avaliar(e);
  const sinais = Object.entries(salvo.comodos).filter(([, c]) => c.sinal[mac]).map(([n, c]) => [n, c.sinal[mac][0] / c.sinal[mac][1]]).sort((x, y) => y[1] - x[1]);
  const ir = t => () => { d.close(); t(); };
  d.replaceChildren(
    el('h2', {}, salvo.meus[mac] || e.fab.nome), el('p', { class: 'mono sec' }, doisPontos(mac)),
    el('p', { style: 'margin:12px 0' }, selo(a.nivel), a.porques.length ? ': ' + a.porques.join(', ') + '.' : ''),
    sinais.length ? el('p', { class: 'sec', style: 'margin-bottom:12px' }, 'Sinal médio por cômodo: ' + sinais.map(([n, v]) => `${n} ${Math.round(v)} dBm`).join(', ') + '. Mais perto de zero é mais forte.') : null,
    el('div', { class: 'acoes' },
      el('button', { class: 'bt p', onclick: ir(() => { abrir('provocar'); $('#canal').value = e.ch; }) }, 'Testar com luz'),
      el('button', { class: 'bt', onclick: ir(() => { abrir('localizar'); $('#alvo').value = mac; seguir(); }) }, 'Localizar'),
      el('button', { class: 'bt', onclick: ir(() => { if (salvo.meus[mac]) delete salvo.meus[mac]; else salvo.meus[mac] = 'Meu aparelho'; salvar(); telaEscutar(); }) }, salvo.meus[mac] ? 'Não é meu' : 'É meu aparelho'),
      el('button', { class: 'bt', onclick: () => d.close() }, 'Fechar')));
  d.showModal();
}

// ------------------------------------------------------------ gráfico de linha
function grafico(caixa, pts, { faixas = [], rot = v => v, min, max, alt = 130, x0 = '', x1 = '', rx = i => i }) {
  const L = 600, A = alt, y = v => A - 6 - (v - min) / (max - min || 1) * (A - 12);
  const passo = L / Math.max(1, pts.length - 1);
  let d = '', caneta = false;
  pts.forEach((v, i) => { if (v == null) { caneta = false; return; } d += (caneta ? 'L' : 'M') + (i * passo).toFixed(1) + ' ' + y(v).toFixed(1); caneta = true; });
  const div = el('div', { class: 'graf' });
  div.innerHTML = `<svg viewBox="0 0 ${L} ${A}" height="${A}" preserveAspectRatio="none">${faixas.map(([a, b]) => `<rect x="${a * passo}" width="${(b - a) * passo}" y="0" height="${A}" fill="var(--laranja)" opacity=".22"/>`).join('')}
  <line x1="0" x2="${L}" y1="${A - .5}" y2="${A - .5}" stroke="var(--eixo)" vector-effect="non-scaling-stroke"/><path d="${d}" fill="none" stroke="var(--azul)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><line class="cruz" y1="0" y2="${A}" stroke="var(--tinta2)" vector-effect="non-scaling-stroke" visibility="hidden"/></svg>`;
  div.append(el('div', { class: 'leg num', style: 'justify-content:space-between' }, el('span', {}, x0), el('span', {}, x1)));
  const dica = el('div', { class: 'dica num', hidden: true });
  div.append(dica);
  const cruz = div.querySelector('.cruz');
  div.onpointermove = ev => {
    const r = div.getBoundingClientRect(), i = Math.max(0, Math.min(pts.length - 1, Math.round((ev.clientX - r.left) / r.width * (pts.length - 1))));
    if (pts[i] == null) return;
    cruz.setAttribute('x1', i * passo); cruz.setAttribute('x2', i * passo); cruz.setAttribute('visibility', 'visible');
    dica.hidden = false; dica.textContent = rx(i) + ': ' + rot(pts[i]);
    dica.style.left = Math.min(r.width - dica.offsetWidth, Math.max(0, i / (pts.length - 1) * r.width - dica.offsetWidth / 2)) + 'px';
  };
  div.onpointerleave = () => { dica.hidden = true; cruz.setAttribute('visibility', 'hidden'); };
  caixa.replaceChildren(div);
}

// ------------------------------------------------------------ tela Provocar
function canais() {
  const n = {};
  for (const e of ests.values()) if (!salvo.meus[e.mac]) (n[e.ch] ||= { q: 0, p: 0 }).q++, n[e.ch].p = Math.max(n[e.ch].p, avaliar(e).pontos);
  const s = $('#canal'), antes = s.value;
  const ord = Object.entries(n).sort((a, b) => b[1].p - a[1].p || b[1].q - a[1].q);
  const lista = ord.length ? ord.map(([c, v]) => [c, `Canal ${c}: ${v.q} ${v.q === 1 ? 'aparelho' : 'aparelhos'}${v.p >= 30 ? ', com suspeito' : ''}`]) : [1, 6, 11].map(c => [c, 'Canal ' + c]);
  s.replaceChildren(...lista.map(([c, t]) => el('option', { value: c }, t)));
  if (lista.some(([c]) => c == antes)) s.value = antes;
}
const ladoDoCanal = ch => [...aps.values()].filter(a => a.ch == ch).sort((a, b) => b.rssi - a.rssi)[0]?.lado || 0;

function rodarTeste(tipo, canal, soMac) {
  if (teste) return;
  if (lanOcupada) { alertar('Espere a busca na rede terminar.'); return; }
  if (!mandar('LOCK\t' + canal + '\t' + ladoDoCanal(canal))) return;
  seguindo = null;
  const mov = tipo === 'movimento', sim = escala.sim * (mov ? 1.5 : 1);   // corpo é mais lento que tela
  const seq = Analise.sortear(), bin = sim / Analise.POR_SIMBOLO;
  const nBins = Analise.PONTOS + Analise.ATRASO_MAX, dados = new Map(), cobertura = Array(nBins).fill(0);
  const t0 = performance.now() + (mov ? Math.max(2000, bin * 7) : Math.max(1500, bin * 2.5)), local = salvo.comodo;
  const cv = $('#estimulo canvas'), cx = cv.getContext('2d');
  cv.width = 640; cv.height = 400;
  $('#estimulo').hidden = false;
  window.Android?.brilho(!mov);
  if (mov) { audio ||= new AudioContext(); audio.resume(); }
  let quadro = '', vivo = true;
  const fim = () => { vivo = false; teste = null; $('#estimulo').hidden = true; window.Android?.brilho(false); };
  teste = {
    aceso: false,
    janela(m, t) {
      if (m.ch !== +canal) return;
      const b = Math.floor((t - t0) / bin);
      if (b < 0 || b >= nBins) return;
      cobertura[b]++;
      for (const [mac, , sub] of m.d) { if (!dados.has(mac)) dados.set(mac, Array(nBins).fill(0)); dados.get(mac)[b] += sub; }
    },
    cancelar(msg) { fim(); if (msg) alertar(msg); }
  };
  (function pintar() {
    if (!vivo) return;
    const t = performance.now() - t0, k = Math.floor(t / sim);
    // "Apagado" é cinza parado e "aceso" alterna claro e escuro: o que muda para a câmera é a cena.
    const on = k >= 0 && k < seq.length && seq[k] === 1;
    teste.aceso = on && tipo !== 'controle';
    const q = mov ? 'm' + (t < 0 ? 'x' : +on) : tipo === 'controle' ? 'preto' : on ? 'c' + Math.floor(t / 500) : 'cinza';
    if (q !== quadro) {
      quadro = q;
      const f = Math.floor(t / 500);
      cx.fillStyle = q === 'preto' ? '#000' : q === 'cinza' ? '#808080' : f % 2 ? '#000' : '#fff';
      if (mov) cx.fillStyle = '#101a2c';
      cx.fillRect(0, 0, 640, 400);
      if (mov) {
        cx.fillStyle = '#e8eefb'; cx.textAlign = 'center'; cx.font = '600 72px sans-serif';
        cx.fillText(t < 0 ? 'Prepare-se' : on ? 'MEXA-SE' : 'PARADO', 320, 220);
        if (t >= 0) { tom(on ? 1100 : 420, .22, .25); navigator.vibrate?.(on ? [120, 80, 120] : 300); }
      }
    }
    const falta = Math.ceil((t0 + nBins * bin - performance.now()) / 1000);
    $('#estInfo').textContent = t < 0 ? (mov ? 'Afaste-se da placa e siga os comandos.' : 'Preparando. Não se mexa.') : `Faltam ${Math.max(0, falta)} s.` + (mov ? '' : ' Não se mexa.');
    if (t > nBins * bin + 700) return concluir();
    requestAnimationFrame(pintar);
  })();
  function concluir() {
    fim();
    if (cobertura.filter(c => c === 0).length > 3) { alertar('Faltaram medições durante o teste, talvez pelo cabo. Repita o teste.'); return; }
    let ap = [...dados].filter(([mac]) => !salvo.meus[mac] && (!soMac || mac === soMac));
    let r = ap.map(([mac, b]) => ({ mac, b, t: Analise.testar(b.map(v => v * 1000 / bin), seq) }));
    const n = r.filter(x => x.t.suficiente).length;
    r = r.filter(x => x.t.suficiente).map(({ mac, b, t }) => ({ mac, nome: fabricante(mac).nome, v: Analise.veredito(t, n), p: t.p, razao: t.razao, atraso: t.atraso, serie: b.map(v => Math.round(v * 1000 / bin)) }));
    r.sort((a, b) => a.p - b.p || b.razao - a.razao);
    // No teste coberto, tráfego insuficiente não prova nada: exige que o aparelho continue transmitindo.
    if (soMac && !r.length) { alertar('O aparelho quase não transmitiu durante o teste, então não dá para concluir. Repita.'); return; }
    // O gráfico fica só dos primeiros, mas o valor p é guardado de todos: a soma das rodadas precisa das que não reagiram.
    r.forEach((a, i) => { if (i >= 5) delete a.serie; });
    comodo(local).testes.push({ tipo, canal: +canal, quando: Date.now(), seq, seg: mov ? 1.5 : 1, aparelhos: r, total: n });
    if (comodo(local).testes.length > 20) comodo(local).testes.shift();
    salvar(); abrir('provocar');
  }
}
const NOME_TESTE = { luz: 'Teste de luz', controle: 'Controle, sem luz', coberto: 'Objeto coberto', movimento: 'Teste de movimento' };
const RESP = { reagiu: ['forte', 'Reagiu'], talvez: ['suspeito', 'Talvez, repita'], nao: ['nada', 'Não reagiu'] };
function telaProvocar() {
  canais();
  const ts = comodo().testes, cx = $('#resultados');
  if (!ts.length) { cx.replaceChildren(el('p', { class: 'sec' }, 'Nenhum teste neste cômodo ainda. Escute primeiro, para o painel saber quais canais têm aparelhos.')); return; }
  const t = ts[ts.length - 1];
  const reag = t.aparelhos.filter(a => a.v === 'reagiu').length;
  const hora = new Date(t.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  let frase;
  if (t.tipo === 'coberto') frase = t.aparelhos[0].v === 'nao' ? 'A reação sumiu com o objeto coberto. Descubra e repita uma vez para ter certeza.' : 'Ele ainda acompanha a luz. A câmera deve ser outro objeto, ou o pano deixou passar luz.';
  else if (t.tipo === 'controle') frase = reag ? 'Algum aparelho combinou mesmo sem luz. Desconfie do resultado dele no teste de luz.' : 'Ninguém combinou sem luz, como esperado.';
  else if (t.tipo === 'movimento') frase = reag ? 'Alguém transmite mais quando você se mexe. Seu corpo também altera o sinal, então confirme com o teste de luz e com o objeto coberto.' : 'Ninguém acompanhou seus movimentos neste canal.';
  else {
    const n = ts.filter(x => x.tipo === 'luz' && x.canal === t.canal).length;
    const f = t.aparelhos.some(a => !salvo.meus[a.mac] && reacoes(a.mac, [comodo()]).forte);
    frase = f ? 'Somando as rodadas, o indício é forte. Vá para a etapa Localizar.'
      : n < RODADAS ? `Rodada ${n} de ${RODADAS}. ` + (reag ? 'Alguém reagiu. Repita para confirmar.' : 'Uma rodada sem reação não descarta câmera. Repita.')
      : !t.total ? 'Nenhum aparelho transmitiu o bastante neste canal para ser testado.'
      : reag ? `${n} rodadas feitas. Houve reação, mas a soma ainda não é forte. Repita ou tente o teste de movimento.`
      : `${n} rodadas sem indício forte neste canal. Tente o teste de movimento. Câmeras em ritmo constante, ou que só gravam, não aparecem aqui.`;
  }
  const nos = t.aparelhos.slice(0, 5).map(a => {
    const g = el('div'), fx = [];
    t.seq.forEach((s, i) => { if (a.serie && s && t.tipo !== 'controle') fx.push([i * 4, (i + 1) * 4]); });
    if (a.serie) grafico(g, a.serie, { faixas: fx, min: 0, max: Math.max(...a.serie) || 1, alt: 72, rot: taxa, rx: i => Math.round(i * (t.seg || 1)) + ' s', x0: '0 s', x1: Math.round(a.serie.length * (t.seg || 1)) + ' s' });
    const [n, txt] = RESP[a.v];
    return el('div', { class: 'res' }, el('header', {}, el('b', {}, a.nome + ' ', el('span', { class: 'mono sec' }, doisPontos(a.mac))),
      el('span', { class: 'sec num' }, a.v === 'nao' ? '' : `${a.razao.toFixed(1).replace('.', ',')} vezes mais tráfego ${t.tipo === 'movimento' ? 'com movimento' : 'com luz'}`), selo(n, txt)), g);
  });
  cx.replaceChildren(el('div', { style: 'margin-bottom:14px' }, el('h2', {}, `${NOME_TESTE[t.tipo]} no canal ${t.canal}, ${hora}`), el('p', { class: 'sec' }, frase)),
    nos.length ? el('div', { class: 'leg', style: 'margin-bottom:10px' }, el('span', {}, el('i', { style: 'background:var(--azul);height:3px;vertical-align:3px' }), 'dados enviados'), t.tipo === 'controle' ? null : el('span', {}, el('i', { style: 'background:var(--laranja);opacity:.4' }), t.tipo === 'movimento' ? 'você se mexendo' : 'tela piscando')) : null, ...nos);
}

// ------------------------------------------------------------ tela Localizar
let hist = [], som = false, audio = null, bipeEm = 0;
function alvos() {
  const s = $('#alvo'), antes = s.value;
  const l = [...ests.values()].filter(e => !salvo.meus[e.mac] && e.rssi).map(e => [e, avaliar(e)]).sort((a, b) => b[1].pontos - a[1].pontos || b[0].rssi - a[0].rssi).slice(0, 25);
  s.replaceChildren(...(l.length ? l.map(([e, a]) => el('option', { value: e.mac }, `${e.fab.nome} ${doisPontos(e.mac).slice(-8)}${a.nivel === 'nada' ? '' : ', ' + ROTULO[a.nivel].toLowerCase()}`)) : [el('option', { value: '' }, 'Escute primeiro para achar aparelhos')]));
  if (l.some(([e]) => e.mac === antes)) s.value = antes;
}
function seguir() {
  const e = ests.get($('#alvo').value);
  if (!e) { alertar('Escute primeiro e escolha um aparelho.'); return; }
  if (lanOcupada) { alertar('Espere a busca na rede terminar.'); return; }
  if (!mandar('LOCK\t' + e.ch + '\t' + ladoDoCanal(e.ch))) return;
  seguindo = e.mac; hist = []; telaLocalizar();
}
function sinalAlvo(r, t) { hist.push([t, r]); while (hist.length && t - hist[0][0] > 40000) hist.shift(); }
const mediana = a => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : null; };
function telaLocalizar() {
  if (!seguindo) return;
  const t = performance.now(), em = (a, b) => mediana(hist.filter(h => t - h[0] >= a && t - h[0] < b).map(h => h[1]));
  const ja = em(0, 2500), antes = em(4000, 9000);
  $('#forca').textContent = ja == null ? '–' : ja + ' dBm';
  let tx = 'Esperando ele transmitir…';
  if (ja != null) tx = antes == null ? 'Medindo…' : ja - antes >= 4 ? 'Esquentando' : ja - antes <= -4 ? 'Esfriando' : 'Estável';
  $('#tendencia').textContent = tx;
  $('#faixa').textContent = ja == null ? '' : ja > -45 ? 'Muito perto, provavelmente a menos de 2 metros.' : ja > -60 ? 'Provavelmente neste cômodo.' : ja > -72 ? 'Pode estar no cômodo ao lado.' : 'Longe, talvez em outro apartamento.';
  const pts = Array.from({ length: 40 }, (_, i) => em((39 - i) * 1000, (40 - i) * 1000));
  grafico($('#grafSinal'), pts, { min: -95, max: -25, rot: v => v + ' dBm', rx: i => 'há ' + (39 - i) + ' s', x0: 'há 40 s', x1: 'agora' });
}
function bipe() {
  if (!som || !seguindo || telaAtual !== 'localizar' || !audio) return;
  const h = hist[hist.length - 1], t = performance.now();
  if (!h || t - h[0] > 2500) return;
  const f = Math.max(0, Math.min(1, (h[1] + 90) / 55));
  if (t - bipeEm < 1100 - 1000 * f) return;
  bipeEm = t;
  tom(400 + 900 * f, .12, .07);
}
function tom(hz, volume, dur) {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain();
  o.frequency.value = hz; g.gain.setValueAtTime(volume, audio.currentTime); g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + dur);
  o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur + .01);
}

// ------------------------------------------------------------ tela Rede
let lanOcupada = false, lanMsg = '';
const PORTA_VIDEO = { 554: 'RTSP', 8554: 'RTSP', 10554: 'RTSP', 34567: 'XMEye', 37777: 'Dahua', 8899: 'ONVIF', 1935: 'RTMP', 9000: 'Reolink' };
function nivelHost(h) {
  const q = [];
  let p = 0;
  for (const s of h.svc) {
    if (s.p === 'onvif') { p += 100; q.push('se anuncia como câmera (ONVIF)' + (s.x.trim() ? ': ' + decodificar(s.x.trim()) : '')); }
    if (s.p === 'p2p') { p += 90; q.push('responde ao protocolo de minicâmeras P2P'); }
    if (s.p === 'mdns') { p += s.x === '_hap' ? 5 : 80; q.push(s.x === '_hap' ? 'é um aparelho de casa inteligente (HomeKit)' : 'anuncia serviço de vídeo'); }
    if (s.p === 'ssdp') { if (s.x) q.push('se identifica como ' + s.x); if (/camera|ipcam|nvr|dvr/i.test(s.x)) p += 80; }
  }
  for (const o of h.portas) {
    if (/^(554|8554|10554)$/.test(o.p) && o.ok) { p += 90; q.push(`transmite vídeo na porta ${o.p}`); }
    else if (PORTA_VIDEO[o.p]) { p += 35; q.push(`porta ${o.p} aberta (usada por ${PORTA_VIDEO[o.p]})`); }
    else { q.push(`porta ${o.p} aberta` + (o.x ? ': ' + o.x : '')); if (/ipcam|netcam|webcam|camera|hikvision|dahua|dvr|nvr|goahead|mjpg/i.test(o.x)) p += 40; }
  }
  const f = fabricante(h.mac);
  if (f.tipo === 'camera') { p += 60; q.unshift('fabricante de câmeras'); }
  return { nivel: salvo.meus[h.mac] ? 'meu' : p >= 80 ? 'forte' : p >= 30 ? 'suspeito' : 'nada', pontos: p, porques: q };
}
const decodificar = t => { try { return decodeURIComponent(t); } catch (e) { return t; } };
function host(ip) { let h = salvo.lan.hosts.find(h => h.ip === ip); if (!h) salvo.lan.hosts.push(h = { ip, mac: '000000000000', svc: [], portas: [] }); return h; }
function receberLan(m) {
  if (m.k === 'fail') { lanOcupada = false; lanMsg = ''; if (!m.c) alertar('A placa não conseguiu entrar no Wi-Fi. Confira nome e senha, e se a rede tem 2,4 GHz.'); }
  if (m.k === 'join') { salvo.lan = { ssid: $('#ssid').value, quando: Date.now(), ip: m.ip, gw: m.gw, parcial: !!m.parcial, completa: false, hosts: [] }; lanMsg = 'Conectada. Procurando aparelhos…'; }
  if (!salvo.lan) return desenharLan();
  if (m.k === 'host') host(m.ip).mac = m.m;
  if (m.k === 'svc') host(m.ip).svc.push({ p: m.p, x: m.x });
  if (m.k === 'port') host(m.ip).portas.push({ p: m.p, ok: m.ok, x: m.x });
  if (m.k === 'prog') lanMsg = m.f === 'arp' ? `Procurando aparelhos, ${Math.round(m.n / m.de * 100)}%` : m.f === 'serv' ? 'Perguntando quem é câmera…' : `Conferindo aparelho ${m.n + 1} de ${m.de}`;
  if (m.k === 'done') { lanOcupada = false; salvo.lan.completa = !m.c; lanMsg = ''; }
  salvar(); desenharLan();
}
function desenharLan() {
  $('#btRede').disabled = lanOcupada;
  const l = salvo.lan, e = $('#lanEstado');
  if (lanOcupada) e.replaceChildren(el('p', { role: 'status' }, lanMsg));
  else if (!l) e.replaceChildren();
  else {
    const outros = l.hosts.filter(h => h.ip !== l.gw).length;
    const txt = !l.completa ? 'A última busca foi interrompida. A lista está incompleta.' : outros <= 1 ? 'Quase nada apareceu. Provavelmente o roteador isola os hóspedes, então esta busca não prova que não há câmeras.' : `Busca completa na rede ${l.ssid}: ${l.hosts.length} aparelhos.` + (l.parcial ? ' A rede é grande, e só a parte próxima da placa foi conferida.' : '');
    e.replaceChildren(el('p', { class: outros <= 1 || !l.completa ? 'nota' : '' }, txt));
  }
  $('#lanLista').replaceChildren(...(l?.hosts || []).map(h => [h, nivelHost(h)]).sort((a, b) => b[1].pontos - a[1].pontos).map(([h, a]) =>
    el('div', { class: 'lin', style: 'grid-template-columns:minmax(220px,1.2fr) minmax(260px,2fr) 118px' },
      el('span', {}, el('span', { class: 'nome' }, h.ip === l.gw ? 'Roteador' : salvo.meus[h.mac] || (h.mac === '000000000000' ? 'Endereço não lido' : fabricante(h.mac).nome)), el('span', { class: 'sub num' }, h.ip + (h.mac === '000000000000' ? '' : ', ' + doisPontos(h.mac)))),
      el('span', { class: 'sec', style: 'font-size:14px;overflow-wrap:anywhere' }, a.porques.join('; ') || 'nenhum serviço de vídeo'), selo(a.nivel))));
}

// ------------------------------------------------------------ tela Olhar
const CHECKS = [
  ['lente', 'Procurei reflexo de lente com a lanterna', 'No escuro, segure a lanterna do celular ao lado do olho e varra devagar, a cerca de 0,5 a 1,5 metro. O pontinho brilhante da lente só aparece quase de frente, então olhe cada objeto de vários ângulos.'],
  ['ir', 'Procurei luz infravermelha com a câmera do celular', 'No escuro total, olhe o cômodo pela câmera. Antes, teste com um controle remoto: se a luz dele não aparecer, tente a câmera frontal.'],
  ['tomada', 'Conferi carregadores, tomadas, relógios e caixas de som', 'Desconfie de furinhos redondos e de aparelhos virados para a cama ou o chuveiro.'],
  ['alto', 'Conferi detector de fumaça, luminárias, ar-condicionado e quadros', 'Não desmonte nada. Fotografe se parecer estranho.'],
  ['espelho', 'Conferi espelhos e enfeites', 'Encoste a lanterna no espelho em um quarto escuro. Se houver espaço atrás, você enxerga.'],
];
let tof = { a: [], s: [], base: null, ult: null, ligado: false };
function desenharChecks() {
  const c = comodo();
  $('#checks').replaceChildren(el('h2', { style: 'margin-bottom:6px' }, 'Busca visual em: ' + salvo.comodo),
    ...CHECKS.map(([k, t, d]) => { const i = el('input', { type: 'checkbox', checked: !!c.checks[k], onchange: e => { c.checks[k] = e.target.checked; salvar(); } }); return el('label', { class: 'check' }, i, el('span', {}, t, el('span', { class: 'sec', style: 'display:block;font-size:14px' }, d))); }),
    el('label', { class: 'check', style: 'color:var(--tinta)' }, el('input', { type: 'checkbox', checked: !!c.achei, onchange: e => { c.achei = e.target.checked; salvar(); } }), el('b', {}, 'Vi uma lente ou câmera neste cômodo')),
    el('label', { class: 'campo' }, 'Anotações', el('textarea', { rows: 3, oninput: e => { c.notas = e.target.value; salvar(); } }, c.notas)));
}
function desenharTof() {
  const c = $('#tofCaixa');
  if (!temTof) {
    c.replaceChildren(el('h2', {}, 'Sensor VL53L0X (opcional)'), el('p', { class: 'sec', style: 'margin-top:6px' }, 'Ligue o sensor na placa para procurar iluminação infravermelha invisível e reflexos: VIN no 3V3, GND no GND, SDA no GPIO 8 e SCL no GPIO 9. Depois reconecte a placa.'));
    return;
  }
  if (!$('#tofA')) {
    c.replaceChildren(el('h2', {}, 'Sensor VL53L0X (experimental)'), el('p', { class: 'sec', style: 'margin:6px 0 12px' }, 'Apague as luzes, aponte para uma parede vazia e calibre. Depois varra o cômodo. Infravermelho alto sugere um iluminador de 940 nm ou luz do sol. Reflexo alto sugere vidro, metal ou lente.'),
      el('div', { class: 'acoes', style: 'margin-bottom:12px' }, el('button', { class: 'bt p', id: 'btTof', onclick: () => { if (mandar('TOF\t' + (tof.ligado ? 0 : 1))) { tof.ligado = !tof.ligado; desenharTof(); } } }), el('button', { class: 'bt', onclick: () => { if (tof.a.length < 5) return alertar('Ligue o sensor e espere um segundo.'); tof.base = { a: mediana(tof.a.slice(-20)), s: mediana(tof.s.slice(-20)) }; } }, 'Calibrar aqui')),
      el('p', { id: 'tofTxt', class: 'tend' }, ''),
      el('h3', { class: 'sec', style: 'font-size:14px;margin-top:10px' }, 'Infravermelho do ambiente'), el('div', { id: 'tofA' }),
      el('h3', { class: 'sec', style: 'font-size:14px;margin-top:10px' }, 'Reflexo do laser, corrigido pela distância'), el('div', { id: 'tofS' }));
  }
  $('#btTof').textContent = tof.ligado ? 'Desligar sensor' : 'Ligar sensor';
}
function receberTof(m) {
  // O retorno de uma superfície comum cai com o quadrado da distância.
  const perto = m.d > 0 && m.d < 2000 ? m.d : 2000;
  tof.a.push(m.a); tof.s.push(m.s * (perto / 1000) ** 2); tof.ult = m;
  if (tof.a.length > 100) { tof.a.shift(); tof.s.shift(); }
}
function telaTof() {
  if (!temTof || !tof.a.length || !$('#tofA')) return;
  const f = v => v.toFixed(2).replace('.', ','), op = p => ({ min: 0, max: Math.max(.5, ...p) * 1.1, alt: 60, rot: f, rx: i => 'há ' + ((p.length - 1 - i) / 10).toFixed(0) + ' s', x0: '', x1: 'agora ' + f(p[p.length - 1]) });
  grafico($('#tofA'), tof.a, op(tof.a)); grafico($('#tofS'), tof.s, op(tof.s));
  const a = mediana(tof.a.slice(-5)), s = mediana(tof.s.slice(-5)), b = tof.base;
  $('#tofTxt').textContent = !b ? 'Falta calibrar' : a > b.a * 3 + .3 ? 'Infravermelho alto aqui' : s > b.s * 3 + .1 ? 'Reflexo forte aqui' : 'Nada diferente';
}

// ------------------------------------------------------------ relatório
function resumo(n, c) {
  const ev = [];
  let nivel = 'nada';
  const subir = v => { if (v === 'forte' || nivel === 'nada') nivel = v; };
  if (c.achei) { subir('forte'); ev.push('Você marcou que viu uma lente ou câmera.'); }
  const macs = new Set(c.testes.flatMap(t => t.aparelhos.filter(a => a.v !== 'nao').map(a => a.mac)));
  for (const mac of macs) {
    if (salvo.meus[mac]) continue;
    const r = reacoes(mac, [c]);
    if (!r.reagiu && !r.talvez && !r.mov && !r.forte) continue;
    subir(r.forte || r.sumiu ? 'forte' : 'suspeito');
    ev.push(`${fabricante(mac).nome} (${doisPontos(mac)}): ` + [r.forte ? `acompanhou a luz em ${r.luz} rodadas somadas` : r.reagiu ? `reagiu à luz em ${r.reagiu} de ${r.luz} rodadas` : r.talvez ? 'talvez tenha reagido à luz' : '', r.mov ? 'reagiu ao movimento' : '', r.controle ? 'também combinou sem luz' : '', r.sumiu ? 'parou de reagir com o objeto coberto' : ''].filter(Boolean).join('; ') + `. Próximo passo: ${proximo(mac)}.`);
  }
  const feito = [], falta = [];
  (c.escuta >= 60 ? feito : falta).push(c.escuta >= 60 ? `escuta de Wi-Fi 2,4 GHz (${Math.round(c.escuta / 60)} min)` : 'escutar por pelo menos 1 minuto');
  const cs = [...new Set(c.testes.filter(t => t.tipo === 'luz').map(t => t.canal))];
  for (const k of cs) { const n = c.testes.filter(t => t.tipo === 'luz' && t.canal === k).length; (n >= RODADAS ? feito : falta).push(`teste de luz no canal ${k} (${n} de ${RODADAS} rodadas)`); }
  if (!cs.length) falta.push('teste de luz');
  if (c.testes.some(t => t.tipo === 'movimento')) feito.push('teste de movimento');
  for (const [k, t] of CHECKS) (c.checks[k] ? feito : falta).push(t.replace(/^(Procurei|Conferi) /, c.checks[k] ? '' : m => m === 'Procurei ' ? 'procurar ' : 'conferir '));
  return { nivel, ev, feito, falta };
}
const comecou = c => c.escuta > 0 || c.testes.length || c.achei || c.notas || Object.values(c.checks).some(Boolean);
function telaRelatorio() {
  const ns = COMODOS.filter(n => salvo.comodos[n] && comecou(salvo.comodos[n]));
  const nos = ns.map(n => { const c = salvo.comodos[n], r = resumo(n, c); return el('div', { class: 'cx' }, el('div', { class: 'acoes', style: 'margin-bottom:8px' }, el('h2', { style: 'margin-right:auto' }, n), selo(r.nivel, r.nivel === 'nada' ? 'Nada encontrado' : null)),
    ...r.ev.map(t => el('p', {}, t)), r.feito.length ? el('p', { class: 'sec' }, 'Feito: ' + r.feito.join('; ') + '.') : null, r.falta.length ? el('p', { class: 'sec' }, 'Falta: ' + r.falta.join('; ') + '.') : null, c.notas ? el('p', { style: 'white-space:pre-wrap;margin-top:6px' }, c.notas) : null); });
  if (salvo.lan) { const s = salvo.lan.hosts.filter(h => ['forte', 'suspeito'].includes(nivelHost(h).nivel)); nos.push(el('div', { class: 'cx' }, el('h2', {}, 'Rede ' + salvo.lan.ssid), el('p', { class: 'sec' }, `${salvo.lan.hosts.length} aparelhos, ${s.length} para investigar.` + (salvo.lan.completa ? '' : ' Busca incompleta.')), ...s.map(h => el('p', {}, `${h.ip}, ${fabricante(h.mac).nome}: ${nivelHost(h).porques.join('; ')}.`)))); }
  $('#relatorio').replaceChildren(...(nos.length ? nos : [el('div', { class: 'cx sec' }, 'Nada registrado ainda. Escolha um cômodo no alto da tela e comece pela etapa Escutar.')]));
}
function exportar() {
  const l = ['OBSERVER: DETECTOR DE CÂMERAS' + (demo ? ' (DEMONSTRAÇÃO, DADOS INVENTADOS)' : ''), 'Gerado em ' + new Date().toLocaleString('pt-BR'), ''];
  for (const n of COMODOS) { const c = salvo.comodos[n]; if (!c || !comecou(c)) continue; const r = resumo(n, c);
    l.push(n.toUpperCase() + ': ' + (r.nivel === 'nada' ? 'nada encontrado' : ROTULO[r.nivel].toLowerCase()), ...r.ev, 'Feito: ' + (r.feito.join('; ') || 'nada'), 'Falta: ' + (r.falta.join('; ') || 'nada'));
    for (const t of c.testes) l.push(`  ${new Date(t.quando).toLocaleString('pt-BR')} ${NOME_TESTE[t.tipo]}, canal ${t.canal}: ` + (t.aparelhos.map(a => `${doisPontos(a.mac)} ${RESP[a.v][1].toLowerCase()} (p=${a.p.toFixed(4)})`).join(', ') || 'sem tráfego suficiente'));
    if (c.notas) l.push('Anotações: ' + c.notas); l.push(''); }
  if (salvo.lan) { l.push('REDE ' + salvo.lan.ssid + (salvo.lan.completa ? '' : ' (busca incompleta)')); for (const h of salvo.lan.hosts) l.push(`  ${h.ip} ${doisPontos(h.mac)} ${fabricante(h.mac).nome}: ${ROTULO[nivelHost(h).nivel].toLowerCase()}. ${nivelHost(h).porques.join('; ')}`); l.push(''); }
  l.push('Nada encontrado não significa que não existe câmera.');
  const txt = l.join('\n');
  if (window.Android) return Android.compartilhar(txt);
  const a = el('a', { href: URL.createObjectURL(new Blob([txt], { type: 'text/plain' })), download: 'relatorio-observer.txt' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ------------------------------------------------------------ demonstração
let demoT = null, reserva = null;
function entrarDemo() {
  if (porta) return;
  alertar('');
  reserva = JSON.stringify(salvo);
  demo = true;
  salvo = { comodo: 'Quarto', meus: {}, comodos: {}, lan: null };
  limparMemoria();
  const hex = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, '0')).join('');
  const R1 = '50c7bf010203', R2 = 'b0a7b9112233';
  const redes = [[R1, 'Apto 302', 6, -48], [R2, 'Vizinho', 1, -74], ['e8db84556677', 'CLARO_5F2A', 11, -81]];
  const g = () => (Math.random() + Math.random() + Math.random() - 1.5);
  const antes = [];
  const ap = [
    ['441793a1b2c3', R1, 6, -52, () => { const visto = antes[Math.max(0, antes.length - 1 - Math.round(escala.sim / 4 / 200))]; return [9000 * (visto ? 2.1 : 1) * Math.exp(.25 * g()), 300]; }],
    ['3a5f10c0ffee', R1, 6, -41, () => Math.random() < .06 ? [6000 * Math.random(), 60000 * Math.random()] : [40, 60]],
    ['68e7c2334455', R1, 6, -57, () => [900 * Math.random(), 45000 * Math.random()]],
    ['d8f15b998877', R1, 6, -63, () => [Math.random() < .1 ? 180 : 0, 40]],
    ['24fd0d123456', R2, 1, -79, () => [Math.random() < .3 ? 400 : 0, 500]],
  ];
  let m = 'idle', ch = 1, ini = performance.now(), tofOn = false;
  const manda = o => receber(JSON.stringify(o));
  const lan = () => {
    const passos = [{ k: 'join', ip: '192.168.0.50', gw: '192.168.0.1', ch: 6, parcial: 0 }, { k: 'prog', f: 'arp', n: 120, de: 508 }, { k: 'prog', f: 'arp', n: 400, de: 508 },
      { k: 'host', ip: '192.168.0.1', m: R1 }, { k: 'host', ip: '192.168.0.12', m: ap[0][0] }, { k: 'host', ip: '192.168.0.20', m: ap[2][0] }, { k: 'host', ip: '192.168.0.31', m: ap[3][0] },
      { k: 'prog', f: 'serv', n: 0, de: 1 }, { k: 'svc', ip: '192.168.0.12', p: 'p2p', x: '' }, { k: 'prog', f: 'port', n: 1, de: 4 }, { k: 'port', ip: '192.168.0.1', p: 80, ok: 1, x: 'Roteador' },
      { k: 'port', ip: '192.168.0.12', p: 554, ok: 1, x: '' }, { k: 'prog', f: 'port', n: 3, de: 4 }, { k: 'port', ip: '192.168.0.20', p: 8080, ok: 1, x: 'Smart TV' }, { k: 'done', n: 4, c: 0 }];
    passos.forEach((p, i) => setTimeout(() => demo && manda({ e: 'lan', ...p }), 350 * (i + 1)));
  };
  porta = { enviar(t) {
    for (const l of t.trim().split('\n')) { const [c, a] = l.split('\t');
      if (c === 'HELLO') manda({ e: 'hello', fw: 'demo', tof: 1 });
      if (c === 'SCAN') { m = 'scan'; ch = 1; }
      if (c === 'LOCK') { m = 'lock'; ch = +a; }
      if (c === 'STOP') m = 'idle';
      if (c === 'LAN') { m = 'idle'; lan(); }
      if (c === 'TOF') tofOn = a === '1';
      manda({ e: 'mode', m, ch }); }
  } };
  let voltas = 0;
  demoT = setInterval(() => {
    const t = performance.now();
    antes.push(!!teste?.aceso); if (antes.length > 60) antes.shift();
    voltas++;
    if (tofOn) for (let i = 0; i < 2; i++) manda({ e: 'tof', d: 900 + 20 * g(), s: 3 + .2 * g(), a: (voltas % 60 > 45 ? 2.4 : .15) + .05 * g(), q: 11 });
    if (m === 'idle') { ini = t; return; }
    const dt = t - ini, f = dt / 1000;
    for (const [b, s, c, r] of redes) if (c === ch) manda({ e: 'ap', b, s: hex(s), c, x: 0, r });
    manda({ e: 'w', t, dt, ch, p: 0, d: ap.filter(a => a[2] === ch).map(a => { const [u, d] = a[4](); return [a[0], a[1], Math.round(u * f), Math.ceil(u * f / 900), Math.round(d * f), u ? Math.round(a[3] + 4 * g() + (seguindo ? 8 * Math.sin(t / 7000) : 0)) : 0]; }) });
    ini = t;
    if (m === 'scan') ch = ch % 13 + 1;
  }, 200);
  porta.enviar('HELLO'); estadoLigacao(true); preencherComodos(); atualizar(); desenharLan(); desenharChecks();
}
function sairDemo() {
  clearInterval(demoT); teste?.cancelar(); demo = false; porta = null; modo = 'idle'; seguindo = null; lanOcupada = false; temTof = false;
  tof = { a: [], s: [], base: null, ligado: false }; $('#tofCaixa').replaceChildren();
  salvo = JSON.parse(reserva); limparMemoria(); preencherComodos(); estadoLigacao(false); botoes(); desenharTof(); desenharLan(); desenharChecks(); atualizar();
}

// ------------------------------------------------------------ navegação
const TELAS = [['escutar', '1', 'Escutar', 'Vozes na Khala'], ['provocar', '2', 'Provocar', 'Tempestade de luz'], ['localizar', '3', 'Localizar', 'Rastro psiônico'], ['rede', '4', 'Rede', 'Matriz do Nexus'], ['olhar', '5', 'Olhar', 'Visão do Observer'], ['relatorio', '✓', 'Relatório', 'Arquivos de Aiur']];
$('#menu').append(...TELAS.map(([id, n, t, d]) => el('button', { id: 'ir-' + id, onclick: () => abrir(id) }, el('i', {}, n), el('span', {}, el('b', {}, t), el('small', {}, d)))));
function abrir(id) {
  telaAtual = id;
  document.querySelectorAll('main>section').forEach(s => s.hidden = s.dataset.tela !== id);
  TELAS.forEach(([t]) => t === id ? $('#ir-' + t).setAttribute('aria-current', 'page') : $('#ir-' + t).removeAttribute('aria-current'));
  $('main').scrollTop = 0;
  if (id === 'provocar') telaProvocar();
  if (id === 'localizar') alvos();
  if (id === 'rede') { desenharLan(); $('#redes').replaceChildren(...[...new Set([...aps.values()].map(a => a.ssid).filter(Boolean))].map(s => el('option', { value: s }))); }
  if (id === 'olhar') { desenharChecks(); desenharTof(); }
  if (id === 'relatorio') telaRelatorio();
  atualizar();
}
function atualizar() {
  if (telaAtual === 'escutar') telaEscutar();
  if (telaAtual === 'localizar') telaLocalizar();
  if (telaAtual === 'olhar') telaTof();
}
function botoes() {
  document.body.classList.toggle('scan', modo !== 'idle');
  $('#btVarrer').textContent = modo === 'scan' ? 'Parar de escutar' : 'Começar a escutar';
}
function preencherComodos() { $('#comodo').replaceChildren(...COMODOS.map(c => el('option', { value: c }, c))); $('#comodo').value = salvo.comodo; }

$('#comodo').onchange = e => { salvo.comodo = e.target.value; salvar(); if (telaAtual === 'provocar') telaProvocar(); if (telaAtual === 'olhar') desenharChecks(); atualizar(); };
$('#btConectar').onclick = conectar;
$('#btDemo').onclick = () => demo ? sairDemo() : entrarDemo();
$('#btVarrer').onclick = () => { if (lanOcupada) return alertar('Espere a busca na rede terminar.'); seguindo = null; mandar(modo === 'scan' ? 'STOP' : 'SCAN'); };
$('#btTeste').onclick = () => rodarTeste('luz', $('#canal').value);
$('#btControle').onclick = () => rodarTeste('controle', $('#canal').value);
$('#btMov').onclick = () => rodarTeste('movimento', $('#canal').value);
$('#btParar').onclick = () => teste?.cancelar();
$('#btSeguir').onclick = seguir;
$('#btCoberto').onclick = () => {
  const e = ests.get($('#alvo').value);
  if (!e) return alertar('Escolha o aparelho procurado primeiro.');
  if (!reacoes(e.mac).reagiu) return alertar('Este aparelho ainda não reagiu ao teste de luz. Faça primeiro a etapa Provocar, com o objeto descoberto.');
  rodarTeste('coberto', e.ch, e.mac);
};
$('#btSom').onclick = () => { som = !som; audio ||= new AudioContext(); audio.resume(); $('#btSom').textContent = som ? 'Som ligado' : 'Som desligado'; $('#btSom').setAttribute('aria-pressed', som); };
$('#formRede').onsubmit = ev => {
  ev.preventDefault();
  if (teste) return;
  const s = $('#ssid').value, p = $('#senha').value;
  if (/[\t\n]/.test(s + p)) return;
  if (mandar('LAN\t' + s + '\t' + p)) { seguindo = null; lanOcupada = true; lanMsg = 'Entrando no Wi-Fi…'; desenharLan(); $('#senha').value = ''; }
};
$('#btExportar').onclick = exportar;
$('#btZerar').onclick = () => {
  const d = $('#ficha');
  d.replaceChildren(el('h2', {}, 'Apagar todos os registros?'), el('p', { class: 'sec', style: 'margin:8px 0 16px' }, 'Isso apaga testes, anotações, resultados da rede e aparelhos marcados como seus. Não dá para desfazer.'),
    el('div', { class: 'acoes' }, el('button', { class: 'bt perigo', onclick: () => { salvo = { comodo: 'Entrada', meus: {}, comodos: {}, lan: null }; if (!demo) localStorage.removeItem(CHAVE); preencherComodos(); d.close(); telaRelatorio(); } }, 'Apagar tudo'), el('button', { class: 'bt', onclick: () => d.close() }, 'Cancelar')));
  d.showModal();
};
setInterval(atualizar, 1000);
setInterval(bipe, 50);
preencherComodos(); estadoLigacao(false); botoes(); desenharTof(); abrir('escutar');
window.Android?.pronto();
