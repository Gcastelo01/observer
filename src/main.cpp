/*
  Observer: detector de câmeras escondidas - firmware para ESP32-S3 Super Mini
  -------------------------------------------------------------------
  Conversa com o painel (tablet ou computador) pelo cabo USB, em linhas de texto.

  O que ele faz:
    SCAN  passeia pelos canais 1 a 13, ou por uma lista, e mede quanto cada aparelho Wi-Fi transmite
    LOCK  fica parado em um canal, medindo 5 vezes por segundo
    LAN   entra no Wi-Fi do apartamento e procura serviços típicos de câmera
    LED   usa a luz colorida da placa como indicador (fica apagada no resto do tempo)
    TOF   lê o sensor VL53L0X, se houver um ligado (opcional)

  Ele só escuta tamanhos e endereços dos pacotes. Não decifra conteúdo,
  não derruba conexões e não tenta senhas em nenhum aparelho.

  PlatformIO: as opções da placa estão no platformio.ini, na raiz do repositório.
  VL53L0X (opcional): VIN->3V3, GND->GND, SDA->GPIO8, SCL->GPIO9.
*/
#include <Arduino.h>
#include <WiFi.h>
#include <Wire.h>
#include <HWCDC.h>
#include <esp_mac.h>
#include <esp_wifi.h>
#include <esp_netif.h>
#include <esp_netif_net_stack.h>
#include <lwip/etharp.h>
#include <lwip/sockets.h>
#include <VL53L0X.h>
#include "descoberta_tplink.h"

#if !defined(CONFIG_IDF_TARGET_ESP32S3)
#error "Este firmware é só para ESP32-S3. Confira a opção board no platformio.ini."
#endif
#if !ARDUINO_USB_MODE
#error "Use -DARDUINO_USB_MODE=1 no platformio.ini."
#endif
#if ARDUINO_USB_CDC_ON_BOOT
#define USBIO Serial
#else
static HWCDC painelUSB;  // funciona mesmo com "USB CDC On Boot" desligado
#define USBIO painelUSB
#endif

#include "confirmacoes.h"

static const char *VERSAO = "1.6";
static const int PINO_SDA = 8, PINO_SCL = 9;
static const int PINO_LED = 48;  // luz colorida (WS2812) da Super Mini; a azul é do carregador e não tem pino
static const uint32_t JANELA_MS = 200;

// ---------------------------------------------------------------- tipos
enum Modo { PARADO, VARRER, FIXO };
struct Estacao {
  uint8_t mac[6], bss[6];
  uint32_t subB, desB;
  uint16_t subN, desN;
  int32_t rssiSoma;
  uint16_t rssiN;
  uint32_t subC, desC;       // pacotes confirmados, enviados e recebidos
  uint32_t ar;               // microssegundos que ele reservou para enviar (RTS)
  uint16_t acks;             // envios avulsos confirmados
};
struct Rede {
  uint8_t bss[6], ssidN, canal, lado;
  uint8_t ssid[32];
  int8_t rssi;
};
// Aparelho entrando ou saindo de uma rede. Ao ligar, até uma câmera quieta passa por isto.
enum { PROCURA = 1, AUTENTICA = 2, ASSOCIA = 4, CHAVE = 8, SAI = 16 };
struct Entrada {
  uint8_t mac[6], bss[6], tipos;
  int8_t rssi;               // 0 quando só o roteador foi ouvido
};
static const int MAX_EST = 80, MAX_REDE = 48, MAX_ENT = 24;
struct Janela {
  Estacao est[MAX_EST];
  Rede rede[MAX_REDE];
  Entrada ent[MAX_ENT];
  int nEst, nRede, nEnt;
  uint32_t perdidas;
  uint32_t ilegiveis;        // quadros MIMO: a placa só sabe que passaram
  uint32_t ilegiveisErro;    // idem, marcados com erro pelo rádio
  uint32_t coletivas;        // confirmações do Wi-Fi 6 que não dizem de quem são
};

// ---------------------------------------------------------------- saída JSON
static String fila;

static void enviar() {
  fila += '\n';
  USBIO.write((const uint8_t *)fila.c_str(), fila.length());
  fila = "";
}

// Textos vindos da rede não são confiáveis: só passa ASCII visível e escapado.
static String limpo(const char *s, size_t n, size_t maximo = 80) {
  String o;
  for (size_t i = 0; i < n && s[i] && o.length() < maximo; i++) {
    uint8_t c = s[i];
    if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
    else if (c >= 32 && c < 127) o += (char)c;
    else o += ' ';
  }
  return o;
}
static String limpo(const String &s, size_t m = 80) { return limpo(s.c_str(), s.length(), m); }

// SSID é UTF-8: vai em hexadecimal para o painel decodificar.
static void hexa(String &o, const uint8_t *b, int n) {
  static const char *H = "0123456789abcdef";
  for (int i = 0; i < n; i++) { o += H[b[i] >> 4]; o += H[b[i] & 15]; }
}

static void aviso(const char *tipo, const String &msg) {
  fila = "{\"e\":\"" + String(tipo) + "\",\"m\":\"" + limpo(msg, 160) + "\"}";
  enviar();
}

// ---------------------------------------------------------------- escuta Wi-Fi
static Janela janelas[2];
static volatile int ativa = 0;
static portMUX_TYPE trava = portMUX_INITIALIZER_UNLOCKED;

static Estacao *achar(Janela &j, const uint8_t *mac, const uint8_t *bss) {
  for (int i = 0; i < j.nEst; i++)
    if (!memcmp(j.est[i].mac, mac, 6)) return &j.est[i];
  if (j.nEst >= MAX_EST) { j.perdidas++; return nullptr; }
  Estacao *e = &j.est[j.nEst++];
  memset(e, 0, sizeof(*e));
  memcpy(e->mac, mac, 6);
  memcpy(e->bss, bss, 6);
  return e;
}

static void anotarEntrada(const uint8_t *mac, const uint8_t *bss, uint8_t tipo, int8_t rssi) {
  if (mac[0] & 1) return;
  portENTER_CRITICAL(&trava);
  Janela &j = janelas[ativa];
  int k = 0;
  while (k < j.nEnt && memcmp(j.ent[k].mac, mac, 6)) k++;
  if (k < MAX_ENT) {
    Entrada &e = j.ent[k];
    if (k == j.nEnt) { j.nEnt++; memset(&e, 0, sizeof(e)); memcpy(e.mac, mac, 6); }
    if (!(bss[0] & 1)) memcpy(e.bss, bss, 6);
    e.tipos |= tipo;
    if (rssi && (!e.rssi || rssi > e.rssi)) e.rssi = rssi;
  }
  portEXIT_CRITICAL(&trava);
}

// Quadros de gerência que mostram alguém entrando ou saindo. Não guarda o nome da rede que o aparelho procura.
static void anotarGerencia(const uint8_t *p, uint8_t sub, int8_t rssi) {
  uint8_t tipo = sub == 0x40 ? PROCURA : sub == 0xB0 ? AUTENTICA : sub <= 0x30 ? ASSOCIA : sub == 0xA0 || sub == 0xC0 ? SAI : 0;
  if (!tipo) return;
  bool doRoteador = tipo != PROCURA && !memcmp(p + 10, p + 16, 6);
  anotarEntrada(doRoteador ? p + 4 : p + 10, p + 16, tipo, doRoteador ? 0 : rssi);
}

static void anotarRede(const uint8_t *p, int len, int8_t rssi, uint8_t canalRadio) {
  if (len < 40) return;
  Rede r;
  memset(&r, 0, sizeof(r));
  memcpy(r.bss, p + 16, 6);
  r.rssi = rssi;
  r.canal = canalRadio;
  for (int i = 36; i + 2 <= len;) {
    uint8_t id = p[i], n = p[i + 1];
    const uint8_t *v = p + i + 2;
    if (i + 2 + n > len) break;
    if (id == 0 && n <= 32) { r.ssidN = n; memcpy(r.ssid, v, n); }
    if (id == 3 && n >= 1) r.canal = v[0];
    if (id == 61 && n >= 2) r.lado = (v[1] & 3) == 1 ? 1 : (v[1] & 3) == 3 ? 2 : 0;
    i += 2 + n;
  }
  if (r.canal < 1 || r.canal > 13) return;
  portENTER_CRITICAL(&trava);
  lembrarBss(r.bss);
  Janela &j = janelas[ativa];
  int k = 0;
  while (k < j.nRede && memcmp(j.rede[k].bss, r.bss, 6)) k++;
  if (k < MAX_REDE) {
    if (k == j.nRede) j.nRede++;
    j.rede[k] = r;
  }
  portEXIT_CRITICAL(&trava);
}

// Block Ack, RTS e ACK vão em taxa baixa e têm endereço, mesmo quando os dados são ilegíveis para esta antena.
static void anotarControle(const uint8_t *p, int len, int8_t rssi) {
  uint32_t agora = millis();
  portENTER_CRITICAL(&trava);
  Janela &j = janelas[ativa];
  Confirmado c;
  if (p[0] == 0x94 && lerBlockAck(p, len, agora, c)) {
    Estacao *e = achar(j, c.sta, c.bss);
    if (e) {
      (c.sobe ? e->subC : e->desC) += c.pacotes;
      if (!c.sobe) { e->rssiSoma += rssi; e->rssiN++; }   // foi o aparelho que mandou esta confirmação
    }
  } else if (p[0] == 0x94 && len >= 18 && (p[16] >> 1 & 15) == 11) {
    j.coletivas++;           // Wi-Fi 6: confirma vários aparelhos de uma vez, por um número que não diz quem são
  } else if (p[0] == 0xB4 && len >= 16 && ehBss(p + 4)) {
    uint8_t sta[6];
    memcpy(sta, p + 10, 6);
    sta[0] &= 0xFE;          // esse bit pode vir ligado só para anunciar a largura do canal
    Estacao *e = achar(j, sta, p + 4);
    uint16_t us = p[2] | p[3] << 8;
    if (e && !(us & 0x8000)) e->ar += us;
    if (e) { e->rssiSoma += rssi; e->rssiN++; }
  } else if (p[0] == 0xD4 && len >= 10) {
    // O ACK só diz para quem é: conta se o aparelho já apareceu nesta janela.
    for (int i = 0; i < j.nEst; i++) if (!memcmp(j.est[i].mac, p + 4, 6)) { j.est[i].acks++; break; }
  }
  portEXIT_CRITICAL(&trava);
}

static void aoReceber(void *buf, wifi_promiscuous_pkt_type_t tipo) {
  const wifi_promiscuous_pkt_t *q = (wifi_promiscuous_pkt_t *)buf;
  const uint8_t *p = q->payload;
  int len = q->rx_ctrl.sig_len;
  if (tipo == WIFI_PKT_MISC) {
    portENTER_CRITICAL(&trava);
    if (q->rx_ctrl.rx_state) janelas[ativa].ilegiveisErro++; else janelas[ativa].ilegiveis++;
    portEXIT_CRITICAL(&trava);
    return;
  }
  if (q->rx_ctrl.rx_state != 0) return;
  if (tipo == WIFI_PKT_MGMT) {
    uint8_t sub = p[0] & 0xF0;
    if (sub == 0x80 || sub == 0x50) anotarRede(p, len - 4, q->rx_ctrl.rssi, q->rx_ctrl.channel);
    else if (len >= 28) anotarGerencia(p, sub, q->rx_ctrl.rssi);
    return;
  }
  if (tipo == WIFI_PKT_CTRL) { anotarControle(p, len - 4, q->rx_ctrl.rssi); return; }
  if (tipo != WIFI_PKT_DATA || len < 28) return;
  bool sobe = p[1] & 1, desce = p[1] & 2;
  if (sobe == desce) return;
  const uint8_t *sta = sobe ? p + 10 : p + 4;
  const uint8_t *bss = sobe ? p + 4 : p + 10;
  if (sta[0] & 1) return;            // multicast não é um aparelho
  bool vazio = p[0] & 0x40;          // "null data": só economia de energia
  // Troca de chaves (EAPOL) sem cifra: só acontece quando o aparelho acaba de entrar na rede.
  int corpo = 24 + (p[0] & 0x80 ? 2 : 0);
  static const uint8_t EAPOL[] = {0xAA, 0xAA, 3, 0, 0, 0, 0x88, 0x8E};
  if (!vazio && !(p[1] & 0x40) && len >= corpo + 12 && !memcmp(p + corpo, EAPOL, 8)) anotarEntrada(sta, bss, CHAVE, sobe ? q->rx_ctrl.rssi : 0);
  portENTER_CRITICAL(&trava);
  Estacao *e = achar(janelas[ativa], sta, bss);
  if (e) {
    if (sobe) {
      if (!vazio) { e->subB += len; e->subN++; }
      e->rssiSoma += q->rx_ctrl.rssi;
      e->rssiN++;
    } else if (!vazio) { e->desB += len; e->desN++; }
  }
  portEXIT_CRITICAL(&trava);
}

static void despejar(uint32_t inicio, uint32_t fim, int canal, bool valida = true) {
  portENTER_CRITICAL(&trava);
  int cheia = ativa;
  ativa = 1 - ativa;
  janelas[ativa].nEst = janelas[ativa].nRede = janelas[ativa].nEnt = 0;
  janelas[ativa].perdidas = janelas[ativa].ilegiveis = janelas[ativa].ilegiveisErro = janelas[ativa].coletivas = 0;
  portEXIT_CRITICAL(&trava);
  if (!valida) return;
  Janela &j = janelas[cheia];

  static uint32_t ultimaRede = 0;
  static int modoRede = 0;
  // Em canal fixo as redes se repetem a cada janela: basta mandar 1 vez por segundo.
  if (canal != modoRede || fim - ultimaRede > 1000) {
    for (int i = 0; i < j.nRede; i++) {
      Rede &r = j.rede[i];
      fila = "{\"e\":\"ap\",\"b\":\"";
      hexa(fila, r.bss, 6);
      fila += "\",\"s\":\"";
      hexa(fila, r.ssid, r.ssidN);
      fila += "\",\"c\":" + String(r.canal) + ",\"x\":" + String(r.lado) + ",\"r\":" + String(r.rssi) + "}";
      enviar();
    }
    ultimaRede = fim;
    modoRede = canal;
  }
  fila = "{\"e\":\"w\",\"t\":" + String(fim) + ",\"dt\":" + String(fim - inicio) + ",\"ch\":" + String(canal) + ",\"p\":" + String(j.perdidas) + ",\"m\":" + String(j.ilegiveis) + ",\"mx\":" + String(j.ilegiveisErro) + ",\"mc\":" + String(j.coletivas) + ",\"d\":[";
  for (int i = 0; i < j.nEst; i++) {
    Estacao &e = j.est[i];
    if (i) fila += ',';
    fila += "[\"";
    hexa(fila, e.mac, 6);
    fila += "\",\"";
    hexa(fila, e.bss, 6);
    fila += "\"," + String(e.subB) + "," + String(e.subN) + "," + String(e.desB) + "," + String(e.rssiN ? (int)(e.rssiSoma / e.rssiN) : 0);
    if (e.subC || e.desC || e.acks || e.ar) fila += "," + String(e.subC) + "," + String(e.desC) + "," + String(e.acks) + "," + String(e.ar);
    fila += "]";
  }
  fila += "]}";
  enviar();
  if (!j.nEnt) return;
  // Quem entrou ou saiu de uma rede: [aparelho, rede, tipos somados, sinal]
  fila = "{\"e\":\"j\",\"t\":" + String(fim) + ",\"ch\":" + String(canal) + ",\"d\":[";
  for (int i = 0; i < j.nEnt; i++) {
    Entrada &e = j.ent[i];
    fila += i ? ",[\"" : "[\"";
    hexa(fila, e.mac, 6);
    fila += "\",\"";
    hexa(fila, e.bss, 6);
    fila += "\"," + String(e.tipos) + "," + String(e.rssi) + "]";
  }
  fila += "]}";
  enviar();
}

// ---------------------------------------------------------------- modos
static Modo modo = PARADO;
static int canalAtual = 1, ladoAtual = 0;
static uint32_t inicioJanela = 0, permanencia = 260;
// Canais do passeio. Sem lista no comando SCAN, são os 13.
static uint8_t rodaCanal[13], rodaLado[13], nRoda = 0, posRoda = 0;

static void dizerModo() {
  const char *n = modo == VARRER ? "scan" : modo == FIXO ? "lock" : "idle";
  fila = "{\"e\":\"mode\",\"m\":\"" + String(n) + "\",\"ch\":" + String(canalAtual) + "}";
  enviar();
}

static bool sintonizado = false;

static void sintonizar(int canal, int lado) {
  wifi_second_chan_t s = lado == 1 ? WIFI_SECOND_CHAN_ABOVE : lado == 2 ? WIFI_SECOND_CHAN_BELOW : WIFI_SECOND_CHAN_NONE;
  esp_err_t r = esp_wifi_set_channel(canal, s);
  if (r != ESP_OK) r = esp_wifi_set_channel(canal, WIFI_SECOND_CHAN_NONE);
  if (r != ESP_OK) aviso("err", "Canal " + String(canal) + " recusado: " + esp_err_to_name(r));
  sintonizado = r == ESP_OK;   // se o rádio recusou, o que ele ouvir é de outro canal
  canalAtual = canal;
  ladoAtual = lado;
}

// A luz colorida guarda a última cor recebida, então precisa ser apagada de propósito.
// Fica apagada por padrão para não iluminar o cômodo durante os testes.
static uint8_t ledR, ledG, ledB;
static uint32_t ledPeriodo = 0, ledPedido = 0;
static bool ledAceso = false;

static void luz(uint8_t r, uint8_t g, uint8_t b) {
  rgbLedWrite(PINO_LED, r, g, b);
  ledAceso = r || g || b;
}
static void apagarLuz() {
  ledR = ledG = ledB = 0;
  luz(0, 0, 0);
}
static void cuidarLuz() {
  if (!ledR && !ledG && !ledB) return;
  uint32_t agora = millis();
  // Sem pedido novo do painel em 3 s (cabo solto, app fechado), apaga sozinha.
  if (agora - ledPedido > 3000) { apagarLuz(); return; }
  bool aceso = !ledPeriodo || agora % ledPeriodo < ledPeriodo / 2;
  if (aceso != ledAceso) aceso ? luz(ledR, ledG, ledB) : luz(0, 0, 0);
}

static void parar();
static void escutar(Modo m, int canal, int lado) {
  apagarLuz();
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  wifi_country_t pais = {};
  memcpy(pais.cc, "BR", 2);
  pais.schan = 1;
  pais.nchan = 13;
  pais.max_tx_power = 20;
  pais.policy = WIFI_COUNTRY_POLICY_MANUAL;
  esp_wifi_set_country(&pais);
  esp_wifi_set_ps(WIFI_PS_NONE);
  wifi_promiscuous_filter_t f = {};
  f.filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT | WIFI_PROMIS_FILTER_MASK_DATA | WIFI_PROMIS_FILTER_MASK_CTRL | WIFI_PROMIS_FILTER_MASK_MISC;
  esp_wifi_set_promiscuous_filter(&f);
  f.filter_mask = WIFI_PROMIS_CTRL_FILTER_MASK_BA | WIFI_PROMIS_CTRL_FILTER_MASK_RTS | WIFI_PROMIS_CTRL_FILTER_MASK_ACK;
  esp_wifi_set_promiscuous_ctrl_filter(&f);
  esp_wifi_set_promiscuous_rx_cb(aoReceber);
  esp_err_t r = esp_wifi_set_promiscuous(true);
  if (r != ESP_OK) { aviso("err", String("Escuta falhou: ") + esp_err_to_name(r)); return; }
  sintonizar(canal, lado);
  if (m == FIXO && !sintonizado) { parar(); return; }
  portENTER_CRITICAL(&trava);
  janelas[ativa].nEst = janelas[ativa].nRede = janelas[ativa].nEnt = 0;
  portEXIT_CRITICAL(&trava);
  modo = m;
  inicioJanela = millis();
  dizerModo();
}

static void parar() {
  esp_wifi_set_promiscuous(false);
  modo = PARADO;
  dizerModo();
}

// ---------------------------------------------------------------- comandos
static String linha;
static bool cancelar = false;
static String pendente;

static bool lerLinha(String &saida) {
  while (USBIO.available()) {
    char c = USBIO.read();
    if (c == '\n') { saida = linha; linha = ""; saida.trim(); return saida.length() > 0; }
    if (linha.length() < 200) linha += c;
  }
  return false;
}
// Só um comando de escuta, ou outra busca, interrompe a busca na rede. Ele fica guardado para depois.
static bool interrompido() {
  String l;
  while (!cancelar && lerLinha(l))
    if (l.startsWith("SCAN") || l.startsWith("LOCK") || l.startsWith("STOP") || l.startsWith("LAN")) { pendente = l; cancelar = true; }
  return cancelar;
}

// ---------------------------------------------------------------- busca na rede local
struct Vizinho { uint32_t ip; uint8_t mac[6]; };
static Vizinho vizinhos[254];
static int nVizinhos;

struct PedidoArp { struct netif *nif; uint32_t base; int de, ate; };

static esp_err_t arpPerguntar(void *c) {
  PedidoArp *a = (PedidoArp *)c;
  for (int i = a->de; i < a->ate; i++) {
    ip4_addr_t ip;
    ip.addr = htonl(a->base + i);
    etharp_request(a->nif, &ip);
  }
  return ESP_OK;
}
// Guarda tudo o que está na tabela agora, e não só o último lote: celular dormindo responde com atraso.
static esp_err_t arpColher(void *c) {
  PedidoArp *a = (PedidoArp *)c;
  for (size_t i = 0; i < ARP_TABLE_SIZE; i++) {
    ip4_addr_t *ip;
    struct netif *nif;
    struct eth_addr *m;
    if (!etharp_get_entry(i, &ip, &nif, &m) || nif != a->nif) continue;
    bool novo = true;
    for (int k = 0; k < nVizinhos; k++) if (vizinhos[k].ip == ip->addr) novo = false;
    if (novo && nVizinhos < 254) {
      vizinhos[nVizinhos].ip = ip->addr;
      memcpy(vizinhos[nVizinhos++].mac, m->addr, 6);
    }
  }
  return ESP_OK;
}

static String ipTexto(uint32_t ip) { return IPAddress(ip).toString(); }

static void progresso(const char *fase, int feito, int total) {
  fila = "{\"e\":\"lan\",\"k\":\"prog\",\"f\":\"" + String(fase) + "\",\"n\":" + String(feito) + ",\"de\":" + String(total) + "}";
  enviar();
}
static void servico(uint32_t ip, const char *tipo, const String &texto) {
  fila = "{\"e\":\"lan\",\"k\":\"svc\",\"ip\":\"" + ipTexto(ip) + "\",\"p\":\"" + tipo + "\",\"x\":\"" + limpo(texto) + "\"}";
  enviar();
}

static const uint16_t PORTAS[] = {554, 8554, 10554, 34567, 37777, 8899, 2020, 8800, 1935, 9000, 80, 81, 88, 8080, 8000, 5000, 6668};
static const int N_PORTAS = sizeof(PORTAS) / sizeof(PORTAS[0]);

static int abrir(uint32_t ip, uint16_t porta) {
  int s = socket(AF_INET, SOCK_STREAM, 0);
  if (s < 0) return -1;
  fcntl(s, F_SETFL, O_NONBLOCK);
  struct sockaddr_in a = {};
  a.sin_family = AF_INET;
  a.sin_port = htons(porta);
  a.sin_addr.s_addr = ip;
  if (connect(s, (struct sockaddr *)&a, sizeof(a)) < 0 && errno != EINPROGRESS) { close(s); return -1; }
  return s;
}

// Faz um único pedido educado e lê o começo da resposta.
static String perguntar(int s, const String &pedido, uint32_t espera) {
  send(s, pedido.c_str(), pedido.length(), 0);
  String r;
  char b[256];
  uint32_t t0 = millis();
  while (millis() - t0 < espera && r.length() < 1500) {
    fd_set f;
    FD_ZERO(&f);
    FD_SET(s, &f);
    struct timeval tv = {0, 100000};
    if (select(s + 1, &f, nullptr, nullptr, &tv) <= 0) continue;
    int n = recv(s, b, sizeof(b), 0);
    if (n <= 0) break;
    r.concat(b, n);
  }
  return r;
}

static String trecho(const String &r, const char *ini, const char *fim) {
  String baixo = r;
  baixo.toLowerCase();
  int a = baixo.indexOf(ini);
  if (a < 0) return "";
  a += strlen(ini);
  int b = baixo.indexOf(fim, a);
  if (b < 0) b = r.length();
  String o = r.substring(a, b);
  o.trim();
  return o;
}

static void sondarPortas(uint32_t ip) {
  const int LOTE = 7;
  for (int base = 0; base < N_PORTAS; base += LOTE) {
    int s[LOTE], n = min(LOTE, N_PORTAS - base);
    for (int i = 0; i < n; i++) s[i] = abrir(ip, PORTAS[base + i]);
    // Primeiro espera por todas do lote, depois pergunta uma a uma: porta lenta não faz perder as outras.
    bool aberta[LOTE] = {};
    uint32_t t0 = millis();
    while (millis() - t0 < 700) {
      fd_set w;
      FD_ZERO(&w);
      int maior = -1;
      for (int i = 0; i < n; i++) if (s[i] >= 0 && !aberta[i]) { FD_SET(s[i], &w); maior = max(maior, s[i]); }
      if (maior < 0) break;
      struct timeval tv = {0, 100000};
      if (select(maior + 1, nullptr, &w, nullptr, &tv) <= 0) continue;
      for (int i = 0; i < n; i++) {
        if (s[i] < 0 || aberta[i] || !FD_ISSET(s[i], &w)) continue;
        int erro = 0;
        socklen_t l = sizeof(erro);
        getsockopt(s[i], SOL_SOCKET, SO_ERROR, &erro, &l);
        if (!erro) { aberta[i] = true; continue; }
        close(s[i]);
        s[i] = -1;
      }
    }
    for (int i = 0; i < n && !interrompido(); i++) if (aberta[i]) {
      uint16_t p = PORTAS[base + i];
      String txt;
      bool confirmado = false;
      if (p == 554 || p == 8554 || p == 10554) {
        String r = perguntar(s[i], "OPTIONS rtsp://" + ipTexto(ip) + ":" + String(p) + "/ RTSP/1.0\r\nCSeq: 1\r\n\r\n", 900);
        confirmado = r.startsWith("RTSP/");
        if (confirmado) txt = trecho(r, "server:", "\r\n");
      } else if (p == 80 || p == 81 || p == 88 || p == 8080 || p == 8000 || p == 5000) {
        String r = perguntar(s[i], "GET / HTTP/1.0\r\nHost: " + ipTexto(ip) + "\r\n\r\n", 900);
        confirmado = r.startsWith("HTTP/");
        txt = trecho(r, "server:", "\r\n");
        String t = trecho(r, "<title>", "</title>");
        if (t.length()) txt += (txt.length() ? " | " : "") + t;
      }
      fila = "{\"e\":\"lan\",\"k\":\"port\",\"ip\":\"" + ipTexto(ip) + "\",\"p\":" + String(p) + ",\"ok\":" + (confirmado ? "1" : "0") + ",\"x\":\"" + limpo(txt) + "\"}";
      enviar();
    }
    for (int i = 0; i < n; i++) if (s[i] >= 0) close(s[i]);
  }
}

static void mandarUdp(int s, const char *ip, uint16_t porta, const void *d, int n) {
  struct sockaddr_in a = {};
  a.sin_family = AF_INET;
  a.sin_port = htons(porta);
  a.sin_addr.s_addr = inet_addr(ip);
  sendto(s, d, n, 0, (struct sockaddr *)&a, sizeof(a));
}

static const char *MDNS[] = {"_rtsp", "_onvif", "_hap", "_axis-video"};

static void descobrirServicos() {
  // Um soquete por protocolo, para saber quem respondeu a quê.
  enum { ONVIF, SSDP, P2P, MD, TPLINK, DAHUA, N };
  int s[N];
  for (int i = 0; i < N; i++) {
    s[i] = socket(AF_INET, SOCK_DGRAM, 0);
    if (s[i] < 0) continue;
    int sim = 1;
    setsockopt(s[i], SOL_SOCKET, SO_BROADCAST, &sim, sizeof(sim));
    fcntl(s[i], F_SETFL, O_NONBLOCK);
    struct in_addr eu;
    eu.s_addr = (uint32_t)WiFi.localIP();
    setsockopt(s[i], IPPROTO_IP, IP_MULTICAST_IF, &eu, sizeof(eu));
  }
  // Câmeras da família Dahua se anunciam sozinhas neste grupo.
  if (s[DAHUA] >= 0) {
    struct sockaddr_in a = {};
    a.sin_family = AF_INET;
    a.sin_port = htons(37810);
    a.sin_addr.s_addr = INADDR_ANY;
    bind(s[DAHUA], (struct sockaddr *)&a, sizeof(a));
    struct ip_mreq g = {};
    g.imr_multiaddr.s_addr = inet_addr("239.255.255.251");
    g.imr_interface.s_addr = (uint32_t)WiFi.localIP();
    setsockopt(s[DAHUA], IPPROTO_IP, IP_ADD_MEMBERSHIP, &g, sizeof(g));
  }
  static const char sonda[] =
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?><e:Envelope xmlns:e=\"http://www.w3.org/2003/05/soap-envelope\" "
    "xmlns:w=\"http://schemas.xmlsoap.org/ws/2004/08/addressing\" xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\" "
    "xmlns:dn=\"http://www.onvif.org/ver10/network/wsdl\"><e:Header><w:MessageID>uuid:5f1b7a52-0c1e-4d0b-9a53-3c9e6d2b7f10</w:MessageID>"
    "<w:To e:mustUnderstand=\"true\">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>"
    "<w:Action e:mustUnderstand=\"true\">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>"
    "<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>";
  static const char busca[] = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n";
  static const char dh[] = "{ \"method\" : \"DHDiscover.search\", \"params\" : { \"mac\" : \"\", \"uni\" : 1 } }\n";
  static const uint8_t p2p[] = {0xF1, 0x30, 0x00, 0x00};  // "tem alguém aí?" do protocolo P2P de câmeras baratas

  // Cada par (ip, protocolo) é reportado uma vez.
  uint32_t vistos[N][40];
  int nv[N] = {0};
  static char b[1400];
  uint32_t t0 = millis(), ultimo = 0;
  int envios = 0;
  while (millis() - t0 < 6000 && !interrompido()) {
    if (envios < 3 && millis() - ultimo > 900) {
      envios++;
      ultimo = millis();
      if (s[ONVIF] >= 0) mandarUdp(s[ONVIF], "239.255.255.250", 3702, sonda, sizeof(sonda) - 1);
      if (s[SSDP] >= 0) mandarUdp(s[SSDP], "239.255.255.250", 1900, busca, sizeof(busca) - 1);
      if (s[P2P] >= 0) mandarUdp(s[P2P], "255.255.255.255", 32108, p2p, sizeof(p2p));
      if (s[TPLINK] >= 0) {
        mandarUdp(s[TPLINK], "255.255.255.255", 20002, PERGUNTA_TPLINK, sizeof(PERGUNTA_TPLINK));
        mandarUdp(s[TPLINK], "255.255.255.255", 20004, PERGUNTA_TPLINK, sizeof(PERGUNTA_TPLINK));
      }
      if (s[DAHUA] >= 0) {
        uint8_t m[32 + sizeof(dh)] = {0x20, 0, 0, 0, 'D', 'H', 'I', 'P'};
        m[16] = m[24] = sizeof(dh) - 1;
        memcpy(m + 32, dh, sizeof(dh) - 1);
        mandarUdp(s[DAHUA], "239.255.255.251", 37810, m, 32 + sizeof(dh) - 1);
      }
      for (int q = 0; q < 4 && s[MD] >= 0; q++) {
        uint8_t m[64] = {0, (uint8_t)(q + 1), 0, 0, 0, 1, 0, 0, 0, 0, 0, 0};
        int k = 12;
        const char *partes[] = {MDNS[q], "_tcp", "local"};
        for (const char *parte : partes) { int l = strlen(parte); m[k++] = l; memcpy(m + k, parte, l); k += l; }
        m[k++] = 0;
        m[k++] = 0; m[k++] = 12;     // PTR
        m[k++] = 0x80; m[k++] = 1;   // IN, resposta direta
        mandarUdp(s[MD], "224.0.0.251", 5353, m, k);
      }
    }
    for (int i = 0; i < N; i++) {
      if (s[i] < 0) continue;
      struct sockaddr_in de;
      socklen_t l = sizeof(de);
      int n = recvfrom(s[i], b, sizeof(b) - 1, 0, (struct sockaddr *)&de, &l);
      if (n <= 0) continue;
      b[n] = 0;
      uint32_t ip = de.sin_addr.s_addr;
      bool ja = false;
      for (int k = 0; k < nv[i]; k++) if (vistos[i][k] == ip) ja = true;
      if (ja) continue;
      if (i == ONVIF) {
        String r(b);
        if (r.indexOf("ProbeMatch") < 0) continue;
        String x = trecho(r, "onvif.org/name/", " ") + " " + trecho(r, "onvif.org/hardware/", " ");
        servico(ip, "onvif", x);
      } else if (i == SSDP) {
        String r(b);
        servico(ip, "ssdp", trecho(r, "server:", "\r\n"));
      } else if (i == P2P) {
        if ((uint8_t)b[0] != 0xF1) continue;
        servico(ip, "p2p", "");
      } else if (i == TPLINK) {
        if (n < 20) continue;
        String r(b + 16);
        r.replace("\": \"", "\":\"");
        String x = trecho(r, "\"device_type\":\"", "\"") + " " + trecho(r, "\"device_model\":\"", "\"");
        x.trim();
        if (!x.length()) continue;
        servico(ip, "tplink", x);
      } else if (i == DAHUA) {
        if (n < 40 || ip == (uint32_t)WiFi.localIP() || memcmp(b + 4, "DHIP", 4)) continue;
        String r(b + 32);
        r.replace("\" : \"", "\":\"");
        if (r.indexOf("DHDiscover.search") >= 0 || r.indexOf("eviceType") < 0) continue;
        servico(ip, "dahua", trecho(r, "\"devicetype\":\"", "\""));
      } else {
        // Só vale se a resposta trouxer ao menos um registro.
        if (n < 12 || (b[6] == 0 && b[7] == 0)) continue;
        int q = b[1] - 1;
        if (q < 0 || q > 3) continue;
        servico(ip, "mdns", MDNS[q]);
      }
      if (nv[i] < 40) vistos[i][nv[i]++] = ip;
    }
    delay(5);
  }
  for (int i = 0; i < N; i++) if (s[i] >= 0) close(s[i]);
}

static void buscarNaRede(const String &ssid, const String &senha) {
  if (modo != PARADO) parar();
  cancelar = false;
  WiFi.persistent(false);  // a senha fica só na memória, some ao desligar
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  delay(100);
  WiFi.begin(ssid.c_str(), senha.length() ? senha.c_str() : nullptr);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000 && !interrompido()) delay(50);
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.disconnect();
    fila = "{\"e\":\"lan\",\"k\":\"fail\",\"c\":" + String(cancelar ? 1 : 0) + "}";
    enviar();
    return;
  }
  uint32_t ip = ntohl((uint32_t)WiFi.localIP()), masc = ntohl((uint32_t)WiFi.subnetMask());
  bool grande = masc < 0xFFFFFF00;
  if (grande) masc = 0xFFFFFF00;
  uint32_t base = ip & masc;
  int total = (int)(~masc);
  uint8_t eu[6];
  WiFi.macAddress(eu);
  fila = "{\"e\":\"lan\",\"k\":\"join\",\"ip\":\"" + WiFi.localIP().toString() + "\",\"gw\":\"" + WiFi.gatewayIP().toString() +
         "\",\"ch\":" + String(WiFi.channel()) + ",\"parcial\":" + (grande ? "1" : "0") + ",\"eu\":\"";
  hexa(fila, eu, 6);
  fila += "\"}";
  enviar();

  // 1. Quem está na rede (ARP). A tabela do chip é pequena, então vai de 8 em 8.
  nVizinhos = 0;
  PedidoArp a = {(struct netif *)esp_netif_get_netif_impl(WiFi.STA.netif()), base, 0, 0};
  for (int volta = 0; volta < 3; volta++) {
    for (int i = 1; i < total && !interrompido(); i += 8) {
      a.de = i;
      a.ate = min(i + 8, total);
      esp_netif_tcpip_exec(arpPerguntar, &a);
      // Colhe duas vezes por lote, porque a tabela só guarda 10 respostas.
      for (int k = 0; k < 2; k++) { delay(50); esp_netif_tcpip_exec(arpColher, &a); }
      if (i % 32 == 1) progresso("arp", volta * total + i, total * 3);
    }
    for (int k = 0; k < 10 && !interrompido(); k++) { delay(50); esp_netif_tcpip_exec(arpColher, &a); }
  }
  for (int i = 0; i < nVizinhos; i++) {
    fila = "{\"e\":\"lan\",\"k\":\"host\",\"ip\":\"" + ipTexto(vizinhos[i].ip) + "\",\"m\":\"";
    hexa(fila, vizinhos[i].mac, 6);
    fila += "\"}";
    enviar();
  }
  // 2. Quem se anuncia como câmera.
  progresso("serv", 0, 1);
  if (!cancelar) descobrirServicos();
  // 3. Portas típicas de câmera em cada aparelho.
  for (int i = 0; i < nVizinhos && !interrompido(); i++) {
    progresso("port", i, nVizinhos);
    sondarPortas(vizinhos[i].ip);
  }
  WiFi.disconnect();
  fila = "{\"e\":\"lan\",\"k\":\"done\",\"n\":" + String(nVizinhos) + ",\"c\":" + String(cancelar ? 1 : 0) + "}";
  enviar();
}

// ---------------------------------------------------------------- VL53L0X (opcional)
static VL53L0X tof;
static bool temTof = false, tofLigado = false;

static void procurarTof() {
  Wire.begin(PINO_SDA, PINO_SCL, 400000);
  tof.setTimeout(200);
  temTof = tof.init();
}
static void lerTof() {
  if (!tofLigado || !(tof.readReg(VL53L0X::RESULT_INTERRUPT_STATUS) & 7)) return;
  uint8_t b[12];
  tof.readMulti(VL53L0X::RESULT_RANGE_STATUS, b, 12);
  tof.writeReg(VL53L0X::SYSTEM_INTERRUPT_CLEAR, 1);
  // Taxas em ponto fixo 9.7: milhões de fótons contados por segundo.
  float sinal = ((b[6] << 8) | b[7]) / 128.0f, ambiente = ((b[8] << 8) | b[9]) / 128.0f;
  int mm = (b[10] << 8) | b[11];
  fila = "{\"e\":\"tof\",\"d\":" + String(mm) + ",\"s\":" + String(sinal, 2) + ",\"a\":" + String(ambiente, 2) + ",\"q\":" + String((b[0] >> 3) & 15) + "}";
  enviar();
}

// ---------------------------------------------------------------- principal
static void apresentar() {
  uint8_t m[6];
  esp_read_mac(m, ESP_MAC_WIFI_STA);
  fila = "{\"e\":\"hello\",\"fw\":\"" + String(VERSAO) + "\",\"tof\":" + (temTof ? "1" : "0") + ",\"mac\":\"";
  hexa(fila, m, 6);
  fila += "\"}";
  enviar();
}

static void executar(const String &l) {
  String c = l, r;
  int t = l.indexOf('\t');
  if (t >= 0) { c = l.substring(0, t); r = l.substring(t + 1); }
  int t2 = r.indexOf('\t');
  String a1 = t2 >= 0 ? r.substring(0, t2) : r, a2 = t2 >= 0 ? r.substring(t2 + 1) : "";
  if (c == "HELLO") {
    if (!temTof) procurarTof();
    apresentar();
    dizerModo();
  } else if (c == "SCAN") {
    // SCAN <canal:lado,canal:lado,...> <ms em cada canal>
    nRoda = posRoda = 0;
    permanencia = 260;
    for (int i = 0; i < (int)a1.length() && nRoda < 13;) {
      int v = a1.indexOf(',', i);
      if (v < 0) v = a1.length();
      String item = a1.substring(i, v);
      int dois = item.indexOf(':'), ch = item.toInt();
      if (ch >= 1 && ch <= 13) { rodaCanal[nRoda] = ch; rodaLado[nRoda++] = dois > 0 ? item.substring(dois + 1).toInt() : 0; }
      i = v + 1;
    }
    if (!nRoda) for (; nRoda < 13; nRoda++) { rodaCanal[nRoda] = nRoda + 1; rodaLado[nRoda] = 0; }
    else if (a2.length()) permanencia = constrain(a2.toInt(), 60, 1000);
    escutar(VARRER, rodaCanal[0], rodaLado[0]);
  } else if (c == "LOCK") {
    int ch = a1.toInt(), lado = a2.toInt();
    if (ch >= 1 && ch <= 13) escutar(FIXO, ch, lado);
    else aviso("err", "Canal invalido");
  } else if (c == "STOP") {
    parar();
  } else if (c == "LAN") {
    buscarNaRede(a1, a2);
  } else if (c == "LED") {
    // LED <rrggbb> <período da piscada em ms, 0 = contínua>
    uint32_t cor = strtoul(a1.c_str(), nullptr, 16);
    ledR = cor >> 16; ledG = cor >> 8; ledB = cor;
    ledPeriodo = a2.toInt();
    ledPedido = millis();
    if (!cor) apagarLuz();
    else if (ledAceso) luz(ledR, ledG, ledB);
  } else if (c == "TOF") {
    if (!temTof) { aviso("err", "VL53L0X nao encontrado"); return; }
    bool ligar = a1 == "1";
    if (ligar && !tofLigado) tof.startContinuous(100);
    if (!ligar && tofLigado) tof.stopContinuous();
    tofLigado = ligar;
  }
}

void setup() {
  apagarLuz();
  USBIO.setRxBufferSize(1024);
  USBIO.setTxBufferSize(16384);
  USBIO.begin(115200);
  USBIO.setTxTimeoutMs(50);  // sem painel aberto, descarta em vez de travar
  fila.reserve(8192);
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  procurarTof();
  apresentar();
}

void loop() {
  String l;
  if (pendente.length()) { l = pendente; pendente = ""; cancelar = false; executar(l); }
  else if (lerLinha(l)) executar(l);

  uint32_t agora = millis();
  if (modo == VARRER && agora - inicioJanela >= permanencia) {
    int anterior = canalAtual;
    bool valia = sintonizado;
    posRoda = (posRoda + 1) % nRoda;
    sintonizar(rodaCanal[posRoda], rodaLado[posRoda]);
    despejar(inicioJanela, agora, anterior, valia);
    inicioJanela = millis();
  } else if (modo == FIXO && agora - inicioJanela >= JANELA_MS) {
    despejar(inicioJanela, agora, canalAtual);
    inicioJanela = agora;
  }
  cuidarLuz();
  lerTof();
  delay(1);
}
