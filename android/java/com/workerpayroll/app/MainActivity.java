package com.workerpayroll.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.Menu;
import android.view.MenuItem;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * WorkerPayroll Android app.
 * Opens the WorkerPayroll web app (served by the computer on the same Wi-Fi) inside a full-screen WebView,
 * adds real app features: launcher icon, back navigation, file downloads (CSV/PDF exports),
 * changeable server address, and a native daily attendance notification at the alert time.
 */
public class MainActivity extends Activity {
    private static final String DEFAULT_URL = ReminderScheduler.DEFAULT_URL;
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " WorkerPayrollApp/1.0");

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        // Lets the web app know it is running inside the Android app (app.js: window.AndroidApp.isNativeApp())
        webView.addJavascriptInterface(new WebAppInterface(), "AndroidApp");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) return false; // stay in the app
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception e) {
                    // ignore unsupported links (tel:, mailto:, ...)
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                syncAlertTime();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    Toast.makeText(MainActivity.this,
                        "Cannot reach " + ReminderScheduler.getServerUrl(MainActivity.this)
                            + "\nCheck that the phone is on the same Wi-Fi and the server is running, then tap menu (⋮) > Refresh.",
                        Toast.LENGTH_LONG).show();
                }
            }
        });
        webView.setWebChromeClient(new WebChromeClient());

        // CSV / PDF exports (normal http links) are downloaded with the login cookie to the phone's Downloads folder
        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
                    Toast.makeText(MainActivity.this, "This download is not supported here.", Toast.LENGTH_SHORT).show();
                    return;
                }
                try {
                    String fileName = URLUtil.guessFileName(url, contentDisposition, mimetype);
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    req.setMimeType(mimetype);
                    req.addRequestHeader("User-Agent", userAgent);
                    String cookie = CookieManager.getInstance().getCookie(url);
                    if (cookie != null) req.addRequestHeader("Cookie", cookie);
                    req.setTitle(fileName);
                    req.setDescription("WorkerPayroll export");
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        Toast.makeText(MainActivity.this, "Downloading " + fileName + " to Downloads", Toast.LENGTH_LONG).show();
                    }
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Download failed: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            }
        });

        requestNeededPermissions();

        webView.loadUrl(ReminderScheduler.getServerUrl(this));

        // Keep the daily reminder alarm scheduled after every app start (also re-scheduled after reboot by BootReceiver)
        ReminderScheduler.schedule(this, ReminderScheduler.getAlertTime(this));
    }

    /** Ask for notification permission (Android 13+) and storage permission for downloads (Android 7-9). */
    private void requestNeededPermissions() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 101);
            }
        } else if (Build.VERSION.SDK_INT <= 28) {
            if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 102);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 101 && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            Toast.makeText(this, "Daily attendance alert enabled", Toast.LENGTH_SHORT).show();
        }
    }

    /** Read the alert time configured on the server (config.json alert_time) and schedule the daily phone notification. */
    private void syncAlertTime() {
        final String base = ReminderScheduler.getServerUrl(this);
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(base + "api/session");
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(3000);
                    conn.setReadTimeout(3000);
                    conn.setRequestMethod("GET");
                    if (conn.getResponseCode() == 200) {
                        StringBuilder sb = new StringBuilder();
                        BufferedReader r = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"));
                        String line;
                        while ((line = r.readLine()) != null) sb.append(line);
                        r.close();
                        JSONObject j = new JSONObject(sb.toString());
                        final String t = j.optString("alertTime", ReminderScheduler.DEFAULT_ALERT_TIME);
                        if (ReminderScheduler.validTime(t)) {
                            runOnUiThread(new Runnable() {
                                @Override
                                public void run() {
                                    ReminderScheduler.schedule(MainActivity.this, t);
                                }
                            });
                        }
                    }
                } catch (Exception e) {
                    // Server unreachable or login page — keep the existing alert schedule
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }, "wp-session").start();
    }

    private void showServerDialog() {
        final EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setText(ReminderScheduler.getServerUrl(this));
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        FrameLayout box = new FrameLayout(this);
        box.setPadding(pad, pad / 2, pad, 0);
        box.addView(input);

        new AlertDialog.Builder(this)
            .setTitle("Server address")
            .setMessage("Enter the address of the computer running WorkerPayroll (same Wi-Fi).\nExample: http://192.168.1.5:3000/")
            .setView(box)
            .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface d, int w) {
                    String url = ReminderScheduler.normalizeUrl(input.getText().toString());
                    ReminderScheduler.setServerUrl(MainActivity.this, url);
                    webView.loadUrl(url);
                }
            })
            .setNeutralButton("Reset", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface d, int w) {
                    ReminderScheduler.setServerUrl(MainActivity.this, DEFAULT_URL);
                    webView.loadUrl(ReminderScheduler.getServerUrl(MainActivity.this));
                }
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.menu_main, menu);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.action_refresh) {
            webView.reload();
            return true;
        }
        if (id == R.id.action_server) {
            showServerDialog();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** Small JS bridge exposed to the web page as window.AndroidApp */
    public class WebAppInterface {
        @JavascriptInterface
        public boolean isNativeApp() {
            return true;
        }

        @JavascriptInterface
        public String getAlertTime() {
            return ReminderScheduler.getAlertTime(MainActivity.this);
        }

        @JavascriptInterface
        public void refreshAlertTime() {
            syncAlertTime();
        }
    }
}
