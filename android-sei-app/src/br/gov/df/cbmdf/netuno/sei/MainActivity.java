package br.gov.df.cbmdf.netuno.sei;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.app.DownloadManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.pdf.PdfDocument;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {

    private static final String NETUNO_URL = "https://netuno-gpciu.vercel.app/";
    private static final String SEI_URL = "https://sei.df.gov.br/sei/";
    private static final String OTA_SCRIPT_URL = "https://netuno-gpciu.vercel.app/sei/sei_automation.js";

    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_LOCATION_PERM = 1002;
    private static final int REQ_MEDIA_PERM = 1003;
    private static final int REQ_CAMERA_CAPTURE_PERM = 1004;
    private static final int REQ_AUDIO_BRIDGE_PERM = 1005;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private LinearLayout rootLayout;
    private TextView tabNetunoBtn;
    private TextView tabSeiBtn;
    private ProgressBar topProgressBar;
    private FrameLayout webContainer;

    private WebView netunoWebView;
    private WebView seiWebView;
    private WebView activePrintWebView;

    private boolean isSeiTabActive = false;
    private boolean seiLoadedOnce = false;

    private ValueCallback<Uri[]> pendingFileCallback;
    private Uri pendingCameraUri;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;
    private PermissionRequest pendingWebPermissionRequest;

    private volatile String cachedSeiAutomationScript = null;
    private volatile String pendingSeiPackageJson = null;
    private volatile String pendingSeiActionJson = null;
    private volatile String pendingCheckProcessesJson = null;

    private Dialog progressOverlayDialog = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        try {
            WebView.enableSlowWholeDocumentDraw();
        } catch (Throwable ignored) {}

        super.onCreate(savedInstanceState);

        Window window = getWindow();
        if (window != null) {
            window.setStatusBarColor(0xFF020617);
            window.setNavigationBarColor(0xFF0F172A);
        }

        preloadSeiAutomationScript();
        buildUserInterface();
        setupNetunoWebView();
        setupSeiWebView();

        switchTab(false);
        netunoWebView.loadUrl(NETUNO_URL);
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        );
    }

    private GradientDrawable createRoundedBg(int fillColor, int strokeColor, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(fillColor);
        gd.setCornerRadius(dp(radiusDp));
        if (strokeColor != 0) {
            gd.setStroke(dp(1), strokeColor);
        }
        return gd;
    }

    private void buildUserInterface() {
        rootLayout = new LinearLayout(this);
        rootLayout.setOrientation(LinearLayout.VERTICAL);
        rootLayout.setBackgroundColor(0xFF020617);
        rootLayout.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Aplica insets seguros da barra de status e barra de gestos (Android 8 a 15+)
        rootLayout.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                int top = 0;
                int bottom = 0;
                int left = 0;
                int right = 0;
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets sys = insets.getInsets(WindowInsets.Type.systemBars());
                    top = sys.top;
                    bottom = sys.bottom;
                    left = sys.left;
                    right = sys.right;
                } else {
                    top = insets.getSystemWindowInsetTop();
                    bottom = insets.getSystemWindowInsetBottom();
                    left = insets.getSystemWindowInsetLeft();
                    right = insets.getSystemWindowInsetRight();
                }
                v.setPadding(left, top, right, bottom);
                return insets;
            }
        });

        // Barra superior de alternância rápida: [ Netuno ] | [ SEI DF ] | [ Recarregar ]
        LinearLayout headerBar = new LinearLayout(this);
        headerBar.setOrientation(LinearLayout.HORIZONTAL);
        headerBar.setGravity(Gravity.CENTER_VERTICAL);
        headerBar.setBackgroundColor(0xFF020617);
        headerBar.setPadding(dp(8), dp(6), dp(8), dp(6));
        LinearLayout.LayoutParams headerParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(46)
        );
        headerBar.setLayoutParams(headerParams);

        tabNetunoBtn = new TextView(this);
        tabNetunoBtn.setText("🚒 Netuno");
        tabNetunoBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        tabNetunoBtn.setTypeface(Typeface.DEFAULT_BOLD);
        tabNetunoBtn.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tab1Params = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f);
        tab1Params.setMarginEnd(dp(6));
        tabNetunoBtn.setLayoutParams(tab1Params);
        tabNetunoBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                switchTab(false);
            }
        });

        tabSeiBtn = new TextView(this);
        tabSeiBtn.setText("🏛️ SEI DF");
        tabSeiBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        tabSeiBtn.setTypeface(Typeface.DEFAULT_BOLD);
        tabSeiBtn.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tab2Params = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f);
        tab2Params.setMarginEnd(dp(6));
        tabSeiBtn.setLayoutParams(tab2Params);
        tabSeiBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                switchTab(true);
            }
        });

        TextView reloadBtn = new TextView(this);
        reloadBtn.setText("↻");
        reloadBtn.setTextColor(0xFFCBD5E1);
        reloadBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f);
        reloadBtn.setTypeface(Typeface.DEFAULT_BOLD);
        reloadBtn.setGravity(Gravity.CENTER);
        reloadBtn.setBackground(createRoundedBg(0xFF1E293B, 0xFF334155, 8));
        LinearLayout.LayoutParams reloadParams = new LinearLayout.LayoutParams(dp(38), ViewGroup.LayoutParams.MATCH_PARENT);
        reloadBtn.setLayoutParams(reloadParams);
        reloadBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (isSeiTabActive) {
                    seiWebView.reload();
                } else {
                    netunoWebView.reload();
                }
            }
        });

        headerBar.addView(tabNetunoBtn);
        headerBar.addView(tabSeiBtn);
        headerBar.addView(reloadBtn);

        // Linha divisória / barra de progresso
        topProgressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        topProgressBar.setMax(100);
        topProgressBar.setVisibility(View.GONE);
        topProgressBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(3)
        ));

        View divider = new View(this);
        divider.setBackgroundColor(0xFF1E293B);
        divider.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(1)
        ));

        webContainer = new FrameLayout(this);
        webContainer.setBackgroundColor(0xFF0F172A);
        webContainer.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
        ));

        netunoWebView = new WebView(this);
        seiWebView = new WebView(this);

        FrameLayout.LayoutParams fullMatch = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        );
        netunoWebView.setLayoutParams(fullMatch);
        seiWebView.setLayoutParams(fullMatch);

        webContainer.addView(netunoWebView);
        webContainer.addView(seiWebView);

        rootLayout.addView(headerBar);
        rootLayout.addView(topProgressBar);
        rootLayout.addView(divider);
        rootLayout.addView(webContainer);

        setContentView(rootLayout);
    }

    private void updateTabStyles() {
        boolean hasPendingPdf = (pendingSeiPackageJson != null && !pendingSeiPackageJson.isEmpty());
        tabSeiBtn.setText(hasPendingPdf ? "🏛️ SEI DF ● Pronto" : "🏛️ SEI DF");

        if (!isSeiTabActive) {
            tabNetunoBtn.setTextColor(0xFFFFFFFF);
            tabNetunoBtn.setBackground(createRoundedBg(0xFF059669, 0xFF10B981, 9));

            tabSeiBtn.setTextColor(hasPendingPdf ? 0xFF34D399 : 0xFF94A3B8);
            tabSeiBtn.setBackground(createRoundedBg(0xFF0F172A, hasPendingPdf ? 0xFF10B981 : 0xFF334155, 9));
        } else {
            tabNetunoBtn.setTextColor(0xFF94A3B8);
            tabNetunoBtn.setBackground(createRoundedBg(0xFF0F172A, 0xFF334155, 9));

            tabSeiBtn.setTextColor(0xFFFFFFFF);
            tabSeiBtn.setBackground(createRoundedBg(0xFF0284C7, 0xFF38BDF8, 9));
        }
    }

    private void switchTab(boolean showSei) {
        isSeiTabActive = showSei;
        if (showSei) {
            netunoWebView.setVisibility(View.GONE);
            seiWebView.setVisibility(View.VISIBLE);
            if (!seiLoadedOnce) {
                seiLoadedOnce = true;
                seiWebView.loadUrl(SEI_URL);
            } else {
                if (pendingSeiPackageJson != null) {
                    deliverPendingPackageToSeiWebView();
                }
                if (pendingSeiActionJson != null) {
                    deliverPendingSeiActionToSeiWebView();
                }
            }
        } else {
            seiWebView.setVisibility(View.GONE);
            netunoWebView.setVisibility(View.VISIBLE);
        }
        updateTabStyles();
    }

    private void configureCommonWebSettings(WebView wv, boolean allowZoom) {
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(wv, true);

        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadsImagesAutomatically(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setGeolocationEnabled(true);

        if (allowZoom) {
            s.setSupportZoom(true);
            s.setBuiltInZoomControls(true);
            s.setDisplayZoomControls(false);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
        }

        String defaultUa = s.getUserAgentString();
        if (defaultUa != null && !defaultUa.contains("NetunoAndroidSEI")) {
            s.setUserAgentString(defaultUa + " NetunoAndroidSEI/2.9.3");
        }
    }

    private void setupNetunoWebView() {
        configureCommonWebSettings(netunoWebView, false);
        netunoWebView.setBackgroundColor(0xFF0F172A);
        netunoWebView.addJavascriptInterface(new NetunoAppBridge(), "NetunoAndroid");

        netunoWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return handleExternalNavigation(view, uri, false);
            }
        });

        netunoWebView.setWebChromeClient(createSharedChromeClient());

        netunoWebView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                handleWebDownload(netunoWebView, url, contentDisposition, mimetype);
            }
        });
    }

    private void setupSeiWebView() {
        configureCommonWebSettings(seiWebView, true);
        seiWebView.setBackgroundColor(0xFFFFFFFF);
        seiWebView.addJavascriptInterface(new SeiTabBridge(), "NetunoAndroid");

        seiWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return handleExternalNavigation(view, uri, true);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                CookieManager.getInstance().flush();
                if (isSeiOrSipUrl(url)) {
                    injectSeiAutomationInto(view);
                }
            }
        });

        seiWebView.setWebChromeClient(createSharedChromeClient());

        seiWebView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                handleWebDownload(seiWebView, url, contentDisposition, mimetype);
            }
        });
    }

    private boolean isSeiOrSipUrl(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase();
        return lower.contains("sei.df.gov.br") || lower.contains("sip.df.gov.br");
    }

    private boolean handleExternalNavigation(WebView sourceView, Uri uri, boolean isFromSeiTab) {
        if (uri == null) return false;
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
        String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";

        // Se clicou em um link para o SEI dentro do Netuno, abre na Aba 2 interna do próprio app!
        if (!isFromSeiTab && (host.endsWith("sei.df.gov.br") || host.endsWith("sip.df.gov.br"))) {
            seiLoadedOnce = true;
            seiWebView.loadUrl(uri.toString());
            switchTab(true);
            return true;
        }

        // Schemes nativos (waze://, whatsapp://, geo:, tel:, mailto:, intent:)
        if (!scheme.equals("http") && !scheme.equals("https") && !scheme.equals("blob") && !scheme.equals("data") && !scheme.equals("about") && !scheme.equals("javascript")) {
            try {
                Intent intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                startActivity(intent);
            } catch (Throwable t) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Throwable ignored) {}
            }
            return true;
        }

        // Deep links HTTPS externos (Waze, WhatsApp, Google Maps)
        if (host.contains("waze.com")
                || host.contains("whatsapp.com")
                || host.equals("wa.me")
                || host.contains("maps.app.goo.gl")
                || (host.contains("google.com") && uri.getPath() != null && uri.getPath().startsWith("/maps"))) {
            try {
                Intent ext = new Intent(Intent.ACTION_VIEW, uri);
                startActivity(ext);
                return true;
            } catch (Throwable ignored) {}
        }

        return false;
    }

    private WebChromeClient createSharedChromeClient() {
        return new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if ((isSeiTabActive && view == seiWebView) || (!isSeiTabActive && view == netunoWebView)) {
                    if (newProgress < 100) {
                        topProgressBar.setVisibility(View.VISIBLE);
                        topProgressBar.setProgress(newProgress);
                    } else {
                        topProgressBar.setVisibility(View.GONE);
                    }
                }
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    callback.invoke(origin, true, false);
                } else {
                    pendingGeoOrigin = origin;
                    pendingGeoCallback = callback;
                    requestPermissions(new String[]{
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                    }, REQ_LOCATION_PERM);
                }
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                if (request == null) return;
                if (Looper.myLooper() == Looper.getMainLooper()) {
                    handleWebPermissionRequest(request);
                } else {
                    mainHandler.post(new Runnable() {
                        @Override
                        public void run() {
                            handleWebPermissionRequest(request);
                        }
                    });
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingWebPermissionRequest == request) {
                    pendingWebPermissionRequest = null;
                }
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (pendingFileCallback != null) {
                    try { pendingFileCallback.onReceiveValue(null); } catch (Throwable ignored) {}
                }
                pendingFileCallback = filePathCallback;
                pendingCameraUri = null;

                boolean captureEnabled = fileChooserParams != null && fileChooserParams.isCaptureEnabled();
                if (captureEnabled) {
                    if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_CAPTURE_PERM);
                        return true;
                    }
                    if (launchCameraCapture()) {
                        return true;
                    }
                    // Se não foi possível abrir a câmera diretamente, cai no seletor padrão abaixo
                }

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                String mime = "*/*";
                if (fileChooserParams != null && fileChooserParams.getAcceptTypes() != null && fileChooserParams.getAcceptTypes().length > 0) {
                    String first = fileChooserParams.getAcceptTypes()[0];
                    if (first != null && !first.trim().isEmpty()) {
                        if (first.contains("pdf")) mime = "application/pdf";
                        else if (first.contains("image")) mime = "image/*";
                    }
                }
                intent.setType(mime);
                if (fileChooserParams != null && fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }

                try {
                    startActivityForResult(Intent.createChooser(intent, "Selecionar arquivo"), REQ_FILE_CHOOSER);
                    return true;
                } catch (Throwable e) {
                    pendingFileCallback = null;
                    return false;
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                    return false;
                }

                final Dialog popupDialog = new Dialog(MainActivity.this, android.R.style.Theme_DeviceDefault_NoActionBar);
                LinearLayout popupRoot = new LinearLayout(MainActivity.this);
                popupRoot.setOrientation(LinearLayout.VERTICAL);
                popupRoot.setBackgroundColor(0xFF0F172A);

                LinearLayout topBar = new LinearLayout(MainActivity.this);
                topBar.setOrientation(LinearLayout.HORIZONTAL);
                topBar.setGravity(Gravity.CENTER_VERTICAL);
                topBar.setBackgroundColor(0xFF064E3B);
                topBar.setPadding(dp(12), dp(8), dp(12), dp(8));

                TextView titleTv = new TextView(MainActivity.this);
                titleTv.setText("Janela Auxiliar SEI / Netuno");
                titleTv.setTextColor(0xFFECFDF5);
                titleTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
                titleTv.setTypeface(Typeface.DEFAULT_BOLD);
                titleTv.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

                final WebView childWebView = new WebView(MainActivity.this);
                configureCommonWebSettings(childWebView, true);
                childWebView.addJavascriptInterface(new SeiTabBridge(), "NetunoAndroid");

                TextView closeBtn = new TextView(MainActivity.this);
                closeBtn.setText("✖ Fechar");
                closeBtn.setTextColor(0xFFFFFFFF);
                closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
                closeBtn.setTypeface(Typeface.DEFAULT_BOLD);
                closeBtn.setPadding(dp(10), dp(5), dp(10), dp(5));
                closeBtn.setBackground(createRoundedBg(0xFF022C22, 0xFF10B981, 6));
                closeBtn.setOnClickListener(new View.OnClickListener() {
                    @Override
                    public void onClick(View v) {
                        popupDialog.dismiss();
                        childWebView.destroy();
                    }
                });

                topBar.addView(titleTv);
                topBar.addView(closeBtn);

                popupRoot.addView(topBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
                popupRoot.addView(childWebView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

                popupDialog.setContentView(popupRoot);

                childWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                        Uri u = req.getUrl();
                        if (handleExternalNavigation(v, u, true)) {
                            popupDialog.dismiss();
                            childWebView.destroy();
                            return true;
                        }
                        return false;
                    }

                    @Override
                    public void onPageFinished(WebView v, String url) {
                        super.onPageFinished(v, url);
                        if (isSeiOrSipUrl(url)) {
                            injectSeiAutomationInto(v);
                        }
                    }
                });

                childWebView.setWebChromeClient(new WebChromeClient() {
                    @Override
                    public void onCloseWindow(WebView window) {
                        popupDialog.dismiss();
                        childWebView.destroy();
                    }
                });

                popupDialog.show();

                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(childWebView);
                resultMsg.sendToTarget();
                return true;
            }
        };
    }

    private void handleWebDownload(final WebView sourceView, final String url, String contentDisposition, final String mimetype) {
        if (url == null) return;
        if (url.startsWith("blob:")) {
            // Converte blob: URL em Base64 via JS e grava em Downloads
            final String fallbackName = "relatorio_netuno_" + System.currentTimeMillis() + (mimetype != null && mimetype.contains("csv") ? ".csv" : ".pdf");
            String js = "(function(){fetch(" + JSONObject.quote(url) + ").then(r=>r.blob()).then(b=>{var fr=new FileReader();fr.onload=function(){window.NetunoAndroid && window.NetunoAndroid.saveBase64Download && window.NetunoAndroid.saveBase64Download(fr.result," + JSONObject.quote(fallbackName) + "," + JSONObject.quote(mimetype != null ? mimetype : "application/octet-stream") + ");};fr.readAsDataURL(b);});})();";
            sourceView.evaluateJavascript(js, null);
            return;
        }
        if (url.startsWith("http://") || url.startsWith("https://")) {
            try {
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null) req.addRequestHeader("Cookie", cookies);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                String fileName = "arquivo_netuno_" + System.currentTimeMillis();
                if (contentDisposition != null && contentDisposition.contains("filename=")) {
                    fileName = contentDisposition.replaceFirst("(?i)^.*filename=\"?([^\";]+)\"?.*$", "$1");
                } else {
                    String lastSeg = Uri.parse(url).getLastPathSegment();
                    if (lastSeg != null && !lastSeg.trim().isEmpty() && lastSeg.contains(".")) {
                        fileName = lastSeg.trim();
                    } else if (mimetype != null && mimetype.contains("android.package-archive")) {
                        fileName = "Netuno-SEI.apk";
                    }
                }
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    dm.enqueue(req);
                    Toast.makeText(this, "Baixando arquivo em Downloads...", Toast.LENGTH_SHORT).show();
                }
            } catch (Throwable e) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Throwable ignored) {}
            }
        }
    }

    private int extractMotorVersion(String script) {
        if (script == null) return 0;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("__NETUNO_SEI_MOTOR_V(\\d+)__").matcher(script);
        if (m.find()) {
            try {
                return Integer.parseInt(m.group(1));
            } catch (Throwable ignored) {}
        }
        return 0;
    }

    private void preloadSeiAutomationScript() {
        // Carrega imediatamente o motor embutido em assets/sei_automation.js e atualiza via OTA em background (sem downgrade por cache HTTP)
        final String bundled = readBundledAssetScript();
        final int bundledVersion = extractMotorVersion(bundled);
        cachedSeiAutomationScript = bundled;
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    URL u = new URL(OTA_SCRIPT_URL + "?v=" + System.currentTimeMillis());
                    conn = (HttpURLConnection) u.openConnection();
                    conn.setUseCaches(false);
                    conn.setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate");
                    conn.setRequestProperty("Pragma", "no-cache");
                    conn.setConnectTimeout(3500);
                    conn.setReadTimeout(4500);
                    conn.setRequestMethod("GET");
                    if (conn.getResponseCode() == 200) {
                        StringBuilder sb = new StringBuilder();
                        try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                            String line;
                            while ((line = br.readLine()) != null) {
                                sb.append(line).append('\n');
                            }
                        }
                        String downloaded = sb.toString();
                        int otaVersion = extractMotorVersion(downloaded);
                        if (downloaded.length() > 1000 && downloaded.contains("RA_CATALOG") && otaVersion >= bundledVersion) {
                            cachedSeiAutomationScript = downloaded;
                        }
                    }
                } catch (Throwable ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }

    private String readBundledAssetScript() {
        try (InputStream is = getAssets().open("sei_automation.js");
             BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append('\n');
            }
            return sb.toString();
        } catch (Throwable e) {
            return "";
        }
    }

    private void injectSeiAutomationInto(final WebView targetView) {
        final String script = (cachedSeiAutomationScript != null && !cachedSeiAutomationScript.isEmpty())
                ? cachedSeiAutomationScript
                : readBundledAssetScript();
        if (script == null || script.isEmpty()) return;

        targetView.evaluateJavascript(script, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (targetView == seiWebView) {
                    if (pendingSeiPackageJson != null) {
                        deliverPendingPackageToSeiWebView();
                    }
                    if (pendingSeiActionJson != null) {
                        deliverPendingSeiActionToSeiWebView();
                    }
                }
            }
        });
    }

    private void deliverPendingPackageToSeiWebView() {
        final String pkgJson = pendingSeiPackageJson;
        if (pkgJson == null || pkgJson.isEmpty()) return;
        String call = "if (typeof window.__netunoReceiveAndroidPackage === 'function') { window.__netunoReceiveAndroidPackage("
                + JSONObject.quote(pkgJson)
                + ", false); }";
        seiWebView.evaluateJavascript(call, null);
    }

    private void deliverPendingSeiActionToSeiWebView() {
        final String actionJson = pendingSeiActionJson;
        if (actionJson == null || actionJson.isEmpty()) return;
        String call = "if (typeof window.__netunoReceiveAndroidSeiAction === 'function') { window.__netunoReceiveAndroidSeiAction("
                + JSONObject.quote(actionJson)
                + "); }";
        seiWebView.evaluateJavascript(call, null);
    }

    private void showLoadingOverlay(final String message) {
        dismissLoadingOverlay();
        progressOverlayDialog = new Dialog(this, android.R.style.Theme_Translucent_NoTitleBar);
        progressOverlayDialog.setCancelable(false);

        FrameLayout bg = new FrameLayout(this);
        bg.setBackgroundColor(0xCC020617);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER);
        card.setPadding(dp(24), dp(20), dp(24), dp(20));
        card.setBackground(createRoundedBg(0xFF0F172A, 0xFF10B981, 16));

        ProgressBar pb = new ProgressBar(this);
        TextView tv = new TextView(this);
        tv.setText(message);
        tv.setTextColor(0xFFECFDF5);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setGravity(Gravity.CENTER);
        tv.setPadding(0, dp(12), 0, 0);

        card.addView(pb, new LinearLayout.LayoutParams(dp(36), dp(36)));
        card.addView(tv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        FrameLayout.LayoutParams cardParams = new FrameLayout.LayoutParams(dp(290), ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        bg.addView(card, cardParams);

        progressOverlayDialog.setContentView(bg);
        try {
            progressOverlayDialog.show();
        } catch (Throwable ignored) {}
    }

    private void dismissLoadingOverlay() {
        if (progressOverlayDialog != null) {
            try {
                if (progressOverlayDialog.isShowing()) progressOverlayDialog.dismiss();
            } catch (Throwable ignored) {}
            progressOverlayDialog = null;
        }
    }

    // Motor Nativo de Conversão HTML -> PDF Vetorial A4 (PdfDocument Skia C++ sem corte de linhas)
    private void generateVectorPdfAndOpenSei(final JSONObject payloadObj) {
        final String htmlContent = payloadObj.optString("htmlContent", "");
        final String fileName = payloadObj.optString("fileName", "Relatorio_alteracoes_CAESB.pdf");

        if (htmlContent.isEmpty()) {
            payloadObj.remove("htmlContent");
            pendingSeiPackageJson = payloadObj.toString();
            switchTab(true);
            return;
        }

        showLoadingOverlay("📄 Gerando PDF vetorial CAESB\ne preparando aba SEI DF...");

        if (activePrintWebView != null) {
            try { activePrintWebView.destroy(); } catch (Throwable ignored) {}
            activePrintWebView = null;
        }

        final WebView pdfWv = new WebView(this);
        activePrintWebView = pdfWv;
        WebSettings ws = pdfWv.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setLoadsImagesAutomatically(true);
        ws.setDomStorageEnabled(false);

        final int cssPageWidth = 794;
        pdfWv.measure(
                View.MeasureSpec.makeMeasureSpec(cssPageWidth, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1123, View.MeasureSpec.EXACTLY)
        );
        pdfWv.layout(0, 0, cssPageWidth, 1123);

        pdfWv.setWebViewClient(new WebViewClient() {
            private boolean processed = false;

            @Override
            public void onPageFinished(WebView view, String url) {
                if (processed) return;
                processed = true;

                mainHandler.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        String measureJs = "(function(){"
                                + "var h = Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement ? document.documentElement.scrollHeight : 0, 200);"
                                + "var rows = Array.from(document.querySelectorAll('tr, .page-break-inside-avoid, .avoid-break')).map(function(el){"
                                + "  var r = el.getBoundingClientRect();"
                                + "  return [Math.round(r.top + window.scrollY), Math.round(r.bottom + window.scrollY)];"
                                + "});"
                                + "return JSON.stringify({ height: h, rows: rows });"
                                + "})();";

                        pdfWv.evaluateJavascript(measureJs, new ValueCallback<String>() {
                            @Override
                            public void onReceiveValue(String rawResult) {
                                renderMeasuredWebViewToPdf(pdfWv, cssPageWidth, rawResult, fileName, payloadObj);
                            }
                        });
                    }
                }, 420);
            }
        });

        pdfWv.loadDataWithBaseURL(NETUNO_URL, htmlContent, "text/html", "UTF-8", null);
    }

    private void renderMeasuredWebViewToPdf(final WebView pdfWv, final int cssWidth, String rawEvalJson, final String fileName, final JSONObject payloadObj) {
        int totalCssHeight = 1123;
        JSONArray rowsArr = new JSONArray();
        try {
            String unquoted = rawEvalJson;
            if (unquoted != null && unquoted.startsWith("\"") && unquoted.endsWith("\"")) {
                // Decodifica string JSON retornada pelo evaluateJavascript
                unquoted = new JSONArray("[" + unquoted + "]").getString(0);
            }
            if (unquoted != null) {
                JSONObject meta = new JSONObject(unquoted);
                totalCssHeight = Math.max(200, Math.min(meta.optInt("height", 1123), 120000));
                if (meta.optJSONArray("rows") != null) {
                    rowsArr = meta.optJSONArray("rows");
                }
            }
        } catch (Throwable ignored) {}

        final int finalTotalHeight = totalCssHeight;
        final JSONArray finalRows = rowsArr;

        pdfWv.measure(
                View.MeasureSpec.makeMeasureSpec(cssWidth, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(finalTotalHeight, View.MeasureSpec.EXACTLY)
        );
        pdfWv.layout(0, 0, cssWidth, finalTotalHeight);

        mainHandler.postDelayed(new Runnable() {
            @Override
            public void run() {
                PdfDocument pdfDoc = new PdfDocument();
                try {
                    final int pdfPageW = 595; // ISO A4 72 DPI width
                    final int pdfPageH = 842; // ISO A4 72 DPI height
                    final float marginX = 18f;
                    final float marginTop = 20f;
                    final float marginBottom = 22f;
                    final float scale = (pdfPageW - 2f * marginX) / (float) cssWidth;
                    final int maxSliceCssH = (int) ((pdfPageH - marginTop - marginBottom) / scale);

                    int currentY = 0;
                    int pageNumber = 1;

                    while (currentY < finalTotalHeight && pageNumber <= 150) {
                        int nextY = Math.min(currentY + maxSliceCssH, finalTotalHeight);

                        if (nextY < finalTotalHeight) {
                            int bestCut = nextY;
                            for (int i = 0; i < finalRows.length(); i++) {
                                JSONArray pair = finalRows.optJSONArray(i);
                                if (pair == null || pair.length() < 2) continue;
                                int rTop = pair.optInt(0, 0);
                                int rBottom = pair.optInt(1, 0);
                                // Evita cortar linha de tabela ou bloco de foto ao meio
                                if (rTop > currentY + 120 && rTop < bestCut && rBottom > bestCut) {
                                    bestCut = rTop - 2;
                                }
                            }
                            if (bestCut > currentY + 100) {
                                nextY = bestCut;
                            }
                        }

                        if (nextY <= currentY) {
                            nextY = Math.min(currentY + maxSliceCssH, finalTotalHeight);
                        }

                        int sliceH = nextY - currentY;

                        PdfDocument.PageInfo pageInfo = new PdfDocument.PageInfo.Builder(pdfPageW, pdfPageH, pageNumber).create();
                        PdfDocument.Page page = pdfDoc.startPage(pageInfo);
                        Canvas canvas = page.getCanvas();
                        canvas.drawColor(Color.WHITE);

                        canvas.save();
                        canvas.translate(marginX, marginTop);
                        canvas.scale(scale, scale);
                        canvas.clipRect(0, 0, cssWidth, sliceH);
                        canvas.translate(0, -currentY);
                        pdfWv.draw(canvas);
                        canvas.restore();

                        pdfDoc.finishPage(page);

                        currentY = nextY;
                        pageNumber++;
                    }

                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    pdfDoc.writeTo(baos);
                    byte[] pdfBytes = baos.toByteArray();
                    String pdfBase64 = Base64.encodeToString(pdfBytes, Base64.NO_WRAP);

                    payloadObj.remove("htmlContent");
                    payloadObj.put("pdfBase64", pdfBase64);
                    payloadObj.put("fileName", fileName);
                    payloadObj.put("fileSize", pdfBytes.length);
                    payloadObj.put("uploadedAt", System.currentTimeMillis());
                    payloadObj.put("consumed", false);

                    pendingSeiPackageJson = payloadObj.toString();
                } catch (Throwable err) {
                    Toast.makeText(MainActivity.this, "Erro ao gerar PDF: " + err.getMessage(), Toast.LENGTH_LONG).show();
                } finally {
                    try { pdfDoc.close(); } catch (Throwable ignored) {}
                    try { pdfWv.destroy(); } catch (Throwable ignored) {}
                    if (activePrintWebView == pdfWv) activePrintWebView = null;
                    dismissLoadingOverlay();
                }

                switchTab(true);
                deliverPendingPackageToSeiWebView();
            }
        }, 160);
    }

    private void triggerSystemPrintDialog(final String htmlContent, final String jobTitle) {
        if (htmlContent == null || htmlContent.isEmpty()) return;
        final WebView sysPrintWv = new WebView(this);
        sysPrintWv.getSettings().setLoadsImagesAutomatically(true);
        sysPrintWv.setWebViewClient(new WebViewClient() {
            private boolean started = false;

            @Override
            public void onPageFinished(WebView view, String url) {
                if (started) return;
                started = true;
                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (pm != null) {
                    String cleanTitle = (jobTitle != null && !jobTitle.isEmpty()) ? jobTitle : "Relatorio_Netuno_CBMDF";
                    PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(cleanTitle);
                    PrintAttributes attrs = new PrintAttributes.Builder()
                            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                            .build();
                    pm.print(cleanTitle, adapter, attrs);
                }
            }
        });
        sysPrintWv.loadDataWithBaseURL(NETUNO_URL, htmlContent, "text/html", "UTF-8", null);
    }

    private void saveBase64ToDownloadsFolder(String dataUrlOrBase64, String fileName, String mimeType) {
        try {
            String cleanB64 = dataUrlOrBase64;
            int commaIdx = cleanB64.indexOf(',');
            if (commaIdx >= 0) cleanB64 = cleanB64.substring(commaIdx + 1);
            byte[] bytes = Base64.decode(cleanB64, Base64.DEFAULT);

            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType != null ? mimeType : "application/octet-stream");
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri itemUri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (itemUri != null) {
                    try (OutputStream os = getContentResolver().openOutputStream(itemUri)) {
                        if (os != null) os.write(bytes);
                    }
                }
            } else {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (!dir.exists()) dir.mkdirs();
                File out = new File(dir, fileName);
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(bytes);
                }
            }
            Toast.makeText(this, "Salvo em Downloads: " + fileName, Toast.LENGTH_LONG).show();
        } catch (Throwable e) {
            Toast.makeText(this, "Falha ao salvar arquivo: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    // Ponte exclusiva da Aba 1 (Netuno Web App)
    public class NetunoAppBridge {
        @JavascriptInterface
        public boolean isNetunoSeiApp() {
            return true;
        }

        @JavascriptInterface
        public void setKeepScreenOn(final boolean on) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    if (on) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void requestAudioPermission() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        dispatchAudioPermissionResultToWeb(true);
                    } else {
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_AUDIO_BRIDGE_PERM);
                    }
                }
            });
        }

        @JavascriptInterface
        public void startSeiAutomation(final String jsonPayload) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        JSONObject obj = new JSONObject(jsonPayload);
                        generateVectorPdfAndOpenSei(obj);
                    } catch (Throwable e) {
                        Toast.makeText(MainActivity.this, "Pacote inválido: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public void printHtml(final String htmlContent, final String jobTitle) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    triggerSystemPrintDialog(htmlContent, jobTitle);
                }
            });
        }

        @JavascriptInterface
        public void openSeiTab() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    switchTab(true);
                }
            });
        }

        @JavascriptInterface
        public void saveBase64Download(final String dataUrl, final String fileName, final String mimeType) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    saveBase64ToDownloadsFolder(dataUrl, fileName, mimeType);
                }
            });
        }

        @JavascriptInterface
        public void syncPendingSeiProcesses(final String processesJson) {
            pendingCheckProcessesJson = processesJson;
        }

        @JavascriptInterface
        public void requestSeiAction(final String actionJson) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    pendingSeiActionJson = actionJson;
                    switchTab(true);
                }
            });
        }
    }

    // Ponte de menor privilégio exclusiva da Aba 2 (SEI DF)
    public class SeiTabBridge {
        @JavascriptInterface
        public String getPendingSeiPackage() {
            return pendingSeiPackageJson;
        }

        @JavascriptInterface
        public void clearPendingSeiPackage() {
            pendingSeiPackageJson = null;
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    updateTabStyles();
                }
            });
        }

        @JavascriptInterface
        public String getPendingSeiAction() {
            return pendingSeiActionJson;
        }

        @JavascriptInterface
        public void clearPendingSeiAction() {
            pendingSeiActionJson = null;
        }

        @JavascriptInterface
        public String getPendingCheckProcesses() {
            return pendingCheckProcessesJson;
        }

        @JavascriptInterface
        public void onSeiActionResult(final String resultJson) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        JSONObject parsed = new JSONObject(resultJson);
                        String jsNotify = "window.postMessage({ type: 'NETUNO_SEI_ACTION_RESULT', payload: " + parsed.toString() + " }, '*');";
                        netunoWebView.evaluateJavascript(jsNotify, null);
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void onSeiProcessCreated(final String jsonResult) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        JSONObject parsed = new JSONObject(jsonResult);
                        String numProc = parsed.optString("numeroProcesso", "");
                        String jsNotify = "window.postMessage({ type: 'NETUNO_SEI_PROCESS_CREATED', payload: " + parsed.toString() + " }, '*');";
                        netunoWebView.evaluateJavascript(jsNotify, null);
                        if (!numProc.isEmpty()) {
                            Toast.makeText(MainActivity.this, "✅ Processo SEI " + numProc + " vinculado aos hidrantes no Netuno!", Toast.LENGTH_LONG).show();
                        }
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void switchToNetunoTab() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    switchTab(false);
                }
            });
        }
    }

    private boolean launchCameraCapture() {
        try {
            Intent cameraIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            if (cameraIntent.resolveActivity(getPackageManager()) == null) {
                return false;
            }
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.TITLE, "Netuno_" + System.currentTimeMillis() + ".jpg");
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            pendingCameraUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (pendingCameraUri == null) {
                return false;
            }
            cameraIntent.putExtra(MediaStore.EXTRA_OUTPUT, pendingCameraUri);
            cameraIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(cameraIntent, REQ_FILE_CHOOSER);
            return true;
        } catch (Throwable e) {
            if (pendingCameraUri != null) {
                try { getContentResolver().delete(pendingCameraUri, null, null); } catch (Throwable ignored) {}
                pendingCameraUri = null;
            }
            return false;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            if (pendingFileCallback == null) return;
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK) {
                if (data != null && data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data != null && data.getData() != null) {
                    results = new Uri[]{data.getData()};
                } else if (pendingCameraUri != null) {
                    results = new Uri[]{pendingCameraUri};
                }
            } else if (pendingCameraUri != null) {
                try { getContentResolver().delete(pendingCameraUri, null, null); } catch (Throwable ignored) {}
            }
            pendingCameraUri = null;
            pendingFileCallback.onReceiveValue(results);
            pendingFileCallback = null;
        }
    }

    private void handleWebPermissionRequest(PermissionRequest request) {
        if (request == null) return;
        String[] resources = request.getResources();
        List<String> neededPerms = new ArrayList<>();
        if (resources != null) {
            for (String res : resources) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                        neededPerms.add(Manifest.permission.RECORD_AUDIO);
                    }
                } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                    if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        neededPerms.add(Manifest.permission.CAMERA);
                    }
                }
            }
        }
        if (neededPerms.isEmpty()) {
            request.grant(resources);
        } else {
            if (pendingWebPermissionRequest != null) {
                try { pendingWebPermissionRequest.deny(); } catch (Throwable ignored) {}
            }
            pendingWebPermissionRequest = request;
            requestPermissions(neededPerms.toArray(new String[0]), REQ_MEDIA_PERM);
        }
    }

    private void dispatchAudioPermissionResultToWeb(boolean granted) {
        if (netunoWebView == null) return;
        final String js = "window.dispatchEvent(new CustomEvent('netuno-audio-permission-result', { detail: { granted: "
                + (granted ? "true" : "false") + " } }));";
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                try {
                    netunoWebView.evaluateJavascript(js, null);
                } catch (Throwable ignored) {}
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION_PERM && pendingGeoCallback != null) {
            boolean granted = grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
        } else if (requestCode == REQ_AUDIO_BRIDGE_PERM) {
            boolean granted = grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            dispatchAudioPermissionResultToWeb(granted);
        } else if (requestCode == REQ_MEDIA_PERM) {
            boolean allGranted = grantResults != null && grantResults.length > 0;
            if (allGranted) {
                for (int r : grantResults) {
                    if (r != PackageManager.PERMISSION_GRANTED) {
                        allGranted = false;
                        break;
                    }
                }
            }
            if (pendingWebPermissionRequest != null) {
                try {
                    if (allGranted) {
                        pendingWebPermissionRequest.grant(pendingWebPermissionRequest.getResources());
                    } else {
                        pendingWebPermissionRequest.deny();
                    }
                } catch (Throwable e) {
                    if (allGranted) {
                        Toast.makeText(this, "Permissão concedida! Toque novamente no microfone.", Toast.LENGTH_SHORT).show();
                    }
                }
                pendingWebPermissionRequest = null;
            } else if (allGranted) {
                Toast.makeText(this, "Permissão concedida! Toque novamente no microfone.", Toast.LENGTH_SHORT).show();
            }
        } else if (requestCode == REQ_CAMERA_CAPTURE_PERM) {
            boolean granted = grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (!granted || !launchCameraCapture()) {
                if (pendingFileCallback != null) {
                    try { pendingFileCallback.onReceiveValue(null); } catch (Throwable ignored) {}
                    pendingFileCallback = null;
                }
                if (!granted) {
                    Toast.makeText(this, "Permissão da câmera negada.", Toast.LENGTH_SHORT).show();
                }
            }
        }
    }

    @Override
    public void onBackPressed() {
        WebView active = isSeiTabActive ? seiWebView : netunoWebView;
        if (active != null && active.canGoBack()) {
            active.goBack();
            return;
        }
        if (isSeiTabActive) {
            switchTab(false);
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Sair do Netuno SEI?")
                .setMessage("Deseja fechar o aplicativo?")
                .setPositiveButton("Sair", (d, w) -> finish())
                .setNegativeButton("Cancelar", null)
                .show();
    }

    @Override
    protected void onPause() {
        super.onPause();
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {}
    }
}
