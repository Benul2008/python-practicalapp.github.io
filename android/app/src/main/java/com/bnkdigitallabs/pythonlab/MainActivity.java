package com.bnkdigitallabs.pythonlab;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.res.Configuration;
import android.hardware.input.InputManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.InputDevice;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.RequiresApi;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private final Handler handler = new Handler(Looper.getMainLooper());
    private InputManager inputManager;
    private InputManager.InputDeviceListener deviceListener;
    private long lastBackPress = 0;

    private final Runnable pushState = new Runnable() {
        @Override
        public void run() {
            pushKeyboardState();
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyStatusBar();

        // lets the page save .py files into the phone's Downloads folder
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new NativeBridge(), "BNKNative");
        }

        // Tell the page when a physical keyboard (OTG / Bluetooth) is plugged in or removed,
        // so it can keep the on-screen keyboard out of the way.
        inputManager = (InputManager) getSystemService(Context.INPUT_SERVICE);
        deviceListener = new InputManager.InputDeviceListener() {
            @Override public void onInputDeviceAdded(int deviceId) { schedulePush(); }
            @Override public void onInputDeviceRemoved(int deviceId) { schedulePush(); }
            @Override public void onInputDeviceChanged(int deviceId) { schedulePush(); }
        };
        if (inputManager != null) inputManager.registerInputDeviceListener(deviceListener, handler);

        // Back button: let the page close its own popups / drawer first; otherwise press Back twice to exit
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBack();
            }
        });

        // the page needs a moment to start, so repeat the first report a few times
        int[] delays = {800, 2000, 4000, 8000};
        for (int d : delays) handler.postDelayed(pushState, d);
    }

    @Override
    public void onPause() {
        // ask the page to write the project right now, in case Android closes the app next
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().evaluateJavascript("window.bnkFlush&&window.bnkFlush()", null);
        }
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        schedulePush();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (inputManager != null && deviceListener != null) inputManager.unregisterInputDeviceListener(deviceListener);
        super.onDestroy();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyStatusBar();
        schedulePush();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyStatusBar();
    }

    private void handleBack() {
        final WebView web = getBridge() != null ? getBridge().getWebView() : null;
        if (web == null) { finish(); return; }
        final boolean[] answered = { false };
        // if the page is busy (a long-running program) it may not answer, so fall back to the exit rule
        final Runnable timeout = new Runnable() {
            @Override
            public void run() {
                if (!answered[0]) { answered[0] = true; exitOnDoubleBack(); }
            }
        };
        handler.postDelayed(timeout, 500);
        web.evaluateJavascript("window.bnkBack?window.bnkBack():false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (answered[0]) return;
                answered[0] = true;
                handler.removeCallbacks(timeout);
                if (!"true".equals(value)) exitOnDoubleBack();
            }
        });
    }

    private void exitOnDoubleBack() {
        long now = System.currentTimeMillis();
        if (now - lastBackPress < 2000) {
            finish();
        } else {
            lastBackPress = now;
            Toast.makeText(this, "Press back again to exit", Toast.LENGTH_SHORT).show();
        }
    }

    private void schedulePush() {
        handler.removeCallbacks(pushState);
        handler.postDelayed(pushState, 250);
    }

    private boolean hasHardwareKeyboard() {
        for (int id : InputDevice.getDeviceIds()) {
            InputDevice d = InputDevice.getDevice(id);
            if (d == null || d.isVirtual()) continue;
            boolean isKeyboard = (d.getSources() & InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD;
            if (isKeyboard && d.getKeyboardType() == InputDevice.KEYBOARD_TYPE_ALPHABETIC) return true;
        }
        return false;
    }

    private void pushKeyboardState() {
        if (getBridge() == null) return;
        final WebView web = getBridge().getWebView();
        if (web == null) return;
        final String js = "window.bnkHw&&window.bnkHw(" + hasHardwareKeyboard() + ")";
        web.post(new Runnable() {
            @Override
            public void run() {
                web.evaluateJavascript(js, null);
            }
        });
    }

    /** Called from the page as BNKNative.saveFile(name, base64). Returns true when the file was saved. */
    private class NativeBridge {
        /** Dark icons on the status / navigation bar for the light theme, light icons for the dark theme. */
        @JavascriptInterface
        public void setLightBars(final boolean light) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                    if (c == null) return;
                    c.setAppearanceLightStatusBars(light);
                    c.setAppearanceLightNavigationBars(light);
                }
            });
        }

        @JavascriptInterface
        public boolean saveFile(String name, String base64) {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return saveLegacy(name, base64); // Android 7-9
                return saveToDownloads(name, base64);
            } catch (Exception e) {
                return false;
            }
        }
    }

    /** Android 7-9: save into the app's own storage folder (needs no permission) and tell the user where it is. */
    private boolean saveLegacy(String name, String base64) throws Exception {
        String safe = name == null ? "file.py" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (safe.isEmpty()) safe = "file.py";
        File base = getExternalFilesDir(null);
        if (base == null) return false;
        File dir = new File(base, "BNK Python Lab");
        if (!dir.exists() && !dir.mkdirs()) return false;
        File out = new File(dir, safe);
        int n = 1;
        int dot = safe.lastIndexOf('.');
        String stem = dot > 0 ? safe.substring(0, dot) : safe;
        String ext = dot > 0 ? safe.substring(dot) : "";
        while (out.exists()) out = new File(dir, stem + " (" + (n++) + ")" + ext);

        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        try (FileOutputStream os = new FileOutputStream(out)) {
            os.write(data);
        }
        final String shown = "Saved to Android/data/" + getPackageName() + "/files/BNK Python Lab/" + out.getName();
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, shown, Toast.LENGTH_LONG).show();
            }
        });
        return true;
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private boolean saveToDownloads(String name, String base64) throws Exception {
        String safe = name == null ? "file.py" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (safe.isEmpty()) safe = "file.py";
        int dot = safe.lastIndexOf('.');
        String ext = dot >= 0 ? safe.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (mime == null) mime = "application/octet-stream";

        ContentResolver resolver = getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
        values.put(MediaStore.Downloads.MIME_TYPE, mime);
        values.put(MediaStore.Downloads.RELATIVE_PATH, "Download/BNK Python Lab");
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) return false;

        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        try (OutputStream os = resolver.openOutputStream(uri)) {
            if (os == null) return false;
            os.write(data);
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.Downloads.IS_PENDING, 0);
        resolver.update(uri, done, null, null);

        final String shown = safe;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, "Saved to Downloads/BNK Python Lab/" + shown, Toast.LENGTH_LONG).show();
            }
        });
        return true;
    }

    // Landscape screens are short, so hide the status bar there (swipe down from the top edge to peek at it).
    private void applyStatusBar() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (c == null) return;
        boolean land = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        if (land) {
            c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            c.hide(WindowInsetsCompat.Type.statusBars());
        } else {
            c.show(WindowInsetsCompat.Type.statusBars());
        }
    }
}
