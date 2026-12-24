package com.talio.faceclock;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.Button;

public final class ClockActivity extends Activity {
    private static final String ORIGIN = "https://app.talio.in";
    private static final String HOME = ORIGIN + "/clock";
    private WebView web;
    private PermissionRequest camera;
    private GeolocationPermissions.Callback location;
    private String locationOrigin;

    private boolean trusted(Uri url) {
        return url != null && "https".equals(url.getScheme()) && "app.talio.in".equals(url.getAuthority());
    }

    private boolean clockPage(Uri url) {
        return trusted(url) && url.getPath() != null && url.getPath().matches("/clock(/[a-z0-9][a-z0-9_-]{0,99})?/?");
    }

    private boolean scanning() {
        return web.getUrl() != null && clockPage(Uri.parse(web.getUrl())) &&
            Uri.parse(web.getUrl()).getPathSegments().size() == 2;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_SECURE);
        web = new WebView(this);
        web.setBackgroundColor(0xff0d1114);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !clockPage(request.getUrl());
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                Button retry = new Button(ClockActivity.this);
                retry.setText("Talio Clock is offline. Tap to retry.");
                retry.setOnClickListener(v -> { setContentView(web); web.loadUrl(HOME); });
                setContentView(retry);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (camera != null || !trusted(request.getOrigin()) || !scanning() ||
                    !java.util.Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    request.deny();
                    return;
                }
                camera = request;
                if (allowed(Manifest.permission.CAMERA)) finishCamera();
                else requestPermissions(new String[]{Manifest.permission.CAMERA}, 10);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (camera == request) camera = null;
            }
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (location != null || !trusted(Uri.parse(origin)) || !scanning()) {
                    callback.invoke(origin, false, false);
                    return;
                }
                location = callback;
                locationOrigin = origin;
                if (allowed(Manifest.permission.ACCESS_FINE_LOCATION)) finishLocation();
                else requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}, 11);
            }
            @Override public void onGeolocationPermissionsHidePrompt() { location = null; }
        });
        setContentView(web);
        web.loadUrl(HOME);
    }

    private boolean allowed(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private void finishCamera() {
        if (camera == null) return;
        if (scanning() && allowed(Manifest.permission.CAMERA))
            camera.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else camera.deny();
        camera = null;
    }

    private void finishLocation() {
        if (location == null) return;
        location.invoke(locationOrigin, scanning() && allowed(Manifest.permission.ACCESS_FINE_LOCATION), false);
        location = null;
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == 10) finishCamera();
        if (code == 11) finishLocation();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused) return;
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) {
                bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                bars.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY |
                View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
        }
    }

    @Override protected void onPause() {
        CookieManager.getInstance().flush();
        web.onPause();
        super.onPause();
    }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
