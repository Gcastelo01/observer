// Estatística da "armadilha de luz". Sem dependência de tela, para poder ser testada à parte.
// Ideia: a sequência acende/apaga é sorteada. Se um aparelho não vê a luz, o tráfego dele
// não tem como combinar com ESTA sequência mais do que com outras sorteadas do mesmo jeito.
const Analise = (() => {
  const SIMBOLOS = 16;      // 16 trechos de 4 s = 64 s
  const POR_SIMBOLO = 4;    // 1 ponto por segundo
  const ATRASO_MAX = 3;     // a câmera pode demorar até 3 s para refletir a cena no tráfego
  const PONTOS = SIMBOLOS * POR_SIMBOLO;

  function sortear(rnd = Math.random) {
    for (;;) {
      const s = Array.from({ length: SIMBOLOS }, (_, i) => (i < SIMBOLOS / 2 ? 1 : 0));
      for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
      let maior = 1, atual = 1;
      for (let i = 1; i < s.length; i++) { atual = s[i] === s[i - 1] ? atual + 1 : 1; maior = Math.max(maior, atual); }
      if (maior <= 3) return s;
    }
  }

  // Todas as 6.344 sequências que o sorteio pode gerar. Comparar com todas dá sempre o mesmo resultado.
  let todas = null;
  function sequencias() {
    if (todas) return todas;
    todas = [];
    const s = [];
    (function monta(uns, corrida) {
      if (s.length === SIMBOLOS) { todas.push(Int8Array.from(s, v => v ? 1 : -1)); return; }
      for (const v of [0, 1]) {
        const c = s.length && s[s.length - 1] === v ? corrida + 1 : 1;
        if (c > 3 || (v ? uns === SIMBOLOS / 2 : s.length - uns === SIMBOLOS / 2)) continue;
        s.push(v); monta(uns + v, c); s.pop();
      }
    })(0, 0);
    return todas;
  }

  // Compara a luz com o tráfego, em todos os atrasos possíveis, e conta quantas outras sequências combinariam tão bem.
  // bytes: um valor por segundo, com PONTOS + ATRASO_MAX posições.
  function testar(bytes, seq) {
    const total = bytes.reduce((a, b) => a + b, 0);
    if (total < 4000 || bytes.length < PONTOS + ATRASO_MAX) return { suficiente: false, p: 1, r: 0, atraso: 0, razao: 1, total };
    const x = bytes.map(b => Math.log(1 + b / 400)), m = x.reduce((a, b) => a + b, 0) / x.length;
    const blocos = [];
    for (let a = 0; a <= ATRASO_MAX; a++) {
      let s = 0, q = 0;
      const b = new Float64Array(SIMBOLOS);
      for (let i = 0; i < PONTOS; i++) { const v = x[i + a] - m; s += v; q += v * v; b[Math.floor(i / POR_SIMBOLO)] += v; }
      const dp = Math.sqrt(Math.max(0, q / PONTOS - (s / PONTOS) ** 2));
      blocos.push(dp > 1e-9 ? b.map(v => v / (PONTOS * dp)) : new Float64Array(SIMBOLOS));
    }
    const combinar = sinais => {
      let r = -1, atraso = 0;
      for (let a = 0; a <= ATRASO_MAX; a++) { let c = 0; for (let k = 0; k < SIMBOLOS; k++) c += sinais[k] * blocos[a][k]; if (c > r) { r = c; atraso = a; } }
      return { r, atraso };
    };
    const real = combinar(seq.map(v => v ? 1 : -1)), ref = sequencias();
    let iguais = 0;
    for (const s of ref) if (combinar(s).r >= real.r - 1e-9) iguais++;
    let on = 0, off = 0;
    for (let k = 0; k < SIMBOLOS; k++) for (let i = 0; i < POR_SIMBOLO; i++) {
      const b = bytes[k * POR_SIMBOLO + i + real.atraso];
      if (seq[k]) on += b; else off += b;
    }
    return { suficiente: true, p: iguais / ref.length, r: real.r, atraso: real.atraso, razao: (on + 1) / (off + 1), total };
  }

  // Divide pelo tempo realmente ouvido, para uma janela perdida não parecer queda de tráfego.
  // ouvido: ms ouvidos em cada fração de duração bin. Se a perda foi grande, ou diferente entre luz e pausa, não vale.
  function exposicao(ouvido, seq, bin) {
    const f = ouvido.map(v => Math.min(1.5, v / bin)), media = a => a.reduce((x, y) => x + y, 0) / a.length;
    const on = [], off = [];
    f.slice(0, PONTOS).forEach((v, i) => (seq[Math.floor(i / POR_SIMBOLO)] ? on : off).push(Math.min(1, v)));
    return { valida: media(f) > .85 && f.filter(v => v < .3).length <= 2 && Math.abs(media(on) - media(off)) < .06, taxa: b => b.map((v, i) => f[i] < .3 ? null : v / (f[i] * bin / 1000)) };
  }

  // Quanto mais aparelhos testados ao mesmo tempo, mais rigoroso o limite.
  function veredito(t, testados) {
    if (!t.suficiente) return 'pouco';
    const p = Math.min(1, t.p * Math.max(1, testados));
    if (p < 0.01 && t.razao > 1.1) return 'reagiu';
    if (p < 0.08 && t.razao > 1.05) return 'talvez';
    return 'nao';
  }
  // Método de Fisher: junta os valores p de rodadas independentes em um só.
  function juntar(ps) {
    const m = -ps.reduce((a, p) => a + Math.log(p), 0);
    let termo = 1, soma = 1;
    for (let i = 1; i < ps.length; i++) { termo *= m / i; soma += termo; }
    return ps.length ? Math.min(1, Math.exp(-m) * soma) : 1;
  }
  // Teste de presença, para câmeras que só transmitem quando veem alguém.
  // Um disparo é um envio forte que começa depois de um tempo de silêncio.
  // taxas: bytes por segundo em cada fração de tempo, ou null quando a placa não ouviu aquele canal.
  function disparos(taxas, limite, silencio) {
    const d = [];
    let ultimo = -Infinity;
    taxas.forEach((v, i) => { if (v == null || v <= limite) return; if (i - ultimo > silencio) d.push(i); ultimo = i; });
    return d;
  }
  // Teste exato: chance de os disparos caírem por acaso em k ou mais das K entradas,
  // sabendo que houve T trechos com disparo em um total de N trechos.
  function acaso(k, K, T, N) {
    const c = (n, r) => { if (r < 0 || r > n) return 0; let x = 1; for (let i = 1; i <= r; i++) x *= (n - r + i) / i; return x; };
    let p = 0;
    for (let i = k; i <= Math.min(K, T); i++) p += c(K, i) * c(N - K, T - i);
    return Math.min(1, p / c(N, T));
  }
  // janelas: { ini, fim, dentro } em frações. Conta em quantas houve disparo.
  function presenca(disp, janelas) {
    const r = { k: 0, K: 0, h: 0, H: 0 };
    for (const j of janelas) { const houve = disp.some(i => i >= j.ini && i < j.fim); if (j.dentro) { r.K++; r.k += houve; } else { r.H++; r.h += houve; } }
    return { ...r, p: acaso(r.k, r.K, r.k + r.h, r.K + r.H) };
  }
  // O envio pode vir na hora ou depois do clipe pronto. Fica o melhor atraso, corrigido pelo número de tentativas.
  function melhorAtraso(l) {
    const ps = l.map(r => acaso(r.k, r.K, r.k + r.h, r.K + r.H)), i = ps.indexOf(Math.min(...ps)), { k, K, h, H } = l[i];
    return { k, K, h, H, i, p: Math.min(1, ps[i] * l.length) };
  }
  // Só pesa na correção quem disparou o bastante para poder dar resultado.
  const testavel = a => a.l.some(r => acaso(Math.min(r.K, r.k + r.h), r.K, r.k + r.h, r.K + r.H) < .05);
  function vereditoPresenca(r, testados) {
    const p = Math.min(1, r.p * Math.max(1, testados));
    return p < .01 ? 'reagiu' : p < .08 ? 'talvez' : 'nao';
  }
  // O teste de presença inteiro, sem tela e sem saber a marca de ninguém: só entram bytes por segundo.
  const RODADAS = 3, ATRASOS = [0, 30], ENTRADAS = 3, DENTRO = 25, SAIR = 15, FINAL = 60;   // segundos
  function planoPresenca(espera, rnd = Math.random) {
    const fases = [];
    let fim = 0;
    for (let i = 0; i < ENTRADAS; i++) {
      const fora = SAIR + Math.round(espera * (1 + .5 * rnd()));
      fases.push({ ini: fim, fim: fim + fora, n: i + 1 }, { ini: fim + fora, fim: fim + fora + DENTRO, dentro: true, n: i + 1 });
      fim += fora + DENTRO;
    }
    fases.push({ ini: fim, fim: fim += FINAL, final: true });
    // Para cada atraso possível: trechos logo após a entrada, e trechos do mesmo tamanho com o cômodo vazio.
    const jogos = ATRASOS.map(g => fases.flatMap((f, i) => {
      if (f.final) return [];
      if (f.dentro) return [{ ini: f.ini + g, fim: f.ini + g + DENTRO, dentro: true }];
      const v = [];
      for (let a = f.ini + SAIR + (i ? g : 0); a + DENTRO <= f.fim; a += DENTRO) v.push({ ini: a, fim: a + DENTRO });
      return v;
    }));
    return { fases, jogos, fim, vazio: jogos.map(j => presenca([], j)) };
  }
  // dados: endereço -> { ch, env, sub }, em bytes por segundo de teste. env só tem as janelas em que ele enviou mais do que recebeu.
  // ouvido: canal -> fração de cada segundo em que a placa estava ouvindo.
  function julgarPresenca(dados, ouvido, plano, fixo) {
    const r = [...dados].map(([mac, d]) => {
      const o = ouvido.get(d.ch), por = b => b.map((v, i) => o[i] > 0 ? v / Math.max(o[i], .15) : null), tx = por(d.env), tudo = por(d.sub);
      // Quem já transmite o tempo todo só conta quando passa bem do seu próprio normal.
      const fora = tx.filter((v, i) => v != null && plano.fases.some(f => !f.dentro && i >= f.ini + SAIR && i < f.fim)).sort((a, b) => a - b);
      const l = plano.jogos.map(j => presenca(disparos(tx, Math.max(2500, 2.5 * (fora[fora.length >> 1] || 0)), 10), j));
      const bytes = plano.jogos[0].map(j => { const c = tudo.slice(j.ini, j.fim).filter(v => v != null); return c.length ? c.reduce((a, b) => a + b, 0) / c.length : 0; });
      return { mac, tx, l, pa: fixo ? posto(bytes, plano.jogos[0].map(j => !!j.dentro)) : 0, ...melhorAtraso(l) };
    });
    const total = Math.max(1, r.filter(testavel).length), ouvidos = r.length;
    // Aviso pequeno só chega a "talvez": qualquer troca de dados do aparelho pode imitar.
    for (const a of r) { a.v = vereditoPresenca(a, total); if (a.v === 'nao' && a.pa && a.pa * ouvidos < .05) { a.v = 'talvez'; a.aviso = true; } }
    r.sort((a, b) => (b.v !== 'nao') - (a.v !== 'nao') || a.p - b.p || b.k - a.k);
    return { aparelhos: r, total, ouvidos };
  }

  // Aviso pequeno demais para contar como disparo: compara os bytes de cada trecho, por posição na ordem.
  // Exato para uma rodada: chance de K trechos sorteados somarem posições tão altas.
  function posto(valores, dentro) {
    const N = valores.length, K = dentro.filter(Boolean).length;
    if (!K || K === N) return 1;
    const rk = valores.map(v => valores.filter(w => w < v).length * 2 + valores.filter(w => w === v).length - 1);   // empates dividem a posição
    const alvo = rk.reduce((s, r, i) => s + (dentro[i] ? r : 0), 0);
    const n = Array.from({ length: K + 1 }, () => new Map());
    n[0].set(0, 1);
    for (const r of rk) for (let k = K; k > 0; k--) for (const [s, q] of n[k - 1]) n[k].set(s + r, (n[k].get(s + r) || 0) + q);
    let tot = 0, ig = 0;
    for (const [s, q] of n[K]) { tot += q; if (s >= alvo) ig += q; }
    return ig / tot;
  }

  // Única regra de decisão, usada no radar, na ficha e no relatório. Olha um cômodo só e nunca mistura canais.
  function decidir(testes, mac, canal) {
    const de = tipo => testes.filter(t => t.tipo === tipo).map(t => ({ t, a: t.aparelhos.find(x => x.mac === mac) }));
    const com = l => l.filter(x => x.a), media = l => l.reduce((x, y) => x + y, 0) / l.length;
    const r = { luz: 0, reagiu: 0, talvez: 0, controle: 'ausente', mov: 0, movFeito: false, pres: 0, presTalvez: 0, entradas: 0, viu: 0, queda: 'sem', cobertas: 0, forte: false };
    // Luz: junta as rodadas de um canal, fica com o canal que tem mais rodadas dele.
    const porCanal = {};
    for (const x of com(de('luz'))) (porCanal[x.t.canal] ||= []).push(x);
    const luz = Object.values(porCanal).sort((a, b) => b.length - a.length)[0] || [];
    if (luz.length) {
      const c = luz[0].t.canal, alvos = new Set(testes.filter(t => t.tipo === 'luz' && t.canal === c).flatMap(t => t.aparelhos.map(a => a.mac))).size;
      const ctl = com(de('controle').filter(x => x.t.canal === c));
      r.controle = !ctl.length ? 'ausente' : ctl.some(x => x.a.v === 'reagiu') ? 'reagiu' : 'limpo';
      r.luz = luz.length;
      if (r.controle !== 'reagiu') {
        r.reagiu = luz.filter(x => x.a.v === 'reagiu').length; r.talvez = luz.filter(x => x.a.v === 'talvez').length;
        const razao = Math.exp(media(luz.map(x => Math.log(x.a.razao))));
        r.luzForte = luz.length >= RODADAS && razao > 1.05 && juntar(luz.map(x => x.a.p)) * alvos < .002;
      }
      // Objeto coberto: só vale a queda do efeito, medida no mesmo canal e repetida. "Não reagiu" sozinho não prova nada.
      const cob = com(de('coberto').filter(x => x.t.canal === c)), obj = cob.at(-1)?.t.obj || '', mesmos = cob.filter(x => (x.t.obj || '') === obj);
      if (mesmos.length) {
        const A = luz.map(x => Math.log(x.a.razao)), C = mesmos.map(x => Math.log(x.a.razao));
        r.obj = obj; r.cobertas = C.length;
        r.queda = mesmos.at(-1).a.v === 'reagiu' || media(C) > media(A) * .5 ? 'nao' : C.length < RODADAS || A.length < RODADAS ? 'pouco' : Math.max(...C) < Math.min(...A) ? 'caiu' : 'nao';
      }
    }
    for (const { a } of com(de('movimento'))) { r.movFeito = true; if (a.v === 'reagiu') r.mov++; }
    const pr = ATRASOS.map(() => ({ k: 0, K: 0, h: 0, H: 0 })), avisos = [];
    let n = 0, junto = 1, ouvidos = 1;
    for (const { t, a } of de('presenca')) {
      // Rodada em que ele ficou calado também entra na soma, se a placa estava no canal dele.
      if (!a && t.canal && t.canal !== canal) continue;
      pr.forEach((q, i) => { const o = a?.l[i] || t.vazio[i]; for (const z of ['k', 'K', 'h', 'H']) q[z] += o[z]; });
      n++; junto = Math.max(junto, t.total);
      if (a?.pa) { avisos.push(a.pa); ouvidos = Math.max(ouvidos, t.ouvidos || 1); }
      if (a?.v === 'reagiu') r.pres++;
      if (a?.v === 'talvez') r.presTalvez++;
    }
    if (n) {
      const m = melhorAtraso(pr);
      r.entradas = m.K; r.viu = m.k; r.nPres = n;
      // Forte exige mais de um teste, para não confiar em uma coincidência só.
      r.presForte = n > 1 && m.p * n * junto < .002;
      r.aviso = avisos.length > 1 && juntar(avisos) * ouvidos * n < .01;
    }
    r.forte = !!(r.luzForte || r.presForte);
    r.pontos = (r.presForte ? 60 : r.pres ? 40 : r.aviso ? 30 : r.presTalvez ? 15 : 0) + (r.luzForte ? 60 : r.reagiu ? 40 : r.talvez ? 15 : 0) + (r.mov ? 30 : 0);
    r.porques = [
      r.presForte ? `transmitiu em ${r.viu} de ${r.entradas} entradas suas` : r.pres ? 'transmitiu quando você entrou' : r.aviso ? 'mandou mais dados sempre que você entrou' : r.presTalvez ? 'talvez tenha transmitido quando você entrou' : '',
      r.luzForte ? `acompanhou a luz em ${r.luz} rodadas somadas` + (r.controle === 'ausente' ? ', falta o controle' : '') : r.reagiu ? `reagiu à luz em ${r.reagiu} de ${r.luz} rodadas` : r.talvez ? 'talvez tenha reagido à luz' : '',
      r.controle === 'reagiu' ? 'reagiu também sem luz, então o teste de luz não vale' : '',
      r.mov ? 'transmitiu mais quando você se mexeu' : '',
      r.queda === 'caiu' && r.luzForte ? `reagiu menos nas ${r.cobertas} rodadas com o objeto coberto` : ''].filter(Boolean);
    return r;
  }

  return { RODADAS, ATRASOS, ENTRADAS, SAIR, planoPresenca, julgarPresenca, decidir, posto, exposicao, sequencias, disparos, acaso, presenca, melhorAtraso, testavel, vereditoPresenca, SIMBOLOS, POR_SIMBOLO, ATRASO_MAX, PONTOS, sortear, testar, veredito, juntar };
})();
if (typeof module !== 'undefined') module.exports = Analise;
