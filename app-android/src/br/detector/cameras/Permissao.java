package br.detector.cameras;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Recebe a resposta do Android ao pedido de acesso à placa. */
public class Permissao extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        Principal p = Principal.atual;
        if (p != null) p.aposPermissao();
    }
}
