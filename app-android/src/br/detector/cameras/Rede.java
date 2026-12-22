package br.detector.cameras;

import java.io.IOException;
import java.io.InputStream;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.*;

/**
 * Descobre e identifica os aparelhos da rede local. Só pergunta quem é: não testa senha, não procura falha e não abre vídeo.
 * Não usa nada do Android, para poder ser testada no computador.
 * Cada achado sai como uma linha JSON, no mesmo formato da busca feita pela placa.
 */
class Rede implements Runnable {
    interface Saida { void diz(String json); }

    // Portas de câmera, e as que ajudam a dizer que o aparelho é outra coisa.
    private static final int[] PORTAS = {554, 8554, 10554, 7070, 1935, 34567, 37777, 8899, 2020, 8800, 9000, 9527, 4747,
        80, 81, 82, 88, 443, 5000, 8000, 8080, 8081, 8088, 8443, 8888,
        22, 139, 445, 515, 631, 3389, 5540, 6668, 7000, 8001, 8008, 8009, 8060, 9100, 49152, 62078};
    private static final int[] HTTP = {80, 81, 82, 88, 5000, 8000, 8080, 8081, 8088, 8888, 8001, 8008, 8060, 49152, 8899, 2020};
    private static final int[] TLS = {443, 8443};
    private static final int[] RTSP = {554, 8554, 10554, 7070};
    private static final int[] ONVIF = {80, 8899, 2020, 8000, 8080, 5000, 88, 81};
    // Basta uma resposta, até uma recusa, para saber que há alguém ali.
    private static final int[] SINAIS_DE_VIDA = {80, 443, 554, 62078};

    private final int eu, gw, base, n;
    private final boolean parcial;
    private final NetworkInterface placa;
    private final Saida saida;
    volatile boolean parar;

    private final Set<Integer> vivos = Collections.synchronizedSet(new TreeSet<Integer>());
    private final Set<String> ditos = Collections.synchronizedSet(new HashSet<String>());
    private final Map<String, Integer> paginas = Collections.synchronizedMap(new LinkedHashMap<String, Integer>());
    private final Map<Integer, String> nomesDns = new TreeMap<Integer, String>();

    Rede(int eu, int prefixo, int gw, NetworkInterface placa, Saida s) {
        this.eu = eu; this.gw = gw; this.placa = placa; this.saida = s;
        // Rede grande demais: confere os 1.022 endereços mais próximos do tablet.
        parcial = prefixo < 22;
        int p = Math.max(22, Math.min(30, prefixo));
        base = eu & (-1 << (32 - p));
        n = (1 << (32 - p)) - 2;
    }

    static String texto(int ip) { return (ip >>> 24) + "." + (ip >> 16 & 255) + "." + (ip >> 8 & 255) + "." + (ip & 255); }
    static int numero(byte[] b) { return b.length != 4 ? 0 : (b[0] & 255) << 24 | (b[1] & 255) << 16 | (b[2] & 255) << 8 | b[3] & 255; }
    private static InetAddress endereco(int ip) throws UnknownHostException {
        return InetAddress.getByAddress(new byte[] {(byte) (ip >>> 24), (byte) (ip >> 16), (byte) (ip >> 8), (byte) ip});
    }
    private boolean daqui(int ip) { return ip != eu && ip > base && ip <= base + n || ip == gw; }
    private static boolean tem(int[] l, int v) { for (int x : l) if (x == v) return true; return false; }

    // ---------------------------------------------------------------- saída
    private static String limpo(String s) {
        StringBuilder r = new StringBuilder();
        for (int i = 0; i < s.length() && r.length() < 160; i++) {
            char c = s.charAt(i);
            r.append(c < ' ' || c == '"' || c == '\\' || c == '<' || c == '>' || c == '\u2028' || c == '\u2029' || c == '\u007f' ? ' ' : c);
        }
        return r.toString().trim().replaceAll("\\s+", " ");
    }
    /** pares: nome, valor, nome, valor... Números vão sem aspas. */
    private void diz(String k, Object... pares) {
        StringBuilder j = new StringBuilder("{\"e\":\"lan\",\"k\":\"").append(k).append('"');
        for (int i = 0; i < pares.length; i += 2) {
            j.append(",\"").append(pares[i]).append("\":");
            if (pares[i + 1] instanceof Integer) j.append(pares[i + 1]); else j.append('"').append(limpo(String.valueOf(pares[i + 1]))).append('"');
        }
        saida.diz(j.append('}').toString());
    }
    private void vivo(int ip) { if (daqui(ip) && vivos.add(ip)) diz("host", "ip", texto(ip)); }
    /** O que o aparelho disse, uma vez só por tipo e texto. */
    private void servico(int ip, String tipo, String x) {
        if (!daqui(ip) || parar) return;
        vivo(ip);
        x = limpo(x);
        if (ditos.add(ip + tipo + x)) diz("svc", "ip", texto(ip), "p", tipo, "x", x);
    }

    // ---------------------------------------------------------------- busca
    @Override public void run() {
        ExecutorService turma = Executors.newFixedThreadPool(64);
        diz("join", "ip", texto(eu), "gw", texto(gw), "parcial", parcial ? 1 : 0, "fonte", "tablet");
        try {
            // 1. Quem está aí. Anúncios, nomes e sinais de vida ao mesmo tempo.
            diz("prog", "f", "arp", "n", 0, "de", 1);
            List<Future<?>> l = new ArrayList<Future<?>>();
            l.add(turma.submit(new Runnable() { public void run() { anuncios(); } }));
            l.add(turma.submit(new Runnable() { public void run() { mdns(); } }));
            l.add(turma.submit(new Runnable() { public void run() { nomesDoRoteador(); } }));
            // O eco acha quem ignora conexões. Em rede grande ele demoraria demais.
            if (n <= 254) for (int i = 1; i <= n; i++) if (base + i != eu) {
                final int ip = base + i;
                l.add(turma.submit(new Runnable() { public void run() {
                    try { if (!parar && !vivos.contains(ip) && endereco(ip).isReachable(1000)) vivo(ip); } catch (IOException e) { }
                } }));
            }
            List<long[]> alvos = new ArrayList<long[]>();
            for (int p : SINAIS_DE_VIDA) for (int i = 1; i <= n; i++) if (base + i != eu) alvos.add(new long[] {base + i, p});
            conectar(alvos, 3300, 900, null);
            espera(l, 9000);
            if (gw != 0) vivo(gw);   // sem ele não haveria rede
            if (parar) return;
            // Um roteador que inventa nome para todo endereço não ajuda.
            int fora = 0;
            for (int ip : nomesDns.keySet()) if (!vivos.contains(ip)) fora++;
            for (Map.Entry<Integer, String> e : nomesDns.entrySet())
                if (vivos.contains(e.getKey())) diz("nome", "ip", texto(e.getKey()), "x", e.getValue());
                else if (fora < 40 && e.getKey() != eu) diz("calado", "ip", texto(e.getKey()), "x", e.getValue());

            // 2. Portas de quem respondeu.
            diz("prog", "f", "portas", "n", 0, "de", vivos.size());
            alvos.clear();
            final List<Integer> aqui = new ArrayList<Integer>(vivos);
            for (int p : PORTAS) for (int ip : aqui) alvos.add(new long[] {ip, p});
            final List<int[]> abertas = Collections.synchronizedList(new ArrayList<int[]>());
            conectar(alvos, 1600, 600, abertas);
            if (parar) return;

            // 3. O que cada porta aberta diz de si.
            diz("prog", "f", "quem", "n", 0, "de", abertas.size());
            l.clear();
            for (final int[] a : abertas) l.add(turma.submit(new Runnable() { public void run() { identificar(a[0], a[1]); } }));
            for (final Map.Entry<String, Integer> e : new ArrayList<Map.Entry<String, Integer>>(paginas.entrySet()))
                l.add(turma.submit(new Runnable() { public void run() { descricao(e.getValue(), e.getKey()); } }));
            espera(l, 12000);
        } catch (Exception e) {
            parar = true;
        } finally {
            boolean cortada = parar;
            parar = true;
            turma.shutdownNow();
            diz("done", "n", vivos.size(), "c", cortada ? 1 : 0);
        }
    }
    private void espera(List<Future<?>> l, long ms) {
        long fim = System.nanoTime() + ms * 1000000L;
        for (Future<?> f : l) try { f.get(Math.max(1, (fim - System.nanoTime()) / 1000000L), TimeUnit.MILLISECONDS); } catch (Exception e) { f.cancel(true); }
    }

    /** Abre muitas conexões de uma vez. Com lista, guarda as abertas; sem lista, só anota quem está vivo. */
    private void conectar(List<long[]> alvos, int espera, int juntas, List<int[]> abertas) throws IOException {
        Selector s = Selector.open();
        Map<SelectionKey, Long> prazos = new LinkedHashMap<SelectionKey, Long>();
        try {
            int i = 0;
            while (!parar && (i < alvos.size() || !prazos.isEmpty())) {
                while (i < alvos.size() && prazos.size() < juntas) {
                    long[] a = alvos.get(i++);
                    int ip = (int) a[0];
                    if (abertas == null && vivos.contains(ip)) continue;
                    SocketChannel c = null;
                    try {
                        c = SocketChannel.open();
                        c.configureBlocking(false);
                        boolean ja = c.connect(new InetSocketAddress(endereco(ip), (int) a[1]));
                        SelectionKey k = c.register(s, SelectionKey.OP_CONNECT, a);
                        prazos.put(k, System.nanoTime() + espera * 1000000L);
                        if (ja) resultado(k, prazos, abertas);
                    } catch (IOException e) {
                        if (recusou(e)) vivo(ip);
                        if (c != null) try { c.close(); } catch (IOException x) { }
                    }
                }
                s.select(50);
                for (Iterator<SelectionKey> it = s.selectedKeys().iterator(); it.hasNext();) { SelectionKey k = it.next(); it.remove(); if (k.isValid()) resultado(k, prazos, abertas); }
                long agora = System.nanoTime();
                // Os prazos estão em ordem: o primeiro que ainda não venceu encerra a volta.
                for (Iterator<Map.Entry<SelectionKey, Long>> it = prazos.entrySet().iterator(); it.hasNext();) {
                    Map.Entry<SelectionKey, Long> e = it.next();
                    if (e.getValue() > agora) break;
                    it.remove(); e.getKey().channel().close();
                }
            }
        } finally {
            for (SelectionKey k : prazos.keySet()) k.channel().close();
            s.close();
        }
    }
    private void resultado(SelectionKey k, Map<SelectionKey, Long> prazos, List<int[]> abertas) throws IOException {
        long[] a = (long[]) k.attachment();
        try {
            if (!((SocketChannel) k.channel()).finishConnect()) return;
            vivo((int) a[0]);
            if (abertas != null) abertas.add(new int[] {(int) a[0], (int) a[1]});
        } catch (IOException e) { if (recusou(e)) vivo((int) a[0]); }
        prazos.remove(k);
        k.channel().close();
    }
    private static boolean recusou(IOException e) { String m = String.valueOf(e.getMessage()).toLowerCase(Locale.ROOT); return m.contains("refused") || m.contains("reset"); }

    // ---------------------------------------------------------------- quem se anuncia
    private static final String WSD = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><e:Envelope xmlns:e=\"http://www.w3.org/2003/05/soap-envelope\" "
        + "xmlns:w=\"http://schemas.xmlsoap.org/ws/2004/08/addressing\" xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\" "
        + "xmlns:dn=\"http://www.onvif.org/ver10/network/wsdl\"><e:Header><w:MessageID>uuid:%s</w:MessageID>"
        + "<w:To e:mustUnderstand=\"true\">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>"
        + "<w:Action e:mustUnderstand=\"true\">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>"
        + "<e:Body><d:Probe>%s</d:Probe></e:Body></e:Envelope>";
    private static byte[] hex(String h) { byte[] b = new byte[h.length() / 2]; for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16); return b; }
    private static byte[] bytes(String s) { return s.getBytes(StandardCharsets.UTF_8); }

    private DatagramSocket[] so;
    private void manda(int i, String ip, int porta, byte[] d) {
        try { so[i].send(new DatagramPacket(d, d.length, InetAddress.getByName(ip), porta)); } catch (Exception e) { }
    }
    /** Um soquete por protocolo, para saber quem respondeu a quê. */
    private void anuncios() {
        final int ONV = 0, SSDP = 1, P2P = 2, TPL = 3, DAH = 4, HIK = 5, XM = 6, MIIO = 7, NBT = 8, TUYA = 9, TUYA2 = 10, N = 11;
        so = new DatagramSocket[N];
        try {
            for (int i = 0; i < N; i++) try {
                MulticastSocket m = new MulticastSocket(i == DAH ? 37810 : i == TUYA ? 6666 : i == TUYA2 ? 6667 : 0);
                m.setBroadcast(true); m.setTimeToLive(2); m.setSoTimeout(15);
                if (placa != null) m.setNetworkInterface(placa);
                if (i == DAH && placa != null) m.joinGroup(new InetSocketAddress("239.255.255.251", 37810), placa);
                so[i] = m;
            } catch (Exception e) { }
            byte[] dh = bytes("{ \"method\" : \"DHDiscover.search\", \"params\" : { \"mac\" : \"\", \"uni\" : 1 } }\n"), dah = new byte[32 + dh.length];
            dah[0] = 0x20; System.arraycopy(bytes("DHIP"), 0, dah, 4, 4); dah[16] = dah[24] = (byte) dh.length; System.arraycopy(dh, 0, dah, 32, dh.length);
            byte[] nbt = new byte[50];
            nbt[1] = 1; nbt[5] = 1; nbt[12] = 32; nbt[13] = 'C'; nbt[14] = 'K'; Arrays.fill(nbt, 15, 45, (byte) 'A'); nbt[47] = 0x21; nbt[49] = 1;
            byte[] b = new byte[4096];
            long t0 = System.nanoTime(), envio = 0;
            for (int voltas = 0; !parar && System.nanoTime() - t0 < 5200000000L;) {
                if (voltas < 3 && System.nanoTime() - t0 >= envio) {
                    voltas++; envio += 1100000000L;
                    manda(ONV, "239.255.255.250", 3702, bytes(String.format(WSD, UUID.randomUUID(), "<d:Types>dn:NetworkVideoTransmitter</d:Types>")));
                    manda(ONV, "239.255.255.250", 3702, bytes(String.format(WSD, UUID.randomUUID(), "")));
                    for (String st : new String[] {"ssdp:all", "upnp:rootdevice"})
                        manda(SSDP, "239.255.255.250", 1900, bytes("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: " + st + "\r\n\r\n"));
                    manda(P2P, "255.255.255.255", 32108, hex("f1300000"));
                    manda(TPL, "255.255.255.255", 20002, TPLINK);
                    manda(TPL, "255.255.255.255", 20004, TPLINK);
                    manda(DAH, "239.255.255.251", 37810, dah);
                    manda(HIK, "239.255.255.250", 37020, bytes("<?xml version=\"1.0\" encoding=\"utf-8\"?><Probe><Uuid>" + UUID.randomUUID() + "</Uuid><Types>inquiry</Types></Probe>"));
                    manda(XM, "255.255.255.255", 34569, hex("ff00000000000000000000000000fa0500000000"));
                    manda(MIIO, "255.255.255.255", 54321, hex("21310020ffffffffffffffffffffffffffffffffffffffffffffffffffffffff"));
                    if (voltas < 3) for (int i = 1; i <= n && !parar; i++) if (base + i != eu) manda(NBT, texto(base + i), 137, nbt);
                }
                for (int i = 0; i < N; i++) {
                    if (so[i] == null) continue;
                    for (int k = 0; k < 40; k++) {
                        DatagramPacket p = new DatagramPacket(b, b.length);
                        try { so[i].receive(p); } catch (IOException e) { break; }
                        int ip = numero(p.getAddress().getAddress()), t = p.getLength();
                        if (!daqui(ip)) continue;
                        try { resposta(i, ip, b, t); } catch (RuntimeException e) { }
                    }
                }
            }
        } finally { for (DatagramSocket s : so) if (s != null) s.close(); }
    }
    private void resposta(int i, int ip, byte[] b, int t) {
        String r = new String(b, 0, t, StandardCharsets.UTF_8);
        switch (i) {
            case 0:
                if (!r.contains("ProbeMatch")) return;
                if (r.contains("onvif") || r.contains("NetworkVideoTransmitter")) servico(ip, "onvif", trecho(r, "onvif.org/name/", "[\\s<]") + " " + trecho(r, "onvif.org/hardware/", "[\\s<]"));
                else servico(ip, "wsd", trecho(r, "<[^>/]*Types[^>]*>", "</").replaceAll("\\w+:", ""));
                return;
            case 1:
                servico(ip, "ssdp", trecho(r, "(?i)\\nserver:", "\\r?\\n"));
                String url = trecho(r, "(?i)\\nlocation:", "\\r?\\n");
                // Só lê a descrição se ela estiver no próprio aparelho.
                if (url.startsWith("http://" + texto(ip) + ":") || url.startsWith("http://" + texto(ip) + "/")) paginas.put(url, ip);
                return;
            case 2: if ((b[0] & 255) == 0xF1 && t >= 4) servico(ip, "p2p", ""); return;
            case 3:
                if (t < 20) return;
                String tipo = trecho(r, "\"device_type\"\\s*:\\s*\"", "\""), m = trecho(r, "\"device_model\"\\s*:\\s*\"", "\"");
                if (tipo.length() + m.length() > 0) servico(ip, "tplink", tipo + " " + m);
                return;
            case 4:
                if (t < 40 || !r.contains("DHIP") || !r.contains("eviceType")) return;
                servico(ip, "dahua", trecho(r, "\"DeviceType\"\\s*:\\s*\"", "\""));
                return;
            case 5: if (r.contains("ProbeMatch")) servico(ip, "hikvision", trecho(r, "<DeviceDescription>", "</")); return;
            case 6:
                if ((b[0] & 255) != 0xFF || !r.contains("NetWork.NetCommon")) return;
                servico(ip, "xmeye", trecho(r, "\"HostName\"\\s*:\\s*\"", "\""));
                return;
            case 7: if (t >= 32 && b[0] == 0x21 && b[1] == 0x31) servico(ip, "miio", ""); return;
            case 8: netbios(ip, b, t); return;
            default: if (t > 20) servico(ip, "tuya", "");
        }
    }
    private void netbios(int ip, byte[] b, int t) {
        if (t < 57) return;
        int q = b[56] & 255, i = 57;
        String nome = "";
        for (int k = 0; k < q && i + 18 <= t; k++, i += 18) if (nome.isEmpty() && b[i + 15] == 0 && (b[i + 16] & 0x80) == 0) nome = new String(b, i, 15, StandardCharsets.ISO_8859_1).trim();
        if (!nome.isEmpty()) servico(ip, "netbios", nome);
        if (i + 6 > t) return;
        StringBuilder m = new StringBuilder();
        for (int k = 0; k < 6; k++) m.append(String.format("%02x", b[i + k] & 255));
        if (!m.toString().equals("000000000000")) diz("host", "ip", texto(ip), "m", m.toString());
    }
    /** O texto entre dois padrões, ou vazio. */
    static String trecho(String s, String ini, String fim) {
        Matcher a = Pattern.compile(ini).matcher(s);
        if (!a.find()) return "";
        Matcher b = Pattern.compile(fim).matcher(s);
        return s.substring(a.end(), b.find(a.end()) ? b.start() : s.length()).trim();
    }

    // ---------------------------------------------------------------- DNS: mDNS e nomes que o roteador conhece
    private static byte[] perguntaDns(int id, String nome, int tipo, boolean multicast) {
        ByteBuffer b = ByteBuffer.allocate(300);
        b.putShort((short) id).putShort((short) (multicast ? 0 : 0x100)).putShort((short) 1).putShort((short) 0).putInt(0);
        for (String p : nome.split("\\.")) { byte[] x = bytes(p); b.put((byte) x.length).put(x); }
        b.put((byte) 0).putShort((short) tipo).putShort((short) (multicast ? 0x8001 : 1));
        return Arrays.copyOf(b.array(), b.position());
    }
    /** Lê um nome e devolve a posição seguinte em pos[0]. Pontos dentro de um rótulo viram espaço. */
    private static String nomeDns(byte[] b, int t, int[] pos) {
        StringBuilder r = new StringBuilder();
        int i = pos[0], volta = -1;
        for (int saltos = 0; i < t && saltos < 20;) {
            int c = b[i] & 255;
            if (c == 0) { i++; break; }
            if (c >= 0xC0) { if (volta < 0) volta = i + 2; i = (c & 63) << 8 | b[i + 1] & 255; saltos++; continue; }
            if (r.length() > 0) r.append('.');
            r.append(new String(b, i + 1, Math.min(c, t - i - 1), StandardCharsets.UTF_8).replace('.', ' '));
            i += c + 1;
        }
        pos[0] = volta < 0 ? i : volta;
        return r.toString();
    }
    private static class Registro { String nome, valor = ""; int tipo; }
    private static List<Registro> registros(byte[] b, int t) {
        List<Registro> l = new ArrayList<Registro>();
        if (t < 12) return l;
        int q = (b[4] & 255) << 8 | b[5] & 255, tot = 0;
        for (int i = 6; i < 12; i += 2) tot += (b[i] & 255) << 8 | b[i + 1] & 255;
        int[] p = {12};
        for (int i = 0; i < q; i++) { nomeDns(b, t, p); p[0] += 4; }
        for (int i = 0; i < tot && p[0] + 10 < t; i++) {
            Registro r = new Registro();
            r.nome = nomeDns(b, t, p);
            r.tipo = (b[p[0]] & 255) << 8 | b[p[0] + 1] & 255;
            int tam = (b[p[0] + 8] & 255) << 8 | b[p[0] + 9] & 255, d = p[0] + 10;
            if (r.tipo == 12) r.valor = nomeDns(b, t, new int[] {d});
            if (r.tipo == 33) r.valor = nomeDns(b, t, new int[] {d + 6});
            if (r.tipo == 16) { StringBuilder s = new StringBuilder(); for (int k = d; k < d + tam && k < t;) { int c = b[k] & 255; if (k + 1 + c > t) break; s.append(new String(b, k + 1, c, StandardCharsets.UTF_8)).append('\n'); k += c + 1; } r.valor = s.toString(); }
            p[0] = d + tam;
            l.add(r);
        }
        return l;
    }
    private static final String[] TIPOS = {"_services._dns-sd._udp", "_rtsp._tcp", "_onvif._tcp", "_axis-video._tcp", "_hap._tcp", "_matter._tcp", "_googlecast._tcp", "_airplay._tcp", "_raop._tcp",
        "_androidtvremote2._tcp", "_amzn-wplay._tcp", "_spotify-connect._tcp", "_sonos._tcp", "_ipp._tcp", "_printer._tcp", "_pdl-datastream._tcp", "_workstation._tcp", "_smb._tcp", "_companion-link._tcp", "_http._tcp", "_esphomelib._tcp", "_miio._udp"};
    private void mdns() {
        MulticastSocket s = null;
        try {
            s = new MulticastSocket(0);
            s.setTimeToLive(255); s.setSoTimeout(60);
            if (placa != null) s.setNetworkInterface(placa);
            InetAddress grupo = InetAddress.getByName("224.0.0.251");
            Set<String> pedir = new LinkedHashSet<String>(Arrays.asList(TIPOS)), pedidos = new HashSet<String>();
            byte[] b = new byte[9000];
            long t0 = System.nanoTime();
            for (int volta = 0; !parar && System.nanoTime() - t0 < 5200000000L;) {
                if (System.nanoTime() - t0 > volta * 1500000000L && volta < 3) { volta++; pedidos.clear(); }
                for (String t : new ArrayList<String>(pedir)) if (pedidos.add(t)) { byte[] d = perguntaDns(0, t + ".local", 12, true); s.send(new DatagramPacket(d, d.length, grupo, 5353)); }
                DatagramPacket p = new DatagramPacket(b, b.length);
                try { s.receive(p); } catch (SocketTimeoutException e) { continue; }
                int ip = numero(p.getAddress().getAddress());
                if (!daqui(ip)) continue;
                try {
                    for (Registro r : registros(b, p.getLength())) {
                        if (r.tipo == 12 && r.nome.startsWith("_services.")) { if (pedir.size() < 60) pedir.add(r.valor.replaceAll("\\.local$", "")); }
                        else if (r.tipo == 12 && r.nome.startsWith("_")) servico(ip, "mdns", r.nome.replaceAll("\\._(tcp|udp).*", "") + " " + r.valor.replaceAll("\\._[^.]+\\._(tcp|udp).*", ""));
                        else if (r.tipo == 16) for (String x : r.valor.split("\n")) if (x.matches("(?i)(fn|md|ty|model|am|manufacturer|product|mdl|deviceModel)=.+")) servico(ip, "modelo", x.substring(x.indexOf('=') + 1));
                        else if (r.tipo == 33) servico(ip, "nome", r.valor.replaceAll("\\.local$", ""));
                    }
                } catch (RuntimeException e) { }
            }
        } catch (IOException e) { } finally { if (s != null) s.close(); }
    }
    /** O roteador costuma saber o nome que cada aparelho deu ao pedir endereço. */
    private void nomesDoRoteador() {
        DatagramSocket s = null;
        try {
            s = new DatagramSocket(); s.setSoTimeout(250);
            InetAddress g = endereco(gw);
            byte[] b = new byte[1500];
            for (int volta = 0; volta < 2 && !parar; volta++) {
                int esperados = 0;
                for (int i = 1; i <= n && !parar; i++) {
                    int ip = base + i;
                    if (nomesDns.containsKey(ip)) continue;
                    byte[] d = perguntaDns(i, (ip & 255) + "." + (ip >> 8 & 255) + "." + (ip >> 16 & 255) + "." + (ip >>> 24) + ".in-addr.arpa", 12, false);
                    s.send(new DatagramPacket(d, d.length, g, 53));
                    esperados++;
                    if (i % 32 == 0) esperados -= colher(s, b);
                }
                for (int vazias = 0; vazias < 4 && esperados > 0 && !parar;) { int k = colher(s, b); if (k == 0) vazias++; esperados -= k; }
            }
        } catch (IOException e) { } finally { if (s != null) s.close(); }
    }
    private int colher(DatagramSocket s, byte[] b) throws IOException {
        int k = 0;
        for (;;) {
            DatagramPacket p = new DatagramPacket(b, b.length);
            try { s.receive(p); } catch (SocketTimeoutException e) { return k; }
            k++;
            int i = (b[0] & 255) << 8 | b[1] & 255;
            try { for (Registro r : registros(b, p.getLength())) if (r.tipo == 12 && i >= 1 && i <= n && !r.valor.isEmpty()) nomesDns.put(base + i, r.valor.replaceAll("(?i)\\.(lan|local|home|localdomain|box|home\\.arpa)$", "")); }
            catch (RuntimeException e) { }
        }
    }

    // ---------------------------------------------------------------- o que cada porta diz
    private void identificar(int ip, int porta) {
        String x = "";
        boolean ok = false;
        try {
            if (tem(RTSP, porta)) {
                String r = conversa(ip, porta, false, "OPTIONS rtsp://" + texto(ip) + ":" + porta + "/ RTSP/1.0\r\nCSeq: 1\r\n\r\n", null);
                ok = r.startsWith("RTSP/"); x = trecho(r, "(?i)\\nserver:", "\\r?\\n");
            } else if (tem(HTTP, porta) || tem(TLS, porta)) {
                String[] dono = {""};
                String r = conversa(ip, porta, tem(TLS, porta), pedido(ip, porta == 8001 ? "/api/v2/" : porta == 8008 ? "/setup/eureka_info" : "/"), dono);
                ok = r.startsWith("HTTP/");
                x = trecho(r, "(?i)\\nserver:", "\\r?\\n");
                String t = trecho(r, "(?i)<title[^>]*>", "(?i)</title>"), realm = trecho(r, "(?i)realm=\"", "\"");
                if (porta == 8001 || porta == 8008) t = trecho(r, "\"name\"\\s*:\\s*\"", "\"") + " " + trecho(r, "\"(modelName|model_name)\"\\s*:\\s*\"", "\"");
                for (String y : new String[] {t, realm, dono[0].isEmpty() ? "" : "certificado de " + dono[0]}) if (!y.trim().isEmpty()) x += (x.isEmpty() ? "" : " | ") + y.trim();
            }
        } catch (Exception e) { }
        if (!parar) diz("port", "ip", texto(ip), "p", porta, "ok", ok ? 1 : 0, "x", x);
        // A hora é a única pergunta que a norma ONVIF deixa fazer sem senha.
        if (ok && tem(ONVIF, porta)) try {
            String corpo = "<s:Envelope xmlns:s=\"http://www.w3.org/2003/05/soap-envelope\"><s:Body><GetSystemDateAndTime xmlns=\"http://www.onvif.org/ver10/device/wsdl\"/></s:Body></s:Envelope>";
            String r = conversa(ip, porta, false, "POST /onvif/device_service HTTP/1.0\r\nHost: " + texto(ip) + "\r\nContent-Type: application/soap+xml; charset=utf-8\r\nContent-Length: " + corpo.length() + "\r\n\r\n" + corpo, null);
            if (r.contains("GetSystemDateAndTimeResponse")) servico(ip, "onvif", "");
        } catch (Exception e) { }
    }
    private static String pedido(int ip, String caminho) { return "GET " + caminho + " HTTP/1.0\r\nHost: " + texto(ip) + "\r\nUser-Agent: Mozilla/5.0\r\nAccept: */*\r\n\r\n"; }
    private void descricao(int ip, String url) {
        try {
            URI u = new URI(url);
            String r = conversa(ip, u.getPort() < 0 ? 80 : u.getPort(), false, pedido(ip, u.getRawPath() + (u.getRawQuery() == null ? "" : "?" + u.getRawQuery())), null);
            StringBuilder x = new StringBuilder();
            for (String c : new String[] {"friendlyName", "manufacturer", "modelName", "modelDescription"}) { String v = trecho(r, "<" + c + ">", "</"); if (!v.isEmpty() && x.indexOf(v) < 0) x.append(x.length() > 0 ? ", " : "").append(v); }
            if (x.length() > 0) servico(ip, "upnp", x.toString());
        } catch (Exception e) { }
    }
    /** Manda um pedido e lê o começo da resposta. */
    private String conversa(int ip, int porta, boolean tls, String pedido, String[] dono) throws Exception {
        Socket s = new Socket();
        try {
            s.connect(new InetSocketAddress(endereco(ip), porta), 1500);
            s.setSoTimeout(2000);
            if (tls) {
                SSLSocket t = (SSLSocket) semConferir().createSocket(s, texto(ip), porta, true);
                t.setSoTimeout(2500); t.startHandshake();
                X509Certificate c = (X509Certificate) t.getSession().getPeerCertificates()[0];
                String n = c.getSubjectX500Principal().getName(), cn = trecho(n, "CN=", ","), o = trecho(n, "(^|,)O=", ",");
                dono[0] = (cn + (o.isEmpty() || o.equals(cn) ? "" : ", " + o)).replace("\\", "");
                s = t;
            }
            s.getOutputStream().write(bytes(pedido)); s.getOutputStream().flush();
            InputStream e = s.getInputStream();
            byte[] b = new byte[16384];
            int t = 0;
            long fim = System.nanoTime() + 3500000000L;
            try { for (int k; t < b.length && System.nanoTime() < fim && (k = e.read(b, t, b.length - t)) > 0;) { t += k; if (pedido.startsWith("OPTIONS") && new String(b, 0, t, StandardCharsets.ISO_8859_1).contains("\r\n\r\n")) break; } } catch (SocketTimeoutException x) { }
            return new String(b, 0, t, StandardCharsets.UTF_8);
        } finally { s.close(); }
    }
    /** Aparelho de casa usa certificado próprio. Aqui ele só é lido como etiqueta, e nada secreto é enviado. */
    private static SSLSocketFactory semConferir() throws Exception {
        SSLContext c = SSLContext.getInstance("TLS");
        c.init(null, new TrustManager[] {new X509TrustManager() {
            public void checkClientTrusted(X509Certificate[] l, String a) { }
            public void checkServerTrusted(X509Certificate[] l, String a) { }
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        }}, null);
        return c.getSocketFactory();
    }

    // A mesma pergunta de src/descoberta_tplink.h: só pede tipo e modelo, sem login.
    private static final byte[] TPLINK = hex("0200000101e511004f425352d6f570537b22706172616d73223a7b227273615f6b6579223a222d2d2d2d2d424547494e205055424c4943204b45592d2d2d2d2d5c6e4d494942496a414e42676b71686b"
        + "6947397730424151454641414f43415138414d49494243674b434151454131523239354b34756a623656797a616869784a4f5c6e30713467624e6853716e4c386878305474662b6e6e4d6c5a45387046"
        + "716a4845774d2b67533455376c6c686c7977624d4b427546743276412b6d586d4538596e5c6e2b446c4c7452715a325a506934756c674a647566364b6e702b584d4d4b344241504a325852556e32387a"
        + "714648584f6250694a5a494e676f7335386a716d72455c6e4e354753474f474f34556d39546a62554e58683677443863657045394e786a422b4c347068694c5230334a72417244794f66526b48753653"
        + "6e6f7562506f51725c6e69764770364b58615257364a51794674704d336a674e6939503056756a7332476d6a7577494e4e55413046643263494d71474f32456e4750345a652b326a55385c6e6e613649"
        + "57664e4964433036686348786645674c62635361554d755364644c615059507a352f2f704d54376b4c49543031344d704e504d6342396c3762464d655c6e71774944415141425c6e2d2d2d2d2d454e44"
        + "205055424c4943204b45592d2d2d2d2d5c6e227d7d");
}
