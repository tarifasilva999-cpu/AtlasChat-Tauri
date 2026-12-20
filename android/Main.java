package ai.atlas.chat.mobile;

import android.app.*;
import android.content.*;
import android.graphics.Insets;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;

import java.io.*;
import java.net.*;
import java.util.concurrent.*;
import org.json.*;

public class Main extends Activity {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    final ExecutorService worker = Executors.newSingleThreadExecutor();
    final ExecutorService io = Executors.newFixedThreadPool(2);
    android.widget.FrameLayout surface;
    WebView web;
    WebMessagePort port;
    ValueCallback<Uri[]> picker;
    int locationId;
    LocationListener locationListener;
    Engine engine;
    Installer updates;
    byte[] saving;
    int saveId;

    public void onCreate(Bundle state) {
        super.onCreate(state);
        engine = new Engine(this);
        updates = new Installer();
        web = new WebView(this);
        web.setBackgroundColor(0xff111111);
        surface = new android.widget.FrameLayout(this);
        surface.addView(web, new android.widget.FrameLayout.LayoutParams(-1,-1));
        setContentView(surface);
        Window window = getWindow();
        window.setStatusBarColor(0);
        window.setNavigationBarColor(0);
        window.setNavigationBarDividerColor(0);
        if (Build.VERSION.SDK_INT >= 29) {
            window.setNavigationBarContrastEnforced(false);
            window.setStatusBarContrastEnforced(false);
        }
        WindowManager.LayoutParams attributes = window.getAttributes();
        attributes.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
            ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        window.setAttributes(attributes);
        setSurfaceColor(0xff101011);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            surface.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets p = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(p.left,p.top,p.right,p.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(false);
        settings.setUserAgentString(settings.getUserAgentString() + " AtlasChat-Android");
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        web.setWebChromeClient(new WebChromeClient() {
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = result;
                startActivityForResult(params.createIntent(), 1);
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame()) return false;
                boolean dial = "tel".equals(uri.getScheme()) && uri.getSchemeSpecificPart().matches("[+]?[0-9]{5,16}");
                if (request.hasGesture() && ("https".equals(uri.getScheme()) || dial)) {
                    try { startActivity(new Intent(dial ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException ignored) {}
                }
                return true;
            }
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (!url.startsWith(ORIGIN + "/")) return null;
                String path = request.getUrl().getPath().substring(1);
                String ext = path.substring(path.lastIndexOf('.')+1);
                String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (ext.equals("mjs") || ext.equals("js")) type = "application/javascript";
                if (ext.equals("wasm")) type = "application/wasm";
                try {
                    return new WebResourceResponse(type, null, getAssets().open(path));
                } catch (IOException e) { return new WebResourceResponse("text/plain","UTF-8",null); }
            }
            public void onPageFinished(WebView view, String url) {
                if (!url.equals(ORIGIN + "/index.html")) return;
                if (port != null) port.close();
                WebMessagePort[] pair = view.createWebMessageChannel();
                port = pair[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    public void onMessage(WebMessagePort p, WebMessage message) {
                        try { dispatch(new JSONObject(message.getData())); }
                        catch (Exception e) { android.util.Log.e("AtlasChat","Invalid message",e); }
                    }
                });
                syncNightMode();
                view.postWebMessage(new WebMessage("atlas-android",new WebMessagePort[]{pair[1]}), Uri.parse(ORIGIN));
            }
        });
        web.loadUrl(ORIGIN + "/index.html");
    }
    private void syncNightMode() {
        int mode = getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
        boolean dark = mode == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        web.evaluateJavascript("window.androidNightMode?.(" + dark + ")", null);
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration config) {
        super.onConfigurationChanged(config);
        syncNightMode();
    }
    void setSurfaceColor(int color) {
        surface.setBackgroundColor(color);
        web.setBackgroundColor(color);
        boolean light = android.graphics.Color.luminance(color) > 0.45f;
        if (Build.VERSION.SDK_INT >= 30) {
            int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) bars.setSystemBarsAppearance(light ? flags : 0,flags);
        } else {
            getWindow().setStatusBarColor(color);
            getWindow().setNavigationBarColor(color);
            getWindow().getDecorView().setSystemUiVisibility(light ?
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
        }
    }
    void keepAwake(boolean enabled) {
        runOnUiThread(() -> {
            if (enabled) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }
    void send(JSONObject data) {
        runOnUiThread(() -> {
            if (port != null) port.postMessage(new WebMessage(data.toString()));
        });
    }
    void reply(int id, Object result, String error) {
        try { send(new JSONObject().put("id",id).put("result",result).put("error",error)); }
        catch (JSONException e) { throw new IllegalStateException(e); }
    }
    void dispatch(JSONObject request) throws Exception {
        int id = request.getInt("id");
        String method = request.getString("method");
        JSONObject value = request.optJSONObject("value");
        if (method.equals("position")) {
            if (value.optBoolean("cancel")) {
                finishPosition(null);
                reply(id,true,null);
            } else if (locationId != 0 || !(ORIGIN+"/index.html").equals(web.getUrl())) {
                reply(id,null,"Location unavailable");
            } else {
                locationId = id;
                if (checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED) locate();
                else requestPermissions(new String[]{android.Manifest.permission.ACCESS_COARSE_LOCATION},4);
            }
            return;
        }
        if (method.equals("surface")) {
            setSurfaceColor(value.getInt("color") | 0xff000000);
            reply(id,true,null);
            return;
        }
        if (method.equals("save")) {
            if (saving != null) { reply(id,null,"Another save is open"); return; }
            saving = value.has("text") ? value.getString("text").getBytes("UTF-8") :
                android.util.Base64.decode(value.getString("base64"),0);
            saveId = id;
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,value.getString("name")),2);
            return;
        }
        if (method.equals("inferenceCancel")) {
            engine.cancel(value);
            reply(id,true,null);
            return;
        }
        boolean inference = method.startsWith("inference") && !method.equals("inferenceInfo");
        (inference ? worker : io).execute(() -> {
            try {
                Object result;
                switch (method) {
                    case "inferenceInfo": result = engine.info(); break;
                    case "update": result = updates.check(this); break;
                    case "install": result = updates.install(this); break;
                    case "research": result = Engine.search(value); break;
                    default: result = engine.run(method,value);
                }
                reply(id,result,null);
            } catch (Exception e) { reply(id,null,e.toString()); }
        });
    }
    void finishPosition(Location fix) {
        if (locationId == 0) return;
        int id = locationId;
        locationId = 0;
        if (locationListener != null) getSystemService(LocationManager.class).removeUpdates(locationListener);
        locationListener = null;
        if (fix == null) { reply(id,null,"Location unavailable"); return; }
        try {
            reply(id,new JSONObject().put("lat",Math.round(fix.getLatitude()*1000)/1000.0)
                .put("lon",Math.round(fix.getLongitude()*1000)/1000.0),null);
        } catch (JSONException e) { reply(id,null,"Location unavailable"); }
    }
    void locate() {
        LocationManager manager = getSystemService(LocationManager.class);
        int pending = locationId;
        try {
            if (!manager.isLocationEnabled()) { finishPosition(null); return; }
            String provider = Build.VERSION.SDK_INT >= 31 && manager.isProviderEnabled(LocationManager.FUSED_PROVIDER)
                ? LocationManager.FUSED_PROVIDER : LocationManager.NETWORK_PROVIDER;
            Location recent = manager.getLastKnownLocation(provider);
            Location network = manager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
            if (network != null && (recent == null || network.getElapsedRealtimeNanos() > recent.getElapsedRealtimeNanos()))
                recent = network;
            if (recent != null && SystemClock.elapsedRealtimeNanos()-recent.getElapsedRealtimeNanos() < 120000000000L) {
                finishPosition(recent);
                return;
            }
            locationListener = new LocationListener() {
                public void onLocationChanged(Location fix) { if (locationId == pending) finishPosition(fix); }
                public void onProviderEnabled(String name) {}
                public void onProviderDisabled(String name) {}
                public void onStatusChanged(String name, int status, Bundle extras) {}
            };
            manager.requestLocationUpdates(provider,0,0,locationListener,Looper.getMainLooper());
            web.postDelayed(() -> { if (locationId == pending) finishPosition(null); }, 13000);
        } catch (RuntimeException e) { finishPosition(null); }
    }
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == 4 && locationId != 0) {
            if (results.length > 0 && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) locate();
            else finishPosition(null);
        }
    }
    protected void onActivityResult(int code, int status, Intent data) {
        super.onActivityResult(code,status,data);
        if (code == 1 && picker != null) {
            picker.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(status,data));
            picker = null;
        }
        if (code == 2) {
            byte[] bytes = saving;
            int id = saveId;
            saving = null;
            if (status != RESULT_OK) { reply(id,false,null); return; }
            io.execute(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                    out.write(bytes);
                    reply(id,true,null);
                } catch (Exception e) { reply(id,null,e.toString()); }
            });
        }
        if (code == 3 && getPackageManager().canRequestPackageInstalls()) updates.prompt(this);
    }
    public void onBackPressed() {
        web.evaluateJavascript("window.androidBack?.()", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }
    protected void onDestroy() {
        finishPosition(null);
        engine.close();
        worker.shutdownNow();
        io.shutdownNow();
        if (port != null) port.close();
        port = null;
        web.destroy();
        super.onDestroy();
    }
}
