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
      for (let a = 0; a <= ATRASO_MAX; a++) { let c = 0; for (let k = 0; k < SIMBOLOS; k++) c += sinais[k] * blocos[a][k]; if (c > r + 1e-9) { r = c; atraso = a; } }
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
  // ---------------------------------------------------------------- presença
  // Para câmera que só transmite quando vê alguém. Não sabe a marca de ninguém: só entram bytes por segundo.
  // Como as entradas são sorteadas, a pergunta é: em quantas das outras agendas possíveis este mesmo tráfego
  // combinaria tão bem? Assim, um aparelho que transmite de tempos em tempos não passa por câmera.
  const ENTRADAS = 4, DENTRO = 25, SAIR = 15, FINAL = 60, SORTEIO = 60, ATRASO_ENTRADA = 50, LARGURAS = [5, 12, 25], AGENDAS = 4000;   // segundos

  // A duração é fixa, para a série não depender do sorteio.
  const duracaoPresenca = espera => ENTRADAS * (SAIR + espera + SORTEIO + DENTRO) + FINAL;
  function agenda(espera, rnd) {
    const e = [];
    let t = 0;
    for (let i = 0; i < ENTRADAS; i++) { t += SAIR + espera + Math.floor(rnd() * (SORTEIO + 1)); e.push(t); t += DENTRO; }
    return e;
  }
  function planoPresenca(espera, rnd = Math.random) {
    const entradas = agenda(espera, rnd), fases = [], fim = duracaoPresenca(espera);
    let t = 0;
    entradas.forEach((e, i) => { fases.push({ ini: t, fim: e, n: i + 1 }, { ini: e, fim: e + DENTRO, dentro: true, n: i + 1 }); t = e + DENTRO; });
    fases.push({ ini: t, fim, final: true });
    return { espera, entradas, fases, fim };
  }
  // Sorteio com semente fixa: o mesmo dado dá sempre o mesmo resultado.
  const semente = a => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const guardadas = new Map();
  function agendas(espera) {
    if (!guardadas.has(espera)) { const r = semente(7); guardadas.set(espera, Array.from({ length: AGENDAS }, () => agenda(espera, r))); }
    return guardadas.get(espera);
  }

  // Um disparo é um envio forte que começa depois de silêncio observado. Tempo sem escuta (null) não vale como silêncio.
  function disparos(taxas, limite, silencio, minimo) {
    const d = [];
    let quietos = [];
    taxas.forEach((v, i) => {
      if (v == null) return;
      quietos = quietos.filter(q => i - q <= silencio);
      if (v > limite) { if (quietos.length >= minimo) d.push(i); quietos = []; } else quietos.push(i);
    });
    return d;
  }

  // Para cada largura de janela, o maior número de entradas seguidas de disparo com um mesmo atraso.
  function encaixe(marca, entradas, saida) {
    for (let w = 0; w < LARGURAS.length; w++) {
      const m = marca[w];
      let melhor = 0, qual = 0;
      for (let a = 0; a <= ATRASO_ENTRADA && melhor < ENTRADAS; a++) { let c = 0; for (let i = 0; i < ENTRADAS; i++) c += m[entradas[i] + a]; if (c > melhor) { melhor = c; qual = a; } }
      saida[w] = melhor; saida[w + LARGURAS.length] = qual;
    }
    return saida;
  }
  function pPresenca(disp, plano) {
    const W = LARGURAS.length, ref = agendas(plano.espera), todas = new Uint8Array(ref.length * W), tmp = new Uint8Array(2 * W);
    // marca[w][i] = 1 se algum disparo cai entre i e i + largura.
    const marca = LARGURAS.map(L => { const m = new Uint8Array(plano.fim + ATRASO_ENTRADA + 1); for (const d of disp) for (let i = Math.max(0, d - L + 1); i <= d; i++) m[i] = 1; return m; });
    const real = encaixe(marca, plano.entradas, new Uint8Array(2 * W)), conta = LARGURAS.map(() => Array(ENTRADAS + 2).fill(0));
    ref.forEach((e, n) => { encaixe(marca, e, tmp); for (let w = 0; w < W; w++) { todas[n * W + w] = tmp[w]; conta[w][tmp[w]]++; } });
    // Quanto cada contagem é rara em cada largura; depois a melhor largura, comparada com a melhor das outras agendas.
    const rara = conta.map(n => { for (let c = ENTRADAS; c >= 0; c--) n[c] += n[c + 1]; return n.map(v => (v + 1) / (ref.length + 1)); });
    let alvo = 1, w0 = 0, iguais = 1;
    for (let w = 0; w < W; w++) if (rara[w][real[w]] < alvo) { alvo = rara[w][real[w]]; w0 = w; }
    for (let n = 0; n < ref.length; n++) for (let w = 0; w < W; w++) if (rara[w][todas[n * W + w]] <= alvo + 1e-12) { iguais++; break; }
    return { k: real[w0], K: ENTRADAS, atraso: real[w0 + W], largura: LARGURAS[w0], p: iguais / (ref.length + 1) };
  }
  // Aviso pequeno demais para contar como disparo: soma os dados logo após cada entrada e compara com as outras agendas.
  function pAviso(tx, plano) {
    const ac = new Float64Array(plano.fim + 1), n = new Float64Array(plano.fim + 1);
    tx.forEach((v, i) => { ac[i + 1] = ac[i] + (v || 0); n[i + 1] = n[i] + (v != null); });
    const soma = es => es.reduce((s, e) => { const f = Math.min(plano.fim, e + DENTRO); return s + Math.log(1 + (ac[f] - ac[e]) / Math.max(1, n[f] - n[e])); }, 0), alvo = soma(plano.entradas);
    let iguais = 1;
    for (const e of agendas(plano.espera)) if (soma(e) >= alvo - 1e-9) iguais++;
    return iguais / (AGENDAS + 1);
  }

  // Com um alvo escolhido antes do teste, dá para olhar o volume inteiro, e não só os disparos: em cada atraso e largura,
  // soma o que ele enviou depois das entradas. O maior valor é comparado com o maior das outras agendas.
  function pVolume(tx, plano) {
    const x = tx.map(v => v == null ? null : Math.log(1 + v / 400)), bons = x.filter(v => v != null), m = bons.reduce((a, b) => a + b, 0) / Math.max(1, bons.length);
    const N = plano.fim + ATRASO_ENTRADA + 26, ac = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) ac[i + 1] = ac[i] + (x[i] == null ? 0 : x[i] - m);
    const nota = es => {
      let melhor = -Infinity;
      for (const L of LARGURAS) for (let a = 0; a <= ATRASO_ENTRADA; a++) { let s = 0; for (let i = 0; i < ENTRADAS; i++) s += ac[es[i] + a + L] - ac[es[i] + a]; s /= Math.sqrt(L); if (s > melhor) melhor = s; }
      return melhor;
    }, alvo = nota(plano.entradas);
    let iguais = 1;
    for (const e of agendas(plano.espera)) if (nota(e) >= alvo - 1e-9) iguais++;
    return iguais / (AGENDAS + 1);
  }

  // ouvido: fração de cada segundo em que a placa ouviu o canal. Vale se quase todo trecho de 25 s teve escuta bastante.
  function escutaValida(ouvido, fixo) {
    let bons = 0, n = 0;
    for (let a = 0; a + DENTRO <= ouvido.length; a += DENTRO) { n++; let s = 0; for (let i = a; i < a + DENTRO; i++) s += Math.min(1, ouvido[i]); if (s >= (fixo ? .8 * DENTRO : .8)) bons++; }
    return n > 0 && bons >= n * .95;
  }
  // lacunas: a maior pausa na escuta depois de cada entrada, em segundos. Um envio menor que ela pode ter sumido inteiro.
  // Uma entrada ruim é tolerada. Só interessa para o silêncio: quem reagiu, reagiu.
  const LACUNA_MAX = .5;
  const lacuna = l => l?.length ? [...l].sort((a, b) => b - a)[Math.min(1, l.length - 1)] : Infinity;
  // dados: lista de { mac, ch, env, sub }, em bytes por segundo de teste. env só tem as janelas em que ele enviou mais do que recebeu.
  function julgarPresenca(dados, ouvido, plano, fixo, lacunas) {
    const canais = [...ouvido].filter(([, o]) => escutaValida(o, fixo)).map(([c]) => c).sort((a, b) => a - b);
    // O mesmo endereço em dois canais são duas medições. Fica a do canal em que ele mais enviou.
    const por = new Map();
    let semEscuta = 0;
    for (const d of dados) {
      if (!canais.includes(d.ch)) { semEscuta++; continue; }
      const t = d.sub.reduce((a, b) => a + b, 0), x = por.get(d.mac);
      if (!x || t > x.t) por.set(d.mac, { d, t });
    }
    const r = [...por.values()].map(({ d }) => {
      const o = ouvido.get(d.ch), taxa = b => b.map((v, i) => o[i] > .1 ? v / o[i] : null), tx = taxa(d.env);
      // Quem já transmite o tempo todo só conta quando passa bem do seu próprio normal. O limite não olha as entradas.
      const ord = tx.filter(v => v != null).sort((a, b) => a - b), disp = disparos(tx, Math.max(2500, 2.5 * (ord[ord.length >> 1] || 0)), 10, ord.length > .8 * tx.length ? 8 : 2);
      return { mac: d.mac, ch: d.ch, n: disp.length, tx, disp, ...(disp.length > 1 ? pPresenca(disp, plano) : { k: 0, K: ENTRADAS, atraso: 0, largura: 0, p: 1 }), pa: fixo ? pAviso(taxa(d.sub), plano) : 0 };
    });
    const total = Math.max(1, r.filter(a => a.disp.length > 1).length), ouvidos = r.length;
    for (const a of r) {
      const p = Math.min(1, a.p * total);
      a.v = p < .01 ? 'reagiu' : p < .08 ? 'talvez' : 'nao';
      // Aviso pequeno só chega a "talvez": qualquer troca de dados do aparelho pode imitar.
      if (a.v === 'nao' && a.pa && a.pa * ouvidos < .05) { a.v = 'talvez'; a.aviso = true; }
    }
    r.sort((a, b) => (b.v !== 'nao') - (a.v !== 'nao') || a.p - b.p || b.k - a.k);
    const completos = lacunas ? canais.filter(c => lacuna(lacunas.get(c)) <= LACUNA_MAX) : canais;
    return { aparelhos: r, total, ouvidos, canais, completos, lacuna: Math.max(0, ...canais.map(c => lacunas ? lacuna(lacunas.get(c)) : 0)), semEscuta };
  }

  // Teste de um aparelho só, escolhido antes de começar. Sem dezenas de comparações, o limite não precisa ser dividido.
  // Os outros do canal servem de comparação: se vários mudaram juntos, foi a rede ou o rádio, e não ele.
  const mexeu = a => a.p < .02 || (a.pa > 0 && a.pa < .02);
  function soAlvo(a, outros, minimo) {
    const juntos = outros.filter(mexeu).length;
    a.v = a.p < .01 && minimo ? 'reagiu' : a.p < .08 && minimo ? 'talvez' : 'nao';
    if (a.v !== 'nao' && juntos > 1 && juntos >= outros.length * .2) { a.v = 'talvez'; a.p = Math.max(a.p, .05); a.juntos = juntos; }
    delete a.aviso;
    return a;
  }

  // Refaz a conta de um teste só com o registro bruto. O app usa este mesmo caminho, então o arquivo exportado dá sempre o mesmo resultado.
  const cheio = (pares, n) => { const b = Array(n).fill(0); for (const [i, v] of pares) b[i] = v; return b; };
  const VIDEO_MIN = 1000;   // bytes por segundo, em média: bem menos que qualquer vídeo
  function refazer(g) {
    const id = x => x.mac ?? x.aparelho, motivos = [];
    if (['presenca', 'presControle', 'som'].includes(g.tipo)) {
      const ouvido = new Map(g.ouvido.map(o => [o.canal, o.fracao])), lacunas = new Map(g.ouvido.map(o => [o.canal, o.lacunas]));
      const j = julgarPresenca(g.alvos.map(d => ({ mac: id(d), ch: d.canal, sub: cheio(d.bytes, g.segundos), env: cheio(d.bytesEnviandoMais, g.segundos) })), ouvido, { espera: g.espera, entradas: g.entradas, fim: g.segundos }, !!g.canal, lacunas);
      if (!j.canais.length) motivos.push('pouca escuta');
      if (j.canais.length > j.completos.length) motivos.push('envios curtos podem ter escapado');
      if (g.janelasCheias > g.janelas * .05) motivos.push('tabela da placa cheia');
      if (g.alvo && j.canais.length) {
        const a = j.aparelhos.find(x => x.mac === g.alvo), outros = j.aparelhos.filter(x => x !== a);
        if (!a) return { valido: true, motivos: [...motivos, 'o aparelho escolhido não foi ouvido'], ...j, aparelhos: [{ mac: g.alvo, ch: g.canal, v: 'pouco', p: 1, n: 0, k: 0, K: ENTRADAS, atraso: 0, largura: 0, pa: 0, tx: [], disp: [] }], total: 1, ouvidos: 1, comparados: outros.length };
        const pv = pVolume(a.tx, { espera: g.espera, entradas: g.entradas, fim: g.segundos });
        // São duas contas sobre o mesmo dado: o valor p dobra. O aviso pequeno já está dentro da conta de volume.
        a.volume = pv < a.p; a.p = Math.min(1, 2 * Math.min(a.p, pv)); a.pa = 0;
        return { valido: true, motivos, ...j, aparelhos: [soAlvo(a, outros, true)], total: 1, ouvidos: 1, comparados: outros.length };
      }
      return { valido: j.canais.length > 0, motivos, ...j };
    }
    const { fracao } = g.ouvido[0], bin = g.passo * 1000, ex = exposicao(fracao.map(v => v * bin), g.sequencia, bin);
    if (!ex.valida) motivos.push('pouca escuta');
    if (g.janelasCheias > g.janelas * .05) motivos.push('tabela da placa cheia');
    if (motivos.length) return { valido: false, motivos, aparelhos: [], total: 0 };
    // Segundo quase sem escuta repete o anterior: não é silêncio do aparelho.
    const taxas = b => { const x = ex.taxa(b); let v = x.find(k => k != null) || 0; return x.map(k => v = k ?? v); };
    const l = g.alvos.map(d => { const b = taxas(cheio(d.bytes, fracao.length)); return { mac: id(d), b, t: testar(b, g.sequencia) }; }).filter(x => x.t.suficiente);
    const aparelhos = l.map(({ mac, b, t }) => ({ mac, ch: g.canal, v: veredito(t, l.length), p: t.p, razao: t.razao, atraso: t.atraso, serie: b.map(Math.round) })).sort((a, b) => a.p - b.p || b.razao - a.razao);
    if (g.alvo) {
      const a = aparelhos.find(x => x.mac === g.alvo) || { mac: g.alvo, ch: g.canal, v: 'pouco', p: 1, razao: 1, atraso: 0, serie: [] }, outros = aparelhos.filter(x => x !== a);
      if (a.serie.length) { soAlvo(a, outros, a.razao > 1.05); if (a.v === 'nao' && a.serie.reduce((x, y) => x + y, 0) / a.serie.length < VIDEO_MIN) a.v = 'pouco'; }
      if (a.v === 'pouco') motivos.push('o aparelho escolhido quase não transmitiu');
      return { valido: true, motivos, aparelhos: [a], total: 1, medidos: a.v === 'pouco' ? 0 : 1, comparados: outros.length };
    }
    // Sem volume de vídeo, não dá para dizer que não reagiu.
    for (const a of aparelhos) if (a.v === 'nao' && a.serie.reduce((x, y) => x + y, 0) / a.serie.length < VIDEO_MIN) a.v = 'pouco';
    if (!aparelhos.length) motivos.push('nenhum aparelho transmitiu o bastante');
    return { valido: true, motivos, aparelhos, total: aparelhos.length, medidos: aparelhos.filter(a => a.v !== 'pouco').length };
  }

  // ---------------------------------------------------------------- transmissão sem parar
  // Um fluxo ao vivo, de vídeo ou de áudio, não para e quase não varia. Celular, TV e lâmpada enviam em rajadas.
  // amostras: [segundo, bytes/s enviados, bytes/s recebidos], uma por segundo. Segundo sem escuta não entra.
  // Dois minutos, porque uma rajada longa de celular passa de um minuto com frequência.
  const CONTINUO = { duracao: 120, minimo: 3000 };
  function semParar(amostras, duracao = CONTINUO.duracao) {
    const nada = { sim: false, taxa: 0 }, fim = amostras.at(-1)?.[0], l = amostras.filter(x => fim - x[0] < duracao);
    // Precisa de quase todo o tempo observado, do começo ao fim e sem um buraco grande no meio.
    if (l.length < duracao / 5 || fim - l[0][0] < duracao * .92 || l.some((x, i) => i && x[0] - l[i - 1][0] > 12)) return nada;
    const media = a => a.reduce((x, y) => x + y, 0) / a.length, up = media(l.map(x => x[1])), down = media(l.map(x => x[2] || 0));
    // Regularidade em blocos de 5 medidas, para o vaivém normal do vídeo não atrapalhar.
    const b = [];
    for (let i = 0; i + 5 <= l.length; i += 5) b.push(media(l.slice(i, i + 5).map(x => x[1])));
    const varia = Math.sqrt(media(b.map(v => (v - up) ** 2))) / up;
    return { sim: l.filter(x => x[1] > CONTINUO.minimo).length >= l.length * .9 && varia < .5 && up > 1.5 * down, taxa: up };
  }

  // ---------------------------------------------------------------- inventário do cômodo
  // comodos: { nome: [ponto, ...] }, e cada ponto traz { canais, sinal: { endereço: [canal, dBm médio] } }.
  // Quem fala no cômodo em que é mais forte, ou perto disso, entra na lista dele. Empate de até 6 dB aparece nos dois.
  const EMPATE = 6, FRACO = -75, SURDO = -95;
  function inventario(comodos, nome) {
    const nivelEm = (n, mac) => {
      const l = comodos[n].map(p => p.sinal[mac]).filter(Boolean);
      if (!l.length) return null;
      return l.reduce((s, x) => s + x[1], 0) / l.length;
    };
    const aqui = [], fracos = [], fora = [], canalDe = {};
    for (const n in comodos) for (const p of comodos[n]) for (const m in p.sinal) canalDe[m] = p.sinal[m][0];
    for (const mac of new Set((comodos[nome] || []).flatMap(p => Object.keys(p.sinal)))) {
      const db = nivelEm(nome, mac), outros = [];
      for (const n in comodos) if (n !== nome) {
        const v = nivelEm(n, mac);
        // Não ser ouvido em outro cômodo só conta se o canal dele foi escutado lá.
        if (v != null || comodos[n].some(p => p.canais.includes(canalDe[mac]))) outros.push([n, v ?? SURDO]);
      }
      const melhor = Math.max(db, ...outros.map(x => x[1])), x = { mac, db: Math.round(db), pontos: comodos[nome].filter(p => p.sinal[mac]).length, comparado: outros.length > 0, tambem: outros.filter(o => o[1] >= db - EMPATE && o[1] >= FRACO).map(o => o[0]) };
      if (db < FRACO) fracos.push(x); else if (db < melhor - EMPATE) fora.push(x); else aqui.push(x);
    }
    aqui.sort((a, b) => b.db - a.db);
    return { aqui, fracos, fora };
  }

  // Única regra de decisão, usada no radar, na ficha e no relatório. Olha um cômodo só e nunca mistura canais.
  const RODADAS = 3;
  // O mesmo corte vale em todas as telas: 30 pontos é suspeito, 15 pede para repetir, e forte só com teste repetido.
  const nivel = (pontos, forte) => forte ? 'forte' : pontos >= 30 ? 'suspeito' : pontos >= 15 ? 'repetir' : 'nada';
  const fixos = l => l.filter(x => x.a?.pa).map(x => x.a.pa);
  // Controle em dúvida não é controle limpo: precisa de mais resultados limpos que duvidosos.
  const juizo = vs => !vs.length ? 'ausente' : vs.includes('reagiu') ? 'reagiu' : vs.filter(v => v === 'talvez').length >= vs.filter(v => v === 'nao' || v === 'pouco').length ? 'duvida' : 'limpo';
  const QUEDA_MIN = Math.log(1.1);

  // Com canal, julga só o que foi medido nele. Sem canal, vale o canal com o indício mais alto.
  // Teste geral e teste só dele são contas separadas, porque o limite é outro. Se o geral apontou alguém e depois ele foi
  // testado sozinho, só os dados novos entram na conta do teste sozinho. O controle vale para os dois.
  function decidir(testes, mac, canal) {
    if (testes.some(t => t.alvo)) {
      const ctl = t => /controle|coberto/i.test(t.tipo), geral = decidirTodos(testes.filter(t => !t.alvo || t.alvo === mac && ctl(t)), mac, canal);
      if (!testes.some(t => t.alvo === mac && !ctl(t))) return geral;
      const so = decidirTodos(testes.filter(t => t.alvo === mac || !t.alvo && ctl(t)), mac, canal);
      return (so.forte - geral.forte || so.pontos - geral.pontos) >= 0 ? { ...so, so: true } : geral;
    }
    return decidirTodos(testes, mac, canal);
  }
  function decidirTodos(testes, mac, canal) {
    if (canal) return decidirCanal(testes, mac, +canal);
    const chs = new Set(testes.flatMap(t => t.aparelhos.filter(a => a.mac === mac).map(a => a.ch || t.canal)).filter(Boolean));
    const v = d => d.forte * 1000 + d.pontos + (d.luz + d.nPres) / 1000;
    return [...chs].map(c => decidirCanal(testes, mac, c)).sort((a, b) => v(b) - v(a))[0] || decidirCanal([], mac, 0);
  }
  function decidirCanal(testes, mac, canal) {
    const de = tipo => testes.filter(t => t.tipo === tipo && (t.canais ? t.canais.includes(canal) : t.canal === canal)).map(t => ({ t, a: t.aparelhos.find(x => x.mac === mac && (x.ch || t.canal) === canal) }));
    const com = l => l.filter(x => x.a), media = l => l.reduce((x, y) => x + y, 0) / l.length;
    const r = { canal, luz: 0, reagiu: 0, talvez: 0, controle: 'ausente', mov: 0, movFeito: false, nPres: 0, pres: 0, presTalvez: 0, bipes: 'ausente', entradas: 0, viu: 0, queda: 'sem', cobertas: 0, forte: false };
    const luz = com(de('luz'));
    if (luz.length) {
      const alvos = new Set(de('luz').flatMap(x => x.t.aparelhos.map(a => a.mac))).size;
      // O controle é lido com rigor maior que o teste: um valor baixo sozinho já deixa dúvida.
      r.controle = juizo(com(de('controle')).map(x => x.a.v === 'nao' && x.a.p < .05 && x.a.razao > 1.05 ? 'talvez' : x.a.v));
      r.luz = luz.length; r.luzMedida = luz.filter(x => x.a.v !== 'pouco').length;
      if (r.controle !== 'reagiu') {
        r.reagiu = luz.filter(x => x.a.v === 'reagiu').length; r.talvez = luz.filter(x => x.a.v === 'talvez').length;
        const razao = Math.exp(media(luz.map(x => Math.log(x.a.razao))));
        r.luzForte = luz.length >= RODADAS && razao > 1.05 && juntar(luz.map(x => x.a.p)) * alvos < .002;
        // Sem um controle limpo, é só um candidato: a conclusão espera por ele.
        r.pendente = r.luzForte && r.controle !== 'limpo';
        if (r.pendente) r.luzForte = false;
      }
      // Objeto coberto: só vale a queda do efeito, medida no mesmo canal e repetida. "Não reagiu" sozinho não prova nada.
      const cob = com(de('coberto')), obj = cob.at(-1)?.t.obj || '', mesmos = cob.filter(x => (x.t.obj || '') === obj);
      if (mesmos.length) {
        const A = luz.map(x => Math.log(x.a.razao)), C = mesmos.map(x => Math.log(x.a.razao));
        r.obj = obj; r.cobertas = C.length;
        r.queda = r.controle !== 'limpo' ? 'controle' : mesmos.at(-1).a.v === 'reagiu' || media(C) > media(A) * .5 ? 'nao' : C.length < RODADAS || A.length < RODADAS ? 'pouco'
          : !r.luzForte || media(A) - media(C) < QUEDA_MIN ? 'fraca' : Math.max(...C) < Math.min(...A) ? 'caiu' : 'nao';
      }
    }
    for (const { a } of com(de('movimento'))) { r.movFeito = true; if (a.v === 'reagiu') r.mov++; }
    // Presença: as rodadas do canal se juntam. Rodada em que ele ficou calado conta contra, se o canal foi bem ouvido.
    // Silêncio só conta como teste feito quando a escuta não teve buracos em que um envio coubesse.
    const pres = de('presenca').filter(x => x.t.canais), inteiro = t => t.completos ? t.completos.includes(canal) : !!t.canal;
    r.medido = pres.filter(x => inteiro(x.t)).length;
    r.bipes = juizo(de('presControle').filter(x => x.a || inteiro(x.t)).map(x => !x.a || x.a.p > .08 ? 'nao' : x.a.p < .01 ? 'reagiu' : 'talvez'));
    if (com(pres).length) {
      const n = pres.length, ps = pres.map(x => x.a ? x.a.p : 1), alvos = Math.max(1, ...pres.map(x => x.t.total));
      Object.assign(r, { nPres: n, viu: pres.reduce((s, x) => s + (x.a?.k || 0), 0), entradas: n * ENTRADAS,
        pres: com(pres).filter(x => x.a.v === 'reagiu').length, presTalvez: com(pres).filter(x => x.a.v === 'talvez').length,
        aviso: fixos(pres).length > 1 && juntar(fixos(pres)) * n * Math.max(1, ...pres.map(x => x.t.ouvidos)) < .01 });
      // Forte exige mais de um teste, para não confiar em uma coincidência só, e que ele não reaja aos bipes sozinhos.
      r.presForte = n > 1 && juntar(ps) * n * alvos < .002 && r.bipes !== 'reagiu';
    }
    r.forte = !!(r.luzForte || r.presForte);
    // Teste de som, com o cômodo vazio. Mostra que o aparelho reage a barulho, nunca que é câmera, então não passa de suspeito.
    const vs = com(de('som')).map(x => x.a.v);
    r.som = vs.includes('reagiu') ? 'reagiu' : vs.includes('talvez') ? 'talvez' : de('som').some(x => inteiro(x.t)) ? 'nao' : 'ausente';
    const som = r.som === 'reagiu' || r.bipes === 'reagiu' && com(de('presControle')).some(x => x.a.v === 'reagiu');
    r.pontos = (r.presForte ? 60 : r.pres ? 40 : r.aviso ? 30 : r.presTalvez ? 15 : 0) + (r.luzForte ? 60 : r.pendente || r.reagiu ? 40 : r.talvez ? 15 : 0) + (r.mov ? 30 : 0);
    r.pontos = Math.max(r.pontos, som ? 30 : r.som === 'talvez' ? 15 : 0);
    r.porques = [
      r.bipes === 'reagiu' || r.som === 'reagiu' ? 'reage ao som, mesmo sem ninguém entrar: pode ser caixa de som, ou câmera que grava ao ouvir barulho' : r.som === 'talvez' ? 'talvez tenha reagido ao som' : '',
      r.presForte ? (r.viu >= r.entradas / 2 ? `transmitiu em ${r.viu} de ${r.entradas} entradas suas` : `mandou mais dados depois das suas entradas, em ${r.nPres} testes`) + (r.bipes === 'limpo' ? ', e não com os bipes sozinhos' : '') : r.pres ? 'transmitiu quando você entrou' : r.aviso ? 'mandou mais dados sempre que você entrou' : r.presTalvez ? 'talvez tenha transmitido quando você entrou' : '',
      r.luzForte ? `acompanhou a luz em ${r.luz} rodadas somadas` : r.pendente ? `acompanhou a luz em ${r.luz} rodadas, falta ${r.controle === 'duvida' ? 'repetir ' : ''}o controle` : r.reagiu ? `reagiu à luz em ${r.reagiu} de ${r.luz} rodadas` : r.talvez ? 'talvez tenha reagido à luz' : '',
      r.controle === 'reagiu' ? 'reagiu também sem luz, então o teste de luz não vale' : '',
      r.mov ? 'transmitiu mais quando você se mexeu' : '',
      r.queda === 'caiu' ? `reagiu menos nas ${r.cobertas} rodadas com o objeto coberto` : ''].filter(Boolean);
    return r;
  }

  // ---------------------------------------------------------------- este objeto tem Wi-Fi?
  // Uma escuta: { canais: { canal: [segundos em que foi ouvido] }, quem: { mac: { ch, s: [segundos em que falou], r: maior sinal, j: tipos de entrada, rede } } }
  const ENTROU = 2 | 4 | 8, PERTO = -55, LONGE = -75;
  // Quem se cala com o objeto desligado e volta quando ele religa. "como" diz por que o silêncio e a volta significam algo.
  function tomada({ antes, sem, depois, alvo }) {
    const l = [];
    for (const [mac, d] of Object.entries(depois.quem)) {
      if (alvo && mac !== alvo) continue;
      const a = antes.quem[mac], ouviu = (sem.canais[d.ch] || []).length;
      if (!ouviu || sem.quem[mac]) continue;
      // Quem falava em metade dos segundos dificilmente ficaria quieto por 15 s à toa. Quem quase não falava, sim.
      const na = (antes.canais[d.ch] || []).length, fala = a ? (a.s.length + .5) / (na + 1) : 0, acaso = Math.pow(1 - Math.min(1, fala), ouviu), r = d.r || a?.r || 0;
      const como = d.j & ENTROU ? 'entrou' : a && acaso < .05 ? (d.rede ? 'rede' : 'sumiu') : r && r >= PERTO ? (d.rede ? 'rede' : 'novo') : '';
      if (como) l.push({ mac, ch: d.ch, r, como, acaso, rede: !!d.rede, demora: d.s[0] });
    }
    return l.sort((x, y) => (y.r || -99) - (x.r || -99));
  }
  // Uma coincidência acontece. Duas, no ritmo em que a pessoa desliga e religa, é raro. Sinal fraco pode ser do vizinho.
  // Quem só apareceu, sem se ver a entrada na rede, pode ser um aparelho quieto que falou na hora: sozinho não confirma.
  const ACASO = { entrou: .03, novo: .5, rede: .03 };
  function somarTomada(rodadas) {
    const cada = rodadas.map(tomada), l = [];
    for (const mac of new Set(cada.flat().map(x => x.mac))) {
      const vs = cada.map(c => c.find(y => y.mac === mac)).filter(Boolean), n = vs.length, x = vs.at(-1), r = Math.max(...vs.map(y => y.r || -99));
      // Faltou em uma rodada em que o canal dele foi ouvido: não acompanha a tomada.
      const faltou = rodadas.filter((o, i) => o.depois.canais[x.ch] && !cada[i].some(y => y.mac === mac)).length;
      const p = vs.reduce((p, y) => p * (y.como === 'sumiu' ? Math.max(.01, y.acaso) : ACASO[y.como]), 1);
      l.push({ ...x, r: r > -99 ? r : 0, como: (vs.find(y => y.como === 'entrou') || vs.find(y => y.como === 'sumiu') || x).como, n, p, v: faltou ? 'nao' : n > 1 && r >= LONGE && p < .01 ? 'sim' : 'talvez' });
    }
    const o = { sim: 0, talvez: 1, nao: 2 };
    return l.sort((x, y) => o[x.v] - o[y.v] || y.rede - x.rede || y.n - x.n || (x.como === 'novo') - (y.como === 'novo') || (y.r || -99) - (x.r || -99));
  }
  // Depois de cada rodada: o canal de quem falta confirmar, ou nada se já dá para concluir.
  const faltaTomada = rodadas => { const l = somarTomada(rodadas); return rodadas.length >= 3 || !l.length || l[0].v !== 'talvez' ? 0 : l[0].ch; };
  // Encostada no objeto, a placa ouve o rádio dele muito mais forte que no meio do cômodo. Os outros mudam pouco.
  // Bluetooth transmite mais fraco que Wi-Fi: cerca de 12 dB de diferença, uma suposição.
  const BLE = 12;
  const juntoDe = (sobe, r, ble) => sobe >= 15 && r + (ble ? BLE : 0) >= -45 ? 'sim' : sobe >= 10 && r + (ble ? BLE : 0) >= -55 ? 'talvez' : '';
  function encostar({ longe, perto }) {
    const l = [];
    for (const [mac, d] of Object.entries(perto.quem)) {
      const a = longe.quem[mac], sobe = a?.r && d.r ? d.r - a.r : null;
      const v = !d.r ? '' : juntoDe(sobe, d.r, d.ble) || (sobe == null && d.r + (d.ble ? BLE : 0) >= -40 ? 'talvez' : '');
      if (v) l.push({ mac, ch: d.ch, r: d.r, longe: a?.r || 0, sobe, v, rede: !!d.rede, como: 'perto' });
    }
    return l.sort((x, y) => (x.v !== 'sim') - (y.v !== 'sim') || y.r - x.r);
  }

  // Direção pelo giro: o corpo tampa o sinal que vem de trás. leituras: [graus, dBm].
  // Ajusta uma subida e uma descida por volta às medianas de 24 fatias. Limites medidos em pesquisa/simula-direcao.js.
  const FATIAS = 24, grausEntre = (a, b) => Math.abs(((a - b + 540) % 360 + 360) % 360 - 180);
  const fatiaDe = h => Math.floor(((h % 360) + 360) % 360 / 360 * FATIAS);
  function direcao(leituras) {
    const c = Array.from({ length: FATIAS }, () => []);
    for (const [h, r] of leituras) c[fatiaDe(h)].push(r);
    const m = c.map(a => { a.sort((x, y) => x - y); return a.length ? (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2 : null; });
    const ks = m.map((v, i) => [(i + .5) * 360 / FATIAS, v]).filter(k => k[1] != null), n = ks.length;
    if (n < FATIAS * .75) return { v: 'falta', fatias: m };
    const media = ks.reduce((s, k) => s + k[1], 0) / n, V = ks.reduce((s, k) => s + (k[1] - media) ** 2, 0);
    let o = { r2: -1 };
    for (let g = 0; g < 360; g += 5) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const [a, y] of ks) { const x = (1 + Math.cos((a - g) * Math.PI / 180)) / 2; sx += x; sy += y; sxx += x * x; sxy += x * y; }
      const q = sxx - sx * sx / n, b = (sxy - sx * sy / n) / q, r2 = V ? b * Math.abs(b) * q / V : 0;
      if (r2 > o.r2) o = { graus: g, db: b, r2 };
    }
    return { ...o, v: o.db >= 5 && o.r2 >= .4 ? 'sim' : 'nao', fatias: m };
  }
  // Duas voltas, em pontos diferentes: só confirma se apontam para o mesmo lado e ao menos uma foi clara.
  function juntarDirecao(a, b) {
    if (!(a?.db > 0 && b?.db > 0) || (a.v !== 'sim' && b.v !== 'sim')) return null;
    if (grausEntre(a.graus, b.graus) > 60) return { v: 'discorda' };
    const s = f => a.db * f(a.graus * Math.PI / 180) + b.db * f(b.graus * Math.PI / 180);
    return { v: 'sim', graus: (Math.atan2(s(Math.sin), s(Math.cos)) * 180 / Math.PI + 360) % 360 };
  }

  return { FATIAS, grausEntre, fatiaDe, direcao, juntarDirecao, pVolume, BLE, juntoDe, tomada, somarTomada, faltaTomada, encostar, RODADAS, ENTRADAS, SAIR, ATRASO_ENTRADA, LACUNA_MAX, semParar, inventario, refazer, duracaoPresenca, planoPresenca, julgarPresenca, escutaValida, nivel, disparos, pPresenca, decidir, exposicao, sequencias, SIMBOLOS, POR_SIMBOLO, ATRASO_MAX, PONTOS, sortear, testar, veredito, juntar };
})();
if (typeof module !== 'undefined') module.exports = Analise;
