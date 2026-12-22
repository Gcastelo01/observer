package br.detector.cameras;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Faz o aparelho responder, para a placa ter mais leituras da força do sinal. O tempo da resposta não diz a distância.
 * São pedidos de eco pequenos, no máximo 10 por segundo em um aparelho e 100 no total.
 * Quem ignora o eco recebe uma tentativa de conexão: a recusa também é uma resposta.
 */
class Ping implements Runnable {
    interface Saida { void diz(int respostas, int pedidos, int aparelhos); }
    private static final int NO_AR = 32, PRAZO = 900, SEM_USO = 9;

    private static final class Alvo {
        String ip; int porta;
        final AtomicInteger voltas = new AtomicInteger(), ecos = new AtomicInteger(), conexoes = new AtomicInteger();
        volatile long ultima;
    }
    private final Alvo[] alvos;
    private final Saida saida;
    private final AtomicInteger noAr = new AtomicInteger(), respostas = new AtomicInteger(), pedidos = new AtomicInteger();
    volatile boolean parar;

    /** lista: "ip" ou "ip:porta aberta", separados por vírgula. */
    Ping(String lista, Saida s) {
        String[] l = lista.split(",");
        alvos = new Alvo[l.length];
        for (int i = 0; i < l.length; i++) {
            String[] p = l[i].split(":");
            alvos[i] = new Alvo(); alvos[i].ip = p[0]; alvos[i].porta = p.length > 1 ? Integer.parseInt(p[1]) : 0;
        }
        saida = s;
    }

    static boolean mesmaRede(String ip, int eu, int prefixo) {
        int n = 0;
        for (String p : ip.split("\\.")) n = n << 8 | Integer.parseInt(p) & 255;
        return prefixo > 0 && n != eu && (n ^ eu) >>> (32 - prefixo) == 0;
    }

    @Override public void run() {
        ExecutorService turma = Executors.newFixedThreadPool(NO_AR);
        long passo = 1000000000L / Math.min(100, 10 * alvos.length), quando = System.nanoTime(), conta = quando + 1000000000L;
        try {
            for (int i = 0; !parar; i = (i + 1) % alvos.length) {
                final Alvo a = alvos[i];
                if (noAr.get() < NO_AR) {
                    noAr.incrementAndGet(); pedidos.incrementAndGet();
                    turma.execute(new Runnable() { public void run() {
                        try { if (!parar && pedir(a)) { a.ultima = System.nanoTime(); respostas.incrementAndGet(); } }
                        catch (Exception e) { } finally { noAr.decrementAndGet(); }
                    } });
                }
                quando += passo;
                long agora = System.nanoTime();
                if (quando > agora) Thread.sleep((quando - agora) / 1000000L, (int) ((quando - agora) % 1000000L)); else quando = agora;
                if (agora >= conta) {
                    conta = agora + 1000000000L;
                    int vivos = 0;
                    for (Alvo x : alvos) if (x.ultima != 0 && agora - x.ultima < 3000000000L) vivos++;
                    saida.diz(respostas.getAndSet(0), pedidos.getAndSet(0), vivos);
                }
            }
        } catch (InterruptedException e) { } finally { turma.shutdownNow(); }
    }

    private boolean pedir(Alvo a) throws IOException {
        int v = a.voltas.getAndIncrement();
        // Depois de 10 ecos sem resposta, só volta ao eco de vez em quando.
        if (a.ecos.get() > 0 || v < 10 || v % 10 == 0) {
            if (InetAddress.getByName(a.ip).isReachable(PRAZO)) { a.ecos.incrementAndGet(); return true; }
            if (a.ecos.get() > 0) return false;
        }
        if (conectar(a.ip, SEM_USO)) { a.conexoes.incrementAndGet(); return true; }
        // Porta que já apareceu aberta: no máximo uma vez a cada 5, para não ocupar o aparelho.
        return a.porta > 0 && a.conexoes.get() == 0 && v % 5 == 0 && conectar(a.ip, a.porta);
    }
    private static boolean conectar(String ip, int porta) throws IOException {
        Socket s = new Socket();
        try { s.connect(new InetSocketAddress(ip, porta), PRAZO); return true; }
        catch (IOException e) { return Rede.recusou(e); }
        finally { s.close(); }
    }
}
