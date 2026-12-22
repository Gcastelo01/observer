package br.detector.cameras;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.le.*;
import android.os.Handler;
import android.os.Looper;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Ouve os anúncios Bluetooth por perto, pelo rádio do próprio tablet. Não conecta em nada.
 * O Android pode pedir o complemento do anúncio, e não há como impedir isso daqui.
 */
final class Bluetooth {
    interface Saida { void anuncios(String json); void estado(String s); }

    private static final long LOTE_MS = 300, RENOVA_MS = 20 * 60000;   // depois de 30 min o Android rebaixa a busca
    private static final class Lido { String corpo = ""; final StringBuilder sinais = new StringBuilder(); }

    private final Saida saida;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final Map<String, Lido> lote = new LinkedHashMap<String, Lido>();
    private BluetoothLeScanner antena;
    private long desde;

    Bluetooth(Saida s) { saida = s; }

    boolean ligado() { return antena != null; }

    void ligar() {
        if (antena != null) return;
        BluetoothAdapter a = BluetoothAdapter.getDefaultAdapter();
        if (a == null) { saida.estado("sem"); return; }
        BluetoothLeScanner s = a.isEnabled() ? a.getBluetoothLeScanner() : null;
        if (s == null) { saida.estado("desligado"); return; }
        ScanSettings.Builder c = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).setReportDelay(0);
        // Anúncios estendidos (Bluetooth 5), que não existem na biblioteca usada para compilar.
        try { ScanSettings.Builder.class.getMethod("setLegacy", boolean.class).invoke(c, false); } catch (ReflectiveOperationException e) { }
        try { s.startScan(new ArrayList<ScanFilter>(), c.build(), ouvido); }
        catch (SecurityException e) { saida.estado("negado"); return; }
        catch (IllegalStateException e) { saida.estado("desligado"); return; }
        antena = s;
        desde = System.currentTimeMillis();
        saida.estado("on");
        h.postDelayed(enviar, LOTE_MS);
    }

    void desligar() {
        BluetoothLeScanner s = antena;
        antena = null;
        h.removeCallbacks(enviar);
        lote.clear();
        if (s != null) try { s.stopScan(ouvido); } catch (RuntimeException e) { }
    }

    private final Runnable enviar = new Runnable() {
        @Override public void run() {
            if (antena == null) return;
            BluetoothAdapter a = BluetoothAdapter.getDefaultAdapter();
            if (a == null || !a.isEnabled()) { desligar(); saida.estado("desligado"); return; }
            if (!lote.isEmpty()) {
                StringBuilder j = new StringBuilder("[");
                for (Map.Entry<String, Lido> e : lote.entrySet())
                    j.append(j.length() > 1 ? "," : "").append("[\"").append(e.getKey()).append("\",\"").append(e.getValue().corpo).append("\",[").append(e.getValue().sinais).append("]]");
                lote.clear();
                saida.anuncios(j.append(']').toString());
            }
            if (System.currentTimeMillis() - desde > RENOVA_MS) { desligar(); ligar(); return; }
            h.postDelayed(this, LOTE_MS);
        }
    };

    private final ScanCallback ouvido = new ScanCallback() {
        @Override public void onScanResult(int tipo, ScanResult r) { somar(r); }
        @Override public void onBatchScanResults(List<ScanResult> l) { for (ScanResult r : l) somar(r); }
        @Override public void onScanFailed(int erro) { if (erro != SCAN_FAILED_ALREADY_STARTED) { desligar(); saida.estado("falhou"); } }
    };

    private void somar(ScanResult r) {
        if (antena == null || r.getDevice() == null || r.getRssi() >= 0) return;
        String m = r.getDevice().getAddress().replace(":", "").toLowerCase(java.util.Locale.ROOT);
        Lido l = lote.get(m);
        if (l == null) lote.put(m, l = new Lido());
        l.sinais.append(l.sinais.length() > 0 ? "," : "").append(r.getRssi());
        byte[] b = r.getScanRecord() == null ? null : r.getScanRecord().getBytes();
        if (b == null) return;
        // O vetor vem com zeros no fim: vai só até o último bloco.
        int n = 0;
        while (n < b.length && b[n] != 0 && n + 1 + (b[n] & 255) <= b.length) n += 1 + (b[n] & 255);
        StringBuilder x = new StringBuilder(n * 2);
        for (int i = 0; i < n; i++) x.append(Character.forDigit(b[i] >> 4 & 15, 16)).append(Character.forDigit(b[i] & 15, 16));
        l.corpo = x.toString();
    }
}
