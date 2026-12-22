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

  // Maior correlação, entre os atrasos possíveis, da luz com o tráfego.
  function combinar(z, dp, seq) {
    let melhor = { r: -1, atraso: 0 };
    for (let a = 0; a <= ATRASO_MAX; a++) {
      let soma = 0;
      for (let k = 0; k < SIMBOLOS; k++) {
        const sinal = seq[k] ? 1 : -1;
        for (let i = 0; i < POR_SIMBOLO; i++) soma += sinal * z[k * POR_SIMBOLO + i + a];
      }
      const r = dp[a] ? soma / (PONTOS * dp[a]) : 0;
      if (r > melhor.r) melhor = { r, atraso: a };
    }
    return melhor;
  }

  // bytes: um valor por segundo, com PONTOS + ATRASO_MAX posições.
  function testar(bytes, seq, sorteios = 3000, rnd = Math.random) {
    const total = bytes.reduce((a, b) => a + b, 0);
    if (total < 4000 || bytes.length < PONTOS + ATRASO_MAX) return { suficiente: false, p: 1, r: 0, atraso: 0, razao: 1, total };
    const x = bytes.map(b => Math.log(1 + b / 400));
    const m = x.reduce((a, b) => a + b, 0) / x.length;
    const z = x.map(v => v - m);
    const dp = [];
    for (let a = 0; a <= ATRASO_MAX; a++) {
      let s = 0, q = 0;
      for (let i = 0; i < PONTOS; i++) { s += z[i + a]; q += z[i + a] ** 2; }
      dp.push(Math.sqrt(Math.max(0, q / PONTOS - (s / PONTOS) ** 2)));
    }
    const real = combinar(z, dp, seq);
    let iguais = 0;
    for (let i = 0; i < sorteios; i++) if (combinar(z, dp, sortear(rnd)).r >= real.r - 1e-9) iguais++;
    let on = 0, off = 0;
    for (let k = 0; k < SIMBOLOS; k++) for (let i = 0; i < POR_SIMBOLO; i++) {
      const b = bytes[k * POR_SIMBOLO + i + real.atraso];
      if (seq[k]) on += b; else off += b;
    }
    return { suficiente: true, p: (iguais + 1) / (sorteios + 1), r: real.r, atraso: real.atraso, razao: (on + 1) / (off + 1), total };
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
  return { disparos, acaso, presenca, melhorAtraso, testavel, vereditoPresenca, SIMBOLOS, POR_SIMBOLO, ATRASO_MAX, PONTOS, sortear, testar, veredito, juntar };
})();
if (typeof module !== 'undefined') module.exports = Analise;
