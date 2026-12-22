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
const ehBle = m => !!m && m.startsWith('ble:');
const doisPontos = m => m.replace('ble:', '').toUpperCase().match(/../g).join(':');
const taxa = b => b * 8 >= 1e6 ? (b * 8 / 1e6).toFixed(1).replace('.', ',') + ' Mb/s' : b * 8 >= 1000 ? Math.round(b * 8 / 1000) + ' kb/s' : b > 0 ? '< 1 kb/s' : 'parado';

function observer(alvo = document.createElementNS('http://www.w3.org/2000/svg', 'svg')) {
  alvo.setAttribute('viewBox', '0 0 96 96'); alvo.setAttribute('class', 'obs'); alvo.setAttribute('aria-hidden', 'true');
  alvo.append(...[...$('#observer').children].map(n => n.cloneNode(true)));
  return alvo;
}
observer($('#emblema')); observer($('#iniEmblema')); observer($('#tutObs'));
{ const g = observer(); g.setAttribute('x', 160); g.setAttribute('y', 160); g.setAttribute('width', 40); g.setAttribute('height', 40); g.style.cssText = 'width:40px;height:40px'; $('#radarCentro').append(g); }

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
const RX_REDE = /^([A-Z]{1,5}-?\d{6}-?[A-Z]{5}$|ipc[-_ ]|ip-?cam|hdwificam|lookcam|v380|mv\d{6,}|cloudcam|p2p-?cam|wifi-?cam|spy-?cam|camera[-_ ]|cam[-_]\w|dgo[a-z][-_]|bat[a-z][-_]|acc[a-z][-_])/i;
function fabricante(mac) {
  if (parseInt(mac[1], 16) & 2) return { nome: 'Endereço aleatório', tipo: 'aleatorio' };
  const nome = fabricantes.get(mac.slice(0, 6));
  if (!nome) return { nome: 'Fabricante desconhecido', tipo: 'desconhecido' };
  return { nome, tipo: RX_CAMERA.test(nome) ? 'camera' : RX_MODULO.test(nome) ? 'modulo' : 'comum' };
}

// ------------------------------------------------------------ estado
const COMODOS = ['Entrada', 'Sala', 'Quarto', 'Banheiro', 'Cozinha', 'Outro'];
const CHAVE = 'detector-v1';
const novo = (comodo = 'Sala') => ({ comodo, meus: {}, nomes: {}, comodos: {}, lan: null, eventos: {} });
let salvo = novo();
try { salvo = Object.assign(salvo, JSON.parse(localStorage.getItem(CHAVE) || '{}')); } catch (e) {}
const comodo = (n = salvo.comodo) => salvo.comodos[n] ||= { sinal: {}, testes: [], checks: {}, notas: '', escuta: 0 };
// Um pedido novo nunca adia o que já está marcado: o radar pede várias vezes por segundo.
let tSalvar = null, salvaEm = 0, avisouCheio = false;
function gravar() {
  clearTimeout(tSalvar); tSalvar = null;
  if (demo) return;
  try { localStorage.setItem(CHAVE, JSON.stringify(salvo)); avisouCheio = false; }
  catch (e) { if (!avisouCheio) { avisouCheio = true; alertar('Não consegui salvar. Exporte o relatório para não perder o que fez.'); } }
}
function salvar(espera = 300) {
  const quando = Date.now() + espera;
  if (tSalvar && salvaEm <= quando) return;
  clearTimeout(tSalvar); salvaEm = quando; tSalvar = setTimeout(gravar, espera);
}
const ESPERA_RADAR = 2000;   // o que chega sozinho da placa pode esperar mais
document.addEventListener('visibilitychange', () => { if (document.hidden && tSalvar) gravar(); });
addEventListener('pagehide', () => { if (tSalvar) gravar(); });

const aps = new Map(), ests = new Map();
let modo = 'idle', canalAgora = 0, demo = false, temTof = false, seguindo = null, teste = null;
let telaAtual = 'escutar', defas = Infinity, placaMac = null, fwAntigo = false, fwVelho = false, inicioEscuta = Date.now();

// Fabricantes de chip não dizem o que o aparelho é: uma lâmpada e uma câmera podem ter o mesmo.
const curto = n => n.replace(/[，,.(].*$/, '').replace(/\b(technolog(y|ies)|electronics?|international|corporation|corp|inc|ltd|co|systems?|smart|digital|hangzhou|zhejiang|shenzhen|sichuan|hui zhou)\b/gi, '').replace(/\s+/g, ' ').trim() || n;
function nomeDe(mac) {
  if (ehBle(mac)) return salvo.nomes[mac] || nomeBle(bles.get(mac));
  if (mac === placaMac) return 'Sua placa';
  if (salvo.nomes[mac]) return salvo.nomes[mac];
  const f = fabricante(mac);
  return f.tipo === 'aleatorio' ? 'Não identificado' : f.tipo === 'desconhecido' ? 'Não identificado' : f.tipo === 'modulo' ? 'Aparelho smart, chip ' + curto(f.nome) : f.tipo === 'camera' ? 'Câmera ' + curto(f.nome) : 'Aparelho ' + curto(f.nome);
}
const detalheDe = mac => ehBle(mac) ? 'Bluetooth, final ' + doisPontos(mac).slice(-8) : (salvo.nomes[mac] ? curto(fabricante(mac).nome) + ', ' : '') + 'final ' + doisPontos(mac).slice(-8);
const conhecido = mac => mac === placaMac || !!salvo.meus[mac];
function estacao(mac, bss) {
  let e = ests.get(mac);
  if (!e) ests.set(mac, e = { mac, bss, ch: 0, sub: 0, des: 0, dt: 0, rssi: 0, visto: 0, serie: [], sinais: [], totSub: 0, totDes: 0, desde: Date.now(), fab: fabricante(mac) });
  if (bss) e.bss = bss;
  return e;
}
const redesSalvas = () => Object.values(salvo.eventos);
const nomeRede = b => aps.get(b)?.ssid || redesSalvas().find(v => v.bss === b && v.rede)?.rede || (aps.has(b) ? 'rede oculta' : 'rede ' + doisPontos(b).slice(-8));

// ------------------------------------------------------------ transmissões que ficam registradas
// Muita câmera só transmite quando vê alguém. Cada envio forte vira um registro, e a suspeita não some no silêncio.
const LIMITE = 8000, SILENCIO = 10000;      // bytes por segundo; ms sem envio forte para dar a transmissão por encerrada
function anotarEnvio(e, u, seg) {
  const agora = Date.now(), parte = u.sub / (u.sub + u.des + 1);
  let v = e.envio;
  if (v && agora - v.fim > SILENCIO) v = e.envio = null;
  if (v) { v.seg += seg; v.sub += u.sub; v.des += u.des; v.n += u.n; }
  if (u.sub / seg <= LIMITE || parte <= .75) return;
  if (!v) v = e.envio = { ini: agora - seg * 1000, fim: agora, seg, sub: u.sub, des: u.des, n: u.n, reg: null };
  v.fim = agora;
  // Um pacote solto não conta: exige volume e, se for pouco, que continue por mais de 1 segundo.
  if (!v.reg && v.sub / (v.sub + v.des + 1) > .75 && (v.sub >= 15000 || (v.sub >= 8000 && agora - v.ini >= 1000 && v.sub / v.seg > LIMITE))) {
    const g = salvo.eventos[e.mac] ||= { l: [], n: 0 };
    g.l.push(v.reg = { ini: Math.round(v.ini), comodo: salvo.comodo }); g.n++;
    if (g.l.length > 20) g.l.shift();
    const ms = Object.keys(salvo.eventos);
    if (ms.length > 80) delete salvo.eventos[ms.sort((a, b) => ultimoEnvio(a).fim - ultimoEnvio(b).fim)[0]];
  }
  if (v.reg) {
    v.reg.fim = agora; v.reg.b = v.sub; v.reg.tam = v.n ? Math.round(v.sub / v.n) : 0;
    Object.assign(salvo.eventos[e.mac] || {}, { bss: e.bss, rede: aps.get(e.bss)?.ssid || '', ch: e.ch, rssi: Math.round(e.rssi) });
    salvar(ESPERA_RADAR);
  }
}
// Transmissão que não para, de qualquer marca. Pode ser vídeo, áudio ou outro fluxo. Fica registrado mesmo depois que ele para.
function anotarContinuo(e) {
  const r = Analise.semParar(e.fluxo.filter(x => x[3] > .05).map(([t, u, d, s]) => [t, u / s, d / s]));
  if (!r.sim) return;
  const agora = Date.now(), g = salvo.continuos ||= {}, l = g[e.mac] ||= [], u = l.at(-1);
  if (u && agora - u.fim < 45000 && u.comodo === salvo.comodo) { u.fim = agora; u.taxa = Math.round(u.taxa * .9 + r.taxa * .1); u.contado = malLido(e); }
  else { l.push({ ini: agora - 120000, fim: agora, comodo: salvo.comodo, taxa: Math.round(r.taxa), contado: malLido(e) }); if (l.length > 10) l.shift(); }
  salvar(ESPERA_RADAR);
}
// O trecho mais longo; em empate, o mais recente.
const fluxoDe = (mac, comodo) => (salvo.continuos?.[mac] || []).filter(x => !comodo || x.comodo === comodo).reduce((m, x) => !m || x.fim - x.ini >= m.fim - m.ini ? x : m, null);
const VIVO = 20000;   // ms desde a última confirmação para ainda dizer que está transmitindo
const dizFluxo = x => `${Date.now() - x.fim < VIVO ? 'transmitindo' : 'transmitiu'} sem parar por ${duracao(x)}, a uns ${taxaTxt(x.taxa, x.contado)}` + (Date.now() - x.fim < VIVO ? '' : `, até ${new Date(x.fim).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
const ultimoEnvio = mac => salvo.eventos[mac]?.l.at(-1);
const enviando = mac => Date.now() - (ultimoEnvio(mac)?.fim || 0) < SILENCIO;
// Transmite sem parar há mais de 1 minuto: o teste de luz serve. O resto é tratado como câmera que espera um evento.
const continuo = mac => Date.now() - (salvo.continuos?.[mac]?.at(-1)?.fim || 0) < VIVO;
const duracao = r => { const s = Math.max(1, Math.round((r.fim - r.ini) / 1000)); return s < 90 ? `cerca de ${s} s` : `cerca de ${Math.round(s / 60)} min`; };
const vezes = n => n === 1 ? '1 vez' : n + ' vezes';
function historico(mac) {
  const g = salvo.eventos[mac], u = ultimoEnvio(mac), f = fluxoDe(mac);
  if (f) return dizFluxo(f);
  if (!u) return '';
  return enviando(mac) ? `transmitindo há ${duracao({ ini: u.ini, fim: Date.now() }).replace('cerca de ', '')}` : `transmitiu ${vezes(g.n)}, a última ${haQuanto(u.fim)}, por ${duracao(u)}`;
}
// Quem já transmitiu forte volta para a lista mesmo depois de soltar o cabo ou fechar o aplicativo.
function lembrar() {
  for (const [mac, g] of Object.entries(salvo.eventos)) if (!ests.has(mac)) {
    const e = estacao(mac, g.bss);
    Object.assign(e, { ch: g.ch, rssi: g.rssi || 0, visto: g.l.at(-1).fim, desde: g.l[0].ini });
  }
}
const naLista = e => e.mac !== placaMac && (Date.now() - e.visto < 180000 || !!salvo.eventos[e.mac]);

// ------------------------------------------------------------ avaliação de cada aparelho
const ENTRADAS = Analise.ENTRADAS, RODADAS = Analise.RODADAS;
// Cada cômodo é julgado sozinho. Fora do relatório, vale o cômodo com o indício mais alto.
function reacoes(mac, nomes = Object.keys(salvo.comodos)) {
  let m = null;
  for (const n of nomes) { const d = Analise.decidir(salvo.comodos[n].testes, mac), v = d.forte * 1000 + d.pontos + (n === salvo.comodo ? .5 : 0); if (!m || v > m.v) m = { ...d, v, comodo: n }; }
  return m || Analise.decidir([], mac);
}
function proximo(mac, nomes) {
  const r = reacoes(mac, nomes);
  const cont = fluxoDe(mac, nomes?.[0]);
  if (cont && !r.forte) return 'localize e veja o que é. Pode ser vídeo, áudio, chamada ou envio de arquivo';
  if (r.pendente) return `${r.controle === 'duvida' ? 'repita' : 'faça'} o controle de luz, no canal ${r.canal}`;
  if (r.luzForte) {
    return r.queda === 'caiu' ? 'olhe o objeto de perto, com a lanterna' : r.queda === 'fraca' ? 'repita a luz e o objeto coberto, a diferença ainda é pequena' : r.queda === 'pouco' ? `repita com o objeto coberto (${r.cobertas} de ${RODADAS})` : r.queda === 'nao' ? 'teste com outro objeto coberto' : 'localize e teste com o objeto coberto';
  }
  if (r.bipes === 'reagiu' || r.som === 'reagiu') return 'localize e veja o que é';
  if (r.presForte) return r.bipes === 'limpo' ? 'localize andando pelo cômodo, para ele transmitir' : r.bipes === 'duvida' ? 'repita o controle de presença' : 'faça o controle de presença, depois localize';
  if (r.aviso) return 'procure em Rede e com a lanterna, em Olhar';
  if (r.pres || r.presTalvez) return 'repita o teste de presença';
  if (r.controle === 'reagiu') return 'repita a luz e o controle';
  if (r.som === 'talvez') return 'repita o teste de som';
  if (!r.medido && !r.luz) return 'localize e veja o que é';
  if (r.luz < RODADAS) return r.luz ? `mais uma rodada do teste de luz (${r.luz} de ${RODADAS})` : 'teste de luz';
  if (!r.medido) return 'teste de presença';
  return 'procurar com a lanterna, em Olhar';
}
// A câmera pode ser de qualquer marca. O nome do fabricante só antecipa quem olhar primeiro: a falta dele não absolve ninguém.
// Pistas sem teste: servem para ordenar quem investigar primeiro, nunca bastam para "forte".
function pistas(e) {
  const q = [];
  let p = 0;
  if (e.fab.tipo === 'camera') { p += 40; q.push('fabricante de câmeras'); }
const f = fluxoDe(e.mac);
  if (f) { p += 60; q.push(dizFluxo(f)); }
  return { p, q };
}
function avaliar(e) {
  if (e.ble) return avaliarBle(e);
  if (e.mac === placaMac) return { nivel: 'placa', pontos: -2, porques: ['é a placa que você está usando'] };
  if (salvo.meus[e.mac]) return { nivel: 'meu', pontos: -1, porques: ['marcado como conhecido'] };
  const { p, q } = pistas(e), t = reacoes(e.mac), h = hostDe(e.mac), nh = h && nivelHost(h);
  if (nh?.nivel === 'suspeito') q.push(...nh.porques.slice(0, 2));
  // O que ele diz na rede é pista, nunca conclusão: um gravador de vídeo não prova que há câmera neste cômodo.
  // Envio isolado fica só no histórico: quase todo aparelho faz isso.
  const forte = t.forte, pontos = p + t.pontos + (nh?.video ? 60 : nh?.nivel === 'suspeito' ? 30 : 0);
  return { nivel: Analise.nivel(pontos, forte), semParar: !forte && !!fluxoDe(e.mac), pontos: pontos + (forte ? 1000 : 0) + (salvo.eventos[e.mac] ? 1 : 0), porques: [...t.porques, ...q] };
}
// Silêncio não é inocência: quem nunca passou por um teste completo aparece como "Falta testar".
const testado = mac => { const r = reacoes(mac); return r.medido > 0 || r.luzMedida >= RODADAS; };
const rotuloDe = (mac, nivel) => nivel === 'suspeito' && fluxoDe(mac) ? 'Sem parar' : ehBle(mac) && nivel === 'nada' ? 'Bluetooth' : nivel === 'nada' && !testado(mac) ? 'Falta conferir' : ROTULO[nivel];
const ROTULO = { repetir: 'Repita o teste', forte: 'Indício forte', suspeito: 'Suspeito', nada: 'Sem indício', meu: 'Conhecido', placa: 'Sua placa', ok: 'Conferido' };
const selo = (n, txt) => el('span', { class: 'selo ' + n }, txt || ROTULO[n]);

// ------------------------------------------------------------ mensagens da placa
function receber(linha) {
  linha = linha.trim();
  if (linha[0] !== '{') return;
  let m;
  try { m = JSON.parse(linha); } catch (e) { return; }
  ouviPlaca = performance.now(); pediu = 0;
  if (m.e === 'hello') {
    // Com algo em andamento o painel nunca pede HELLO. Se ele chega, a placa reiniciou e esqueceu o que fazia.
    if (teste || medindo || prova?.escuta || lanOcupada || seguindo) largar('A placa reiniciou. Repita o que estava fazendo.');
    if (muda) { muda = false; alertar(''); }
    modo = 'idle'; tof.ligado = false;
    temTof = !!m.tof; pausado = false; setTimeout(() => { if (telaAtual === 'escutar') retomar(); }, 300); placaMac = m.mac || null; fwPlaca = m.fw; fwAntigo = m.fw === '1.0'; fwVelho = ['1.0', '1.1', '1.2', '1.3'].includes(m.fw); estadoLigacao(true); desenharTof(); }
  else if (m.e === 'mode') { modo = m.m; canalAgora = m.ch; botoes(); if (teste && m.m === 'idle') teste.cancelar('A placa parou de ouvir durante o teste. Repita.'); }
  else if (m.e === 'ap') {
    let s = '';
    try { s = new TextDecoder().decode(Uint8Array.from(m.s.match(/../g) || [], h => parseInt(h, 16))).replace(/\0/g, ''); } catch (e) {}
    const a = aps.get(m.b) || {};
    aps.set(m.b, { bss: m.b, ssid: s || a.ssid || '', ch: m.c, lado: m.x, rssi: m.r, visto: Date.now(), fab: a.fab || fabricante(m.b) });
    if (medindo) somarSinal(m.b, m.c, m.r);
    // A rede pode vazar para o canal vizinho: vale o canal que ela mesma anuncia.
    if (prova?.escuta) ouvirProva(m.c, [{ mac: m.b, r: m.r, rede: 1 }]);
    if (seguindo === m.b) sinalAlvo(m.r, performance.now());
  }
  else if (m.e === 'w') janela(m);
  else if (m.e === 'j') ouvirProva(m.ch, m.d.filter(([, bss]) => { const real = aps.get(bss)?.ch; return !real || real === m.ch; }).map(([mac, , j, r]) => ({ mac, r, j })));
  else if (m.e === 'lan') receberLan(m);
  else if (m.e === 'tof') receberTof(m);
  else if (m.e === 'err') alertar(m.m);
}
let ilegiveisTotal = 0;
const PACOTE = 1400;   // bytes por pacote confirmado, uma estimativa
// Lidos e confirmados são duas medidas. Só o pacote que a placa não leu entra pelo tamanho típico: assim, um fluxo de
// pacotes pequenos, como áudio, não parece vídeo. Quem é bem lido usa o próprio tamanho médio para o pouco que faltou.
const malLido = e => !!e && e.qConf >= 3 && e.qLidos < e.qConf * .7;
const emPacotes = b => { const n = b / PACOTE; return b <= 0 ? 'parado' : n < 1 ? 'menos de 1 pacote/s' : Math.round(n) + ' pacotes/s'; };
const taxaTxt = (b, contado) => contado ? emPacotes(b) : taxa(b);
// Aparelho que a placa ouve só em parte: a maioria dos pacotes confirmados não foi lida.
const emParte = e => e && e.confirmados >= 50 && e.lidos < e.confirmados * .5;
function janela(m) {
  const agora = performance.now(), seg = m.dt / 1000;
  // Relógio da placa -> relógio do tablet, pelo menor atraso já visto.
  defas = Math.min(defas + .02, agora - m.t);
  canalAgora = m.ch;
  const vistos = new Set();
  // Canais vizinhos vazam um no outro: vale só o canal real da rede do aparelho, no radar e nos testes.
  m.d = m.d.filter(([, bss]) => { const real = aps.get(bss)?.ch; return !real || real === m.ch; });
  if (prova?.escuta) ouvirProva(m.ch, m.d.filter(d => d[3] || d[5] || d[6] || d[7] || d[8] || d[9]).map(d => ({ mac: d[0], r: d[5] })));
  for (const d of m.d) {
    // Celular envia em duas antenas e a placa não lê esses pacotes. O roteador confirma cada um, e a confirmação ela lê.
    const [mac, bss, , n, , , sobe = 0, desce = 0, acks = 0, ar = 0] = d, lido = d[2];
    const e = estacao(mac, bss);
    e.qLidos = (e.qLidos || 0) * .9 + n; e.qConf = (e.qConf || 0) * .9 + sobe; e.qBytes = (e.qBytes || 0) * .9 + lido;
    const tam = malLido(e) || !e.qLidos ? PACOTE : Math.min(PACOTE, e.qBytes / e.qLidos);
    d.medido = [lido, sobe];
    d[2] = lido + Math.max(0, sobe - n) * tam; d[3] = Math.max(n, sobe); d[4] = Math.max(d[4], desce * tam);
    e.lidos = (e.lidos || 0) + n; e.confirmados = (e.confirmados || 0) + sobe;
    if (teste) { const c = teste.contas.get(mac) || { lidos: 0, bytesLidos: 0, confirmados: 0, recebidos: 0, acks: 0, ar: 0, sinal: 0, nSinal: 0 }; teste.contas.set(mac, c); c.lidos += n; c.bytesLidos += lido; c.confirmados += sobe; c.recebidos += desce; c.acks += acks; c.ar += ar; if (ar) teste.reservou?.(mac, ar, m.t - m.dt / 2 + defas); if (d[5]) { c.sinal += d[5]; c.nSinal++; } }
  }
  const il = (m.m || 0) + (m.mx || 0) + (m.mc || 0);
  ilegiveisTotal += il;
  if (teste) { teste.ilegiveis += il; const q = teste.quadros ||= { mimo: 0, mimoErro: 0, coletivas: 0 }; q.mimo += m.m || 0; q.mimoErro += m.mx || 0; q.coletivas += m.mc || 0; }
  for (const [mac, bss, sub, n, des, rssi] of m.d) {
    const e = estacao(mac, bss);
    e.ch = m.ch; e.visto = Date.now(); vistos.add(mac);
    e.ultimo = { sub, des, n };
    e.totSub += sub; e.totDes += des;
    if (rssi) {
      e.sinais.push([Date.now(), rssi]);
      while (Date.now() - e.sinais[0][0] > 60000) e.sinais.shift();
      e.rssi = e.rssi ? e.rssi * .7 + rssi * .3 : rssi;
      if (modo === 'scan') { const s = comodo().sinal[mac] ||= [0, 0]; s[0] += rssi; s[1]++; }
      if (medindo) somarSinal(mac, m.ch, rssi);
      if (seguindo === mac) sinalAlvo(rssi, agora);
    }
  }
  // A resposta ao ping não é tráfego do aparelho: enquanto ele roda, só o sinal conta.
  if (!ping && agora - pingou > 3000) for (const e of ests.values()) if (e.ch === m.ch) {
    const u = vistos.has(e.mac) ? e.ultimo : { sub: 0, des: 0, n: 0 };
    const d = Math.pow(.5, seg / 6);       // média com meia-vida de 6 s de escuta
    e.sub = e.sub * d + u.sub; e.des = e.des * d + u.des; e.dt = e.dt * d + seg;
    anotarEnvio(e, u, seg);
    e.serie.push([Date.now(), u.sub / seg, u.des / seg]);
    // Junta as janelas de cada segundo, para reconhecer quem transmite sem parar.
    const sg = Math.floor(Date.now() / 1000), F = e.fluxo ||= [];
    if (F.at(-1)?.[0] !== sg) { if (F.length > 20 && sg - (e.conferido || 0) >= 3) { e.conferido = sg; anotarContinuo(e); } F.push([sg, 0, 0, 0]); while (sg - F[0][0] > 130) F.shift(); }
    const f = F.at(-1); f[1] += u.sub; f[2] += u.des; f[3] += seg;
    while (e.serie.length > 320 || (e.serie[0] && Date.now() - e.serie[0][0] > 60000)) e.serie.shift();
  }
  if (modo === 'scan') { comodo().escuta += seg; salvar(ESPERA_RADAR); }
  if (medindo) medindo.ouvidos.add(m.ch);
  if (teste) teste.janela(m, m.t - m.dt / 2 + defas);
}

// ------------------------------------------------------------ conexão
let porta = null;
// A placa fala o tempo todo enquanto ouve, e responde a todo comando de escuta. Silêncio longo é placa travada.
// A busca na rede tem pausas: só entrar no Wi-Fi leva até 20 s.
const MUDA = 5000, MUDA_REDE = 45000;
let ouviPlaca = 0, pediu = 0, muda = false, conferiuEm = 0, chamouEm = 0;
// Encerra o que dependia da placa, para nada ficar esperando por ela.
function largar(msg) {
  modo = 'idle'; if (!ehBle(seguindo)) seguindo = null;
  teste?.cancelar(); largarProva(msg);
  if (medindo) { pararMedida(); redesenharInv(); dizerInv(msg); }
  if (lanOcupada) { lanOcupada = false; lanMsg = ''; desenharLan(); }
  alertar(msg); botoes();
}
function conferirPlaca() {
  const t = performance.now(), parado = t - conferiuEm > 3000;
  conferiuEm = t;
  if (!porta || demo) { muda = false; return; }
  // O tablet dormiu ou o app ficou em segundo plano: dá tempo de ler o que ficou na fila.
  if (parado) { ouviPlaca = t; if (pediu) pediu = t; return; }
  if (muda) { if (t - chamouEm > 3000) { chamouEm = t; porta.enviar('\nHELLO\n'); } return; }
  if (!$('#luz').classList.contains('on')) return;
  const espera = lanOcupada ? MUDA_REDE : MUDA;
  if (t - ouviPlaca < espera || !(lanOcupada || modo !== 'idle' || teste || medindo || (pediu && t - pediu > espera))) return;
  muda = true; chamouEm = 0;
  largar('A placa parou de responder. Solte o cabo e ligue de novo.');
  estadoLigacao(false);
}
function mandar(t) {
  if (muda) { alertar('A placa parou de responder. Solte o cabo e ligue de novo.'); return false; }
  if (porta && /^(SCAN|LOCK|STOP|LAN)/.test(t)) pediu ||= performance.now();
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
  $('#ligacao').textContent = demo ? 'Dados inventados' : ok ? 'En Taro Adun! Placa conectada' : muda ? 'Placa sem resposta' : 'Placa desconectada';
  document.body.classList.toggle('on', ok && !demo); document.body.classList.toggle('demo', demo);
  $('#btConectar').hidden = ok || muda;   // com o cabo ligado, conectar de novo não resolve
  $('#btDemo').textContent = demo ? 'Sair da demonstração' : 'Demonstração';
  $('#btDemo').hidden = (ok || muda) && !demo;
}
function alertar(t) {
  const a = $('#alerta');
  a.textContent = t; a.hidden = !t;
  clearTimeout(alertar.t);
  if (t) { a.scrollIntoView({ block: 'nearest' }); alertar.t = setTimeout(() => a.hidden = true, 12000); }
}
function perdeu() {
  porta = null; muda = false; pediu = 0; modo = 'idle'; if (!ehBle(seguindo)) seguindo = null; pararMedida(); largarProva('A placa foi desconectada. Ligue o cabo e repita.'); teste?.cancelar('A placa foi desconectada. O teste foi descartado.');
  if (lanOcupada) { lanOcupada = false; desenharLan(); }
  temTof = false; desenharTof(); estadoLigacao(false); botoes();
}
function limparRadar() { aps.clear(); ests.clear(); linhas.clear(); $('#lista').replaceChildren(); pontos.clear(); $('#alvos').replaceChildren(); $('#gaveta').close(); avisados.clear(); hist = []; seguindo = null; vista.rede = ''; inicioEscuta = Date.now(); }
function limparMemoria() { limparRadar(); placaMac = null; defas = Infinity; resto = ''; }
// Recomeça a varredura. Testes, nomes e aparelhos conhecidos ficam.
function recomecar() {
  const antes = { continuos: salvo.continuos, eventos: salvo.eventos, ests: [...ests], aps: [...aps], c: salvo.comodo, sinal: comodo().sinal, escuta: comodo().escuta };
  salvo.eventos = {}; salvo.continuos = {}; comodo().sinal = {}; comodo().escuta = 0;
  limparRadar(); pausado = false; seguindo = null; salvar();
  if (!lanOcupada) mandar('SCAN');
  atualizar();
  transmitir('Radar limpo. Testes e nomes continuam salvos.', ['Desfazer', () => {
    salvo.continuos = { ...antes.continuos, ...salvo.continuos };
    for (const [m, g] of Object.entries(antes.eventos)) { const n = salvo.eventos[m]; salvo.eventos[m] = n ? { ...n, l: [...g.l, ...n.l].slice(-20), n: g.n + n.n } : g; }
    for (const [m, e] of antes.ests) { const n = ests.get(m); if (n) n.desde = e.desde; else ests.set(m, e); }
    for (const [b, a] of antes.aps) if (!aps.has(b)) aps.set(b, a);
    const c = comodo(antes.c); c.escuta += antes.escuta;
    for (const [m, [x, n]] of Object.entries(antes.sinal)) { const k = c.sinal[m] ||= [0, 0]; k[0] += x; k[1] += n; }
    salvar(); atualizar();
  }]);
}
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
  } catch (e) { if (e.name !== 'NotFoundError') alertar('Não consegui abrir a placa. Feche o monitor serial do PlatformIO e tente de novo.'); }
}
function ligou() {
  limparMemoria(); lembrar();
  $('#ligacao').textContent = 'Conversando com a placa…';
  porta.enviar('\nHELLO\n');
  clearTimeout(ligou.t);
  const esta = porta;
  ligou.t = setTimeout(() => { if (porta === esta && $('#luz').className === 'ponto') alertar('A placa não respondeu. Confira se o firmware do detector foi gravado e se o cabo transmite dados.'); }, 5000);
}
// Chamadas pelo aplicativo Android
// Botão ou gesto Voltar: desfaz um passo por vez. Responde false quando já está no começo, e o aplicativo vai para segundo plano.
window.voltar = () => {
  if (tutorial) { tutorial.i ? passo(tutorial.i - 1) : fecharTutorial(); return true; }
  if (teste) { teste.cancelar(); return true; }
  const d = document.querySelector('dialog[open]');
  if (d) { d.close(); return true; }
  if (telaAtual !== 'escutar') { abrir('escutar'); return true; }
  return false;
};
window.usbDados = b64 => pedaco(decodeURIComponent(escape(atob(b64))));
window.usbEstado = (s, msg) => {
  if (s === 'on') { if (demo) sairDemo(); porta = { enviar: t => Android.enviar(t) }; ligou(); }
  else { if (!demo) perdeu(); if (msg) alertar(msg); }
};

// ------------------------------------------------------------ tela Escutar
const linhas = new Map(), pontos = new Map();
const vista = { radio: '', rede: '', quais: 'todos', col: 'aval', dir: -1 };
let ordemEm = 0;
const COLUNAS = [['nome', 'Aparelho', 1], ['rede', 'Rede', 1], ['tx', 'Enviando', -1], ['sinal', 'Sinal', -1], ['aval', 'Avaliação', -1]];
const chaveRede = e => e.ble ? 'Bluetooth' : aps.get(e.bss)?.ssid || e.bss;
const taxaDe = e => e.dt && Date.now() - e.visto < 40000 ? e.sub / e.dt : 0;
const novato = e => Date.now() - e.desde < 25000 && e.desde - inicioEscuta > 15000;
const haQuanto = t => { const s = Math.round((Date.now() - t) / 1000); return s < 4 ? 'agora' : s < 60 ? `há ${s} s` : s < 5400 ? `há ${Math.round(s / 60)} min` : `há ${Math.round(s / 3600)} h`; };

function linhaSvg(vals, L, A, cor = 'var(--azul)') {
  const mx = Math.max(4000, ...vals.map(v => v || 0));
  let d = '', antes = null;
  vals.forEach((v, i) => { if (v == null) v = antes; if (v == null) return; d += (d ? 'L' : 'M') + (i * L / (vals.length - 1)).toFixed(1) + ' ' + (A - 2 - v / mx * (A - 4)).toFixed(1); antes = v; });
  return `<svg viewBox="0 0 ${L} ${A}" height="${A}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="${cor}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
// Junta a série do último minuto em n pedaços; pico no tráfego, média no sinal.
function fatias(serie, n, media) {
  const ini = Date.now() - 60000, cx = Array.from({ length: n }, () => []);
  for (const [t, v] of serie) { const i = Math.min(n - 1, Math.floor((t - ini) / (60000 / n))); if (i >= 0) cx[i].push(v); }
  return cx.map(c => c.length ? media ? Math.round(c.reduce((a, b) => a + b, 0) / c.length) : Math.max(...c) : null);
}
const barraSinal = r => Math.max(3, Math.min(100, (r + 95) * 100 / 65));

function comparar(a, b, av) {
  const v = { nome: e => nomeDe(e.mac).toLowerCase(), rede: e => e.ble ? 'bluetooth' : nomeRede(e.bss).toLowerCase(), tx: e => e.ble ? -1 : taxaDe(e), sinal: e => e.rssi || -999, aval: e => av.get(e.mac).pontos }[vista.col];
  const x = v(a), y = v(b);
  return (x < y ? -1 : x > y ? 1 : 0) * vista.dir || (b.rssi || -999) - (a.rssi || -999) || (a.mac < b.mac ? -1 : 1);
}
function ordenarPor(col) {
  const [, , padrao] = COLUNAS.find(c => c[0] === col);
  vista.dir = vista.col === col ? -vista.dir : padrao;
  vista.col = col; ordemEm = 0; telaEscutar();
}
$('#cabecalho').append(...COLUNAS.map(([k, t]) => el('button', { 'data-col': k, onclick: () => ordenarPor(k) }, t, el('i', { 'aria-hidden': 'true' }))));

function filtros(vivos, av) {
  const conta = new Map();
  for (const e of vivos) { const k = chaveRede(e); conta.set(k, { n: (conta.get(k)?.n || 0) + 1, nome: e.ble ? 'Bluetooth' : nomeRede(e.bss) }); }
  if (vista.rede && !conta.has(vista.rede)) conta.set(vista.rede, { n: 0, nome: vista.rede });
  const s = $('#fRede'), ops = [['', `Todas as redes (${vivos.length})`], ...[...conta].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => [k, `${v.nome} (${v.n})`])];
  const marca = JSON.stringify(ops);
  if (filtros.marca !== marca && document.activeElement !== s) { filtros.marca = marca; s.replaceChildren(...ops.map(([k, t]) => el('option', { value: k }, t))); }
  if (document.activeElement !== s) s.value = vista.rede;
  const na = f => vivos.filter(e => (!vista.rede || chaveRede(e) === vista.rede) && f(e)).length;
  const q = { todos: na(() => true), investigar: na(e => ['forte', 'suspeito'].includes(av.get(e.mac).nivel)), perto: na(e => e.rssi > -60), novos: na(novato) };
  document.querySelectorAll('#fQuais button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.v === vista.quais); b.querySelector('span').textContent = q[b.dataset.v]; });
  return q;
}
const passaFiltro = (e, av) => (!vista.rede || chaveRede(e) === vista.rede) && (vista.quais === 'todos' || (vista.quais === 'investigar' && ['forte', 'suspeito'].includes(av.get(e.mac).nivel)) || (vista.quais === 'perto' && e.rssi > -60) || (vista.quais === 'novos' && novato(e)));

function telaEscutar() {
  $('#semPlaca').hidden = !!porta; $('#comPlaca').hidden = !porta && bleLigado !== 'on';
  $('#btBle').hidden = !podeBle() || bleLigado === 'on';
  document.querySelectorAll('#fRadio button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === vista.radio)); $('#fRadio').hidden = !podeBle();
  $('#iniFw').hidden = !fwVelho;
  // A própria placa nunca entra na lista: é reconhecida pelo endereço, não pelo fabricante.
  const vivos = [...(vista.radio === 'ble' ? [] : [...ests.values()].filter(naLista)), ...(vista.radio === 'wifi' ? [] : bles.values())];
  const av = new Map(vivos.map(e => [e.mac, avaliar(e)]));
  filtros(vivos, av);
  $('#suaPlaca').hidden = !placaMac || !porta;
  $('#suaPlaca').textContent = placaMac ? `Sua placa (${doisPontos(placaMac)}) está fora da lista.` : '';
  const ruins = [...aps.values()].filter(a => RX_REDE.test(a.ssid) || a.fab.tipo === 'camera');
  $('#apsSuspeitos').replaceChildren(...ruins.map(a => el('div', { class: 'nota' }, el('b', {}, a.ssid || 'Rede oculta'), ` parece rede de câmera (${a.rssi} dBm). Pode ser de um vizinho.`)));
  const lista = vivos.filter(e => passaFiltro(e, av)), mostra = new Set(lista.map(e => e.mac));
  radar(lista, av);
  document.querySelectorAll('#cabecalho button').forEach(b => { const eu = b.dataset.col === vista.col; b.classList.toggle('ativo', eu); b.querySelector('i').textContent = eu ? vista.dir < 0 ? ' ▼' : ' ▲' : ''; b.setAttribute('aria-label', b.firstChild.textContent + (eu ? vista.dir < 0 ? ', ordem decrescente' : ', ordem crescente' : ', tocar para ordenar')); });
  for (const [mac, l] of linhas) if (!mostra.has(mac)) { l.n.remove(); linhas.delete(mac); }
  const vz = $('#listaVazia');
  vz.hidden = lista.length > 0;
  if (!lista.length) vz.textContent = vivos.length ? 'Nenhum aparelho com esses filtros.' : modo === 'scan' || bleLigado === 'on' && vista.radio !== 'wifi' ? 'Procurando sinais…' : vista.radio === 'ble' ? 'Bluetooth desligado.' : 'Radar pausado.';
  for (const e of lista) {
    let l = linhas.get(e.mac);
    if (!l) {
      const n = el('button', { class: 'lin', onclick: () => e.ble ? fichaBle(e.mac) : ficha(e.mac) });
      n.innerHTML = '<span><span class="nome"></span> <em class="novo" hidden>novo</em><span class="sub"></span><span class="chips"></span></span><span class="rd"></span><span class="num"><span class="tx"></span><span class="mini"></span></span><span class="num"><span class="sg"></span><div class="barra"><i></i></div></span><span class="av"></span>';
      linhas.set(e.mac, l = { n, q: s => n.querySelector(s) });
      $('#lista').append(n);
    }
    const a = av.get(e.mac);
    l.n.classList.toggle('sumiu', Date.now() - e.visto > 40000 && !salvo.eventos[e.mac]);
    l.q('.nome').textContent = nomeDe(e.mac);
    l.q('.novo').hidden = !novato(e);
    l.q('.sub').textContent = detalheDe(e.mac) + ', ' + haQuanto(e.visto);
    const hs = a.nivel === 'meu' || e.ble ? '' : historico(e.mac);
    l.q('.chips').replaceChildren(...(hs ? [el('span', {}, hs[0].toUpperCase() + hs.slice(1))] : []), ...(['forte', 'suspeito', 'repetir'].includes(a.nivel) ? [el('b', {}, 'Sugestão: ' + (e.ble ? 'localize e veja o que é' : proximo(e.mac)))] : []));
    l.q('.rd').textContent = e.ble ? 'Bluetooth' : nomeRede(e.bss);
    l.q('.tx').textContent = e.ble ? 'só anuncia' : taxaTxt(taxaDe(e), malLido(e));
    l.q('.mini').innerHTML = e.ble ? '' : linhaSvg(fatias(e.serie, 30), 100, 22);
    l.q('.sg').textContent = e.rssi ? Math.round(e.rssi) + ' dBm' : 'só recebe';
    l.q('.barra i').style.width = (e.rssi ? barraSinal(e.rssi) : 0) + '%';
    l.q('.av').replaceChildren(selo(a.nivel, rotuloDe(e.mac, a.nivel)));
  }
  // Reordena só de vez em quando, para a lista não pular debaixo do dedo.
  if (Date.now() - ordemEm > 5000 || linhas.size !== telaEscutar.n) {
    ordemEm = Date.now(); telaEscutar.n = linhas.size;
    lista.sort((a, b) => comparar(a, b, av)).forEach((e, i) => { const n = linhas.get(e.mac).n; if ($('#lista').children[i] !== n) $('#lista').insertBefore(n, $('#lista').children[i]); });
  }
}

// Radar: a distância do centro é a força do sinal. O ângulo é fixo por aparelho e não indica direção.
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (t, a = {}) => { const n = document.createElementNS(NS, t); for (const k in a) n.setAttribute(k, a[k]); return n; };
const raioDe = r => 34 + Math.max(0, Math.min(1, (-30 - r) / 62)) * 134;
// Deixa livre a faixa de cima, onde ficam os nomes dos anéis.
function angulo(mac) { let h = 7; for (const c of mac) h = (h * 31 + c.charCodeAt(0)) >>> 0; return -Math.PI / 2 + .5 + (h % 3600) / 3600 * (2 * Math.PI - 1); }
function radar(lista, av) {
  const g = $('#alvos'), perto = lista.filter(e => e.rssi).sort((a, b) => av.get(b.mac).pontos - av.get(a.mac).pontos || b.rssi - a.rssi).slice(0, 40), tem = new Set(perto.map(e => e.mac));
  for (const [mac, p] of pontos) if (!tem.has(mac)) { p.remove(); pontos.delete(mac); }
  for (const e of perto) {
    let p = pontos.get(e.mac);
    if (!p) {
      p = svgEl('g', { class: 'alvo', tabindex: '0', role: 'button' });
      p.append(svgEl('circle', { r: 15, fill: 'transparent' }), svgEl('path', { class: 'marca' }), svgEl('title'));
      const abre = () => e.ble ? fichaBle(e.mac) : ficha(e.mac);
      p.onclick = abre;
      p.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abre(); } };
      pontos.set(e.mac, p); g.append(p);
    }
    const n = av.get(e.mac).nivel, a = angulo(e.mac), r = raioDe(e.rssi);
    p.style.transform = `translate(${(180 + r * Math.cos(a)).toFixed(1)}px,${(180 + r * Math.sin(a)).toFixed(1)}px)`;
    p.setAttribute('data-n', n);
    p.classList.toggle('sumiu', Date.now() - e.visto > 40000 && !salvo.eventos[e.mac]);
    // Forma e cor juntas: círculo grande é forte, losango é suspeito, ponto é comum.
    p.children[1].setAttribute('d', n === 'forte' ? 'M-8 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0' : n === 'suspeito' ? 'M0-8 8 0 0 8-8 0Z' : e.ble ? 'M0-7 7 5-7 5Z' : 'M-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0');
    const txt = `${nomeDe(e.mac)}, ${Math.round(e.rssi)} dBm, ${ROTULO[n].toLowerCase()}`;
    p.children[2].textContent = txt; p.setAttribute('aria-label', txt);
  }
}

// ------------------------------------------------------------ detalhes do aparelho
let fichaMac = null, checando = false;
// Antes de gastar 16 minutos: a placa percebe o vídeo deste aparelho, que está transmitindo agora?
function checarEscuta(mac) {
  const e = ests.get(mac), S = 10;
  if (!e || teste || checando || medindo) return;
  if (lanOcupada) return alertar('Espere a busca na rede terminar.');
  if (!mandar('LOCK\t' + e.ch + '\t' + ladoDoCanal(e.ch))) return;
  checando = true;
  const foto = () => ({ sub: e.totSub, lidos: e.lidos || 0, conf: e.confirmados || 0, il: ilegiveisTotal }), a = foto(), diz = t => { if (fichaMac === mac) $('#gCheca')?.replaceChildren(el('p', { role: 'status' }, t)); };
  let n = S;
  diz(`Ouvindo por ${n} s…`);
  const passo = setInterval(() => {
    if (--n > 0 && modo === 'lock') return diz(`Ouvindo por ${n} s…`);
    clearInterval(passo); checando = false;
    if (n > 0) return diz('A escuta foi interrompida. Tente de novo.');
    const ap = aps.get(e.bss), b = foto(), v = (b.sub - a.sub) / S, conf = b.conf - a.conf, lidos = b.lidos - a.lidos, il = b.il - a.il;
    diz(v >= 8000 ? `Ouço os dados dele: cerca de ${taxaTxt(v, conf > 20 && lidos < conf * .5)}. ` + (conf > 20 && lidos < conf * .5 ? 'Conto pelas confirmações do roteador. ' : '') + 'Pode testar.'
      : (v >= 1000 ? `Ouço pouco: ${taxa(v)}. ` : 'Não ouço os dados dele. ') + 'Se ele está transmitindo agora, os testes não funcionam com ele. ' + (fwVelho ? 'Grave o firmware 1.4 e tente de novo.' : il > 50 ? 'Há dados no canal que a placa não consegue ler.' : 'Confira se ele está no Wi-Fi de 2,4 GHz. O modo dele também pode ser ilegível para a placa.')
      + (v < 8000 && !fwVelho && !(ap?.rssi > -70) ? ' O roteador chega fraco aqui. Aproxime a placa dele.' : '')
      + (ap ? ` (Roteador: ${ap.rssi} dBm)` : ''));
    if (telaAtual === 'escutar') retomar();
  }, 1000);
}
function ficha(mac) {
  const d = $('#gaveta'), host = hostDe(mac);
  if (!ests.has(mac) && !host) return;
  fichaMac = mac;
  const vai = t => () => { d.close(); t(); };
  const e = ests.get(mac);
  const nome = el('input', { type: 'text', maxlength: 40, value: salvo.nomes[mac] || '', placeholder: 'Ex.: lâmpada da sala', oninput: ev => { const v = ev.target.value.trim(); if (v) salvo.nomes[mac] = v; else delete salvo.nomes[mac]; $('#gTitulo').textContent = nomeDe(mac); salvar(); } });
  const linhasTeste = [];
  for (const [n, c] of Object.entries(salvo.comodos)) for (const t of c.testes) { const a = t.aparelhos.find(x => x.mac === mac); if (a) linhasTeste.push([t.quando, el('div', { class: 'fato' }, el('span', {}, `${NOME_TESTE[t.tipo]}, ${n}, ${new Date(t.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`), selo(...RESP[a.v]))]); }
  linhasTeste.sort((a, b) => b[0] - a[0]);
  d.replaceChildren(...[
    el('div', { class: 'gtopo' }, el('div', {}, el('h2', { id: 'gTitulo' }, nomeDe(mac)), el('p', { class: 'mono sec' }, doisPontos(mac))), el('button', { class: 'bt', onclick: () => d.close(), 'aria-label': 'Fechar detalhes' }, 'Fechar')),
    el('div', { id: 'gAval' }),
    e ? el('div', { class: 'acoes' }, el('button', { class: 'bt p', onclick: vai(() => { abrir('localizar'); $('#alvo').value = mac; seguir(); }) }, 'Localizar'), el('button', { class: 'bt', onclick: vai(() => testarEste(mac)) }, 'Testar este')) : null,
    e ? el('div', { style: 'margin-top:8px' }, el('button', { class: 'bt', onclick: () => checarEscuta(mac) }, 'A placa ouve ele? (10 s)'), el('div', { id: 'gCheca', class: 'sec', style: 'margin-top:8px' })) : null,
    e ? el('div', { id: 'gVivo' }) : el('p', { class: 'sec' }, 'A placa não o ouviu em 2,4 GHz. Ele pode estar em 5 GHz ou no cabo, onde os testes não alcançam. Para descobrir o que é, desligue um objeto do cômodo e busque de novo: o que sumir da lista é ele.'),
    el('div', { id: 'gEnvios' }),
    el('h3', {}, 'Sobre o aparelho'), el('div', { id: 'gFatos' }),
    host && (host.portas.length || host.svc.length) ? el('div', {}, el('h3', {}, 'O que ele oferece na rede'), ...nivelHost(host).porques.map(t => el('p', { class: 'sec' }, t))) : null,
    linhasTeste.length ? el('div', {}, el('h3', {}, 'Testes'), ...linhasTeste.map(l => l[1])) : null,
    el('h3', {}, 'Identificação'),
    el('label', { class: 'campo' }, 'Nome para você reconhecer', nome),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !!salvo.meus[mac], onchange: ev => { if (ev.target.checked) salvo.meus[mac] = 'Meu aparelho'; else delete salvo.meus[mac]; salvar(); fichaViva(); atualizar(); } }), el('span', {}, 'Conheço e confio neste aparelho', el('span', { class: 'sec', style: 'display:block;font-size:14px' }, 'Ele sai das suspeitas e dos testes. Marque só o que você sabe o que é.'))),
    el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: (salvo.alvo || []).includes(mac), onchange: ev => { salvo.alvo = (salvo.alvo || []).filter(m => m !== mac); if (ev.target.checked) salvo.alvo.push(mac); salvar(); } }), el('span', {}, 'É a minha câmera de teste', el('span', { class: 'sec', style: 'display:block;font-size:14px' }, 'Aparece sempre nos resultados e vai marcada em Dados brutos.')))].filter(Boolean));
  d.showModal(); d.scrollTop = 0; fichaViva();
}
function fichaViva() {
  if (!$('#gaveta').open || !fichaMac) return;
  const mac = fichaMac, e = ests.get(mac), fab = fabricante(mac), host = hostDe(mac);
  const a = e ? avaliar(e) : nivelHost(host);
  $('#gAval').replaceChildren(selo(a.nivel, e ? rotuloDe(mac, a.nivel) : a.rotulo), a.porques.length ? el('p', { class: 'sec' }, a.porques.join('; ') + '.') : el('p', { class: 'sec' }, testado(mac) ? 'Não reagiu nos testes feitos.' : 'Nada chamou atenção até agora. Isso não quer dizer que está limpo: localize e veja o que é.'), ['forte', 'suspeito', 'repetir'].includes(a.nivel) ? el('p', {}, 'Sugestão: ' + proximo(mac) + '.') : '');
  if (e) {
    let v = $('#gVivo');
    if (!v.children.length) v.append(el('h3', {}, 'Dados enviados, último minuto'), el('div', { id: 'gTx' }), el('h3', {}, 'Força do sinal, último minuto'), el('div', { id: 'gSg' }));
    if (!v.matches(':hover')) {   // não redesenha enquanto a pessoa lê um ponto do gráfico
      const tx = fatias(e.serie, 12), sg = fatias(e.sinais, 12, true), base = { alt: 74, rx: i => `há ${55 - i * 5} s`, x0: 'há 1 min' };
      grafico($('#gTx'), tx, { ...base, min: 0, max: Math.max(4000, ...tx), rot: v => taxaTxt(v, malLido(e)), x1: 'agora ' + taxaTxt(taxaDe(e), malLido(e)) });
      grafico($('#gSg'), sg, { ...base, min: -95, max: -25, rot: r => r + ' dBm', x1: e.rssi ? 'agora ' + Math.round(e.rssi) + ' dBm' : 'só recebe' });
    }
  }
  const env = (salvo.eventos[mac]?.l || []).slice(-6).reverse();
  $('#gEnvios').replaceChildren(...(env.length ? [el('h3', {}, 'Transmissões registradas'), ...env.map(r => el('div', { class: 'fato' }, el('span', { class: 'num' }, new Date(r.ini).toLocaleTimeString('pt-BR') + (r.comodo ? ', ' + r.comodo : '')), el('span', { class: 'num sec' }, duracao(r))))] : []));
  const mb = b => b > 1e6 ? (b / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.round(b / 1000) + ' kB';
  const sinais = Object.entries(salvo.comodos).filter(([, c]) => c.sinal[mac]).map(([n, c]) => [n, c.sinal[mac][0] / c.sinal[mac][1]]).sort((x, y) => y[1] - x[1]);
  const fatos = [['Fabricante do chip', fab.nome], host ? ['Endereço na rede', host.ip] : null,
    e ? ['Rede', nomeRede(e.bss)] : null, e ? ['Canal', String(e.ch)] : null,
    e ? ['Ouvido enviando', emParte(e) ? e.confirmados + ' pacotes' : mb(e.totSub)] : null, e ? ['Ouvido recebendo', mb(e.totDes)] : null,
    e ? ['Primeira vez', new Date(e.desde).toLocaleTimeString('pt-BR')] : null, e ? ['Última vez', haQuanto(e.visto)] : null].filter(Boolean);
  $('#gFatos').replaceChildren(...fatos.map(([k, v]) => el('div', { class: 'fato' }, el('span', { class: 'sec' }, k), el('span', { class: 'num' }, v))),
    emParte(e) ? el('p', { class: 'sec', style: 'margin-top:8px' }, `A placa lê só ${Math.round(100 * e.lidos / e.confirmados)}% dos pacotes dele. O resto ela conta pelas confirmações do roteador, sem saber o tamanho. Se só o tamanho mudar com a luz, o teste não vê.`) : '',
    fab.tipo === 'modulo' ? el('p', { class: 'sec', style: 'margin-top:8px' }, 'Este chip é comum em lâmpadas, tomadas e também em câmeras baratas. Só os testes separam um do outro.') : '',
    ...(sinais.length ? [el('h3', {}, 'Sinal médio por cômodo'), ...sinais.map(([n, v]) => el('div', { class: 'fato' }, el('span', { class: 'sec' }, n), el('span', { class: 'num medida' }, Math.round(v) + ' dBm', el('div', { class: 'barra' }, el('i', { style: `width:${barraSinal(v)}%` })))))] : []));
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
  for (const e of ests.values()) if (!conhecido(e.mac)) (n[e.ch] ||= { q: 0, p: 0 }).q++, n[e.ch].p = Math.max(n[e.ch].p, avaliar(e).pontos);
  const ord = Object.entries(n).sort((a, b) => b[1].p - a[1].p || b[1].q - a[1].q);
  const lista = ord.length ? ord : [1, 6, 11].map(c => [String(c), null]);
  if (!lista.some(([c]) => c === canalTeste)) canalTeste = lista[0][0];
  $('#canal').replaceChildren(...lista.map(([c, v]) => el('button', { type: 'button', class: 'canal', role: 'radio', 'aria-checked': String(c === canalTeste), onclick: () => { ondeEscolhido = true; $('#presOnde').value = 'canal'; escolherCanal(c); } },
    el('b', {}, 'Canal ' + c), el('span', {}, v ? `${v.q} ${v.q === 1 ? 'aparelho' : 'aparelhos'}` : ''), v && v.p >= 30 ? selo('suspeito', 'Tem suspeito') : null)));
  // Presença em um canal só é a que perde menos. Sem candidato, reveza entre os canais ativos, se a placa souber fazer isso.
  const cs = canaisAtivos(), sel = $('#presOnde');
  sel.options[0].textContent = 'Só o canal ' + canalTeste;
  sel.options[1].textContent = cs.length > 1 ? 'Revezar ' + cs.slice(0, -1).join(', ') + ' e ' + cs.at(-1) : 'Revezar canais';
  sel.options[1].disabled = cs.length < 2;
  if (!ondeEscolhido || cs.length < 2) sel.value = cs.length > 1 && !fwVelho && !(lista[0][1]?.p >= 15) ? 'varios' : 'canal';
}
let canalTeste = null, ondeEscolhido = false;
// Aparelho escolhido para testar sozinho. Vazio é o teste geral, com todos do canal.
let alvoTeste = '';
const emissor = mac => ests.get(mac) || bles.get(mac);
function testarEste(mac) { alvoTeste = mac; abrir('provocar'); }
function escolhaAlvo() {
  const s = $('#alvoTeste');
  if (alvoTeste && !emissor(alvoTeste)) alvoTeste = '';
  const l = [...ests.values()].filter(e => e.mac !== placaMac && (e.mac === alvoTeste || !conhecido(e.mac))).sort((a, b) => avaliar(b).pontos - avaliar(a).pontos || (b.rssi || -99) - (a.rssi || -99)).slice(0, 30);
  if (document.activeElement !== s) s.replaceChildren(el('option', { value: '' }, 'Todos os aparelhos do canal'), ...l.map(e => el('option', { value: e.mac }, `Só ${nomeDe(e.mac)}, final ${doisPontos(e.mac).slice(-8)}${e.rssi ? ', ' + Math.round(e.rssi) + ' dBm' : ''}`)),
    ...(ehBle(alvoTeste) ? [el('option', { value: alvoTeste }, `Só ${nomeDe(alvoTeste)}, Bluetooth`)] : []));
  s.value = alvoTeste;
  const ble = ehBle(alvoTeste), e = emissor(alvoTeste);
  if (e && !ble) canalTeste = String(e.ch);
  $('#alvoDica').textContent = !alvoTeste ? 'Escolha um aparelho para o teste ficar mais sensível e o resultado falar só dele.'
    : ble ? 'Este só foi ouvido por Bluetooth, e os testes de luz, presença, movimento e som medem Wi-Fi. Para ele, use Tirar da tomada ou Localizar.'
    : `A placa fica o tempo todo no canal ${e.ch}. ` + (malLido(e) ? 'Ela conta os pacotes dele pelas confirmações do roteador.' : 'Os outros aparelhos servem só de comparação.');
  document.querySelectorAll('.soGeral').forEach(x => x.hidden = !!alvoTeste);
  document.querySelectorAll('[data-tela=provocar] .provas, #cobertoCaixa').forEach(x => x.hidden = ble);
}
// O que o escolhido está enviando agora, para ver a reação na hora.
const agoraEle = () => { const e = ests.get(teste?.alvo); if (!e) return ''; const l = e.serie.filter(x => Date.now() - x[0] < 2500); return ' Ele envia agora: ' + taxaTxt(l.reduce((s, x) => s + x[1], 0) / Math.max(1, l.length), malLido(e)) + '.'; };
// Para revezar: canais com aparelhos ou com redes por perto. Uma câmera quieta ainda está no canal da rede dela. No máximo 4, para ouvir cada um várias vezes por segundo.
function canaisAtivos() {
  const n = {}, poe = (c, v) => n[c] = Math.max(n[c] ?? -999, v);
  for (const e of ests.values()) if (!conhecido(e.mac) && Date.now() - e.visto < 180000) poe(e.ch, (e.rssi || -90) + avaliar(e).pontos);
  for (const a of aps.values()) if (a.rssi > -75) poe(a.ch, a.rssi);
  return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c]) => +c).sort((a, b) => a - b);
}
function escolherCanal(c) { canalTeste = String(c); telaProvocar(); }
const ladoDoCanal = ch => [...aps.values()].filter(a => a.ch == ch).sort((a, b) => b.rssi - a.rssi)[0]?.lado || 0;

// No teste todo, a maior parte veio das confirmações: a tela mostra pacotes, não kb/s.
const soContado = c => !!c && c.lidos < c.confirmados * .7;
function rodarTeste(tipo, canal, soMac) {
  if (teste) return;
  const alvo = soMac ? undefined : alvoTeste || undefined;
  if (lanOcupada) { alertar('Espere a busca na rede terminar.'); return; }
  luzPlaca();
  if (!mandar('LOCK\t' + canal + '\t' + ladoDoCanal(canal))) return;
  seguindo = null; cuidarPing();
  const mov = tipo === 'movimento', sim = escala.sim * (mov ? 1.5 : 1);   // corpo é mais lento que tela
  const seq = Analise.sortear(), bin = sim / Analise.POR_SIMBOLO;
  const nBins = Analise.PONTOS + Analise.ATRASO_MAX, dados = new Map(), ouvido = Array(nBins).fill(0);
  const antena = new Map(), medidos = new Map();
  let cheias = 0, total = 0;
  const t0 = performance.now() + (mov ? Math.max(2000, bin * 7) : Math.max(1500, bin * 2.5)), local = salvo.comodo, comeco = Date.now() + Math.round(t0 - performance.now());
  const cv = $('#estimulo canvas'), cx = cv.getContext('2d');
  cv.width = 640; cv.height = 400;
  $('#estimulo').hidden = false;
  window.Android?.brilho(!mov);
  if (mov) { audio ||= new AudioContext(); audio.resume(); }
  let quadro = '', vivo = true;
  const fim = () => { vivo = false; teste = null; $('#estimulo').hidden = true; window.Android?.brilho(false); };
  teste = {
    contas: new Map(), ilegiveis: 0, aceso: false, alvo,
    // Tempo que cada um pediu ao roteador para enviar: acompanha o tamanho dos pacotes, que a contagem não vê.
    reservou(mac, us, t) { const b = Math.floor((t - t0) / bin); if (b < 0 || b >= nBins) return; if (!antena.has(mac)) antena.set(mac, Array(nBins).fill(0)); antena.get(mac)[b] += us; },
    janela(m, t) {
      if (m.ch !== +canal) return;
      // Uma janela pode cair em dois segundos: reparte o tempo e os bytes entre eles.
      const ini = (t - m.dt / 2 - t0) / bin, fim = (t + m.dt / 2 - t0) / bin;
      if (fim <= 0 || ini >= nBins) return;
      total++; if (m.p) cheias++;
      for (let b = Math.max(0, Math.floor(ini)); b < Math.min(nBins, fim); b++) {
        const k = (Math.min(fim, b + 1) - Math.max(ini, b)) / (fim - ini);
        ouvido[b] += m.dt * k;
        for (const d of m.d) { const mac = d[0]; if (!dados.has(mac)) { dados.set(mac, Array(nBins).fill(0)); medidos.set(mac, [0, 1].map(() => Array(nBins).fill(0))); } dados.get(mac)[b] += d[2] * k; d.medido.forEach((v, i) => medidos.get(mac)[i][b] += v * k); }
      }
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
    $('#estInfo').textContent = t < 0 ? (mov ? 'Afaste-se da placa e siga os comandos.' : 'Preparando. Não se mexa.') : `Faltam ${Math.max(0, falta)} s.` + (mov ? '' : ' Não se mexa.') + agoraEle();
    if (t > nBins * bin + 700) return concluir();
    requestAnimationFrame(pintar);
  })();
  function concluir() {
    const { contas, ilegiveis, quadros } = teste;
    fim();
    const obj = tipo === 'coberto' ? $('#objeto').value.trim() : undefined;
    const g = guardarBruto({ tipo, alvo, comodo: local, canal: +canal, inicio: comeco, sequencia: seq, passo: bin / 1000, objeto: obj, janelas: total, janelasCheias: cheias, quadrosIlegiveis: quadros, contas, ouvido: [[+canal, ouvido.map(v => v / bin)]],
      alvos: [...dados].filter(([m]) => m === alvo || !conhecido(m) && (!soMac || m === soMac)).map(([mac, b]) => ({ mac, ch: +canal, sub: b, medidos: medidos.get(mac), antena: antena.get(mac) })) });
    if (!g.valido) { alertar('Faltaram medições durante o teste, então ele não vale. Confira o cabo e repita.'); return; }
    const r = g.aparelhos.map(a => ({ ...a, nome: fabricante(a.mac).nome, contado: soContado(contas.get(a.mac)) }));
    // No teste coberto, tráfego insuficiente não prova nada: exige que o aparelho continue transmitindo.
    if (soMac && !r.length) { alertar('O aparelho quase não transmitiu durante o teste, então não dá para concluir. Repita.'); return; }
    // O gráfico fica só dos primeiros, mas o valor p é guardado de todos: a soma das rodadas precisa das que não reagiram.
    r.forEach((a, i) => { if (i >= 5) delete a.serie; });
    comodo(local).testes.push({ id: comeco, tipo, alvo, comparados: g.comparados, obj, canal: +canal, quando: Date.now(), seq, seg: mov ? 1.5 : 1, aparelhos: r, total: g.total, medidos: g.medidos, fw: fwPlaca, ilegiveis });
    if (comodo(local).testes.length > 60) comodo(local).testes.shift();
    salvar(); abrir('provocar');
  }
}
// Sons feitos na hora, sem internet: batida, choro, latido, vidro e voz imitados, um depois do outro.
let sons = null;
function tocarSons() {
  const R = audio.sampleRate, dura = 11;
  if (!sons) {
    sons = audio.createBuffer(1, R * dura, R);
    const s = sons.getChannelData(0), ruido = () => Math.random() * 2 - 1;
    const poe = (ini, seg, f) => { let fase = 0; for (let i = 0, a = Math.floor(ini * R), n = Math.floor(seg * R); i < n && a + i < s.length; i++) { const t = i / R; s[a + i] += f(t, hz => (fase += 2 * Math.PI * hz / R)); } };
    const rico = (f, n, queda) => { let v = 0; for (let k = 1; k <= n; k++) v += Math.sin(f * k) / k ** queda; return v; };
    for (let k = 0; k < 3; k++) poe(k * .35, .25, t => ruido() * Math.exp(-t * 28) + Math.sin(2 * Math.PI * 110 * t) * Math.exp(-t * 18));
    for (let k = 0; k < 3; k++) poe(1.4 + k * 1.1, .9, (t, w) => rico(w(430 + 130 * Math.sin(Math.PI * t / .9) + 14 * Math.sin(40 * t)), 7, .7) * .4 * Math.sin(Math.PI * t / .9));
    for (let k = 0; k < 4; k++) poe(5 + k * .45, .2, (t, w) => (rico(w(620 - 1500 * t), 6, .6) * .4 + ruido() * .35) * Math.sin(Math.PI * t / .2));
    poe(7, 1.2, t => (ruido() * Math.exp(-t * 14) + [2300, 3170, 4210, 5480].reduce((v, f, i) => v + Math.sin(2 * Math.PI * f * t) * Math.exp(-t * (4 + i)), 0) * .3));
    for (let k = 0; k < 9; k++) poe(8.4 + k * .27, .22, (t, w) => { const f = w(135 + 18 * Math.sin(k)); return (Math.sin(f) + .8 * Math.sin(f * (4 + k % 3)) + .6 * Math.sin(f * (8 + k % 4))) * .4 * Math.sin(Math.PI * t / .22); });
    let pico = 0; for (const v of s) pico = Math.max(pico, Math.abs(v));
    for (let i = 0; i < s.length; i++) s[i] = .95 * Math.tanh(3 * s[i] / pico);   // mais alto, sem estourar
  }
  const f = audio.createBufferSource(); f.buffer = sons; f.connect(audio.destination); f.start();
  return f;
}
// canal 0 reveza entre os canais ativos. O controle é tudo igual, mas ninguém entra. Som toca no lugar da entrada,
// com a tela parada e sem vibrar, para nada além do som mudar no cômodo.
// Presença: a pessoa sai, espera em silêncio um tempo sorteado e entra. Serve para câmera que só transmite por evento.
function rodarPresenca(canal, espera, tipo = 'presenca') {
  const soBipes = tipo === 'presControle', soSom = tipo === 'som', alvo = alvoTeste || undefined;
  if (teste) return;
  if (alvo) canal = canalTeste;
  if (lanOcupada) { alertar('Espere a busca na rede terminar.'); return; }
  luzPlaca();
  const revezar = canaisAtivos();
  if (!mandar(canal ? 'LOCK\t' + canal + '\t' + ladoDoCanal(canal) : 'SCAN\t' + revezar.map(c => c + ':' + ladoDoCanal(c)).join(',') + '\t120')) return;
  seguindo = null; cuidarPing(); audio ||= new AudioContext(); audio.resume();
  const u = escala.sim / 4000 * 1000, plano = Analise.planoPresenca(espera), { fases, fim: fimS } = plano, SAIR = Analise.SAIR;   // u: 1 segundo do teste, em ms
  const t0 = performance.now(), comeco = Date.now(), local = salvo.comodo, ouvido = new Map(), dados = new Map(), cv = $('#estimulo canvas'), cx = cv.getContext('2d');
  cv.width = 640; cv.height = 400;
  $('#estimulo').hidden = false; window.Android?.brilho(false);
  let quadro = '', faseAntes = null, vivo = true, tocando = null;
  const fim = () => { vivo = false; teste = null; try { tocando?.stop(); } catch (e) {} $('#estimulo').hidden = true; if (canal === 0) retomar(); };
  let cheias = 0, janelas = 0;
  // Maior pausa na escuta depois de cada entrada, por canal.
  const pausas = new Map(), zonas = plano.entradas.map(e => [e, e + Analise.ATRASO_ENTRADA]);
  const pausa = (ch, ini, fim) => { let p = pausas.get(ch); if (!p) pausas.set(ch, p = { fim: 0, l: zonas.map(() => 0) }); zonas.forEach(([a, b], i) => p.l[i] = Math.max(p.l[i], Math.min(b, ini) - Math.max(a, p.fim))); p.fim = Math.max(p.fim, fim); };
  const soma = (mp, k, b, v) => { let a = mp.get(k); if (!a) mp.set(k, a = Array(fimS).fill(0)); a[b] += v; };
  teste = {
    contas: new Map(), ilegiveis: 0, aceso: false, dentro: false, alvo,
    janela(m, t) {
      if (canal && m.ch !== +canal) return;
      const b = Math.floor((t - t0) / u);
      if (b < 0 || b >= fimS) return;
      janelas++;
      // Tabela da placa cheia: ela perdeu aparelhos nesta janela, então conta como tempo sem escuta.
      if (m.p) { cheias++; return; }
      soma(ouvido, m.ch, b, m.dt / u);
      pausa(m.ch, (t - m.dt / 2 - t0) / u, (t + m.dt / 2 - t0) / u);
      for (const x of m.d) {
        const [mac, , sub, , des] = x;
        if (!sub) continue;
        const k = mac + m.ch;
        let d = dados.get(k); if (!d) dados.set(k, d = { mac, ch: m.ch, env: Array(fimS).fill(0), sub: Array(fimS).fill(0), medidos: [0, 1].map(() => Array(fimS).fill(0)) });
        d.sub[b] += sub; x.medido.forEach((v, i) => d.medidos[i][b] += v);
        if (sub > des) d.env[b] += sub;
      }
    },
    cancelar(msg) { fim(); if (msg) alertar(msg); }
  };
  // O tráfego do escolhido nos últimos 2 minutos, com as entradas marcadas.
  const desenharVivo = s => {
    const b = dados.get(alvo + canal)?.sub || [], n = 120, ini = Math.max(0, Math.floor(s) - n), l = b.slice(ini, ini + n), mx = Math.max(4000, ...l), X = i => 20 + i * 600 / n;
    cx.fillStyle = 'rgba(255,170,60,.3)'; for (const e of plano.entradas) if (e < s && e + 25 > ini) { const a = Math.max(0, e - ini), z = Math.min(n, Math.min(s, e + 25) - ini); if (z > a) cx.fillRect(X(a), 280, X(z) - X(a), 70); }
    cx.fillStyle = '#5fd4f4'; l.forEach((v, i) => { if (v) { const h = Math.max(2, v / mx * 66); cx.fillRect(X(i), 350 - h, 4, h); } });
    cx.fillStyle = '#2f3d57'; cx.fillRect(20, 350, 600, 2);
  };
  const passo = setInterval(() => {
    if (!vivo) return clearInterval(passo);
    const s = (performance.now() - t0) / u, f = fases.find(f => s < f.fim);
    if (!f) { if (s > fimS + 1) { clearInterval(passo); concluir(); } return; }
    teste.dentro = !!f.dentro && tipo === 'presenca'; teste.tocando = !!f.dentro && soSom;
    if (soSom && s > 2 && audio.state !== 'running') return teste.cancelar('O som parou, então o teste não vale. Deixe o app aberto e repita.');
    if (f !== faseAntes) {
      faseAntes = f;
      if (soSom) { if (f.dentro) tocando = tocarSons(); }
      else {
      // Três bipes agudos: entre. Um grave e longo: saia.
      if (f.dentro) for (let i = 0; i < 3; i++) setTimeout(() => tom(1200, .5, .2), i * 280); else tom(330, .5, 1.1);
      navigator.vibrate?.(f.dentro ? [150, 100, 150, 100, 150] : 700);
      }
    }
    if (soSom) {
      if (quadro) return;
      quadro = 'som'; cx.fillStyle = '#05080f'; cx.fillRect(0, 0, 640, 400); cx.fillStyle = '#7d8cab'; cx.textAlign = 'center';
      cx.font = '600 72px sans-serif'; cx.fillText('FIQUE FORA', 320, 205);
      $('#estInfo').textContent = 'Volte às ' + new Date(comeco + fimS * u + 60000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return;
    }
    const saindo = !f.dentro && s - f.ini < SAIR, txt = f.dentro ? (soBipes ? 'NÃO ENTRE' : 'ENTRE E ANDE') : saindo && !soBipes ? 'SAIA' : 'ESPERE FORA', q = txt + (f.final || f.n) + (alvo ? Math.floor(s) : '');
    if (q !== quadro) {
      quadro = q; cx.fillStyle = '#101a2c'; cx.fillRect(0, 0, 640, 400); cx.fillStyle = '#e8eefb'; cx.textAlign = 'center';
      cx.font = '600 72px sans-serif'; cx.fillText(txt, 320, 205);
      cx.font = '26px sans-serif'; cx.fillStyle = '#a3b3d0'; cx.fillText(soBipes ? 'Controle. Ignore os bipes.' : f.dentro ? `Entrada ${f.n} de ${ENTRADAS}` : f.final ? 'Último minuto. Não entre.' : 'Entre quando ouvir três bipes', 320, 260);
      if (alvo) desenharVivo(s);
    }
    const falta = Math.max(0, Math.ceil(fimS - s));
    $('#estInfo').textContent = `Faltam ${Math.floor(falta / 60)}:${String(falta % 60).padStart(2, '0')}.` + agoraEle();
  }, 100);
  function concluir() {
    const { contas, ilegiveis, quadros } = teste;
    fim();
    for (const c of pausas.keys()) pausa(c, fimS, fimS);
    const passoG = Math.max(1, Math.ceil(fimS / 150));
    const j = guardarBruto({ tipo, alvo, comodo: local, canal: +canal, revezou: canal ? undefined : revezar, inicio: comeco, espera, entradas: plano.entradas, horaEntradas: plano.entradas.map(e => new Date(comeco + e * u).toLocaleTimeString('pt-BR')), segundos: fimS, passo: 1, janelas, janelasCheias: cheias, quadrosIlegiveis: quadros, contas,
      ouvido: [...ouvido], lacunas: pausas, alvos: [...dados.values()].filter(d => d.mac === alvo || !conhecido(d.mac)) });
    if (!j.valido) { alertar('Faltaram medições durante o teste, então ele não vale. Confira o cabo e repita.'); abrir('provocar'); return; }
    let r = j.aparelhos.map(a => ({ ...a, nome: fabricante(a.mac).nome, contado: soContado(contas.get(a.mac)) }));
    r = r.slice(0, 40).map(({ tx, disp, ...a }, i) => i < 5 ? { ...a, serie: Array.from({ length: Math.ceil(fimS / passoG) }, (_, j) => { const c = tx.slice(j * passoG, (j + 1) * passoG).filter(v => v != null); return c.length ? Math.round(Math.max(...c)) : 0; }) } : a);
    comodo(local).testes.push({ id: comeco, tipo, alvo, comparados: j.comparados, canal: +canal, quando: Date.now(), seg: passoG, espera, faixas: fases.filter(f => f.dentro).map(f => [f.ini / passoG, f.fim / passoG]), fw: fwPlaca, ilegiveis, canais: j.canais, completos: j.completos, lacuna: j.lacuna, semEscuta: j.semEscuta, aparelhos: r, ouvidos: j.ouvidos, total: j.total });
    if (comodo(local).testes.length > 60) comodo(local).testes.shift();
    salvar(); abrir('provocar');
  }
}
const NOME_TESTE = { luz: 'Teste de luz', controle: 'Controle, sem luz', coberto: 'Objeto coberto', movimento: 'Teste de movimento', presenca: 'Teste de presença', presControle: 'Controle de presença', som: 'Teste de som' };
const RESP = { reagiu: ['forte', 'Reagiu'], talvez: ['suspeito', 'Talvez, repita'], nao: ['nada', 'Não reagiu'], pouco: ['nada', 'Não deu para medir'] };
// Só o firmware 1.4 mede o que a placa não consegue ler. Antes dele, silêncio pode ser surdez.
const medeTudo = t => t.fw === 'demo' || parseFloat(t.fw) >= 1.4;
const surdez = t => !medeTudo(t) ? 'A placa pode não ter conseguido ler o vídeo. O firmware 1.4 mede também o que ela não lê.'
  : t.ilegiveis > 200 && !t.aparelhos.some(a => emParte(ests.get(a.mac))) ? 'Passaram dados que a placa não conseguiu ler, e ela não sabe de quem são.' : 'Ou não há câmera ativa neste canal, ou a placa não consegue ler o Wi-Fi dela.';
function telaProvocar() {
  provasFeitas();
  if (!alvoTeste) canais();
  escolhaAlvo();
  const ts = comodo().testes, doModo = t => alvoTeste ? t.alvo === alvoTeste : !t.alvo, cx = $('#resultados');
  const luz = ts.filter(t => t.tipo === 'luz' && doModo(t) && (t.medidos ?? t.total) && String(t.canal) === canalTeste).length;
  $('#pipsLuz').replaceChildren(...Array.from({ length: Math.max(RODADAS, luz) }, (_, i) => el('i', { class: i < luz ? 'ok' : '' })));
  $('#txtLuz').textContent = luz < RODADAS ? `${luz} de ${RODADAS} rodadas` : `${luz} rodadas`;
  for (const [id, tp] of [['#txtMov', 'movimento'], ['#txtPres', 'presenca'], ['#txtCtl', 'controle'], ['#txtCtlP', 'presControle'], ['#txtSom', 'som']]) { const q = ts.filter(t => t.tipo === tp && doModo(t) && (t.canais ? t.ouvidos : t.medidos ?? t.total) && (t.canais ? t.canais.includes(+canalTeste) : String(t.canal) === canalTeste)).length; $(id).textContent = q ? (/Ctl/.test(id) ? (tp === 'controle' ? 'Luz: ' : 'Presença: ') : '') + `${/Ctl/.test(id) ? 'feito' : 'Feito'} ${q === 1 ? '1 vez' : q + ' vezes'}` : ''; }
  // Câmera de consumidor costuma esperar um evento, então presença é o padrão. Luz ganha destaque se alguém transmite sem parar.
  const sempre = [...ests.values()].some(e => String(e.ch) === canalTeste && !conhecido(e.mac) && continuo(e.mac));
  $('#btPres').classList.toggle('p', !sempre); $('#btTeste').classList.toggle('p', sempre);
  if (!ts.length) { cx.replaceChildren(el('p', { class: 'sec' }, 'Os resultados aparecem aqui.')); return; }
  const t = ts[ts.length - 1];
  const reag = t.aparelhos.filter(a => a.v === 'reagiu').length;
  const hora = new Date(t.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  let frase;
  if (t.alvo) frase = fraseAlvo(t, ts);
  else if (t.tipo === 'coberto') {
    const r = Analise.decidir(ts, t.aparelhos[0].mac, t.canal);
    frase = r.queda === 'caiu' ? `A reação foi menor nas ${r.cobertas} vezes com o objeto coberto. Descubra, veja se ela volta e olhe o objeto de perto.`
      : r.queda === 'pouco' ? `A reação foi menor, mas ainda não dá para concluir. Precisa de ${RODADAS} rodadas descobertas e ${RODADAS} cobertas (${r.luz} e ${r.cobertas} até agora).`
      : r.queda === 'fraca' ? 'A diferença ainda é pequena para concluir. Repita as rodadas descobertas e cobertas.'
      : r.queda === 'controle' ? (r.controle === 'duvida' ? 'O Controle deu dúvida. Repita o Controle antes de comparar.' : r.controle === 'reagiu' ? 'Este aparelho também reagiu sem luz, então a comparação não vale.' : 'Falta o Controle neste canal. Sem ele, a comparação não vale.')
      : r.queda === 'nao' ? 'Não houve queda clara na reação. Pode ser outro objeto, ou o pano deixou passar luz.' : 'Falta o teste de luz neste cômodo e canal, para comparar.';
  }
  else if (t.tipo === 'controle') frase = reag ? 'Algum aparelho combinou mesmo sem luz. Desconfie do resultado dele no teste de luz.' : t.aparelhos.some(a => a.v === 'talvez') ? 'Ficou em dúvida para algum aparelho. Repita o controle.' : 'Ninguém combinou sem luz, como esperado.';
  else if (t.canais && !t.ouvidos) frase = 'Nenhum aparelho pôde ser avaliado, então este teste não diz nada. ' + (t.canal ? 'Tente outro canal.' : 'Tente em um canal só.');
  else if (t.tipo === 'presControle') frase = t.aparelhos.some(a => a.p < .01) ? 'Alguém reage ao som, mesmo sem ninguém entrar. Pode ser caixa de som, ou câmera que grava ao ouvir barulho. Localize e veja o que é.'
    : t.aparelhos.some(a => a.p <= .08) ? 'Ficou em dúvida para algum aparelho. Repita o controle.' : 'Ninguém reagiu aos bipes sozinhos, como esperado.';
  else if (t.tipo === 'som') frase = reag ? 'Alguém transmite depois dos sons. Pode ser caixa de som com assistente, ou câmera que grava ao ouvir barulho. Localize e veja o que é.'
    : t.aparelhos.some(a => a.v === 'talvez') ? 'Alguém pode ter reagido aos sons. Repita para conferir.' : 'Ninguém reagiu aos sons. Isso não descarta nada: muita câmera não tem esse alerta, ou ele vem desligado.';
  else if (t.tipo === 'presenca') frase = t.aparelhos.some(a => !conhecido(a.mac) && Analise.decidir(ts, a.mac, a.ch).presForte) ? 'Somando os testes, o indício é forte. Você pode localizar o aparelho.'
    : reag ? 'Alguém começou a transmitir quando você entrou. Seu celular e sensores de presença também fazem isso. Repita para confirmar.'
    : t.aparelhos.some(a => a.aviso) ? 'Alguém mandou um pouco mais de dados quando você entrou. Pode ser um aviso de câmera. Repita para conferir.'
    : t.aparelhos.some(a => a.v === 'talvez') ? 'Alguém pode ter reagido às suas entradas. Repita: as rodadas se somam.'
    : !t.aparelhos.some(a => a.n) ? 'Ninguém transmitiu forte em nenhum momento do teste. ' + surdez(t)
    : t.lacuna > Analise.LACUNA_MAX ? `Ninguém reagiu, mas isso diz pouco: envios de menos de ${t.lacuna.toFixed(1).replace('.', ',')} s podem ter escapado. ` + (t.canal ? 'Confira o cabo e repita.' : 'Repita em um canal só.')
    : `Ninguém começou a transmitir nas entradas, com espera de ${t.espera / 60} min. ` + (t.espera < 300 ? 'Repita com uma espera maior: algumas câmeras levam minutos para disparar de novo.' : 'Isso não descarta câmera que só grava no cartão.');
  else if (t.tipo === 'movimento' && !(t.medidos ?? t.total)) frase = 'Ninguém transmitiu com volume de vídeo, então este teste não diz nada. ' + surdez(t);
  else if (t.tipo === 'movimento') frase = reag ? 'Alguém transmite mais quando você se mexe. Seu corpo também altera o sinal, então confirme com o teste de luz e com o objeto coberto.' : 'Ninguém acompanhou seus movimentos. Câmera que só dispara ao ver alguém não segue este ritmo: use o teste de presença.';
  else {
    const n = ts.filter(x => x.tipo === 'luz' && (x.medidos ?? x.total) && x.canal === t.canal).length;
    const f = t.aparelhos.some(a => !conhecido(a.mac) && Analise.decidir(ts, a.mac, t.canal).luzForte);
    frase = !(t.medidos ?? t.total) ? 'Ninguém transmitiu com volume de vídeo neste canal, então a rodada não conta. ' + surdez(t)
      : f ? 'Somando as rodadas, o indício é forte. Você pode localizar o aparelho.'
      : t.aparelhos.some(a => !conhecido(a.mac) && Analise.decidir(ts, a.mac, t.canal).pendente) ? 'Alguém acompanhou a luz nas rodadas somadas. Falta o Controle para concluir.'
      : n < RODADAS ? `Rodada ${n} de ${RODADAS}. ` + (reag ? 'Alguém reagiu. Repita para confirmar.' : 'Uma rodada sem reação não descarta câmera. Repita.')
      : reag ? `${n} rodadas feitas. Houve reação, mas a soma ainda não é forte. Repita ou tente o teste de presença.`
      : `${n} rodadas sem indício forte neste canal. Tente o teste de presença. Câmeras que só gravam no cartão não aparecem aqui.`;
  }
  const meu = a => (salvo.alvo || []).includes(a.mac);
  if (!t.alvo && ['luz', 'movimento'].includes(t.tipo) && t.aparelhos.some(a => a.v === 'nao' && !conhecido(a.mac) && fluxoDe(a.mac))) frase += ' Há um aparelho transmitindo sem parar em ritmo quase constante. Para ele, não reagir diz pouco: localize e olhe.';
  const nos = [...t.aparelhos.filter((a, i) => i >= 5 && meu(a)), ...t.aparelhos.slice(0, 5)].filter(a => t.alvo || meu(a) || !t.canais || a.v !== 'nao' || a.n).map(a => {
    const g = el('div'), fx = [];
    if (t.canais) fx.push(...(t.tipo !== 'presControle' ? t.faixas : [])); else t.seq.forEach((s, i) => { if (a.serie && s && t.tipo !== 'controle') fx.push([i * 4, (i + 1) * 4]); });
    if (a.serie) grafico(g, a.serie, { faixas: fx, min: 0, max: Math.max(...a.serie) || 1, alt: 72, rot: v => taxaTxt(v, a.contado), rx: i => Math.round(i * (t.seg || 1)) + ' s', x0: '0 s', x1: Math.round(a.serie.length * (t.seg || 1)) + ' s' });
    const [n, txt] = RESP[a.v];
    return el('div', { class: 'res' }, el('header', {}, el('b', {}, nomeDe(a.mac) + ' ', el('span', { class: 'mono sec' }, doisPontos(a.mac))),
      el('span', { class: 'sec num' }, a.v === 'pouco' && t.alvo ? '' : a.aviso ? 'aviso pequeno' : a.volume && a.v !== 'nao' && a.k < 3 ? 'mais dados depois de cada vez' : t.canais ? `${a.k} de ${a.K} ${{ presenca: 'entradas', som: 'sons' }[t.tipo] || 'bipes'}` + (a.k && a.atraso > 10 ? `, ${a.atraso} a ${a.atraso + (a.largura || 5) - 1} s depois` : '') + ` (${a.n} ${a.n === 1 ? 'envio' : 'envios'} no total)` : a.v === 'nao' ? '' : `${a.razao.toFixed(1).replace('.', ',')} vezes mais tráfego ${t.tipo === 'movimento' ? 'com movimento' : 'com luz'}`), selo(n, txt)), g);
  });
  cx.replaceChildren(...[el('div', { style: 'margin-bottom:14px' }, el('h2', {}, `${NOME_TESTE[t.tipo]}${t.alvo ? ', só ' + nomeDe(t.alvo) + ',' : ''} ${t.canal ? 'no canal ' + t.canal : 'nos canais ' + t.canais.join(', ')}, ${hora}`), el('p', { class: 'sec' }, frase)),
    nos.length ? el('div', { class: 'leg', style: 'margin-bottom:10px' }, el('span', {}, el('i', { style: 'background:var(--azul);height:3px;vertical-align:3px' }), 'dados enviados'), /controle/i.test(t.tipo) ? null : el('span', {}, el('i', { style: 'background:var(--laranja);opacity:.4' }), t.tipo === 'movimento' ? 'você se mexendo' : t.tipo === 'som' ? 'depois do som' : t.tipo === 'presenca' ? 'você no cômodo' : 'tela piscando')) : null, ...nos].filter(Boolean));
}

// Resposta sobre um aparelho só. "Não reagiu" nunca vira "não é câmera".
function fraseAlvo(t, ts) {
  const a = t.aparelhos[0], d = Analise.decidir(ts, t.alvo, t.canal), n = ts.filter(x => x.alvo === t.alvo && x.tipo === t.tipo && x.aparelhos[0]?.v !== 'pouco').length, ctl = /controle/i.test(t.tipo);
  const oque = { presenca: 'quando você entrou', presControle: 'com os bipes, sem ninguém entrar', som: 'depois dos sons', luz: 'com a luz', controle: 'mesmo sem luz', movimento: 'quando você se mexeu' }[t.tipo];
  if (a.v === 'pouco') return `Não deu para ouvir este aparelho o bastante, então o teste não diz nada sobre ele. Aproxime a placa e repita` + (t.canais ? '.' : ', ou use Presença, que serve para quem fica calado.');
  if (a.juntos) return `Ele mudou ${oque}, mas outros ${a.juntos} aparelhos do canal também. Pode ter sido a rede. Repita.`;
  if (ctl) return a.v === 'nao' ? 'Ele não reagiu ao controle, como esperado.' : `Ele mandou mais dados ${oque}. Então a reação dele no teste pode não ter a ver com câmera.`;
  if (t.tipo === 'presenca' && d.presForte) return `Ele reagiu às suas entradas em testes repetidos. O indício é forte. ${d.bipes === 'limpo' ? 'Localize e procure a lente.' : 'Faça o Controle e localize.'}`;
  if (t.tipo === 'luz' && (d.luzForte || d.pendente)) return `Ele acompanhou a luz em ${d.luz} rodadas somadas. ` + (d.pendente ? 'Falta o Controle para concluir.' : 'O indício é forte. Localize e procure a lente.');
  if (a.v === 'reagiu') return `Ele mandou mais dados ${oque}. ` + (t.tipo === 'som' ? 'Pode ser caixa de som com assistente, ou câmera que grava ao ouvir barulho. Localize e veja o que é.' : t.tipo === 'movimento' ? 'Seu corpo também altera o sinal, então confirme com Presença.' : t.tipo === 'luz' && n < RODADAS ? `Rodada ${n} de ${RODADAS}. Repita para confirmar.` : 'Repita para confirmar.');
  if (a.v === 'talvez') return `Ele pode ter reagido ${oque}. Repita: as rodadas se somam.`;
  return `Ele não reagiu ${oque}. Isso não quer dizer que não é câmera: ` + ({ presenca: t.espera < 300 ? 'algumas levam minutos para disparar de novo, e outras só gravam no cartão.' : 'ela pode só gravar no cartão.', som: 'muita câmera não tem alerta de som, ou ele vem desligado.', movimento: 'quem transmite em ritmo constante, ou só ao ver alguém chegar, não segue este teste.' }[t.tipo] || 'quem transmite em ritmo constante quase não muda com a luz.');
}

// ------------------------------------------------------------ tela Localizar
// Luz colorida da placa: do azul (longe) ao vermelho (perto), piscando mais rápido. Só acende aqui.
let luzLigada = true, luzAcesa = false;
function luzPlaca(rssi) {
  if (!porta || fwAntigo || (rssi == null && !luzAcesa)) return;
  if (rssi == null) { luzAcesa = false; porta.enviar('LED\t000000\n'); return; }
  const f = Math.max(0, Math.min(1, (rssi + 90) / 55)), h = v => Math.round(v).toString(16).padStart(2, '0');
  luzAcesa = true;
  porta.enviar(`LED\t${h(45 * Math.min(1, f * 1.6))}${h(14 * (1 - Math.abs(f - .5) * 2))}${h(45 * Math.max(0, 1 - f * 1.6))}\t${f > .92 ? 0 : Math.round(1100 - 950 * f)}\n`);
}
let hist = [], som = false, audio = null, bipeEm = 0;
function alvos() {
  const s = $('#alvo'), antes = s.value;
  const l = [...ests.values()].filter(e => !conhecido(e.mac) && e.rssi).map(e => [e, avaliar(e)]).sort((a, b) => b[1].pontos - a[1].pontos || b[0].rssi - a[0].rssi).slice(0, 25);
  s.replaceChildren(...(l.length ? l.map(([e, a]) => el('option', { value: e.mac }, `${nomeDe(e.mac)}, ${detalheDe(e.mac)}${a.nivel === 'nada' ? '' : ', ' + rotuloDe(e.mac, a.nivel).toLowerCase()}`)) : [el('option', { value: '' }, 'Nenhum aparelho ouvido ainda')]));
  const bs = [...bles.values()].filter(b => !conhecido(b.mac)).map(b => [b, avaliar(b)]).sort((a, b) => b[1].pontos - a[1].pontos || b[0].rssi - a[0].rssi).slice(0, 25);
  if (bs.length) {
    if (!l.length) s.replaceChildren(); else s.replaceChildren(el('optgroup', { label: 'Wi-Fi' }, ...s.children));
    s.append(el('optgroup', { label: 'Bluetooth' }, ...bs.map(([b]) => el('option', { value: b.mac }, `${nomeDe(b.mac)}, final ${doisPontos(b.mac).slice(-8)}, ${Math.round(b.rssi)} dBm`))));
  }
  if ([...l, ...bs].some(([e]) => e.mac === antes)) s.value = antes;
}
function seguirRede(bss) {
  const a = aps.get(bss);
  if (!a) return alertar('A placa não ouve mais essa rede.');
  abrir('localizar');
  const s = $('#alvo');
  if (![...s.options].some(o => o.value === bss)) s.append(el('option', { value: bss }, 'Rede ' + (a.ssid || 'oculta')));
  s.value = bss; seguir();
}
function seguir() {
  medLonge = null; $('#encostou').textContent = '';
  // Bluetooth é ouvido pelo tablet, então a placa segue livre no radar.
  if (bles.has($('#alvo').value)) { const ia = seguindo; seguindo = $('#alvo').value; hist = []; if (ia && !ehBle(ia) && porta) mandar('SCAN'); return telaLocalizar(); }
  const e = ests.get($('#alvo').value) || (r => r && { mac: r.bss, ch: r.ch })(aps.get($('#alvo').value));
  if (!e) { alertar('Escolha um aparelho que o radar já tenha ouvido.'); return; }
  if (lanOcupada) { alertar('Espere a busca na rede terminar.'); return; }
  if (!mandar('LOCK\t' + e.ch + '\t' + ladoDoCanal(e.ch))) return;
  seguindo = e.mac; hist = []; telaLocalizar();
}
// Ping: o tablet chama o aparelho e a placa mede o sinal das respostas. Serve só para localizar: nos testes e no radar
// ele fica desligado, e o tráfego que ele cria não entra em nenhuma conta.
let ping = null, pingQuer = true, pingou = 0;
const podePing = () => !!window.Android?.pingar || demo;
// Quem chamar. Sem saber qual endereço é o do aparelho, chama todos os que podem ser ele, e a placa só mede o escolhido.
function quemPingar(mac) {
  const l = salvo.lan;
  if (!l?.hosts.length || !l.completa || Date.now() - l.quando > 6 * 3600000) return null;
  const e = mac && l.hosts.filter(h => temMac(h) && h.mac === mac);
  return e?.length === 1 ? e : l.hosts.filter(h => h.ip !== l.gw && h.ip !== l.ip && !(mac && temMac(h))).slice(0, 64);
}
const devePing = () => !!porta && !document.hidden && !teste && !lanOcupada && !tabletBusca && !medindo && podePing()
  && (prova ? prova.modo === 'encostar' && !!prova.escuta : pingQuer && telaAtual === 'localizar' && ests.has(seguindo));
function cuidarPing() {
  const deve = devePing(), mac = prova ? '' : seguindo;
  if (ping) pingou = performance.now();
  // O Android para o ping quando o app sai da frente. Sem notícia dele, começa de novo.
  if (ping && !demo && pingou - ping.visto > 6000) { ping = null; Android.pingar(''); }
  if (ping && (!deve || ping.mac !== mac)) { ping = null; if (!demo) Android.pingar(''); }
  if (deve && !ping) {
    const l = quemPingar(mac);
    if (l?.length) { ping = { mac, n: l.length, sabe: l.length === 1 && temMac(l[0]), desde: performance.now(), visto: performance.now(), vivos: null }; pingou = ping.desde; if (!demo) Android.pingar(l.map(h => h.ip + (h.portas.find(o => o.ok) ? ':' + h.portas.find(o => o.ok).p : '')).join()); }
  }
  desenharPing();
}
window.pingDados = (r, q, vivos) => { if (!ping) return; ping.visto = performance.now(); if (r < 0) { ping.fora = true; } else ping.vivos = vivos; };
function desenharPing() {
  const b = $('#btPing'), d = $('#pingDiz'), serve = podePing() && ests.has(seguindo);
  b.hidden = d.hidden = !serve;
  if (!serve) return;
  b.textContent = ping ? 'Ping ligado' : 'Usar ping'; b.setAttribute('aria-pressed', !!ping); b.disabled = tabletBusca;
  const t = performance.now(), s = Math.min(5, (t - (hist[0]?.[0] ?? t)) / 1000), ritmo = hist.filter(h => t - h[0] < 5000).length / Math.max(1, s), l = quemPingar(seguindo);
  d.textContent = `${ritmo.toFixed(1).replace('.', ',')} leituras por segundo. ` + (tabletBusca ? 'Procurando os aparelhos da rede…'
    : !ping ? pingQuer ? l ? 'Ele não está na rede do tablet, então o ping não o alcança.' : 'Com o tablet no Wi-Fi do lugar, use o ping para ele responder mais vezes.' : ''
    : ping.fora ? 'O tablet saiu da rede em que a busca foi feita. Procure de novo em Rede.'
    : t - ping.desde < 8000 ? 'Chamando…'
    : ping.vivos === 0 ? 'Ninguém respondeu ao ping. O roteador pode isolar os aparelhos.'
    : ritmo < .5 ? 'Ele não respondeu ao ping. Pode ser de outra rede, ou estar dormindo.'
    : ping.sabe ? 'Chamando só ele.' : `Chamando os ${ping.n} da rede, porque não sei qual endereço é o dele.`);
}
// Direção: a pessoa gira com o tablet no peito, e cada leitura de sinal ganha o ângulo daquele instante.
let giro = null, lado = null, rumo = null;   // giro: volta em andamento. lado: última resposta. rumo: para onde está virado agora
const GIRO_MAX = 90, LADO_VALE = 180000, podeGirar = () => !!window.Android?.girar || demo;
function girar() {
  if (giro) return pararGiro('Volta cancelada.');
  const alvo = $('#alvo').value;
  if (seguindo !== alvo || !seguindo) seguir();
  if (!seguindo) return;
  const antes = lado?.alvo === seguindo && performance.now() - lado.quando < LADO_VALE && lado.d.db > 0 ? lado : null;
  giro = { alvo: seguindo, antes, ini: performance.now(), l: [], total: 0, ult: null, vel: 0, visto: performance.now() }; lado = null; rumo = null;
  if (!demo) Android.girar(true);
  dizerGiro('Comece a girar, bem devagar.'); desenharRosa();
}
const dizerGiro = t => { $('#giroDiz').textContent = t; };
function pararGiro(msg) {
  giro = null; lado = null; rumo = null; if (!demo) window.Android?.girar?.(false);
  if (msg) dizerGiro(msg); desenharRosa();
}
window.giroDados = g => {
  if (!giro && !lado) return;
  if (g == null) return pararGiro('Este tablet não informa o giro.');
  const t = performance.now();
  rumo = g;
  if (giro) {
    if (giro.ult != null) { const d = ((g - giro.ult + 540) % 360 + 360) % 360 - 180; giro.total += d; giro.vel = giro.vel * .9 + Math.abs(d) / Math.max(.02, (t - giro.visto) / 1000) * .1; }
    giro.ult = g; giro.visto = t;
    const falta = 24 - new Set(giro.l.map(x => Analise.fatiaDe(x[0]))).size, deu = Math.abs(giro.total) >= 350;
    if (deu && falta <= 2 || (t - giro.ini) / 1000 > GIRO_MAX) return fimGiro();
    dizerGiro(giro.vel > 22 ? 'Mais devagar.' : deu ? 'Continue girando. Faltam pedaços em que ele ficou calado.' : `Continue girando. ${Math.min(99, Math.round(Math.abs(giro.total) / 3.6))}%`);
  }
  desenharRosa();
};
function fimGiro() {
  const { antes, alvo, l } = giro, d = Analise.direcao(l), j = antes && Analise.juntarDirecao(antes.d, d);
  giro = null; navigator.vibrate?.(200);
  lado = { alvo, d, quando: performance.now(), graus: j ? j.v === 'sim' ? j.graus : null : d.v === 'sim' ? d.graus : null, dois: j?.v === 'sim' };
  if (d.v === 'falta') return pararGiro('Ele falou pouco durante a volta. ' + (ehBle(alvo) ? 'Gire mais devagar e repita.' : 'Ligue o ping, se der, e repita.'));
  dizerGiro(j?.v === 'discorda' ? 'As duas voltas não concordam. Ande até outro ponto e gire de novo.'
    : lado.graus == null ? 'Sem direção clara. Ande uns passos e gire de novo.'
    : lado.dois ? 'As duas voltas apontam para este lado. Vire até a faixa ficar no alto e vá por ali.'
    : 'O lado provável é este. Vire até a faixa ficar no alto. Para confirmar, ande uns passos e gire de novo.');
  desenharRosa();
  cuidarGiro();
}
function cuidarGiro() {
  $('#caixaGiro').hidden = !podeGirar();
  const t = performance.now();
  if (giro && (telaAtual !== 'localizar' || seguindo !== giro.alvo || prova || teste)) pararGiro('Volta interrompida.');
  else if (giro && t - giro.visto > 4000) pararGiro('O tablet parou de informar o giro. Tente de novo.');
  // Depois de alguns minutos, o giroscópio já se perdeu um pouco.
  else if (lado && (telaAtual !== 'localizar' || seguindo !== lado.alvo || t - lado.quando > LADO_VALE)) pararGiro('Dê uma volta lenta para achar o lado.');
  $('#btGirar').textContent = giro ? 'Cancelar' : lado ? 'Girar de novo' : 'Girar para achar o lado';
}
// O alto do desenho é para onde a pessoa está virada. As fatias já ouvidas acendem conforme o sinal.
function desenharRosa() {
  const p = (g, r) => [(r * Math.sin(g * Math.PI / 180)).toFixed(1), (-r * Math.cos(g * Math.PI / 180)).toFixed(1)].join(' ');
  const setor = (a, b, r1, r2) => `M${p(a, r1)}L${p(a, r2)}A${r2} ${r2} 0 ${b - a > 180 ? 1 : 0} 1 ${p(b, r2)}L${p(b, r1)}A${r1} ${r1} 0 ${b - a > 180 ? 1 : 0} 0 ${p(a, r1)}Z`;
  const m = giro ? Analise.direcao(giro.l).fatias : lado?.d.fatias || [], v = m.filter(x => x != null), mn = Math.min(...v), mx = Math.max(...v), n = Analise.FATIAS, eu = rumo ?? 0;
  let s = '';
  for (let i = 0; i < n; i++) { const a = i * 360 / n - eu; s += `<path d="${setor(a + 1, a + 360 / n - 1, 84, 100)}" fill="${m[i] == null ? 'var(--linha)' : 'var(--azul)'}" opacity="${m[i] == null ? .6 : (.25 + .75 * (m[i] - mn) / Math.max(1, mx - mn)).toFixed(2)}"/>`; }
  if (lado?.graus != null) s += `<path d="${setor(lado.graus - eu - 60, lado.graus - eu + 60, 22, 78)}" fill="var(--ouro)" opacity="${lado.dois ? .9 : .6}"/>`;
  $('#rosa').innerHTML = s + '<path d="M0 -13 9 9 0 4 -9 9Z" fill="var(--tinta)"/>';
}
function sinalAlvo(r, t) {
  if (giro && rumo != null) giro.l.push([rumo, r]); hist.push([t, r]); while (hist.length && t - hist[0][0] > 40000) hist.shift(); }
const mediana = a => { a = [...a].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : null; };
function telaLocalizar() {
  if (!seguindo) return;
  const t = performance.now(), em = (a, b) => mediana(hist.filter(h => t - h[0] >= a && t - h[0] < b).map(h => h[1]));
  // Anúncio Bluetooth pode vir a cada poucos segundos.
  const ble = ehBle(seguindo), ja = em(0, ble ? 6000 : ping ? 1500 : 2500), antes = ble ? em(7000, 14000) : ping ? em(3000, 6000) : em(4000, 9000), eq = ja + (ble ? Analise.BLE : 0);
  $('#forca').textContent = ja == null ? '–' : ja + ' dBm';
  $('#agulha').style.left = (ja == null ? 0 : barraSinal(ja)) + '%'; $('#agulha').hidden = ja == null;
  luzPlaca(luzLigada && ja != null ? ja : null);
  let tx = salvo.eventos[seguindo] ? 'Em silêncio. Ande pelo cômodo para ele transmitir.' : 'Esperando ele transmitir…';
  if (ja != null) tx = antes == null ? 'Medindo…' : ja - antes >= 4 ? 'Esquentando' : ja - antes <= -4 ? 'Esfriando' : 'Estável';
  $('#tendencia').textContent = tx;
  $('#faixa').textContent = ja == null ? '' : eq > -45 ? 'Sinal muito forte. Procure por aqui.' : eq > -60 ? 'Sinal forte, talvez neste cômodo.' : eq > -72 ? 'Sinal médio, talvez no cômodo ao lado.' : 'Sinal fraco, talvez em outro apartamento.';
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

// "É este objeto?": o sinal do mesmo aparelho, no meio do cômodo e colado no objeto.
let medLonge = null, medindoPerto = false;
function medirAqui(perto) {
  const diz = t => $('#encostou').textContent = t, alvo = seguindo;
  if (medindoPerto) return;
  if (!alvo) return diz('Escolha um aparelho e toque em Seguir sinal primeiro.');
  if (perto && medLonge == null) return diz('Meça primeiro no meio do cômodo.');
  const seg = ehBle(alvo) ? 10 : 6, t0 = performance.now();
  let n = seg; medindoPerto = true; diz(`${perto ? 'Mantenha encostado' : 'Fique parado'}. ${n} s`);
  const passo = setInterval(() => {
    if (--n > 0 && seguindo === alvo) return diz(`${perto ? 'Mantenha encostado' : 'Fique parado'}. ${n} s`);
    clearInterval(passo); medindoPerto = false;
    if (seguindo !== alvo) return diz('');
    const r = mediana(hist.filter(h => h[0] >= t0).map(h => h[1]));
    if (r == null) return diz('Ele ficou calado. Repita, ou ande pelo cômodo para ele transmitir.');
    if (!perto) { medLonge = r; return diz(`No meio do cômodo: ${r} dBm. Agora encoste ${ehBle(alvo) ? 'o tablet' : 'a placa'} no objeto e toque em 2.`); }
    const v = Analise.juntoDe(r - medLonge, r, ehBle(alvo)), m = `De ${medLonge} para ${r} dBm. `;
    navigator.vibrate?.(200);
    diz(m + (v === 'sim' ? 'O aparelho está aqui, ou colado neste objeto. Procure a lente.' : v === 'talvez' ? 'Está perto. Encoste em outros pontos e compare.' : 'Não parece ser este objeto. Tente outro.'));
  }, 1000 * escala.sim / 4000);
}

// ------------------------------------------------------------ Bluetooth, ouvido pelo tablet
// O endereço Bluetooth de celular, fone e relógio muda sozinho. Por isso a lista vive só na memória e não entra no relatório.
const bles = new Map();
let bleLigado = '';
const podeBle = () => !!window.Android?.bluetooth || demo;
const EMPRESA = { '004c': 'Apple', '0006': 'Microsoft', '0075': 'Samsung', '00e0': 'Google', '07d0': 'Tuya', '0870': 'Wyze', '038f': 'Xiaomi', '0c19': 'Arlo', '0e25': 'Hikvision', '0171': 'Amazon', '02e5': 'Espressif', '012d': 'Sony', '009e': 'Bose', '00c4': 'LG', '0087': 'Garmin', '027d': 'Huawei' };
const SERVICO_BLE = { fd50: 'Tuya', fd7b: 'Wyze', fe95: 'Xiaomi', feaf: 'Nest', feb0: 'Nest', fe03: 'Amazon', fd5a: 'Samsung', fd69: 'Samsung', fe2c: 'Google', fef3: 'Google' };
const APARENCIA = { 1: 'Celular', 2: 'Computador', 3: 'Relógio', 5: 'Tela', 6: 'Controle remoto', 15: 'Teclado, mouse ou controle' };
// Blocos do anúncio: tamanho, tipo e conteúdo.
function lerAnuncio(b, hex) {
  const v = (hex.match(/../g) || []).map(h => parseInt(h, 16)), dois = (a, i) => (a[i] | a[i + 1] << 8).toString(16).padStart(4, '0');
  for (let i = 0; i < v.length && v[i]; i += v[i] + 1) {
    const t = v[i + 1], d = v.slice(i + 2, i + 1 + v[i]);
    if (t === 8 || t === 9) { const n = new TextDecoder().decode(new Uint8Array(d)).replace(/[\0-\x1f]/g, '').trim(); if (n && (t === 9 || !b.nome)) b.nome = n.slice(0, 40); }
    if (t === 0xff && d.length > 1) b.empresa ||= EMPRESA[dois(d, 0)];
    if (t === 2 || t === 3) for (let k = 0; k + 1 < d.length; k += 2) b.empresa ||= SERVICO_BLE[dois(d, k)];
    if (t === 0x16 && d.length > 1) b.empresa ||= SERVICO_BLE[dois(d, 0)];
    if (t === 0x19 && d.length > 1) b.tipo = APARENCIA[(d[0] | d[1] << 8) >> 6] || b.tipo;
  }
}
const nomeBle = b => b?.nome || (b?.tipo ? b.tipo + (b.empresa ? ' ' + b.empresa : '') : b?.empresa ? 'Aparelho ' + b.empresa : 'Bluetooth sem nome');
function avaliarBle(b) {
  if (salvo.meus[b.mac]) return { nivel: 'meu', pontos: -1, porques: ['marcado como conhecido'] };
  // O código da empresa não diz o produto. Só um nome que fala em câmera chama atenção, e nunca passa de suspeito.
  if (RX_CAM.test(b.nome || '')) return { nivel: 'suspeito', pontos: 30, porques: [`o nome dele, ${b.nome}, fala em câmera`] };
  return { nivel: 'nada', pontos: 0, porques: [] };
}
window.bleDados = l => {
  const agora = Date.now(), t = performance.now();
  for (const [m, hex, sinais] of l) {
    const mac = 'ble:' + m;
    let b = bles.get(mac);
    if (!b) bles.set(mac, b = { ble: true, mac, rssi: 0, visto: 0, desde: agora, sinais: [], corpo: '' });
    if (hex && hex !== b.corpo) { b.corpo = hex; lerAnuncio(b, hex); }
    for (const r of sinais) { b.rssi = b.rssi ? b.rssi * .7 + r * .3 : r; b.sinais.push([agora, r]); if (seguindo === mac) sinalAlvo(r, t); }
    b.visto = agora;
    while (agora - b.sinais[0][0] > 60000) b.sinais.shift();
    if (prova?.escuta && (prova.modo === 'encostar' || prova.alvo === mac)) ouvirProva(0, [{ mac, r: Math.max(...sinais), ble: 1 }]);
  }
  for (const [m, b] of bles) if (agora - b.visto > 60000 && seguindo !== m) bles.delete(m);
};
window.bleEstado = s => {
  bleLigado = s;
  if (s === 'on') { alertar(''); if (!demo) localStorage.setItem('detector-ble', '1'); }
  else {
    bles.clear();
    if (s === 'negado') localStorage.removeItem('detector-ble');
    alertar({ negado: 'Sem a permissão "Dispositivos próximos", não dá para ouvir Bluetooth. Libere nas configurações do aplicativo.', desligado: 'O Bluetooth do tablet está desligado. Ligue e volte ao Observer.', sem: 'Este aparelho não tem Bluetooth.' }[s] || 'A busca Bluetooth falhou. Desligue e ligue o Bluetooth do tablet.');
  }
  atualizar();
};
function ligarBle() { if (demo) return bleEstado('on'); window.Android?.bluetooth?.(); }
function fichaBle(mac) {
  const d = $('#gaveta'), b = bles.get(mac), sabe = !!salvo.meus[mac];
  if (!b) return;
  fichaMac = null;
  const a = avaliar(b), fato = (k, v) => el('div', { class: 'fato' }, el('span', { class: 'sec' }, k), el('span', { class: 'num' }, v));
  d.replaceChildren(...[
    el('div', { class: 'gtopo' }, el('div', {}, el('h2', { id: 'gTitulo' }, nomeDe(mac)), el('p', { class: 'mono sec' }, doisPontos(mac))), el('button', { class: 'bt', onclick: () => d.close(), 'aria-label': 'Fechar detalhes' }, 'Fechar')),
    selo(a.nivel, rotuloDe(mac, a.nivel)), el('p', { class: 'sec' }, a.porques.length ? a.porques.join('; ') + '.' : 'Bluetooth não diz se há câmera. Mas um carregador, um quadro ou um relógio de parede com Bluetooth merece ser olhado de perto.'),
    el('div', { class: 'acoes' }, el('button', { class: 'bt p', onclick: () => { d.close(); abrir('localizar'); $('#alvo').value = mac; seguir(); } }, 'Localizar'), el('button', { class: 'bt', onclick: () => { d.close(); testarEste(mac); } }, 'Testar este'), el('button', { class: 'bt', onclick: () => { if (sabe) delete salvo.meus[mac]; else salvo.meus[mac] = 'Explicado'; salvar(); atualizar(); fichaBle(mac); } }, sabe ? 'Desfazer' : 'Sei o que é')),
    el('h3', {}, 'Sobre o aparelho'), b.empresa ? fato('Empresa', b.empresa) : null, b.tipo ? fato('Diz que é', b.tipo) : null, fato('Sinal', Math.round(b.rssi) + ' dBm'), fato('Primeira vez', new Date(b.desde).toLocaleTimeString('pt-BR')), fato('Última vez', haQuanto(b.visto)),
    el('h3', {}, 'Identificação'), el('label', { class: 'campo' }, 'Nome para você reconhecer', el('input', { type: 'text', maxlength: 40, value: salvo.nomes[mac] || '', placeholder: 'Ex.: fone de ouvido', oninput: ev => { const v = ev.target.value.trim(); if (v) salvo.nomes[mac] = v; else delete salvo.nomes[mac]; $('#gTitulo').textContent = nomeDe(mac); salvar(); } }))].filter(Boolean));
  if (!d.open) d.showModal();
}

// ------------------------------------------------------------ tela Rede
let lanOcupada = false, lanMsg = '';
const PORTA_VIDEO = { 554: 'RTSP', 8554: 'RTSP', 10554: 'RTSP', 34567: 'XMEye', 37777: 'Dahua', 8899: 'ONVIF', 2020: 'ONVIF da Tapo', 8800: 'Tapo', 1935: 'RTMP', 9000: 'Reolink' };
const SEM_MAC = '000000000000';
// Repetidor de sinal empresta o próprio endereço a quem está atrás dele. Aí o endereço não identifica ninguém.
const repete = mac => (salvo.lan?.hosts || []).filter(h => h.mac === mac).length > 1;
const temMac = h => h.mac !== SEM_MAC && !repete(h.mac);
const hostDe = mac => repete(mac) ? undefined : salvo.lan?.hosts?.find(h => h.mac === mac);
const RX_CAM = /ip ?cam|net ?cam|web ?cam|\bcam(era)?\b|câmera|hikvision|dahua|\bnvr\b|\bdvr\b|mjpg|hipcam|doorbell|video ?server|\bmibo\b|ezviz|reolink|foscam/i;
// O que o aparelho parece ser, pelo que ele mesmo disse. Cada regra: tipo, peso, teste e o motivo mostrado.
const TIPOS_REDE = [
  ['TV', 80, /smart ?tv|\btv\b|bravia|\broku\b|webos|tizen|chromecast|fire ?tv/i, x => 'se identifica como ' + x],
  ['Impressora', 80, /print|deskjet|officejet|laserjet|epson|\bbrother\b/i, x => 'se identifica como ' + x],
  ['Caixa de som', 80, /sonos|\becho\b|alexa|google (home|nest)|nest (mini|audio)|homepod|soundbar/i, x => 'se identifica como ' + x + '. Tem microfone'],
  ['Videogame', 80, /playstation|xbox|nintendo/i, x => 'se identifica como ' + x],
  ['Celular ou tablet', 60, /galaxy|iphone|ipad|android|\bpixel\b|\bmoto\b|redmi|\bpoco\b/i, x => 'o nome dele é ' + x + '. Celular também pode servir de câmera'],
  ['Computador', 60, /desktop|laptop|notebook|macbook|\bimac\b|\bpc\b|windows/i, x => 'o nome dele é ' + x],
];
const SERVICO_TIPO = { _androidtvremote2: 'TV', '_amzn-wplay': 'TV', _sonos: 'Caixa de som', _ipp: 'Impressora', _printer: 'Impressora', '_pdl-datastream': 'Impressora', _workstation: 'Computador', _smb: 'Computador', '_companion-link': 'Aparelho da Apple', _airplay: 'TV ou caixa de som', _raop: 'TV ou caixa de som', '_spotify-connect': 'TV ou caixa de som', _googlecast: 'TV ou caixa de som', _hap: 'Casa inteligente', _matter: 'Casa inteligente', _esphomelib: 'Casa inteligente' };
function nivelHost(h) {
  const q = [], tipos = {};
  let p = 0, certo = 0;   // certo: indício que o próprio aparelho deu, e não só uma porta
  const cam = (n, t) => { p += n; if (n >= 80) certo += n; q.push(t); }, tipo = (t, n, por) => { if (!tipos[t] || n > tipos[t]) tipos[t] = n; if (por && !q.includes(por)) q.push(por); };
  const le = (x, n = 0) => { for (const [t, peso, rx, diz] of TIPOS_REDE) if (rx.test(x)) return tipo(t, peso + n, diz(x)); };
  for (const s of h.svc) {
    const x = decodificar((s.x || '').trim());
    if (s.p === 'onvif') cam(100, 'responde como câmera (ONVIF)' + (x ? ': ' + x : ''));
    if (s.p === 'p2p') cam(90, 'responde ao protocolo de minicâmeras P2P');
    if (s.p === 'tplink') { if (/camera|doorbell/i.test(x)) cam(100, 'diz que é câmera TP-Link: ' + x); else tipo('Casa inteligente', 80, 'diz que é ' + x); }
    if (s.p === 'dahua') cam(100, 'se anuncia como câmera da família Dahua, Imou ou Intelbras' + (x ? ': ' + x : ''));
    if (s.p === 'hikvision') cam(100, 'se anuncia como câmera ou gravador Hikvision' + (x ? ': ' + x : ''));
    if (s.p === 'xmeye') cam(90, 'responde ao protocolo de câmeras e gravadores XMEye');
    if (s.p === 'miio') tipo('Casa inteligente', 50, 'responde como aparelho Xiaomi. A marca também faz câmeras');
    if (s.p === 'tuya') tipo('Casa inteligente', 50, 'se anuncia como aparelho Tuya. A marca também faz câmeras');
    if (s.p === 'mdns') {
      const [v, ...r] = x.split(' '), n = r.join(' ');
      if (/^_(rtsp|onvif|axis-video)$/.test(v)) cam(80, 'anuncia serviço de vídeo');
      else if (!x) q.push('respondeu com um serviço desconhecido');
      else { if (SERVICO_TIPO[v]) tipo(SERVICO_TIPO[v], 60, n ? 'se anuncia como ' + n : v === '_hap' ? 'é um aparelho de casa inteligente (HomeKit)' : ''); if (n) { le(n); if (RX_CAM.test(n)) cam(80, 'o nome dele fala em câmera'); } }
    }
    if (['ssdp', 'upnp', 'modelo', 'wsd', 'nome', 'netbios'].includes(s.p) && x) {
      if (RX_CAM.test(x)) cam(80, 'se identifica como ' + x);
      else if (s.p === 'netbios') tipo('Computador', 60, 'o nome dele é ' + x);
      else if (s.p === 'wsd' && /computer/i.test(x)) tipo('Computador', 80);
      else if (s.p !== 'nome') { le(x, s.p === 'upnp' || s.p === 'modelo' ? 15 : 0); if (s.p !== 'wsd' && !q.some(t => t.includes(x))) q.push('se identifica como ' + x); }
    }
  }
  const nome = h.nome || h.svc.find(s => s.p === 'nome')?.x || '';
  if (nome) { le(nome); if (RX_CAM.test(nome)) cam(40, 'o nome dele na rede é ' + nome); else if (!q.some(t => t.includes(nome))) q.push('o nome dele na rede é ' + nome); }
  const mudas = [];
  for (const o of h.portas) {
    const x = o.x || '', n = +o.p;
    if (/ip webcam|droidcam/i.test(x)) cam(100, `é um celular servindo de câmera, na porta ${n}: ${x}`);
    else if ([554, 8554, 10554, 7070].includes(n) && o.ok && !/airtunes/i.test(x)) cam(90, `transmite vídeo na porta ${n}`);
    else if (n === 4747) cam(35, 'porta 4747 aberta (usada pelo DroidCam)');
    else if (PORTA_VIDEO[n]) cam(35, `porta ${n} aberta (usada por ${PORTA_VIDEO[n]})`);
    else if (x) { if (RX_CAM.test(x)) cam(40, `porta ${n}: ${x}`); else { le(x, n === 8001 ? 15 : 0); if (!q.some(t => t.includes(x))) q.push(`porta ${n}: ${x}`); if (/goahead/i.test(x)) p += 15; } if (/TPRI-DEVICE|tapo/i.test(x)) cam(30, 'usa certificado da TP-Link, comum nas câmeras Tapo'); }
    else mudas.push(n);
    if ([515, 631, 9100].includes(n)) tipo('Impressora', 50); if ([139, 445, 3389].includes(n)) tipo('Computador', 40); if (n === 62078) tipo('Aparelho da Apple', 80, 'tem a porta de sincronia do iPhone e do iPad'); if (n === 6668) tipo('Casa inteligente', 40, 'usa a porta dos aparelhos Tuya');
  }
  if (mudas.length) q.push(`${mudas.length === 1 ? 'porta aberta' : 'portas abertas'} sem resposta: ${mudas.sort((a, b) => a - b).join(', ')}`);
  if (h.ip === salvo.lan?.gw) tipo('Roteador', 200);
  if (temMac(h)) { const f = fabricante(h.mac); if (f.tipo === 'camera') { p += 40; q.unshift('fabricante de câmeras'); } }
  else if (h.mac !== SEM_MAC) q.push('está atrás de um repetidor, então o endereço mostrado não é o dele');
  let [qual, peso] = Object.entries(tipos).sort((a, b) => b[1] - a[1])[0] || ['', 0];
  // Porta de vídeo em quem já disse ser outra coisa pesa pouco. Quem se declara câmera continua câmera.
  if (peso >= 60 && !certo && p < 80) p = Math.min(p, 20);
  if (certo || p >= 60) qual = 'Câmera';
  if (qual === 'Câmera' && !certo) qual = 'Talvez câmera';
  const nivel = h.mac === placaMac ? 'placa' : h.sei || temMac(h) && salvo.meus[h.mac] ? 'meu' : p >= 30 ? 'suspeito' : 'nada', video = nivel === 'suspeito' && certo > 0;
  const semNome = nivel === 'nada' && !qual;
  return { tipo: qual, semNome, video, rotulo: semNome ? 'Não identificado' : video ? 'Serviço de vídeo' : nivel === 'nada' ? 'Diz o que é' : ROTULO[nivel], nivel, pontos: p + (semNome ? 20 : 0), porques: q.filter((t, i) => !q.some((o, k) => k !== i && (o === t ? k < i : o.startsWith(t + ':')))) };
}
const decodificar = t => { try { return decodeURIComponent(t); } catch (e) { return t; } };
const nomeHost = h => { const n = nivelHost(h), dito = h.nome || h.svc.find(s => s.p === 'nome' || s.p === 'netbios')?.x; return (temMac(h) && salvo.nomes[h.mac]) || (h.ip === salvo.lan?.gw ? 'Roteador' : [n.tipo, dito].filter(Boolean).join(', ')) || (temMac(h) ? nomeDe(h.mac) : 'Não identificado'); };
function host(ip) { let h = salvo.lan.hosts.find(h => h.ip === ip); if (!h) salvo.lan.hosts.push(h = { ip, mac: SEM_MAC, svc: [], portas: [] }); return h; }
// A busca do tablet e a da placa se completam: o tablet acha e identifica mais, e a placa lê o endereço de cada um.
let tabletBusca = false, tabletMsg = '';
const podeTablet = () => !!window.Android?.buscarRede || demo;
const redeIsola = l => !!l?.completa && l.hosts.filter(h => h.ip !== l.gw).length <= (l.fonte === 'tablet' ? 0 : 1);
function buscarTablet() {
  if (tabletBusca) return;
  tabletBusca = true; tabletMsg = 'Procurando aparelhos…'; desenharLan();
  clearTimeout(buscarTablet.t); buscarTablet.t = setTimeout(() => { if (tabletBusca) receberLan({ k: 'fail', c: 1, fonte: 'tablet' }); }, 90000);
  if (demo) porta.enviar('REDE'); else Android.buscarRede();
}
window.redeDados = b64 => receberLan({ ...JSON.parse(decodeURIComponent(escape(atob(b64)))), fonte: 'tablet' });
function receberLan(m) {
  const t = m.fonte === 'tablet', msg = x => { if (t) tabletMsg = x; else lanMsg = x; }, acabou = () => { if (t) tabletBusca = false; else lanOcupada = false; msg(''); };
  if (m.k === 'fail') { acabou(); if (!m.c) alertar(t ? 'O tablet não está em um Wi-Fi. Conecte-o à rede do lugar e tente de novo.' : 'A placa não conseguiu entrar no Wi-Fi. Confira nome e senha, e se a rede tem 2,4 GHz.'); }
  if (m.k === 'join') {
    const a = salvo.lan, mesma = a && a.gw === m.gw && Date.now() - a.quando < 3600000;
    // Mesma rede, outra fonte: completa a lista. Senão, começa outra e guarda só o que você já explicou.
    if (mesma && a.fonte !== (t ? 'tablet' : 'placa')) a.antes = a.completa;
    else salvo.lan = { ssid: t ? '' : $('#ssid').value, fonte: t ? 'tablet' : 'placa', quando: Date.now(), ip: m.ip, gw: m.gw, completa: false, calados: [], hosts: [], sei: a?.gw === m.gw ? Object.fromEntries((a.hosts || []).filter(h => h.sei || h.mac !== SEM_MAC && mesma).map(h => [h.ip, [h.sei, mesma ? h.mac : SEM_MAC]])) : {} };
    salvo.lan.parcial = !!m.parcial; msg(t ? 'Procurando aparelhos…' : 'Conectada. Procurando aparelhos…');
  }
  const l = salvo.lan;
  if (!l) return desenharLan();
  const novoHost = ip => { const tinha = l.hosts.some(h => h.ip === ip), h = host(ip); if (!tinha && l.sei?.[ip]) { h.sei = l.sei[ip][0] || undefined; h.mac = l.sei[ip][1] || SEM_MAC; } return h; };
  if (m.k === 'host') { const h = novoHost(m.ip); if (m.m) h.mac = m.m; }
  if (m.k === 'svc') { const h = novoHost(m.ip); if (!h.svc.some(s => s.p === m.p && s.x === m.x)) h.svc.push({ p: m.p, x: m.x }); }
  if (m.k === 'port') { const h = novoHost(m.ip), o = h.portas.find(o => o.p === m.p); if (!o) h.portas.push({ p: m.p, ok: m.ok, x: m.x }); else if (m.ok && !o.ok || m.x && !o.x) Object.assign(o, { ok: m.ok || o.ok, x: m.x || o.x }); }
  if (m.k === 'nome') novoHost(m.ip).nome = m.x;
  if (m.k === 'calado') (l.calados ||= []).push(m.x);
  if (m.k === 'prog') msg({ arp: t ? 'Procurando aparelhos…' : `Procurando aparelhos, ${Math.round(m.n / m.de * 100)}%`, serv: 'Perguntando quem é câmera…', portas: `Conferindo ${m.de} aparelhos…`, quem: 'Perguntando o que cada um é…' }[m.f] || `Conferindo aparelho ${m.n + 1} de ${m.de}`);
  if (m.k === 'done') { acabou(); l.completa = !m.c || !!l.antes; delete l.sei; }
  salvar(m.k === 'done' ? 300 : 2000); desenharLan();
  if (m.k === 'done' && naVistoria()) desenharVist();
}
function textoLan(l) {
  const outros = l.hosts.filter(h => h.ip !== l.gw).length, sem = l.hosts.filter(h => nivelHost(h).semNome).length, c = l.calados?.length ? ` O roteador ainda conhece ${l.calados.slice(0, 8).join(', ')}, sem resposta agora.` : '';
  return !l.completa ? 'A última busca foi interrompida. A lista está incompleta.'
    : redeIsola(l) ? 'Não dá para ver os outros aparelhos. O roteador deve isolar os hóspedes. Isso não quer dizer que está limpo.' + c
    : `${outros + (l.hosts.length > outros)} aparelhos responderam` + (sem ? `, ${sem} sem identificação. Confira esses um por um.` : '. Todos disseram o que são.') + (l.parcial ? ' A rede é grande, e só uma parte foi conferida.' : '') + c;
}
function desenharLan() {
  $('#btRede').disabled = lanOcupada;
  $('#redeTablet').hidden = !podeTablet(); $('#btTablet').disabled = tabletBusca;
  $('#redePlaca').open ||= !podeTablet(); $('#redePlaca>summary').hidden = !podeTablet();
  const l = salvo.lan, e = $('#lanEstado');
  if (lanOcupada || tabletBusca) e.replaceChildren(el('p', { role: 'status' }, tabletBusca ? tabletMsg : lanMsg));
  else if (!l) e.replaceChildren();
  else e.replaceChildren(el('p', { class: redeIsola(l) || !l.completa ? 'nota' : '' }, textoLan(l)));
  $('#lanLista').replaceChildren(...(l?.hosts || []).map(h => [h, nivelHost(h)]).sort((a, b) => b[1].pontos - a[1].pontos).map(([h, a]) =>
    el('button', { class: 'lin', onclick: () => temMac(h) && ests.has(h.mac) ? ficha(h.mac) : fichaHost(h), style: 'min-width:640px;grid-template-columns:minmax(220px,1.2fr) minmax(260px,2fr) 118px' },
      el('span', {}, el('span', { class: 'nome' }, nomeHost(h)), el('span', { class: 'sub num' }, h.ip + (h.mac === SEM_MAC ? '' : ', ' + doisPontos(h.mac)))),
      el('span', { class: 'sec', style: 'font-size:14px;overflow-wrap:anywhere' }, a.porques.join('; ') || 'está na rede, mas não disse nada de si'), selo(a.nivel, a.rotulo))));
}
// Quem só apareceu na rede: pode estar em 5 GHz ou no cabo, onde a placa não ouve.
function fichaHost(h) {
  const d = $('#gaveta'), a = nivelHost(h), sabe = a.nivel === 'meu';
  fichaMac = null;
  d.replaceChildren(...[
    el('div', { class: 'gtopo' }, el('div', {}, el('h2', { id: 'gTitulo' }, nomeHost(h)), el('p', { class: 'mono sec' }, h.ip + (h.mac === SEM_MAC ? '' : ', ' + doisPontos(h.mac)))), el('button', { class: 'bt', onclick: () => d.close(), 'aria-label': 'Fechar detalhes' }, 'Fechar')),
    selo(a.nivel, a.rotulo), ...a.porques.map(t => el('p', { class: 'sec' }, t[0].toUpperCase() + t.slice(1) + '.')),
    el('div', { class: 'acoes' }, el('button', { class: 'bt' + (sabe ? '' : ' p'), onclick: () => { if (sabe) { delete h.sei; if (temMac(h)) delete salvo.meus[h.mac]; } else if (temMac(h)) salvo.meus[h.mac] = 'Explicado'; else h.sei = true; salvar(); desenharLan(); fichaHost(h); } }, sabe ? 'Desfazer' : 'Sei o que é')),
    el('p', { class: 'sec', style: 'margin-top:16px' }, 'Para achar o objeto, desligue um aparelho do lugar e busque de novo. O que sumir da lista é ele.')]);
  if (!d.open) d.showModal();
}

// ------------------------------------------------------------ tela Olhar
// Por objeto, porque câmera escondida costuma estar dentro de algo comum. É a única busca que acha câmera sem Wi-Fi.
const CHECKS = [
  ['tomada', 'Tomadas, carregadores e adaptadores USB', 'A tomada aceita um plugue? Tem um furo redondo a mais? Desconfie também de carregador que não é seu, ainda mais apontado para a cama.'],
  ['relogio', 'Relógios e rádio-relógio', 'Passe a lanterna devagar pelo visor. A lente pode ficar atrás do vidro escuro.'],
  ['alto', 'Teto: detector de fumaça, alarme e luminárias', 'Comece pelo que fica acima da cama. Procure um furinho escuro na lateral ou no centro, ou uma peça em posição estranha. Não desmonte: o detector pode ser de verdade.'],
  ['som', 'Roteador, caixa de TV e caixa de som', 'Olhe os furos da grade e os cantos. Veja para onde o aparelho aponta.'],
  ['espelho', 'Espelhos, quadros, livros e enfeites', 'Encoste a lanterna no espelho em um quarto escuro. Se houver espaço atrás, você enxerga.'],
  ['banho', 'Exaustor, ralo, ganchos e secador', 'Principalmente no banheiro. Veja o que está virado para o chuveiro.'],
  ['ir', 'Luz invisível, com a câmera do celular', 'No escuro total, olhe o cômodo pela câmera. Um ponto claro que você não vê a olho nu é infravermelho. Antes, teste com um controle remoto: se a luz dele não aparecer, tente a câmera frontal.'],
  ['clique', 'Escuro e silêncio: clique ou brilho vermelho', 'Apague a luz e fique 30 segundos em silêncio. Algumas câmeras dão um clique ao mudar para a visão noturna, ou acendem um brilho vermelho. O clique do interruptor não conta. Se ouvir ou vir algo, marque Estranho. Não ouvir nada não prova nada.'],
];
let tof = { a: [], s: [], base: null, ult: null, ligado: false };
const OLHOU = [['limpo', 'Limpo'], ['estranho', 'Estranho'], ['nao', 'Não tem']];
function itemOlhar([k, t, d], redesenhar, opcoes = OLHOU) {
  const c = comodo(), v = c.checks[k] === true ? 'limpo' : c.checks[k];
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': t }, ...opcoes.map(([id, nome]) => el('button', { type: 'button', 'aria-pressed': String(v === id), onclick: () => { if (v === id) delete c.checks[k]; else c.checks[k] = id; salvar(); redesenhar(); } }, nome)));
  return el('div', { class: 'check' }, el('span', { style: 'flex:1;min-width:190px' }, t), el('details', { class: 'saiba' }, el('summary', { 'aria-label': 'O que olhar: ' + t }, '?'), el('p', {}, d)), seg,
    v === 'estranho' ? el('p', { class: 'nota', style: 'flex-basis:100%;margin-top:8px' }, 'Fotografe e não desmonte. Se tiver Wi-Fi, o sinal fica muito forte com a placa encostada nele.') : null);
}
function desenharChecks() {
  const c = comodo(), feitos = CHECKS.filter(([k]) => c.checks[k]).length;
  $('#checks').replaceChildren(el('div', { class: 'tit', style: 'margin-bottom:6px' }, el('h2', {}, salvo.comodo), el('span', { class: 'sec num', id: 'olhouN' }, `${feitos} de ${CHECKS.length}`),
      el('details', { class: 'saiba' }, el('summary', { 'aria-label': 'Como procurar a lente' }, '?'), el('p', {}, 'Apague a luz e encoste a lanterna do celular ao lado do olho. Uns 2 cm fora dessa linha, o brilho já some. Varra devagar, de 0,5 a 1,5 metro. A lente brilha como um pontinho, mas só quase de frente, então olhe cada objeto de vários ângulos.'))),
    ...CHECKS.map(x => itemOlhar(x, desenharChecks)),

    el('label', { class: 'check', style: 'color:var(--tinta)' }, el('input', { type: 'checkbox', checked: !!c.achei, onchange: e => { c.achei = e.target.checked; salvar(); } }), el('b', {}, 'Encontrei uma lente ou câmera')),
    el('label', { class: 'campo' }, 'Anotações', el('textarea', { rows: 3, oninput: e => { c.notas = e.target.value; salvar(); } }, c.notas)));
}

// ------------------------------------------------------------ inventário: quem está neste cômodo?
// Câmera quieta também fala de vez em quando. Em vez de esperar vídeo, compara a força do sinal entre os cômodos
// e pede uma explicação para cada aparelho que parece estar neste.
const PONTOS_INV = 3;
let medindo = null, curta = false;   // curta: a placa passeia só pelos canais da medida
const invs = () => Object.fromEntries(Object.entries(salvo.comodos).filter(([, c]) => c.inv?.length).map(([n, c]) => [n, c.inv]));
const nomeInv = m => ests.has(m) || !aps.has(m) && !nomesRede()[m] ? nomeDe(m) : 'Rede ' + (aps.get(m)?.ssid || nomesRede()[m] || 'oculta');
const nomesRede = () => salvo.redesInv || {};
function somarSinal(mac, ch, r) { const s = medindo.sinal[mac] ||= [ch, 0, 0]; s[0] = ch; s[1] += r; s[2]++; }
function pararMedida() { if (!medindo) return; clearInterval(medindo.passo); medindo = null; }
// O mesmo ponto serve ao inventário e à vistoria. Quem está aberto recebe os avisos e se redesenha.
const naVistoria = () => $('#vistoria').open;
const redesenharInv = () => naVistoria() ? desenharVist() : desenharInv();
function medirPonto({ minimo = 30, porCanal = 20, maximo = 60, novo = false, pronto } = {}) {
  if (medindo || teste || checando) return;
  if (lanOcupada) return dizerInv('Espere a busca na rede terminar.');
  let cs = canaisAtivos(), seg = Math.max(minimo, Math.min(maximo, porCanal * cs.length));
  if (!cs.length && !pronto) return dizerInv('Deixe o radar ouvir por 1 minuto antes, para saber quais canais medir.');
  // Sem saber os canais, a vistoria passeia por todos e demora o máximo.
  if (!cs.length) { cs = Array.from({ length: 13 }, (_, i) => i + 1); seg = 60; }
  if (!mandar(cs.length > 1 ? 'SCAN\t' + cs.map(c => c + ':' + ladoDoCanal(c)).join(',') + '\t120' : 'LOCK\t' + cs[0] + '\t' + ladoDoCanal(cs[0]))) return dizerInv('Conecte a placa primeiro.');
  seguindo = null; pausado = false; curta = cs.length > 1;
  const fim = performance.now() + seg * 1000 * escala.sim / 4000, nome = salvo.comodo;
  medindo = { sinal: {}, ouvidos: new Set(), falta: seg };
  medindo.passo = setInterval(() => {
    const falta = medindo.falta = Math.ceil((fim - performance.now()) / 1000);
    if (falta > 0) { document.querySelectorAll('.invFalta').forEach(t => t.textContent = t.dataset.t.replace('#', falta)); return; }
    const { sinal, ouvidos } = medindo;
    pararMedida();
    if (!ouvidos.size) { redesenharInv(); return dizerInv('A placa não ouviu nada. Confira o cabo e repita.'); }
    const c = comodo(nome);
    if (novo) c.inv = [];
    (c.inv ||= []).push({ quando: Date.now(), canais: [...ouvidos].filter(c => cs.includes(c)), sinal: Object.fromEntries(Object.entries(sinal).map(([m, [ch, s, n]]) => [m, [ch, Math.round(s / n * 10) / 10]])) });
    salvo.redesInv ||= {}; for (const m in sinal) if (aps.get(m)?.ssid) salvo.redesInv[m] = aps.get(m).ssid;
    salvar(); navigator.vibrate?.(200);
    if (pronto) pronto();
    redesenharInv();
  }, 250);
  redesenharInv();
}
const contagem = t => el('p', { class: 'tend invFalta', 'data-t': t, style: 'margin-top:14px' }, t.replace('#', medindo.falta));
const dizerInv = t => { const a = $((naVistoria() ? '#vistoria' : '#inventario') + ' .invAviso'); a.textContent = t; a.hidden = !t; };
function escolheComodo(aoTrocar) {
  const s = el('select', { disabled: !!medindo, onchange: e => { salvo.comodo = $('#comodo').value = e.target.value; salvar(); aoTrocar(); } }, ...COMODOS.map(x => el('option', { value: x }, x + (salvo.comodos[x]?.inv?.length ? ' (medido)' : ''))));
  s.value = salvo.comodo;
  return el('label', { class: 'campo' }, 'Cômodo', s);
}
// Lista de quem parece estar no cômodo. Primeiro quem falta explicar, e entre eles quem já deu algum indício.
function listaInv(d, redesenhar) {
  const c = comodo(), outros = Object.keys(invs()).filter(x => x !== salvo.comodo).length;
  if (!c.inv?.length) return [];
  const r = Analise.inventario(invs(), salvo.comodo), sei = r.aqui.filter(x => conhecido(x.mac) && x.mac !== placaMac);
  const indicio = x => ests.has(x.mac) ? avaliar(ests.get(x.mac)) : { pontos: 0, porques: RX_REDE.test(nomesRede()[x.mac] || '') ? ['nome de rede comum em minicâmeras'] : [] };
  const falta = r.aqui.filter(x => !conhecido(x.mac)).map(x => ({ ...x, i: indicio(x) })).sort((a, b) => b.i.pontos + 40 * b.i.porques.length - a.i.pontos - 40 * a.i.porques.length || b.db - a.db);
  const linha = x => {
    const rede = !ests.has(x.mac) && (aps.has(x.mac) || nomesRede()[x.mac]);
    return el('div', { class: 'res' }, el('header', {}, el('b', {}, nomeInv(x.mac) + ' ', el('span', { class: 'mono sec' }, doisPontos(x.mac).slice(-8))), el('span', { class: 'sec num' }, x.db + ' dBm' + (x.tambem.length ? ', também forte em ' + x.tambem.join(', ') : ''))),
      x.i?.porques.length ? el('p', { class: 'sec', style: 'margin:0' }, x.i.porques.join('; ') + '.') : null,
      el('div', { class: 'acoes', style: 'margin-top:0' }, ...conhecido(x.mac) ? [el('button', { class: 'bt', onclick: () => { delete salvo.meus[x.mac]; salvar(); redesenhar(); } }, 'Desfazer')]
        : [el('button', { class: 'bt', onclick: () => { salvo.meus[x.mac] = 'Explicado'; salvar(); redesenhar(); } }, 'Sei o que é'), el('button', { class: 'bt', onclick: () => { d.close(); if (rede) seguirRede(x.mac); else { abrir('localizar'); $('#alvo').value = x.mac; seguir(); } } }, 'Localizar')]));
  };
  return [
    outros ? null : el('p', { class: 'nota', style: 'margin-top:12px' }, 'Meça outro cômodo também. Sem comparar, quem está ao lado pode aparecer aqui.'),
    el('h3', {}, falta.length ? `Falta explicar (${falta.length})` : 'Tudo que apareceu foi explicado'), ...falta.map(linha),
    sei.length ? el('h3', {}, 'Explicados') : null, ...sei.map(linha),
    el('p', { class: 'sec', style: 'margin-top:16px' }, (r.fora.length ? `${r.fora.length} com sinal mais forte em outro cômodo. ` : '') + (r.fracos.length ? `${r.fracos.length} com sinal fraco, talvez de vizinhos. ` : '') + 'Câmera sem Wi-Fi, em 5 GHz ou desligada não aparece aqui. Só a lanterna acha.')];
}
const aviso = () => el('p', { class: 'nota invAviso', role: 'status', hidden: true });
function abrirInventario() { desenharInv(); if (!$('#inventario').open) $('#inventario').showModal(); }
function desenharInv() {
  const d = $('#inventario'), c = comodo(), n = c.inv?.length || 0, rola = d.scrollTop;
  d.replaceChildren(...[
    el('div', { class: 'gtopo' }, el('div', {}, el('h2', { id: 'invTitulo' }, 'Quem está aqui?'), el('p', { class: 'sec' }, `${salvo.comodo}: ${n} de ${PONTOS_INV} pontos`)), el('button', { class: 'bt', onclick: () => d.close(), 'aria-label': 'Fechar inventário' }, 'Fechar')),
    aviso(), escolheComodo(desenharInv),
    medindo ? contagem('Fique parado. Faltam # s.')
      : el('div', { class: 'acoes' }, el('button', { class: 'bt' + (n < PONTOS_INV ? ' p' : ''), onclick: () => medirPonto() }, n ? n < PONTOS_INV ? `Medir ponto ${n + 1}` : 'Medir mais um ponto' : 'Medir aqui'), n ? el('button', { class: 'bt', onclick: () => { c.inv = []; salvar(); desenharInv(); } }, 'Refazer') : null),
    !n ? el('p', { class: 'sec', style: 'margin-top:12px' }, 'Meça em 3 pontos de cada cômodo, longe um do outro. O app lista quem parece estar aqui, mesmo quieto.') : n < PONTOS_INV && !medindo ? el('p', { class: 'sec', style: 'margin-top:12px' }, 'Vá para outro canto do cômodo e meça de novo.') : null,
    ...listaInv(d, desenharInv)].filter(Boolean));
  d.scrollTop = rola;
}

// ------------------------------------------------------------ este objeto tem Wi-Fi?
// A pergunta mais simples que a placa responde: quem some e volta quando o objeto é desligado e religado,
// ou quem fica muito mais forte quando a placa encosta nele. Vale para qualquer marca, mesmo sem vídeo.
let prova = null;
const OUVIR = { mapa: 8, antes: 15, sem: 15, depois: 75, longe: 12, perto: 12 }, GRACA = 4;
const provasDe = c => c.objetos ||= [];
const novaEscuta = () => ({ canais: {}, quem: {}, t0: performance.now() });
function abrirProva(modo, alvo = '') {
  if (teste) return;
  if (lanOcupada) return alertar('Espere a busca na rede terminar.');
  if (medindo) return;
  prova = { modo, fase: 'inicio', objeto: '', rodadas: [], canais: [], id: Date.now(), alvo, foco: alvo && !ehBle(alvo) ? [ests.get(alvo).ch] : null };
  $('#prova').showModal(); desenharProva();
}
const segProva = () => (performance.now() - prova.escuta.t0) / (escala.sim / 4);
// Tudo o que mostra que o aparelho falou. Dado que só chega para ele não conta: o roteador insiste com quem já saiu.
function ouvirProva(ch, lista) {
  const e = prova?.escuta;
  if (!e || prova.surda) return;
  const s = Math.floor(segProva());
  if (s < 0) return;
  const c = e.canais[ch] ||= [];
  if (c.at(-1) !== s) c.push(s);
  for (const { mac, r = 0, j = 0, rede, ble } of lista) {
    if (mac === placaMac) continue;
    const q = e.quem[mac] ||= { ch, s: [], r: 0, j: 0 };
    q.ch = ch; if (rede) q.rede = 1; if (ble) q.ble = 1; q.j |= j;
    if (r && (!q.r || r > q.r)) q.r = r;
    if (q.s.at(-1) !== s) q.s.push(s);
  }
}
function escutarProva(fase) {
  const p = prova, mapa = fase === 'mapa';
  if (!mapa && p.alvo) p.canais = p.foco || [0];
  if (!mapa && !p.canais.length) {
    p.canais = canaisAtivos();
    if (!p.canais.length) p.canais = Array.from({ length: 13 }, (_, i) => i + 1);
  }
  // Na confirmação já se sabe onde procurar. Parada em um canal só, a placa não perde a entrada na rede.
  const cs = mapa ? [] : p.foco || p.canais, muitos = cs.length > 4;
  if (!ehBle(p.alvo) && !mandar(mapa ? 'SCAN' : cs.length > 1 ? 'SCAN\t' + cs.map(c => c + ':' + ladoDoCanal(c)).join(',') + '\t120' : 'LOCK\t' + cs[0] + '\t' + ladoDoCanal(cs[0]))) { p.fase = 'erro'; return desenharProva('Conecte a placa primeiro.'); }
  seguindo = null; pausado = false; curta = true;
  p.fase = fase; p.escuta = novaEscuta(); cuidarPing(); p.surda = false; p.dura = OUVIR[fase] * (muitos ? 2 : 1);
  // Aparelho desligado ainda fala por um instante, e a pessoa pode tocar antes de soltar o cabo.
  if (fase === 'sem') p.escuta.t0 += GRACA * escala.sim / 4;
  clearInterval(p.passo); p.passo = setInterval(passoProva, 250);
  desenharProva();
}
function passoProva() {
  const p = prova;
  if (!p?.escuta) return;
  // O Bluetooth é ouvido o tempo todo, mesmo quando ninguém anuncia.
  if (ehBle(p.alvo) && bleLigado === 'on') ouvirProva(0, []);
  const s = segProva(), falta = Math.max(0, Math.ceil(p.dura - s)), n = $('#provaFalta');
  if (n) n.textContent = falta + ' s';
  if (p.fase === 'depois' && !p.achouEm) {
    const x = Analise.tomada({ ...p.atual, depois: p.escuta }).find(x => x.como !== 'novo' && x.r && x.r >= -75 && (!p.suspeitos || p.suspeitos.includes(x.mac)));
    if (x) { p.achouEm = s; navigator.vibrate?.(200); desenharProva(); }
  }
  // Achou alguém: ouve mais um pouco, para pegar o sinal certo e quem voltou junto.
  if (s < p.dura && !(p.achouEm != null && s > p.achouEm + 6)) return;
  clearInterval(p.passo);
  const e = p.escuta; p.escuta = null;
  if (p.fase !== 'mapa' && !Object.keys(e.canais).length) { p.fase = 'erro'; return desenharProva('A placa não ouviu nada. Confira o cabo e repita.'); }
  delete e.t0; sinalizar(); navigator.vibrate?.(200);
  if (p.fase === 'mapa') escutarProva('antes');
  else if (p.fase === 'antes') { p.antes = e; p.fase = 'desligue'; }
  else if (p.fase === 'sem') { p.atual = { antes: p.antes, sem: e, alvo: p.alvo }; p.achouEm = null; return escutarProva('depois'); }
  else if (p.fase === 'depois') {
    p.rodadas.push({ ...p.atual, depois: e });
    const ch = Analise.faltaTomada(p.rodadas);
    if (ch) { p.suspeitos = Analise.somarTomada(p.rodadas).filter(x => x.v === 'talvez').map(x => x.mac); p.foco = [ch]; p.fase = 'denovo'; }
    else if (p.alvo && p.rodadas.length < 2 && Analise.somarTomada(p.rodadas)[0]?.v === 'talvez') { p.suspeitos = [p.alvo]; p.fase = 'denovo'; }
    else concluirProva();
  }
  else if (p.fase === 'longe') { p.longe = e; p.fase = 'encoste'; }
  else if (p.fase === 'perto') { p.perto = e; concluirProva(); }
  desenharProva();
}
function concluirProva() {
  const p = prova, tom = p.modo === 'tomada', l = tom ? Analise.somarTomada(p.rodadas) : Analise.encostar(p);
  p.fase = 'fim'; p.lista = l.filter(x => x.v !== 'nao');
  const v = p.lista.some(x => x.v === 'sim') ? 'sim' : p.lista.length ? 'talvez' : 'nao';
  const o = { id: p.id, objeto: p.objeto || 'Objeto sem nome', modo: p.modo, quando: Date.now(), v, fw: fwPlaca, alvo: p.alvo || undefined, vezes: p.rodadas.length || 1, canais: p.canais, lista: p.lista.slice(0, 8), bruto: tom ? p.rodadas : { longe: p.longe, perto: p.perto } }, c = provasDe(comodo());
  p.res = o; c.push(o);
  // As escutas completas pesam: ficam só as dos últimos testes.
  c.slice(0, -6).forEach(x => delete x.bruto); if (c.length > 40) c.shift();
  salvar();
}
const COMO = { entrou: 'sumiu e entrou de novo na rede', sumiu: 'falava, calou e voltou', novo: 'apareceu quando o objeto ligou', rede: 'é uma rede Wi-Fi criada pelo próprio objeto' };
const dizProva = x => (x.como === 'perto' ? (x.sobe != null ? `${Math.round(x.sobe)} dB mais forte encostado do que no meio do cômodo` : 'só foi ouvido com a placa encostada') : COMO[x.rede ? 'rede' : x.como] + `, ${vezes(x.n)}`) + (x.r ? `. Sinal de ${x.r} dBm` : '');
const VEREDITO = { sim: ['suspeito', 'Tem sinal próprio'], talvez: ['repetir', 'Talvez tenha'], nao: ['nada', 'Não vi sinal'] };
function fraseProva(o) {
  const t = o.modo === 'tomada';
  if (o.v === 'sim' && t && o.lista.filter(x => x.v === 'sim').length > 3) return 'Vários aparelhos saíram e voltaram juntos. O objeto pode ser um roteador, um repetidor ou uma régua com mais coisas ligadas.';
  if (o.v === 'sim' && !o.lista.some(x => x.v === 'sim' && !ehBle(x.mac))) return 'Este objeto tem Bluetooth. Fone, relógio e TV também têm. Se ele não deveria ter, olhe de perto.';
  if (o.v === 'sim' && o.alvo) return `${nomeDe(o.alvo)} está neste objeto. Se ele não deveria ter sinal, procure a lente e fotografe.`;
  if (o.v === 'sim') return 'Este objeto tem Wi-Fi. Se ele não deveria ter, procure a lente e fotografe.';
  if (o.v === 'talvez') return t ? 'Alguém voltou junto, mas não deu para confirmar. Repita com a placa mais perto do objeto.' : 'O sinal subiu, mas não o bastante para concluir. Repita, ou tire o objeto da tomada.';
  if (o.alvo) return `${nomeDe(o.alvo)} não acompanhou a tomada, então não deve estar neste objeto. Se o objeto tem bateria, ele não se cala: use Localizar e encoste a placa.`;
  return 'Não vi Wi-Fi neste objeto. Isso não quer dizer que está limpo: ele pode usar 5 GHz, só gravar no cartão' + (t ? ', ter bateria ou demorar mais para ligar.' : ' ou ter ficado calado agora.');
}
function desenharProva(erro) {
  const p = prova, d = $('#prova');
  if (!p || !d.open) return;
  const tom = p.modo === 'tomada', bt = (t, f, c = ' p') => el('button', { class: 'bt' + c, onclick: f }, t), diz = t => el('p', { class: 'grande' }, t);
  const conta = t => [diz(t), el('p', { class: 'num gigante', id: 'provaFalta' }, Math.max(0, Math.ceil(p.dura - segProva())) + ' s')];
  const F = {
    inicio: () => [el('label', { class: 'campo' }, 'Objeto', el('input', { type: 'text', id: 'provaNome', maxlength: 40, placeholder: 'Ex.: carregador da cama', value: p.objeto, oninput: e => p.objeto = e.target.value.trim() })),
      el('ol', { class: 'passos' }, ...(tom ? ['Deixe o objeto ligado na tomada.', 'Ponha a placa a menos de 1 metro dele e não a mova.', 'Siga os avisos. Você vai desligar e religar o objeto.'] : ['Fique no meio do cômodo, a pelo menos 1,5 metro do objeto.', bleLigado === 'on' ? 'Quando a tela avisar, encoste a placa e o tablet nele.' : 'Quando a tela avisar, encoste a placa nele.']).map(t => el('li', {}, t))),
      el('div', { class: 'acoes' }, bt('Começar', () => { audio ||= new AudioContext(); audio.resume(); const novas = [...aps.values()].some(a => Date.now() - a.visto < 60000); p.fw = fwPlaca; if (!tom) return escutarProva('longe'); escutarProva(p.alvo || novas ? 'antes' : 'mapa'); }))],
    mapa: () => conta('Conhecendo as redes daqui'),
    antes: () => conta('Ouvindo com o objeto ligado'),
    desligue: () => [diz('Tire o objeto da tomada.'), el('div', { class: 'acoes' }, bt('Já tirei', () => escutarProva('sem')))],
    denovo: () => [diz(p.rodadas.length > 1 ? 'Quase lá. Falta só mais uma vez.' : 'Alguém voltou junto com o objeto. Vamos confirmar.'), ...Analise.somarTomada(p.rodadas).filter(x => x.v === 'talvez').slice(0, 2).map(linhaProva), el('p', { class: 'grande' }, 'Tire o objeto da tomada de novo.'), el('div', { class: 'acoes' }, bt('Já tirei', () => escutarProva('sem')), bt('Parar aqui', () => { concluirProva(); desenharProva(); }, ''))],
    sem: () => conta('Ouvindo sem ele. Não religue ainda.'),
    depois: () => p.achouEm != null ? [diz('Alguém voltou. Só mais um instante.')] : [...conta('Ligue o objeto na tomada agora.'), el('p', { class: 'sec' }, 'Uma câmera pode levar 1 minuto para ligar.')],
    longe: () => conta('Fique parado no meio do cômodo'),
    encoste: () => [diz(bleLigado === 'on' ? 'Agora encoste a placa e o tablet no objeto.' : 'Agora encoste a placa no objeto.'), el('div', { class: 'acoes' }, bt('Encostei', () => escutarProva('perto')))],
    perto: () => conta('Mantenha a placa encostada'),
    erro: () => [el('div', { class: 'acoes' }, bt('Tentar de novo', () => { p.fase = 'inicio'; p.rodadas = []; p.suspeitos = null; p.foco = p.alvo && !ehBle(p.alvo) && ests.has(p.alvo) ? [ests.get(p.alvo).ch] : null; p.canais = []; desenharProva(); }))],
    fim: () => [el('div', { style: 'margin:18px 0 8px' }, selo(...VEREDITO[p.res.v])), diz(fraseProva(p.res)), ...p.lista.slice(0, 5).map(linhaProva),
      p.res.v !== 'sim' && tom && parseFloat(fwPlaca) < 1.6 ? el('p', { class: 'nota' }, 'O firmware 1.6 ouve também o momento em que o aparelho entra na rede. Com ele este teste acerta mais.') : null,
      el('div', { class: 'acoes' }, bt('Testar outro objeto', () => { alvoTeste = ''; abrirProva2(p.modo); }), bt(tom ? 'Comparar encostando' : 'Tirar da tomada', () => abrirProva2(tom ? 'encostar' : 'tomada', p.objeto), ''))],
  };
  d.replaceChildren(el('div', { class: 'gtopo' }, el('h2', { id: 'provaTitulo' }, p.objeto && p.fase !== 'inicio' ? p.objeto : tom ? 'Tirar da tomada' : 'Comparar todos'), el('button', { class: 'bt', onclick: () => d.close() }, 'Fechar')),
    ...[erro ? el('p', { class: 'nota', role: 'status' }, erro) : null, ...F[p.fase]()].filter(Boolean));
}
function abrirProva2(modo, objeto = '') { $('#prova').close(); abrirProva(modo); prova.objeto = objeto; desenharProva(); }
function linhaProva(x) {
  const nome = x.rede ? 'Rede ' + (aps.get(x.mac)?.ssid || 'oculta') : nomeDe(x.mac), sabe = conhecido(x.mac);
  return el('div', { class: 'res' }, el('header', {}, el('b', {}, nome + ' ', el('span', { class: 'mono sec' }, doisPontos(x.mac))), sabe ? selo('meu') : null), el('p', { class: 'sec' }, dizProva(x) + '.'),
    prova?.fase === 'fim' ? el('div', { class: 'acoes', style: 'margin-top:8px' }, el('button', { class: 'bt', onclick: () => { $('#prova').close(); if (x.rede) return seguirRede(x.mac); abrir('localizar'); alvos(); $('#alvo').value = x.mac; seguir(); } }, 'Localizar'), x.rede ? null : el('button', { class: 'bt', onclick: () => { if (sabe) delete salvo.meus[x.mac]; else salvo.meus[x.mac] = 'Explicado'; salvar(); desenharProva(); } }, sabe ? 'Desfazer' : 'Sei o que é')) : null);
}
function largarProva(msg) { if (!prova?.escuta) return; clearInterval(prova.passo); prova.escuta = null; prova.fase = 'erro'; prova.foco = null; prova.rodadas = []; desenharProva(msg); }
function provasFeitas() {
  $('#provasFeitas').replaceChildren(...(comodo().objetos || []).slice(-4).reverse().map(o => el('div', { class: 'acoes', style: 'margin-top:12px' }, el('span', { style: 'margin-right:auto' }, o.objeto + ' ', el('span', { class: 'sec' }, (o.modo === 'tomada' ? 'na tomada, ' : 'encostando, ') + new Date(o.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))), selo(...VEREDITO[o.v]))));
}

// ------------------------------------------------------------ vistoria rápida: silêncio, lanterna e quem está aqui, ao mesmo tempo
// A placa mede enquanto a pessoa procura. Dá para pular entre os passos, e sair para Localizar não perde nada.
const FASES = ['Silêncio', 'Lanterna', 'Quem está aqui'], META_VIST = 5;
let vist = null;
const novaVist = () => ({ comodo: salvo.comodo, ini: 0, fase: 0, pontos: 0 });
function sinalizar() { if (audio) { tom(880, .3, .15); setTimeout(() => tom(1170, .3, .2), 180); } }
function pontoVist() {
  medirPonto({ minimo: vist.pontos ? 15 : 30, porCanal: 15, maximo: vist.pontos ? 45 : 60, novo: !vist.pontos, pronto() { vist.pontos++; if (vist.fase === 0) vist.fase = 1; sinalizar(); } });
}
function abrirVist() {
  if (!vist || vist.comodo !== salvo.comodo || vist.fim) vist = novaVist();
  $('#vistoria').showModal(); desenharVist(); $('#vistoria').scrollTop = 0;
}
const tempoVist = () => { const s = Math.floor(((vist.fim || Date.now()) - vist.ini) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function desenharVist() {
  const d = $('#vistoria'), c = comodo(), rola = d.scrollTop, vai = f => { vist.fase = f; desenharVist(); d.scrollTop = 0; };
  const clique = CHECKS.find(x => x[0] === 'clique'), objetos = CHECKS.filter(x => x !== clique), vistos = objetos.filter(([k]) => c.checks[k]).length;
  const ponto = medindo ? contagem(vist.pontos ? `Ouvindo o ponto ${vist.pontos + 1}. Faltam # s.` : 'Silêncio. Faltam # s.')
    : vist.pontos >= PONTOS_INV ? el('p', { class: 'sec' }, 'Os 3 pontos foram ouvidos.')
    : el('div', { class: 'acoes' }, el('button', { class: 'bt p', onclick: pontoVist }, `Ouvir ponto ${vist.pontos + 1}`), el('span', { class: 'sec' }, vist.pontos ? 'Leve o tablet e a placa para outro canto e deixe parados.' : 'Deixe o tablet e a placa parados.'));
  const passo = [() => [
    medindo ? ponto : vist.pontos ? null : el('ol', { class: 'passos' }, el('li', {}, 'Ponha o tablet e a placa perto da cama.'), el('li', {}, 'Desligue o Wi-Fi do seu celular e ligue a lanterna quando o silêncio acabar.'), el('li', {}, 'Toque em Começar, apague a luz e fique em silêncio.')),
    medindo ? el('p', { class: 'sec' }, 'Procure um brilho vermelho e escute um clique.') : vist.pontos ? null : el('div', { class: 'acoes' }, el('button', { class: 'bt p', onclick: () => { audio ||= new AudioContext(); audio.resume(); vist.ini = Date.now(); pontoVist();
      // A busca na rede corre junto, sem a placa. De quebra, faz aparelho quieto responder e ser ouvido.
      if (window.Android?.buscarRede && !lanOcupada && !(salvo.lan?.completa && Date.now() - salvo.lan.quando < 3600000)) buscarTablet(); } }, 'Começar')),
    vist.pontos ? itemOlhar([clique[0], 'Ouviu um clique ou viu um brilho vermelho?', clique[2]], desenharVist, [['limpo', 'Não'], ['estranho', 'Sim']]) : null,
    vist.pontos ? el('div', { class: 'acoes' }, el('button', { class: 'bt p', onclick: () => vai(1) }, 'Ir para a lanterna')) : null],
  () => [ponto,
    vist.pontos && !c.checks.clique ? itemOlhar([clique[0], 'No silêncio, ouviu um clique ou viu um brilho vermelho?', clique[2]], desenharVist, [['limpo', 'Não'], ['estranho', 'Sim']]) : null,
    el('p', { class: 'nota', style: 'margin-top:14px' }, 'Encoste a lanterna ao lado do olho. Uns 2 cm fora dessa linha, o brilho da lente some. Olhe cada objeto de vários ângulos.'),
    el('h3', {}, `Objetos (${vistos} de ${objetos.length})`), ...objetos.map(x => itemOlhar(x, desenharVist)),
    el('label', { class: 'check', style: 'color:var(--tinta)' }, el('input', { type: 'checkbox', checked: !!c.achei, onchange: e => { c.achei = e.target.checked; salvar(); } }), el('b', {}, 'Encontrei uma lente ou câmera')),
    el('div', { class: 'acoes' }, el('button', { class: 'bt', onclick: () => vai(2) }, 'Ver quem está aqui'))],
  () => {
    const r = resumo(salvo.comodo, c), l = salvo.lan;
    return [vist.pontos < PONTOS_INV || medindo ? ponto : null,
      ...(vist.pontos ? listaInv(d, desenharVist) : []),
      el('h3', {}, 'Rede do lugar'), el('div', { class: 'acoes', style: 'margin-top:0' }, el('span', { class: 'sec', style: 'flex:1' }, tabletBusca ? 'Procurando…' : !l ? 'Ainda não conferida. Basta uma vez por casa.' : !l.completa || redeIsola(l) ? textoLan(l) : `${l.hosts.length} aparelhos, ${l.hosts.filter(h => nivelHost(h).nivel === 'suspeito').length} para investigar e ${l.hosts.filter(h => nivelHost(h).semNome).length} sem identificação.`), el('button', { class: 'bt', onclick: () => { d.close(); abrir('rede'); } }, 'Abrir Rede')),
      el('h3', {}, 'Até agora'), el('p', {}, selo(r.nivel, r.rotulo)), r.falta.length ? el('p', { class: 'sec' }, 'Falta: ' + r.falta.join('; ') + '.') : null,
      el('p', { class: 'sec' }, 'Nenhum resultado garante que não há câmera.'),
      el('div', { class: 'acoes' }, el('button', { class: 'bt p', disabled: !!medindo || !vist.pontos, onclick: () => { vist.fim = Date.now(); c.vist = { ini: vist.ini, fim: vist.fim, pontos: vist.pontos }; salvar(); d.close(); abrir('relatorio'); } }, 'Terminar cômodo'))];
  }][vist.fase]();
  d.classList.toggle('escuro', !!medindo && !vist.pontos);   // a tela não pode iluminar o quarto durante o silêncio
  d.replaceChildren(...[
    el('div', { class: 'gtopo' }, el('div', {}, el('h2', { id: 'vistTitulo' }, 'Vistoria rápida'), el('p', { class: 'sec num', id: 'vistTempo' }, vist.ini ? tempoVist() : `Uns ${META_VIST} minutos por cômodo`)), el('button', { class: 'bt', onclick: () => d.close(), 'aria-label': 'Fechar vistoria' }, 'Fechar')),
    aviso(), escolheComodo(() => { vist = novaVist(); desenharVist(); }),
    el('div', { class: 'seg', role: 'group', 'aria-label': 'Passo', style: 'margin:14px 0' }, ...FASES.map((t, i) => el('button', { type: 'button', 'aria-pressed': String(i === vist.fase), onclick: () => vai(i) }, t))),
    ...passo].filter(Boolean));
  d.scrollTop = rola;
}
function desenharTof() {
  const c = $('#tofCaixa');
  if (!temTof) {
    c.replaceChildren(el('h2', {}, 'Sensor VL53L0X (opcional)'), el('p', { class: 'sec', style: 'margin-top:6px' }, 'Não encontrado. Ligação: VIN no 3V3, GND no GND, SDA no GPIO 8, SCL no GPIO 9.'));
    return;
  }
  if (!$('#tofA')) {
    c.replaceChildren(el('h2', {}, 'Sensor VL53L0X (experimental)'), el('p', { class: 'sec', style: 'margin:6px 0 12px' }, 'Procura luz invisível e reflexos.'), el('details', { class: 'saiba', style: 'margin-bottom:10px' }, el('summary', { 'aria-label': 'Como usar o sensor' }, '?'), el('p', {}, 'Apague as luzes, aponte para uma parede vazia e calibre. Depois varra o cômodo. Infravermelho alto sugere um iluminador de 940 nm ou luz do sol. Reflexo alto sugere vidro, metal ou lente.')),
      el('div', { class: 'acoes', style: 'margin-bottom:12px' }, el('button', { class: 'bt p', id: 'btTof', onclick: () => { if (mandar('TOF\t' + (tof.ligado ? 0 : 1))) { tof.ligado = !tof.ligado; desenharTof(); } } }), el('button', { class: 'bt', onclick: () => { if (tof.a.length < 5) return alertar('Ligue o sensor e espere um segundo.'); const s = tof.s.slice(-20).filter(v => v != null); if (s.length < 5) return alertar('Aponte para uma parede a menos de 2 metros e tente de novo.'); tof.base = { a: mediana(tof.a.slice(-20)), s: mediana(s) }; } }, 'Calibrar aqui')),
      el('p', { id: 'tofTxt', class: 'tend' }, ''),
      el('h3', { class: 'sec', style: 'font-size:14px;margin-top:10px' }, 'Infravermelho do ambiente'), el('div', { id: 'tofA' }),
      el('h3', { class: 'sec', style: 'font-size:14px;margin-top:10px' }, 'Reflexo do laser, corrigido pela distância'), el('div', { id: 'tofS' }));
  }
  $('#btTof').textContent = tof.ligado ? 'Desligar sensor' : 'Ligar sensor';
}
function receberTof(m) {
  // O retorno de uma superfície comum cai com o quadrado da distância.
  // Sem distância válida (estado 11 do sensor), a correção inventaria um reflexo.
  const ok = m.q === 11 && m.d > 0 && m.d < 2000;
  tof.a.push(m.a); tof.s.push(ok ? m.s * (m.d / 1000) ** 2 : null); tof.ult = m;
  if (tof.a.length > 100) { tof.a.shift(); tof.s.shift(); }
}
function telaTof() {
  if (!temTof || !tof.a.length || !$('#tofA')) return;
  const f = v => v.toFixed(2).replace('.', ','), op = p => ({ min: 0, max: Math.max(.5, ...p) * 1.1, alt: 60, rot: f, rx: i => 'há ' + ((p.length - 1 - i) / 10).toFixed(0) + ' s', x0: '', x1: p.at(-1) == null ? 'sem medida' : 'agora ' + f(p.at(-1)) });
  grafico($('#tofA'), tof.a, op(tof.a)); grafico($('#tofS'), tof.s, op(tof.s));
  const a = mediana(tof.a.slice(-5)), s = mediana(tof.s.slice(-5).filter(v => v != null)) ?? 0, b = tof.base;
  $('#tofTxt').textContent = !b ? 'Falta calibrar' : a > b.a * 3 + .3 ? 'Infravermelho alto aqui' : s > b.s * 3 + .1 ? 'Reflexo forte aqui' : 'Nada diferente';
}

// ------------------------------------------------------------ relatório
function resumo(n, c) {
  const ev = [];
  let nivel = 'nada';
  const ORDEM = ['nada', 'repetir', 'suspeito', 'forte'], subir = v => { if (ORDEM.indexOf(v) > ORDEM.indexOf(nivel)) nivel = v; };
  if (c.achei) { subir('forte'); ev.push('Você marcou que viu uma lente ou câmera.'); }
  const macs = new Set([...c.testes.flatMap(t => t.aparelhos.map(a => a.mac)), ...Object.keys(c.sinal).filter(m => fabricante(m).tipo === 'camera'), ...Object.keys(salvo.continuos || {}).filter(m => fluxoDe(m, n))]);
  const achados = [];
  for (const mac of macs) {
    if (conhecido(mac)) continue;
    // A mesma regra do radar, só com o que foi medido neste cômodo.
    const r = reacoes(mac, [n]), f = fluxoDe(mac, n), cam = fabricante(mac).tipo === 'camera', pontos = r.pontos + (f ? 60 : 0) + (cam ? 40 : 0);
    const nv = Analise.nivel(pontos, r.forte);
    if (nv === 'nada') continue;
    subir(nv);
    achados.push([r.forte * 1000 + pontos, `${nomeDe(mac)} (${doisPontos(mac)}): ` + [f ? dizFluxo(f) : '', ...r.porques, cam ? 'fabricante de câmeras' : ''].filter(Boolean).join('; ') + `. Sugestão: ${proximo(mac, [n])}.`]);
  }
  ev.push(...achados.sort((x, y) => y[0] - x[0]).map(x => x[1]));
  const soltos = Object.keys(salvo.eventos).filter(m => !conhecido(m) && !fluxoDe(m, n) && salvo.eventos[m].l.some(r => r.comodo === n)).length;
  const a = andamento(n), feito = [], falta = [];
  for (const [k, t] of FEITOS) (a[k] >= 1 ? feito : falta).push(a[k] > 0 && a[k] < 1 ? `${t.toLowerCase()} (em parte)` : t.toLowerCase());
  for (const [k, x] of [['presenca', 'teste de presença'], ['som', 'teste de som'], ['movimento', 'teste de movimento']]) if (c.testes.some(t => t.tipo === k && !t.alvo && (t.canais ? t.ouvidos : t.total))) {
    // Diz o que foi medido de verdade: teste em um canal não fala dos outros.
    const cs = [...new Set(c.testes.filter(t => t.tipo === k && !t.alvo).flatMap(t => t.canais ? t.completos || (t.canal ? t.canais : []) : [t.canal]))].sort((p, q) => p - q);
    feito.push(cs.length ? `${x} (${cs.length > 1 ? 'canais' : 'canal'} ${cs.join(', ')})` : x + ' (cobertura parcial)');
  }
  for (const x of new Set(c.testes.filter(t => t.alvo && t.aparelhos[0]?.v !== 'pouco').map(t => `${NOME_TESTE[t.tipo].toLowerCase()} só em ${nomeDe(t.alvo)}`))) feito.push(x);
  // Sem radar completo, sem teste válido ou sem a busca visual, dizer "nada encontrado" seria prometer demais.
  const pres = c.testes.filter(t => t.tipo === 'presenca' && !t.alvo && t.ouvidos), avaliou = pres.some(t => medeTudo(t) && t.completos?.length) || (a.provocar >= 1 && c.testes.some(t => t.tipo === 'luz' && medeTudo(t)));
  const inv = c.inv?.length ? Analise.inventario(invs(), n).aqui.filter(x => !conhecido(x.mac)) : [];
  if (redeIsola(salvo.lan)) falta[falta.indexOf('rede')] = 'rede, que isola os hóspedes e não deixa ver';
  // A vistoria rápida troca os testes longos por lente, silêncio e inventário. Eles viram opcionais.
  const rapida = (c.vist || vist?.comodo === n && vist.pontos) && c.inv?.length >= PONTOS_INV;
  if (rapida) { if (c.vist) feito.unshift(`vistoria rápida em ${Math.max(1, Math.round((c.vist.fim - c.vist.ini) / 60000))} min`); for (let i = falta.length; i--;) if (/^(radar|teste de luz)/.test(falta[i])) falta.splice(i, 1); }
  if (c.inv?.length) feito.push(`inventário (${c.inv.length} de ${PONTOS_INV} pontos)`);
  if (inv.length) ev.push(`Sem explicação neste cômodo: ${inv.map(x => `${nomeInv(x.mac)} (${x.db} dBm)`).join(', ')}.`);
  // De cada objeto vale o último teste de cada tipo.
  const objs = [...new Map((c.objetos || []).map(o => [o.modo + o.objeto, o])).values()];
  for (const o of objs) {
    const x = o.lista.filter(x => x.rede || !conhecido(x.mac));
    if (o.v === 'nao' || !x.length) { feito.push(`${o.objeto} (${o.v === 'nao' ? 'não vi Wi-Fi' : 'Wi-Fi explicado'})`); continue; }
    subir(o.v === 'sim' ? 'suspeito' : 'repetir');
    ev.unshift(`${o.objeto}: ${o.v === 'sim' ? 'tem Wi-Fi' : 'talvez tenha Wi-Fi, repita'}. ${x[0].rede ? 'Rede própria' : nomeDe(x[0].mac)} (${doisPontos(x[0].mac)}) ${dizProva(x[0])}.`);
  }
  const estranhos = CHECKS.filter(([k]) => c.checks[k] === 'estranho');
  if (estranhos.length) { subir('suspeito'); ev.unshift('Você achou estranho: ' + estranhos.map(x => x[1].toLowerCase()).join('; ') + '. Fotografe e não desmonte.'); }
  return { nivel, ev, soltos, feito, falta, rotulo: nivel === 'suspeito' && [...macs].some(m => !conhecido(m) && fluxoDe(m, n)) && !estranhos.length && !objs.some(o => o.v === 'sim') ? 'Transmissão sem parar' : nivel === 'suspeito' && objs.some(o => o.v === 'sim') ? 'Objeto com Wi-Fi' : nivel !== 'nada' ? ROTULO[nivel] : !avaliou && pres.length ? 'Cobertura parcial' : !avaliou && c.testes.length ? 'Sem alvo avaliável' : inv.length ? 'Falta explicar' : (rapida || a.escutar >= 1) ? a.olhar >= 1 ? 'Nada encontrado' : 'Falta olhar' : 'Falta medir' };
}
const comecou = c => c.escuta > 20 || c.objetos?.length || c.inv?.length || c.testes.length || c.achei || c.notas || Object.values(c.checks).some(Boolean);
function telaRelatorio() {
  const ns = COMODOS.filter(n => salvo.comodos[n] && comecou(salvo.comodos[n]));
  const nos = ns.map(n => { const c = salvo.comodos[n], r = resumo(n, c); return el('div', { class: 'cx' }, el('div', { class: 'acoes', style: 'margin-bottom:8px' }, pylon(r.feito.filter(f => !/presença|movimento|inventário|teste de som|vistoria/.test(f)).length / FEITOS.length, COMODOS.indexOf(n)), el('h2', { style: 'margin-right:auto' }, n), selo(r.nivel, r.rotulo)),
    ...r.ev.map(t => el('p', {}, t)), r.soltos ? el('p', { class: 'sec' }, `${r.soltos} ${r.soltos === 1 ? 'aparelho enviou' : 'aparelhos enviaram'} dados só por instantes. É comum, e fica no histórico de cada um.`) : null, r.feito.length ? el('p', { class: 'sec' }, 'Feito: ' + r.feito.join('; ') + '.') : null, r.falta.length ? el('p', { class: 'sec' }, 'Falta: ' + r.falta.join('; ') + '.') : null, c.notas ? el('p', { style: 'white-space:pre-wrap;margin-top:6px' }, c.notas) : null); });
  if (salvo.lan) { const s = salvo.lan.hosts.filter(h => nivelHost(h).nivel === 'suspeito'); nos.push(el('div', { class: 'cx' }, el('h2', {}, 'Rede ' + (salvo.lan.ssid || 'do lugar')), el('p', { class: 'sec' }, `${salvo.lan.hosts.length} aparelhos, ${s.length} para investigar e ${salvo.lan.hosts.filter(h => nivelHost(h).semNome).length} não identificados.` + (salvo.lan.completa ? '' : ' Busca incompleta.')), ...s.map(h => el('p', {}, `${h.ip}, ${nomeDe(h.mac)}: ${nivelHost(h).porques.join('; ')}.`)))); }
  $('#relatorio').replaceChildren(...(nos.length ? nos : [el('div', { class: 'cx sec' }, 'Nada registrado ainda. O que você fizer em cada cômodo aparece aqui.')]));
}
function exportar() {
  const l = ['OBSERVER: DETECTOR DE CÂMERAS' + (demo ? ' (DEMONSTRAÇÃO, DADOS INVENTADOS)' : ''), 'Gerado em ' + new Date().toLocaleString('pt-BR'), ''];
  for (const n of COMODOS) { const c = salvo.comodos[n]; if (!c || !comecou(c)) continue; const r = resumo(n, c);
    l.push(n.toUpperCase() + ': ' + r.rotulo.toLowerCase(), ...r.ev, ...(r.soltos ? [`${r.soltos} aparelhos enviaram dados só por instantes.`] : []), 'Feito: ' + (r.feito.join('; ') || 'nada'), 'Falta: ' + (r.falta.join('; ') || 'nada'));
    for (const t of c.testes) l.push(`  ${new Date(t.quando).toLocaleString('pt-BR')} ${NOME_TESTE[t.tipo]}${t.alvo ? ' só nele' : ''}, ${t.canal ? 'canal ' + t.canal : 'canais ' + (t.canais || []).join(', ')}: ` + (t.aparelhos.map(a => `${doisPontos(a.mac)} ${RESP[a.v][1].toLowerCase()} (p=${a.p.toFixed(4)})`).join(', ') || 'sem tráfego suficiente'));
    if (c.notas) l.push('Anotações: ' + c.notas); l.push(''); }
  if (salvo.lan) { l.push('REDE ' + (salvo.lan.ssid || 'DO LUGAR') + (salvo.lan.completa ? '' : ' (busca incompleta)')); for (const h of salvo.lan.hosts) l.push(`  ${h.ip} ${h.mac === SEM_MAC ? '' : doisPontos(h.mac) + ' '}${nomeHost(h)}${temMac(h) ? ', ' + fabricante(h.mac).nome : ''}: ${nivelHost(h).rotulo.toLowerCase()}. ${nivelHost(h).porques.join('; ')}`); l.push(''); }
  l.push('Nada encontrado não significa que não existe câmera.');
  const txt = l.join('\n');
  if (window.Android) return Android.compartilhar(txt);
  const a = el('a', { href: URL.createObjectURL(new Blob([txt], { type: 'text/plain' })), download: 'relatorio-observer.txt' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ------------------------------------------------------------ dados brutos, para refazer as contas depois
const VERSAO_APP = '2.6', CHAVE_BRUTO = 'detector-bruto';
let bruto = [], fwPlaca = '';
try { bruto = JSON.parse(localStorage.getItem(CHAVE_BRUTO) || '[]'); } catch (e) {}
// Só guarda os segundos com dados: [segundo, bytes].
const ralo = b => b && b.flatMap((v, i) => Math.round(v) ? [[i, Math.round(v)]] : []);
// Guarda o teste e devolve o resultado, calculado a partir do que foi guardado. Assim o arquivo sempre reproduz a tela.
function guardarBruto({ ouvido, lacunas, alvos, contas, ...o }) {
  const mil = v => Math.round(v * 1000) / 1000;
  const g = { ...o, app: VERSAO_APP, firmware: fwPlaca, demo: demo || undefined, ouvido: ouvido.map(([c, f]) => ({ canal: c, fracao: f.map(mil), lacunas: lacunas?.get(c)?.l.map(v => mil(Math.max(0, v))) })),
    alvos: alvos.map(d => ({ mac: d.mac, canal: d.ch, bytes: ralo(d.sub), bytesEnviandoMais: ralo(d.env), antena: ralo(d.antena), ...(contas.get(d.mac)?.confirmados ? { bytesLidos: ralo(d.medidos?.[0]), confirmados: ralo(d.medidos?.[1]) } : {}), contas: (({ sinal, nSinal, ...c } = {}) => ({ ...c, sinal: nSinal ? Math.round(sinal / nSinal) : undefined }))(contas.get(d.mac)) })) };
  const r = Analise.refazer(g);
  Object.assign(g, { valido: r.valido, motivos: r.motivos, canaisValidos: r.canais, canaisCompletos: r.completos, resultado: r.aparelhos.map(({ serie, tx, nome, ...a }) => a) });
  bruto.push(g);
  // Falta de espaço descarta os testes mais antigos, nunca o novo, e deixa lugar para os outros registros.
  while (bruto.length > 60) bruto.shift();
  if (!demo) for (;;) try { const t = JSON.stringify(bruto); if (t.length > 3e6 && bruto.length > 1) throw 0; localStorage.setItem(CHAVE_BRUTO, t); break; } catch (e) { if (bruto.length < 2) break; bruto.shift(); }
  return r;
}
function dadosBrutos() {
  // Troca cada endereço e cada nome de objeto por um código, igual em todo o arquivo. Nomes de rede e senha não vão.
  const codigos = letra => { const c = new Map(); return Object.assign(v => { if (!c.has(v)) c.set(v, letra + (c.size + 1)); return c.get(v); }, { tem: v => c.has(v) }); };
  const id = codigos('a'), obj = codigos('objeto'), troca = l => l.map(({ mac, nome, serie, ...x }) => ({ aparelho: id(mac), ...x }));
  const guardados = new Set(bruto.map(t => t.inicio)), historico = [], decisoes = [];
  for (const [n, c] of Object.entries(salvo.comodos)) {
    for (const { seq, faixas, aparelhos, obj: o, ...t } of c.testes) historico.push({ comodo: n, ...t, alvo: t.alvo && id(t.alvo), obj: o && obj(o), aparelhos: troca(aparelhos), temBruto: guardados.has(t.id) });
    for (const mac of new Set(c.testes.flatMap(t => t.aparelhos.map(a => a.mac)))) { const { obj: o, ...d } = Analise.decidir(c.testes, mac); if (!conhecido(mac)) decisoes.push({ comodo: n, aparelho: id(mac), ...d }); }
  }
  return { formato: 2, app: VERSAO_APP, firmware: fwPlaca, gerado: new Date().toISOString(), horarios: 'inicio, em ms desde 1970; entradas e bytes, em passos a partir do inicio',
    inventario: Object.fromEntries(Object.entries(invs()).map(([n, l]) => [n, l.map(p => ({ ...p, sinal: Object.fromEntries(Object.entries(p.sinal).map(([m, v]) => [id(m), v])) }))])),
    // Testes antigos podem ter perdido as medições por falta de espaço. O resultado deles continua em historico.
    historicoCompleto: historico.every(t => t.temBruto),
    testes: bruto.map(t => ({ ...t, alvo: t.alvo && id(t.alvo), objeto: t.objeto && obj(t.objeto), alvos: troca(t.alvos), resultado: troca(t.resultado) })), historico, decisoes,
    objetos: Object.entries(salvo.comodos).flatMap(([n, c]) => (c.objetos || []).map(o => ({ comodo: n, ...o, alvo: o.alvo && id(o.alvo), objeto: obj(o.objeto), lista: troca(o.lista), bruto: JSON.parse(JSON.stringify(o.bruto || null), (k, v) => k === 'alvo' ? v && id(v) : k === 'quem' ? Object.fromEntries(Object.entries(v).map(([m, x]) => [id(m), x])) : v) }))),
    transmissoes: Object.entries(salvo.eventos).map(([m, g]) => ({ aparelho: id(m), canal: g.ch, lista: g.l })), semParar: Object.entries(salvo.continuos || {}).map(([m, l]) => ({ aparelho: id(m), lista: l })), cameraDeTeste: (salvo.alvo || []).map(id), conhecidos: Object.keys(salvo.meus).filter(m => id.tem(m)).map(id) };
}
function exportarDados() {
  const txt = JSON.stringify(dadosBrutos()), nome = 'observer-dados.json';
  if (window.Android?.salvar) return Android.salvar(nome, txt);
  const a = el('a', { href: URL.createObjectURL(new Blob([txt], { type: 'application/json' })), download: nome });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ------------------------------------------------------------ demonstração
let demoT = null, reserva = null, reservaBruto = [];
function entrarDemo() {
  if (porta) return;
  alertar('');
  if (tSalvar) gravar();
  reserva = JSON.stringify(salvo); reservaBruto = bruto; bruto = [];
  demo = true;
  salvo = novo('Quarto');
  limparMemoria();
  const hex = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, '0')).join('');
  const R1 = '50c7bf010203', R2 = 'b0a7b9112233';
  const redes = [[R1, 'Apto 302', 6, -48], [R2, 'Vizinho', 1, -74], ['e8db84556677', 'CLARO_5F2A', 11, -81]];
  const g = () => (Math.random() + Math.random() + Math.random() - 1.5);
  const antes = [];
  let entrou = 0, evento = performance.now() - 34 * escala.sim / 4;
  const ap = [
    ['441793a1b2c3', R1, 6, -52, () => { const visto = antes[Math.max(0, antes.length - 1 - Math.round(escala.sim / 4 / 200))]; return [9000 * (visto ? 2.1 : 1) * Math.exp(.25 * g()), 300]; }],
    ['5e42a1c0de01', R1, 6, -58, () => { const agora = performance.now(), k = escala.sim / 4; if (!teste?.dentro && !teste?.tocando) entrou = agora; if (teste ? agora - entrou > 4 * k : agora - evento > 40 * k) if (agora - evento > 30 * k) evento = agora; return agora - evento < 12 * k ? [60000 + 9000 * g(), 1500] : [60, 40]; }],
    ['3a5f10c0ffee', R1, 6, -41, () => Math.random() < .06 ? [6000 * Math.random(), 60000 * Math.random()] : [40, 60]],
    ['68e7c2334455', R1, 6, -57, () => [900 * Math.random(), 45000 * Math.random()]],
    ['d8f15b998877', R1, 6, -63, () => [Math.random() < .1 ? 180 : 0, 40]],
    ['24fd0d123456', R2, 1, -79, () => [Math.random() < .3 ? 400 : 0, 500]],
  ];
  // Em outro cômodo, uns ficam mais fortes e outros mais fracos.
  const longe = mac => salvo.comodo === 'Quarto' ? 0 : parseInt(mac.slice(-1), 16) % 2 ? -14 : 8;
  let m = 'idle', ch = 1, roda = null, ini = performance.now(), tofOn = false;
  const manda = o => receber(JSON.stringify(o));
  const lan = fonte => {
    const passos = [{ k: 'join', ip: '192.168.0.50', gw: '192.168.0.1', ch: 6, parcial: 0 }, { k: 'prog', f: 'arp', n: 120, de: 508 }, { k: 'prog', f: 'arp', n: 400, de: 508 },
      { k: 'host', ip: '192.168.0.1', m: R1 }, { k: 'host', ip: '192.168.0.12', m: ap[0][0] }, { k: 'host', ip: '192.168.0.20', m: ap[3][0] }, { k: 'host', ip: '192.168.0.31', m: ap[4][0] },
      { k: 'prog', f: 'serv', n: 0, de: 1 }, { k: 'svc', ip: '192.168.0.12', p: 'p2p', x: '' }, { k: 'prog', f: 'port', n: 1, de: 4 }, { k: 'port', ip: '192.168.0.1', p: 80, ok: 1, x: 'Roteador' },
      { k: 'port', ip: '192.168.0.12', p: 554, ok: 1, x: '' }, { k: 'prog', f: 'port', n: 3, de: 4 }, { k: 'port', ip: '192.168.0.20', p: 8080, ok: 1, x: 'Smart TV' }, { k: 'done', n: 4, c: 0 }];
    passos.forEach((p, i) => setTimeout(() => demo && (fonte ? receberLan({ ...p, m: undefined, fonte }) : manda({ e: 'lan', ...p })), 350 * (i + 1)));
  };
  porta = { enviar(t) {
    for (const l of t.trim().split('\n')) { const [c, a] = l.split('\t');
      if (c === 'HELLO') manda({ e: 'hello', fw: 'demo', tof: 1, mac: '30eda0a1b2c3' });
      if (c === 'SCAN') { m = 'scan'; roda = a ? a.split(',').map(parseFloat) : null; ch = roda ? roda[0] : 1; }
      if (c === 'LOCK') { m = 'lock'; ch = +a; }
      if (c === 'STOP') m = 'idle';
      if (c === 'REDE') { lan('tablet'); continue; }
      if (c === 'LAN') { m = 'idle'; lan(); }
      if (c === 'TOF') tofOn = a === '1';
      manda({ e: 'mode', m, ch }); }
  } };
  const ad = (t, s) => { const h = hex(s); return (h.length / 2 + 1).toString(16).padStart(2, '0') + t + h; };
  const bl = [['c0a1b2c3d401', ad('09', 'JBL Tune 510'), -58], ['7a11223344f2', '05ff4c001005', -49], ['dc2345a1b2c3', '020106' + ad('09', 'TY') + '0316' + '50fd', -63], ['4b98aa1107c6', '05ff75004204', -77], ['a4c138112233', ad('09', 'IPCAM-7F'), -66]];
  bles.clear(); setTimeout(() => demo && bleEstado('on'));
  let voltas = 0;
  demoT = setInterval(() => {
    const t = performance.now();
    antes.push(!!teste?.aceso); if (antes.length > 60) antes.shift();
    voltas++;
    if (giro || lado) giroDados(((rumo ?? 0) + (giro ? 3.5 : 0)) % 360);
    const anda = giro ? 7 * Math.cos((rumo - 120) * Math.PI / 180) : 8 * Math.sin(t / 7000);
    bleDados(bl.filter(() => Math.random() < .4).map(([a, h, r]) => [a, h, [Math.round(r + longe(a) + 4 * g() + (seguindo === 'ble:' + a ? anda : 0))]]));
    if (tofOn) for (let i = 0; i < 2; i++) manda({ e: 'tof', d: 900 + 20 * g(), s: 3 + .2 * g(), a: (voltas % 60 > 45 ? 2.4 : .15) + .05 * g(), q: 11 });
    if (m === 'idle') { ini = t; return; }
    const dt = t - ini, f = dt / 1000;
    for (const [b, s, c, r] of redes) if (c === ch) manda({ e: 'ap', b, s: hex(s), c, x: 0, r });
    manda({ e: 'w', t, dt, ch, p: 0, d: ap.filter(a => a[2] === ch && !(a[0] === 'd8f15b998877' && (prova?.fase === 'sem' || prova?.fase === 'depois' && !prova.demoVoltou))).map(a => { let [u, d] = a[4](); if (prova && a[0] === 'd8f15b998877' || ping) u ||= 90; const s = u ? Math.round(a[3] + longe(a[0]) + 4 * g() + (seguindo ? anda : 0) + (prova?.fase === 'perto' && a[0] === 'd8f15b998877' ? 30 : 0)) : 0, surdo = a[0] === '5e42a1c0de01' && u > 5000;
      // Um deles imita celular: a placa lê pouco e conta pelas confirmações.
      return surdo ? [a[0], a[1], Math.round(u * f * .05), 1, Math.round(d * f), s, Math.round(u * f / PACOTE), 0, 0, 0] : [a[0], a[1], Math.round(u * f), Math.ceil(u * f / 900), Math.round(d * f), s]; }) });
    if (prova?.fase === 'depois' && ch === 6 && !prova.demoVoltou && segProva() > 5) { prova.demoVoltou = 1; manda({ e: 'j', t, ch, d: [['d8f15b998877', R1, 14, -44]] }); }
    if (prova?.fase === 'sem') prova.demoVoltou = 0;
    ini = t;
    if (m === 'scan') ch = roda ? roda[(roda.indexOf(ch) + 1) % roda.length] : ch % 13 + 1;
  }, 200);
  porta.enviar('HELLO'); estadoLigacao(true); preencherComodos(); atualizar(); desenharLan(); desenharChecks();
}
function sairDemo() {
  clearInterval(demoT); pararMedida(); $('#prova').close(); teste?.cancelar(); demo = false; porta = null; modo = 'idle'; bles.clear(); bleLigado = ''; if (localStorage.getItem('detector-ble')) setTimeout(ligarBle); seguindo = null; lanOcupada = tabletBusca = false; temTof = false;
  tof = { a: [], s: [], base: null, ligado: false }; $('#tofCaixa').replaceChildren();
  salvo = JSON.parse(reserva); bruto = reservaBruto; limparMemoria(); preencherComodos(); estadoLigacao(false); botoes(); desenharTof(); desenharLan(); desenharChecks(); atualizar();
}

// ------------------------------------------------------------ navegação
const ICONE = {
  radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 12 18.5 5.5"/>',
  luz: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  alvo: '<circle cx="12" cy="12" r="7"/><path d="M12 1v6M12 17v6M1 12h6M17 12h6"/>',
  rede: '<path d="M2 9Q12 0 22 9M5.5 13Q12 7 18.5 13M9 17Q12 14 15 17"/><circle cx="12" cy="20.5" r="1"/>',
  olho: '<path d="M2 12Q12 2 22 12 12 22 2 12Z"/><circle cx="12" cy="12" r="3.2"/>',
  folha: '<path d="M6 2h9l4 4v16H6ZM9 10h7M9 14h7M9 18h4"/>',
};
const TELAS = [['escutar', 'Radar', 'radar'], ['localizar', 'Localizar', 'alvo'], ['rede', 'Rede', 'rede'], ['olhar', 'Olhar', 'olho'], ['relatorio', 'Relatório', 'folha'], ['provocar', 'Avançado', 'luz']];
const META_ESCUTA = 120;
const suspeitos = () => [...ests.values()].map(e => [e, avaliar(e)]).filter(([, a]) => ['forte', 'suspeito'].includes(a.nivel)).sort((a, b) => b[1].pontos - a[1].pontos);
// O que já foi feito em um cômodo, de 0 a 1. Serve só de registro: nenhuma ferramenta depende de outra.
const FEITOS = [['escutar', 'Radar'], ['rede', 'Rede'], ['olhar', 'Olhar']];
function andamento(n = salvo.comodo) {
  const c = salvo.comodos[n] || { escuta: 0, testes: [], checks: {} }, porCanal = {};
  for (const t of c.testes) if (t.tipo === 'luz' && !t.alvo && (t.medidos ?? t.total)) porCanal[t.canal] = (porCanal[t.canal] || 0) + 1;
  return { escutar: Math.min(1, c.escuta / META_ESCUTA), provocar: Math.min(1, Math.max(0, ...Object.values(porCanal)) / RODADAS), rede: salvo.lan?.completa && !redeIsola(salvo.lan) ? 1 : 0, olhar: CHECKS.filter(([k]) => c.checks[k]).length / CHECKS.length };
}
$('#abas').append(...TELAS.map(([id, t, ic]) => { const b = el('button', { id: 'ir-' + id, onclick: () => abrir(id) }); b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONE[ic]}</svg>`; b.append(t); return b; }));
function abrir(id) {
  telaAtual = id;
  document.querySelectorAll('main>section').forEach(s => s.hidden = s.dataset.tela !== id);
  TELAS.forEach(([t]) => t === id ? $('#ir-' + t).setAttribute('aria-current', 'page') : $('#ir-' + t).removeAttribute('aria-current'));
  if (id !== 'localizar') luzPlaca();
  $('main').scrollTop = 0;
  if (id === 'provocar') telaProvocar();
  if (id === 'localizar') alvos();
  if (id === 'rede') { desenharLan(); $('#redes').replaceChildren(...[...new Set([...aps.values()].map(a => a.ssid).filter(Boolean))].map(s => el('option', { value: s }))); }
  if (id === 'olhar') { desenharChecks(); desenharTof(); }
  if (id === 'relatorio') telaRelatorio();
  $('#ir-' + id).scrollIntoView({ block: 'nearest', inline: 'center' });
  // Voltar ao radar retoma a escuta, a não ser que a pessoa tenha pausado.
  if (id === 'escutar') retomar();
  atualizar();
}
let pausado = false;
function retomar() { if (porta && $('#luz').classList.length > 1 && modo !== 'scan' && !pausado && !teste && !checando && !medindo && !prova && !lanOcupada) { seguindo = null; mandar('SCAN'); } }
function atualizar() {
  cuidarPing(); cuidarGiro();
  if (telaAtual === 'escutar') telaEscutar();
  if (telaAtual === 'localizar') telaLocalizar();
  if (telaAtual === 'olhar') telaTof();
  if (vist?.ini && naVistoria()) $('#vistTempo').textContent = tempoVist();
  $('#btVist').textContent = vist?.ini && !vist.fim ? 'Continuar vistoria' : 'Vistoria rápida';
  fichaViva(); recursos(); vigiar(); focarTutorial();
}
function recursos() {
  const v = [...ests.values()].filter(naLista).length, s = suspeitos().length;
  $('#recursos').hidden = !porta;
  $('#rAp').textContent = v; $('#rRd').textContent = aps.size; $('#rSu').textContent = s;
  $('#recursos').setAttribute('aria-label', `${v} aparelhos, ${aps.size} redes, ${s} para investigar`);
}
// O cristal do pylon enche conforme as etapas do cômodo são concluídas.
function pylon(k, id) {
  const y = 60 - 56 * k, n = el('span', { class: 'pylon' + (k >= 1 ? ' cheio' : ''), role: 'img', 'aria-label': `${Math.round(k * 4)} de 4 verificações` });
  n.innerHTML = `<svg viewBox="0 0 64 68"><clipPath id="py${id}"><rect x="0" y="${y}" width="64" height="68"/></clipPath><ellipse cx="32" cy="58" rx="22" ry="6" fill="#0b1424" stroke="#7d622a"/>
  <g fill="#24385c"><path d="M32 3 44 30 32 60 20 30Z"/><path d="M32 3 44 30 32 34Z" fill="#30486f"/><path d="M32 34 44 30 32 60Z" fill="#1b2c4a"/></g>
  <g clip-path="url(#py${id})"><path d="M32 3 44 30 32 60 20 30Z" fill="#5fd4f4"/><path d="M32 3 44 30 32 34Z" fill="#c9f3ff"/><path d="M32 34 44 30 32 60Z" fill="#2f9fd0"/></g>
  <path d="M10 40C12 26 20 22 24 21L23 27C19 29 16 33 16 40 20 47 44 47 48 40 48 33 45 29 41 27L40 21C44 22 52 26 54 40 48 54 16 54 10 40Z" fill="url(#ouroG)"/></svg>`;
  return n;
}
// ------------------------------------------------------------ transmissões e tutorial
const avisados = new Set();
function transmitir(t, acao) {
  const b = $('#transmissao');
  b.replaceChildren(observer(), el('p', {}, t), acao ? el('button', { class: 'bt', onclick: () => { b.hidden = true; acao[1](); } }, acao[0]) : null, el('button', { class: 'bt', 'aria-label': 'Fechar aviso', onclick: () => b.hidden = true }, '✕'));
  b.hidden = false;
  clearTimeout(transmitir.t); transmitir.t = setTimeout(() => b.hidden = true, acao ? 20000 : 9000);
}
// Registros de outro dia podem ser de outro lugar: pergunta uma vez se é para começar do zero.
let perguntouLugar = false;
function lugarNovo() {
  const q = [...Object.values(salvo.comodos).flatMap(c => c.testes.map(t => t.quando)), ...Object.values(salvo.eventos).map(g => g.l.at(-1).fim), salvo.lan?.quando || 0].filter(Boolean);
  if (perguntouLugar || demo || !q.length || Date.now() - Math.max(...q) < 12 * 3600e3) return false;
  perguntouLugar = true;
  transmitir('Há registros de ' + new Date(Math.max(...q)).toLocaleDateString('pt-BR') + '. Está em outro lugar?', ['Começar do zero', () => $('#btZerar').click()]);
  return true;
}
function vigiar() {
  if (teste || medindo || prova || tutorial || !porta || lugarNovo()) return;
  for (const [e, a] of suspeitos()) if (a.nivel === 'forte' && !avisados.has(e.mac)) { avisados.add(e.mac); return transmitir(`Indício forte: ${nomeDe(e.mac)}. Pode ser uma unidade camuflada.`, ['Ver', () => ficha(e.mac)]); }
}
const PASSOS = [
  ['escutar', '.radar svg.tela', 'En Taro Adun!', 'Eu sou o Observer e fico no centro. Quanto mais perto de mim, mais forte é o sinal.'],
  ['escutar', '#lista .lin', 'Toque em um aparelho', 'Você vê os detalhes, dá um nome a ele e abre qualquer teste dali mesmo.'],
  ['escutar', '#abas', 'Use na ordem que quiser', 'Cada ferramenta funciona sozinha. Os testes mais longos ficam em Avançado.'],
  ['provocar', '#provaObj', 'Desconfiou de um objeto?', 'Desligue e religue o objeto. Se ele tiver Wi-Fi, eu vejo quem some e quem volta.'],
  ['localizar', '.duas .cx', 'Quente ou frio', 'Ande com a placa. A luz colorida dela vai do azul ao vermelho perto do aparelho.'],
  ['olhar', '#checks .check', 'Não pule este', 'Câmera com cartão SD não transmite. Só a busca com lanterna encontra.'],
];
let tutorial = null;
function iniciarTutorial() {
  if (teste || tutorial) return;
  tutorial = { i: 0, minhaDemo: false };
  if (!porta) { entrarDemo(); tutorial.minhaDemo = true; }
  $('#transmissao').hidden = true; $('#gaveta').close();
  for (const s of ['header', '#abas', 'main']) $(s).inert = true;
  $('#tutorial').hidden = false;
  passo(0);
}
function passo(i) {
  if (i < 0) return;
  if (i >= PASSOS.length) return fecharTutorial();
  tutorial.i = i;
  const [tela, , titulo, texto] = PASSOS[i];
  if (telaAtual !== tela) abrir(tela);
  $('#tutTitulo').textContent = titulo; $('#tutTexto').textContent = texto;
  $('#tutConta').textContent = `${i + 1} de ${PASSOS.length}`;
  $('#tutVoltar').disabled = i === 0;
  $('#tutProx').textContent = i === PASSOS.length - 1 ? 'Concluir' : 'Próximo';
  alvoTutorial()?.scrollIntoView({ block: 'center' });
  focarTutorial();
  $('#tutProx').focus();
}
const alvoTutorial = () => $(PASSOS[tutorial.i][1]);
function focarTutorial() {
  if (!tutorial) return;
  const foco = $('#tutFoco'), cx = $('#tutCaixa'), n = alvoTutorial(), W = innerWidth, H = innerHeight;
  if (!n || !n.getClientRects().length) { foco.style.cssText = `left:${W / 2}px;top:${H / 2}px;width:0;height:0`; return; }
  const r = n.getBoundingClientRect(), hc = cx.offsetHeight + 36;
  const x0 = Math.max(6, r.left - 8), x1 = Math.min(W - 6, r.right + 8), y0 = Math.max(6, r.top - 8), y1 = Math.min(H - 6, r.bottom + 8);
  foco.style.cssText = `left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px`;
  // A caixa vai para onde cobre menos o que está sendo explicado.
  const emBaixo = Math.max(0, y1 - (H - hc)), emCima = Math.max(0, hc - y0);
  cx.classList.toggle('alto', emCima < emBaixo);
}
function fecharTutorial() {
  const minha = tutorial.minhaDemo;
  tutorial = null;
  $('#tutorial').hidden = true;
  for (const s of ['header', '#abas', 'main']) $(s).inert = false;
  if (minha && demo) sairDemo();
  abrir('escutar');
}
$('#tutProx').onclick = () => passo(tutorial.i + 1);
$('#tutVoltar').onclick = () => passo(tutorial.i - 1);
$('#tutPular').onclick = fecharTutorial;
$('#btTutorial').onclick = iniciarTutorial;
$('#iniTut').onclick = iniciarTutorial;
addEventListener('keydown', e => { if (tutorial && e.key === 'Escape') fecharTutorial(); });
addEventListener('resize', focarTutorial);
$('main').addEventListener('scroll', focarTutorial);

function botoes() {
  document.body.classList.toggle('scan', modo !== 'idle');
  $('#btVarrer').textContent = modo === 'scan' ? 'Pausar' : 'Retomar';
}
function preencherComodos() { $('#comodo').replaceChildren(...COMODOS.map(c => el('option', { value: c }, c))); $('#comodo').value = salvo.comodo; }

$('#btInicio').onclick = () => abrir('escutar');
$('#iniIr').onclick = conectar;
$('#fRede').onchange = e => { vista.rede = e.target.value; ordemEm = 0; e.target.blur(); telaEscutar(); };
document.querySelectorAll('#fQuais button').forEach(b => b.onclick = () => { vista.quais = b.dataset.v; ordemEm = 0; telaEscutar(); });
$('#gaveta').onclick = e => { if (e.target === $('#gaveta')) e.target.close(); };
$('#gaveta').onclose = () => { fichaMac = null; atualizar(); };
$('#iniDemo').onclick = () => entrarDemo();
$('#comodo').onchange = e => { salvo.comodo = e.target.value; salvar(); if (telaAtual === 'provocar') telaProvocar(); if (telaAtual === 'olhar') desenharChecks(); atualizar(); };
$('#btConectar').onclick = conectar;
$('#btDemo').onclick = () => demo ? sairDemo() : entrarDemo();
$('#btVarrer').onclick = () => { if (lanOcupada) return alertar('Espere a busca na rede terminar.'); pausado = modo === 'scan'; seguindo = null; mandar(pausado ? 'STOP' : 'SCAN'); };
$('#btTeste').onclick = () => rodarTeste('luz', canalTeste);
$('#btControle').onclick = () => rodarTeste('controle', canalTeste);
$('#btPres').onclick = () => rodarPresenca($('#presOnde').value === 'varios' ? 0 : canalTeste, +$('#presEspera').value);
$('#presOnde').onchange = () => ondeEscolhido = true;
$('#btCtlPres').onclick = () => rodarPresenca(canalTeste, +$('#presEspera').value, 'presControle');
$('#btTesteSom').onclick = () => rodarPresenca(canalTeste, +$('#somEspera').value, 'som');
let amostra = null;
$('#btOuvirSom').onclick = async () => { audio ||= new AudioContext(); await audio.resume(); try { amostra?.stop(); } catch (e) {} amostra = tocarSons(); };
$('#btRecomecar').onclick = recomecar;
$('#btInv').onclick = abrirInventario;
// Só o radar volta a varrer sozinho: em Localizar, a placa já está presa no canal do aparelho.
const fechouMedida = () => {
  const media = !!medindo;
  pararMedida();
  // Se ainda passeia pela lista curta de canais, volta para todos.
  if (telaAtual !== 'localizar' && porta && !muda && !pausado && !teste && !lanOcupada && (media || modo !== 'scan' || curta)) mandar('SCAN');
  curta = false; atualizar();
};
$('#inventario').onclose = $('#vistoria').onclose = fechouMedida;
$('#btTomada').onclick = () => abrirProva('tomada', alvoTeste);
$('#btEncostar').onclick = () => abrirProva('encostar');
$('#prova').onclose = () => { if ($('#prova').open) return; clearInterval(prova?.passo); const ouviu = prova && prova.fase !== 'inicio'; prova = null; if (ouviu && porta && !muda && (!seguindo || ehBle(seguindo))) mandar('SCAN'); curta = false; if (telaAtual === 'provocar') telaProvocar(); };
$('#btVist').onclick = abrirVist;
$('#btTablet').onclick = buscarTablet;
$('#btBle').onclick = ligarBle;
$('#btLonge').onclick = () => medirAqui(false);
$('#btPerto').onclick = () => medirAqui(true);
document.querySelectorAll('#fRadio button').forEach(b => b.onclick = () => { vista.radio = b.dataset.v; vista.rede = ''; ordemEm = 0; if (vista.radio === 'ble' && bleLigado !== 'on') ligarBle(); telaEscutar(); });
$('#btMov').onclick = () => rodarTeste('movimento', canalTeste);
$('#btParar').onclick = () => teste?.cancelar();
$('#btSeguir').onclick = seguir;
$('#btGirar').onclick = () => { girar(); cuidarGiro(); };
$('#btPing').onclick = () => { pingQuer = !ping; if (pingQuer && !quemPingar(seguindo)) podeTablet() && buscarTablet(); cuidarPing(); };
$('#btTestarEste').onclick = () => emissor($('#alvo').value) ? testarEste($('#alvo').value) : alertar('Escolha um aparelho que o radar já tenha ouvido.');
$('#alvoTeste').onchange = e => { alvoTeste = e.target.value; e.target.blur(); telaProvocar(); };
$('#btLuz').onclick = () => { luzLigada = !luzLigada; $('#btLuz').textContent = luzLigada ? 'Luz da placa ligada' : 'Luz da placa desligada'; $('#btLuz').setAttribute('aria-pressed', luzLigada); if (!luzLigada) luzPlaca(); };
$('#btCoberto').onclick = () => {
  const e = ests.get(alvoTeste || $('#alvo').value);
  if (!e) return alertar('Escolha o aparelho em Testar, no alto da tela.');
  if (!Analise.decidir(comodo().testes, e.mac, e.ch).luz) return alertar('Falta com o que comparar. Rode antes o teste de luz neste cômodo, com o objeto descoberto.');
  if (!$('#objeto').value.trim()) { $('#objeto').focus(); return alertar('Escreva qual é o objeto, para não misturar com outro.'); }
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
$('#btDados').onclick = () => bruto.length || Object.values(salvo.comodos).some(c => c.objetos?.length) ? exportarDados() : alertar('Ainda não há testes para exportar.');
$('#btZerar').onclick = () => {
  const d = $('#ficha');
  d.replaceChildren(el('h2', {}, 'Apagar todos os registros?'), el('p', { class: 'sec', style: 'margin:8px 0 16px' }, 'Isso apaga testes, anotações, radar, resultados da rede, nomes e aparelhos marcados como seus. Não dá para desfazer.'),
    el('div', { class: 'acoes' }, el('button', { class: 'bt perigo', onclick: () => { salvo = novo(); bruto = []; if (!demo) { localStorage.removeItem(CHAVE); localStorage.removeItem(CHAVE_BRUTO); } limparRadar(); preencherComodos(); desenharLan(); desenharChecks(); d.close(); telaRelatorio(); atualizar(); } }, 'Apagar tudo'), el('button', { class: 'bt', onclick: () => d.close() }, 'Cancelar')));
  d.showModal();
};
setInterval(atualizar, 1000);
setInterval(conferirPlaca, 1000);
setInterval(bipe, 50);
preencherComodos(); estadoLigacao(false); botoes(); desenharTof(); abrir('escutar');
if (window.Android) document.body.classList.add('app');
window.Android?.pronto();
if (localStorage.getItem('detector-ble')) ligarBle();
