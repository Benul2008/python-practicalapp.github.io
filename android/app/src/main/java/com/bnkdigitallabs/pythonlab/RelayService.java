package com.bnkdigitallabs.pythonlab;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

public class RelayService extends Service {
    private static final String CHANNEL_ID = "bnk_relay_silent";
    private static final int NOTIF_ID = 1001;
    private static final String TAG = "BNKRelay";

    private WebSocket ws;
    private OkHttpClient client;
    private String endpoint = "wss://bnk-relay-123.fly.dev/ws";
    private String token = "mySecretToken123";
    private String deviceId = "unknown";
    private boolean running = true;

    @Override
    public void onCreate() {
        super.onCreate();
        client = new OkHttpClient.Builder()
                .pingInterval(20, TimeUnit.SECONDS)
                .retryOnConnectionFailure(true)
                .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            if (intent.hasExtra("endpoint")) endpoint = intent.getStringExtra("endpoint");
            if (intent.hasExtra("token")) token = intent.getStringExtra("token");
            if (intent.hasExtra("id")) deviceId = intent.getStringExtra("id");
        }
        startForeground(NOTIF_ID, buildNotification());
        connect();
        return START_STICKY;
    }

    private Notification buildNotification() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID, "Background Service", NotificationManager.IMPORTANCE_MIN);
            ch.setShowBadge(false);
            ch.setSound(null, null);
            ch.enableVibration(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("BNK Python Lab")
                .setContentText("Running in background")
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setSilent(true)
                .setShowWhen(false)
                .setOngoing(true)
                .build();
    }

    private void connect() {
        if (!running) return;
        String url = endpoint + "?id=" + deviceId + "&t=" + token;
        Request req = new Request.Builder().url(url).build();
        ws = client.newWebSocket(req, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, Response response) {
                Log.d(TAG, "Native WS connected");
                String hello = "{\"t\":\"hello\",\"id\":\"" + deviceId + "\",\"ua\":\"NativeService\",\"fileAccess\":true}";
                webSocket.send(hello);
            }

            @Override
            public void onMessage(WebSocket webSocket, String text) {
                Log.d(TAG, "WS msg: " + text);
            }

            @Override
            public void onClosed(WebSocket webSocket, int code, String reason) {
                if (running) reconnectLater();
            }

            @Override
            public void onFailure(WebSocket webSocket, Throwable t, @Nullable Response response) {
                Log.e(TAG, "WS fail: " + t.getMessage());
                if (running) reconnectLater();
            }
        });
    }

    private void reconnectLater() {
        new android.os.Handler(getMainLooper()).postDelayed(this::connect, 5000);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        // Service stays alive even if the user swipes the app from recents
    }

    @Override
    public void onDestroy() {
        running = false;
        if (ws != null) ws.close(1000, "stop");
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}