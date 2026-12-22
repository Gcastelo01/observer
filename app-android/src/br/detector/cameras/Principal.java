package br.detector.cameras;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.usb.*;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.*;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import java.net.Inet4Address;
import java.net.NetworkInterface;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Mostra o painel (assets/painel.html) e faz a ponte entre ele e a placa no cabo USB. */
public class Principal extends Activity {
    static Principal atual;
    private static final int ESPRESSIF = 0x303A;
    private static final int FLAG_MUTABLE = 1 << 25;

    private static final int SALVAR = 1;
    private String aSalvar;
    private WebView web;
    private UsbManager usb;
    private boolean pronto, esperandoPermissao;
    private final ExecutorService escrita = Executors.newSingleThreadExecutor();
    private volatile UsbDeviceConnection conexao;
    private volatile UsbEndpoint saida;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        atual = this;
        usb = (UsbManager) getSystemService(Context.USB_SERVICE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(6, 10, 20));
        getWindow().setStatusBarColor(Color.rgb(6, 10, 20));
        getWindow().setNavigationBarColor(Color.rgb(6, 10, 20));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setHapticFeedbackEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setBlockNetworkLoads(true);
        web.setWebChromeClient(new WebChromeClient());
        // O painel nunca navega para fora do próprio arquivo.
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) { return true; }
        });
        web.addJavascriptInterface(new Ponte(), "Android");
        setContentView(web);
        web.loadUrl("file:///android_asset/painel.html");
    }

    @Override protected void onActivityResult(int pedido, int r, Intent i) {
        if (pedido != SALVAR || r != RESULT_OK || i == null || i.getData() == null || aSalvar == null) return;
        try (java.io.OutputStream o = getContentResolver().openOutputStream(i.getData())) {
            o.write(aSalvar.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            js("transmitir('Arquivo salvo.')");
        } catch (Exception e) { js("alertar('Não consegui salvar o arquivo.')"); }
        aSalvar = null;
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(i.getAction()) && pronto) conectar(false);
    }

    @Override protected void onResume() {
        super.onResume();
        if (esperandoPermissao) aposPermissao();
        if (querBluetooth && !ble.ligado() && podeBluetooth()) ble.ligar();
    }

    @Override protected void onPause() {
        super.onPause();
        pingar("");
        girar(false);
        ble.desligar();
    }

    @Override public void onRequestPermissionsResult(int pedido, String[] p, int[] r) {
        if (pedido != BLUETOOTH) return;
        if (r.length > 0 && r[0] == PackageManager.PERMISSION_GRANTED) ble.ligar();
        else { querBluetooth = false; js("bleEstado('negado')"); }
    }

    /** Voltar desfaz um passo no painel. No começo, só esconde o aplicativo, sem soltar a placa. */
    @Override public void onBackPressed() {
        web.evaluateJavascript("window.voltar ? voltar() : false", new ValueCallback<String>() {
            @Override public void onReceiveValue(String r) { if (!"true".equals(r)) moveTaskToBack(true); }
        });
    }

    @Override protected void onDestroy() {
        if (atual == this) atual = null;
        fechar();
        if (rede != null) rede.parar = true;
        ble.desligar();
        escrita.shutdown();
        web.destroy();
        super.onDestroy();
    }

    private void js(final String codigo) {
        runOnUiThread(new Runnable() { public void run() { if (!isDestroyed()) web.evaluateJavascript(codigo, null); } });
    }

    private void estado(String s, String msg) { js("usbEstado('" + s + "','" + msg + "')"); }

    private UsbDevice procurar() {
        for (UsbDevice d : usb.getDeviceList().values()) if (d.getVendorId() == ESPRESSIF) return d;
        return null;
    }

    private void conectar(boolean avisar) {
        if (conexao != null) return;
        UsbDevice d = procurar();
        if (d == null) {
            if (avisar) estado("off", "Nenhuma placa no cabo. Confira o encaixe e se o cabo transmite dados.");
            return;
        }
        if (usb.hasPermission(d)) { abrir(d); return; }
        esperandoPermissao = true;
        Intent i = new Intent(this, Permissao.class);
        usb.requestPermission(d, PendingIntent.getBroadcast(this, 0, i, FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }

    void aposPermissao() {
        UsbDevice d = procurar();
        if (d != null && usb.hasPermission(d)) { esperandoPermissao = false; if (conexao == null) abrir(d); }
    }

    private void abrir(UsbDevice d) {
        UsbInterface dados = null;
        for (int i = 0; i < d.getInterfaceCount(); i++)
            if (d.getInterface(i).getInterfaceClass() == UsbConstants.USB_CLASS_CDC_DATA) { dados = d.getInterface(i); break; }
        UsbEndpoint entra = null, sai = null;
        if (dados != null) for (int i = 0; i < dados.getEndpointCount(); i++) {
            UsbEndpoint e = dados.getEndpoint(i);
            if (e.getType() != UsbConstants.USB_ENDPOINT_XFER_BULK) continue;
            if (e.getDirection() == UsbConstants.USB_DIR_IN) entra = e; else sai = e;
        }
        if (entra == null || sai == null) { estado("off", "A placa foi achada, mas sem porta de dados. Grave o firmware do detector."); return; }
        final UsbDeviceConnection c = usb.openDevice(d);
        if (c == null || !c.claimInterface(dados, true)) {
            if (c != null) c.close();
            estado("off", "Outro aplicativo está usando a placa. Feche-o e tente de novo.");
            return;
        }
        saida = sai;
        conexao = c;
        estado("on", "");
        final UsbEndpoint leitura = entra;
        new Thread("leitura-usb") {
            @Override public void run() {
                byte[] b = new byte[4096];
                int falhas = 0;
                while (conexao == c) {
                    long t = System.nanoTime();
                    int n = c.bulkTransfer(leitura, b, b.length, 0);
                    if (n > 0) { falhas = 0; js("usbDados('" + Base64.encodeToString(b, 0, n, Base64.NO_WRAP) + "')"); }
                    // Erro imediato e repetido significa cabo solto.
                    else if (n < 0 && System.nanoTime() - t < 50000000L && ++falhas > 5) break;
                }
                if (conexao == c) { conexao = null; c.close(); estado("off", ""); }
            }
        }.start();
    }

    // ---------------------------------------------------------------- Bluetooth
    private static final int BLUETOOTH = 2;
    private boolean querBluetooth;
    private final Bluetooth ble = new Bluetooth(new Bluetooth.Saida() {
        @Override public void anuncios(String json) { js("bleDados(" + json + ")"); }   // só números e hexadecimal
        @Override public void estado(String s) { js("bleEstado('" + s + "')"); }
    });
    private static String permissaoBluetooth() { return Build.VERSION.SDK_INT >= 31 ? "android.permission.BLUETOOTH_SCAN" : "android.permission.ACCESS_FINE_LOCATION"; }
    private boolean podeBluetooth() { return checkSelfPermission(permissaoBluetooth()) == PackageManager.PERMISSION_GRANTED; }

    // ---------------------------------------------------------------- busca na rede em que o tablet está
    private volatile Rede rede;
    private void daRede(String json) { js("redeDados('" + Base64.encodeToString(json.getBytes(java.nio.charset.StandardCharsets.UTF_8), Base64.NO_WRAP) + "')"); }

    private void buscarRede() {
        if (rede != null) return;
        final ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        for (final Network n : cm.getAllNetworks()) {
            NetworkCapabilities c = cm.getNetworkCapabilities(n);
            LinkProperties l = cm.getLinkProperties(n);
            if (c == null || l == null || c.hasTransport(NetworkCapabilities.TRANSPORT_VPN) || !(c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) continue;
            int eu = 0, prefixo = 24, gw = 0;
            for (LinkAddress a : l.getLinkAddresses()) if (a.getAddress() instanceof Inet4Address) { eu = Rede.numero(a.getAddress().getAddress()); prefixo = a.getPrefixLength(); }
            for (RouteInfo r : l.getRoutes()) if (r.isDefaultRoute() && r.getGateway() instanceof Inet4Address) gw = Rede.numero(r.getGateway().getAddress());
            if (eu == 0) continue;
            NetworkInterface placa = null;
            try { placa = NetworkInterface.getByName(l.getInterfaceName()); } catch (java.net.SocketException e) { }
            final Rede r = rede = new Rede(eu, prefixo, gw, placa, new Rede.Saida() { @Override public void diz(String j) { daRede(j); } });
            new Thread("busca-rede") {
                @Override public void run() {
                    WifiManager.MulticastLock t = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createMulticastLock("observer");
                    // Wi-Fi sem internet não é a rede padrão do Android: prende o app nela durante a busca.
                    cm.bindProcessToNetwork(n);
                    try { t.acquire(); r.run(); }
                    catch (RuntimeException e) { daRede("{\"e\":\"lan\",\"k\":\"fail\",\"c\":0,\"fonte\":\"tablet\"}"); }
                    finally { if (t.isHeld()) t.release(); rede = null; soltarRede(cm); }
                }
            }.start();
            return;
        }
        daRede("{\"e\":\"lan\",\"k\":\"fail\",\"c\":0,\"fonte\":\"tablet\"}");
    }

    // ---------------------------------------------------------------- ping no aparelho procurado
    private volatile Ping ping;
    private void soltarRede(ConnectivityManager cm) { if (rede == null && ping == null) cm.bindProcessToNetwork(null); }

    /** Lista vazia para. Só passa endereço da própria rede local. */
    private void pingar(String lista) {
        if (ping != null) { ping.parar = true; ping = null; }
        final ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (lista.isEmpty()) { soltarRede(cm); return; }
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities c = cm.getNetworkCapabilities(n);
            LinkProperties l = cm.getLinkProperties(n);
            if (c == null || l == null || c.hasTransport(NetworkCapabilities.TRANSPORT_VPN) || !(c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || c.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) continue;
            StringBuilder daqui = new StringBuilder();
            for (LinkAddress a : l.getLinkAddresses()) if (a.getAddress() instanceof Inet4Address)
                for (String x : lista.split(",")) if (x.matches("\\d{1,3}(\\.\\d{1,3}){3}(:\\d{1,5})?") && Ping.mesmaRede(x.split(":")[0], Rede.numero(a.getAddress().getAddress()), a.getPrefixLength())) daqui.append(daqui.length() > 0 ? "," : "").append(x);
            if (daqui.length() == 0) continue;
            cm.bindProcessToNetwork(n);
            final Ping p = ping = new Ping(daqui.toString(), new Ping.Saida() { @Override public void diz(int r, int q, int v) { js("pingDados(" + r + "," + q + "," + v + ")"); } });
            new Thread(p, "ping").start();
            return;
        }
        soltarRede(cm);
        js("pingDados(-1,0,0)");
    }

    // ---------------------------------------------------------------- giro do tablet
    private long giroEm;
    private final SensorEventListener giro = new SensorEventListener() {
        private final float[] r = new float[9];
        @Override public void onSensorChanged(SensorEvent e) {
            if (e.timestamp - giroEm < 90000000L) return;
            giroEm = e.timestamp;
            SensorManager.getRotationMatrixFromVector(r, e.values);
            js("giroDados(" + Giro.graus(r, getWindowManager().getDefaultDisplay().getRotation()) + ")");
        }
        @Override public void onAccuracyChanged(Sensor s, int a) { }
    };
    private void girar(boolean ligar) {
        SensorManager m = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        m.unregisterListener(giro);
        giroEm = 0;
        Sensor s = m.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR);
        if (ligar && (s == null || !m.registerListener(giro, s, SensorManager.SENSOR_DELAY_GAME))) js("giroDados(null)");
    }

    private void fechar() {
        UsbDeviceConnection c = conexao;
        conexao = null;
        if (c != null) c.close();
    }

    /** Funções que o painel pode chamar. */
    private class Ponte {
        @JavascriptInterface public void pronto() {
            runOnUiThread(new Runnable() { public void run() { pronto = true; Principal.this.conectar(false); } });
        }
        @JavascriptInterface public void conectar() {
            runOnUiThread(new Runnable() { public void run() { Principal.this.conectar(true); } });
        }
        @JavascriptInterface public void enviar(final String t) {
            escrita.execute(new Runnable() { public void run() {
                UsbDeviceConnection c = conexao;
                if (c == null) return;
                byte[] b = t.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                c.bulkTransfer(saida, b, b.length, 1000);
            } });
        }
        @JavascriptInterface public void buscarRede() {
            runOnUiThread(new Runnable() { public void run() { Principal.this.buscarRede(); } });
        }
        @JavascriptInterface public void girar(final boolean ligar) {
            runOnUiThread(new Runnable() { public void run() { Principal.this.girar(ligar); } });
        }
        @JavascriptInterface public void pingar(final String lista) {
            runOnUiThread(new Runnable() { public void run() { Principal.this.pingar(lista); } });
        }
        @JavascriptInterface public void bluetooth() {
            runOnUiThread(new Runnable() { public void run() {
                querBluetooth = true;
                if (podeBluetooth()) ble.ligar(); else requestPermissions(new String[] { permissaoBluetooth() }, BLUETOOTH);
            } });
        }
        @JavascriptInterface public void brilho(final boolean maximo) {
            runOnUiThread(new Runnable() { public void run() {
                WindowManager.LayoutParams p = getWindow().getAttributes();
                p.screenBrightness = maximo ? 1f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                getWindow().setAttributes(p);
                web.setSystemUiVisibility(maximo ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION : 0);
            } });
        }
        /** Pergunta onde salvar um arquivo. Vai por arquivo porque um texto grande não cabe no compartilhamento. */
        @JavascriptInterface public void salvar(final String nome, final String texto) {
            runOnUiThread(new Runnable() { public void run() {
                aSalvar = texto;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, nome);
                try { startActivityForResult(i, SALVAR); } catch (android.content.ActivityNotFoundException e) { js("alertar('Não há aplicativo de arquivos para salvar.')"); }
            } });
        }
        @JavascriptInterface public void compartilhar(final String texto) {
            runOnUiThread(new Runnable() { public void run() {
                Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, "Relatório do Observer").putExtra(Intent.EXTRA_TEXT, texto);
                startActivity(Intent.createChooser(i, "Exportar relatório"));
            } });
        }
    }
}
