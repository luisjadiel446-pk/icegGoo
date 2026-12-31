package com.icegloo.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/** Lo que js/plataforma.js pide a Android. */
@CapacitorPlugin(name = "IceApp")
public class IceAppPlugin extends Plugin {

    private boolean ready = false;
    private String pending = null;

    @Override
    public void load() {
        // Tras girar o restaurar la pantalla, el enlace de entrada ya se usó.
        Intent intent = getActivity().getIntent();
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) pending = address(intent);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        String url = address(intent);
        if (url == null) return;
        if (!ready) { pending = url; return; }
        getBridge().getWebView().post(() ->
            getBridge().getWebView().evaluateJavascript("window.IcePlataforma?.receive(" + JSONObject.quote(url) + ")", null));
    }

    private static String address(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        return data != null && "icegloo".equals(data.getScheme()) ? data.toString() : null;
    }

    /** La página ya puede recibir enlaces; devuelve el que abrió la app, si lo hubo. */
    @PluginMethod
    public void ready(PluginCall call) {
        ready = true;
        JSObject result = new JSObject();
        if (pending != null) result.put("url", pending);
        pending = null;
        call.resolve(result);
    }

    /** Abre un enlace https en el navegador del sistema. */
    @PluginMethod
    public void open(PluginCall call) {
        Uri url = Uri.parse(call.getString("url", ""));
        if (!"https".equals(url.getScheme())) { call.reject("Enlace no permitido."); return; }
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
            call.resolve();
        } catch (ActivityNotFoundException error) {
            call.reject("No hay ningún navegador instalado.");
        }
    }

    /** Pantalla completa y orientación para las páginas y juegos que lo piden. */
    @PluginMethod
    public void immersive(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        String orientation = call.getString("orientation", "any");
        getActivity().runOnUiThread(() -> {
            var window = getActivity().getWindow();
            var bars = WindowCompat.getInsetsController(window, window.getDecorView());
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if (on) bars.hide(WindowInsetsCompat.Type.systemBars()); else bars.show(WindowInsetsCompat.Type.systemBars());
            getActivity().setRequestedOrientation(
                !on ? ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                : "landscape".equals(orientation) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : "portrait".equals(orientation) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            call.resolve();
        });
    }
}
