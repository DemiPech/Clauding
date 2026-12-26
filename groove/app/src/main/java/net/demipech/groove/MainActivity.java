package net.demipech.groove;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.AtomicFile;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Coquille de l'app : une WebView qui sert l'interface embarquee (assets/www) et un
 * pont natif pour ce que le web ne sait pas faire (fichiers, partage, impression).
 *
 * L'interface est servie sous une origine https factice, comme dans l'app FaB Decks :
 * les modules ES y fonctionnent, sans passer par file://.
 */
public class MainActivity extends Activity {

    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + APP_HOST + "/index.html";
    private static final int REQUEST_SAVE = 1;
    private static final int REQUEST_OPEN = 2;

    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("html", "text/html");
        MIME.put("css", "text/css");
        MIME.put("js", "text/javascript");
        MIME.put("ogg", "audio/ogg");
        MIME.put("txt", "text/plain");
    }

    private WebView webView;
    /** Contenu en attente de l'emplacement que l'utilisateur choisit. */
    private byte[] pendingSave;
    private String sharedText;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Les touches de volume reglent la musique meme quand rien ne joue.
        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF17191C);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        // La taille de police du systeme casserait la grille.
        settings.setTextZoom(100);

        webView.addJavascriptInterface(new Bridge(), "AndroidApp");
        webView.setWebViewClient(new AppClient());

        // Une activite recreee garde son ancien intent : ne pas reimporter le lien.
        if (savedInstanceState == null) readShared(getIntent());
        // Le travail en cours est dans draft.json : recharger la page suffit.
        webView.loadUrl(START_URL);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        readShared(intent);
        run("window.__androidShared && window.__androidShared()");
    }

    private synchronized void readShared(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        // Rouverte depuis les applis recentes : ce partage a deja ete traite.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
    }

    private synchronized String takeShared() {
        String text = sharedText;
        sharedText = null;
        return text;
    }

    private void run(String script) {
        webView.post(() -> webView.evaluateJavascript(script, null));
    }

    /** Le retour Android remonte d'abord dans l'interface ; a l'editeur, il quitte. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        webView.evaluateJavascript(
                "(window.__appBack && window.__appBack()) ? 'handled' : 'exit'",
                value -> {
                    if (value == null || !value.contains("handled")) {
                        MainActivity.super.onBackPressed();
                    }
                });
    }

    @Override
    protected void onDestroy() {
        webView.destroy();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;

        if (request == REQUEST_SAVE) {
            byte[] content = pendingSave;
            pendingSave = null;
            if (uri == null) return;
            boolean ok = false;
            // "wt" : remplacer un fichier plus long sans en garder la fin.
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out != null && content != null) {
                    out.write(content);
                    ok = true;
                }
            } catch (IOException | RuntimeException e) {
                ok = false;
            }
            run("window.__fileSaved(" + ok + ")");
        } else if (request == REQUEST_OPEN) {
            String text = null;
            if (uri != null) {
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    text = in == null ? "" : readAll(in);
                } catch (IOException | RuntimeException e) {
                    text = "";
                }
            }
            run("window.__fileOpened && window.__fileOpened("
                    + (text == null ? "null" : JSONObject.quote(text)) + ")");
        }
    }

    // --- Fichiers de l'interface ---------------------------------------------

    private class AppClient extends WebViewClient {

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!APP_HOST.equals(url.getHost())) return null;

            String path = url.getPath();
            if (path == null || path.equals("/")) path = "/index.html";
            if (path.contains("..")) return notFound();

            String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            String mime = MIME.containsKey(ext) ? MIME.get(ext) : "application/octet-stream";

            try {
                WebResourceResponse response =
                        new WebResourceResponse(mime, "utf-8", getAssets().open("www" + path));
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-cache");
                response.setResponseHeaders(headers);
                return response;
            } catch (IOException e) {
                return notFound();
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !APP_HOST.equals(request.getUrl().getHost());
        }

        private WebResourceResponse notFound() {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                    new HashMap<>(), null);
        }
    }

    // --- Pont JavaScript (voir assets/www/js/bridge.js) ------------------------

    private class Bridge {

        private AtomicFile file(String name) {
            if (!name.matches("[a-z0-9-]+\\.json")) throw new IllegalArgumentException(name);
            return new AtomicFile(new File(getFilesDir(), name));
        }

        @JavascriptInterface
        public synchronized String readFile(String name) {
            try {
                return new String(file(name).readFully(), StandardCharsets.UTF_8);
            } catch (IOException e) {
                return null; // pas encore de fichier
            }
        }

        /** Ecriture atomique : une coupure en plein milieu laisse l'ancienne version. */
        @JavascriptInterface
        public synchronized boolean writeFile(String name, String content) {
            AtomicFile file = file(name);
            FileOutputStream out = null;
            try {
                out = file.startWrite();
                out.write(content.getBytes(StandardCharsets.UTF_8));
                file.finishWrite(out);
                return true;
            } catch (IOException e) {
                if (out != null) file.failWrite(out);
                return false;
            }
        }

        @JavascriptInterface
        public String takeSharedText() {
            return takeShared();
        }

        @JavascriptInterface
        public void copyText(String text) {
            runOnUiThread(() -> {
                ClipboardManager clipboard = getSystemService(ClipboardManager.class);
                if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("Groove", text));
            });
        }

        @JavascriptInterface
        public void shareText(String title, String text) {
            Intent send = new Intent(Intent.ACTION_SEND)
                    .setType("text/plain")
                    .putExtra(Intent.EXTRA_SUBJECT, title)
                    .putExtra(Intent.EXTRA_TEXT, text);
            runOnUiThread(() -> startActivity(Intent.createChooser(send, title)));
        }

        @JavascriptInterface
        public void saveDocument(String name, String mime, String base64) {
            byte[] content = Base64.decode(base64, Base64.DEFAULT);
            Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime)
                    .putExtra(Intent.EXTRA_TITLE, name);
            runOnUiThread(() -> {
                pendingSave = content;
                launch(create, REQUEST_SAVE, "window.__fileSaved(false)");
            });
        }

        @JavascriptInterface
        public void openDocument() {
            // Certains gestionnaires de fichiers ne reconnaissent pas le JSON : tout proposer.
            Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*");
            runOnUiThread(() -> launch(open, REQUEST_OPEN, "window.__fileOpened(null)"));
        }

        @JavascriptInterface
        public void print(String title) {
            runOnUiThread(() -> {
                PrintManager manager = getSystemService(PrintManager.class);
                if (manager == null) return;
                manager.print(title, webView.createPrintDocumentAdapter(title),
                        new PrintAttributes.Builder().build());
            });
        }

        /** Garde l'ecran allume pendant la lecture. */
        @JavascriptInterface
        public void keepAwake(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
    }

    @SuppressWarnings("deprecation")
    private void launch(Intent intent, int request, String ifMissing) {
        try {
            startActivityForResult(intent, request);
        } catch (RuntimeException e) {
            run(ifMissing); // aucun gestionnaire de fichiers sur cet appareil
        }
    }

    private static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[16 * 1024];
        for (int n; (n = in.read(chunk)) != -1; ) buffer.write(chunk, 0, n);
        return buffer.toString(StandardCharsets.UTF_8.name());
    }
}
