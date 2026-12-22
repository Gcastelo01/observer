// Tráfego medido pelas confirmações (Block Ack), e não pelos dados.
//
// O rádio do ESP32-S3 tem uma antena: de um quadro enviado em dois fluxos (MIMO), comum em celular, ele só entrega
// o tamanho, sem dizer de quem é. Já o roteador confirma cada lote com um quadro curto, em taxa baixa, que traz
// o endereço de quem enviou e o número de sequência. A diferença entre dois números diz quantos pacotes passaram.
// Serve para qualquer marca. Não diz o tamanho dos pacotes, então o painel estima os bytes.
#pragma once
#include <stdint.h>
#include <string.h>

struct Fluxo {
  uint8_t sta[6], bss[6];
  uint32_t visto;
  uint16_t seq[2][8];      // último número confirmado, por sentido (0 = aparelho envia) e prioridade
  uint32_t quando[2][8];
  uint8_t tem[2];
};
static const int MAX_FLUXO = 96, MAX_BSS = 64;
static const uint32_t FLUXO_VELHO_MS = 300;
static Fluxo fluxos[MAX_FLUXO];
static int nFluxos = 0;
static uint8_t bssVistos[MAX_BSS][6];
static int nBss = 0, proxBss = 0;

static bool ehBss(const uint8_t *m) {
  for (int i = 0; i < nBss; i++) if (!memcmp(bssVistos[i], m, 6)) return true;
  return false;
}
static void lembrarBss(const uint8_t *m) {
  if (ehBss(m)) return;
  memcpy(bssVistos[proxBss], m, 6);
  proxBss = (proxBss + 1) % MAX_BSS;
  if (nBss < MAX_BSS) nBss++;
}
static Fluxo *fluxo(const uint8_t *sta, const uint8_t *bss, uint32_t agora) {
  int velho = 0;
  for (int i = 0; i < nFluxos; i++) {
    if (!memcmp(fluxos[i].sta, sta, 6) && !memcmp(fluxos[i].bss, bss, 6)) { fluxos[i].visto = agora; return &fluxos[i]; }
    if (agora - fluxos[i].visto > agora - fluxos[velho].visto) velho = i;
  }
  Fluxo *f = &fluxos[nFluxos < MAX_FLUXO ? nFluxos++ : velho];
  memset(f, 0, sizeof(*f));
  memcpy(f->sta, sta, 6);
  memcpy(f->bss, bss, 6);
  f->visto = agora;
  return f;
}

struct Confirmado { const uint8_t *sta, *bss; bool sobe; uint16_t pacotes; };

// p: quadro Block Ack comprimido, len sem o FCS. Devolve quantos pacotes novos ele confirma.
static bool lerBlockAck(const uint8_t *p, int len, uint32_t agora, Confirmado &c) {
  if (len < 28 || p[0] != 0x94) return false;
  uint16_t ctl = p[16] | p[17] << 8, ssc = p[18] | p[19] << 8;
  if (((ctl >> 1) & 15) != 2) return false;              // só o tipo comprimido, de um aparelho e uma prioridade
  const uint8_t *para = p + 4, *de = p + 10;             // para: quem enviou os dados; de: quem os recebeu
  if (para[0] & 1) return false;
  bool sobe = ehBss(de);
  if (sobe == ehBss(para)) return false;                 // rede desconhecida, ou conversa entre roteadores
  int bits = (len - 20) * 8, ultimo = -1, soma = 0;
  if (bits > 1024) bits = 1024;                          // Wi-Fi 7 confirma até 1024 de uma vez
  for (int i = 0; i < bits; i++) if (p[20 + (i >> 3)] >> (i & 7) & 1) { ultimo = i; soma++; }
  if (ultimo < 0) return false;
  c.sta = sobe ? para : de;
  c.bss = sobe ? de : para;
  c.sobe = sobe;
  Fluxo *f = fluxo(c.sta, c.bss, agora);
  int s = sobe ? 0 : 1, tid = (ctl >> 12) & 7;
  uint16_t seq = ((ssc >> 4) + ultimo) & 4095, avanco = (seq - f->seq[s][tid]) & 4095;
  bool tinha = f->tem[s] >> tid & 1, velho = !tinha || agora - f->quando[s][tid] > FLUXO_VELHO_MS;
  if (tinha && avanco >= 2048) {                         // repetido ou fora de ordem
    if (!velho) { c.pacotes = 0; return true; }
    avanco = soma;                                       // depois de uma pausa, a contagem recomeçou
  }
  // Depois de uma pausa na escuta, o avanço inclui o que passou longe daqui: vale só o que este quadro mostra.
  if (velho && avanco > soma) avanco = soma;
  if (!tinha) avanco = soma;
  f->seq[s][tid] = seq;
  f->quando[s][tid] = agora;
  f->tem[s] |= 1 << tid;
  c.pacotes = avanco;
  return true;
}
