package net.accidentalscientist.stillpoint;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Plays one sit's bells at their exact times, screen on or off.
 *
 * Android stops a web page's sound and timers once the phone locks, so while a
 * sit runs the app holds this foreground service: an ongoing notification with
 * the time left, a partial wake lock so the CPU keeps time, and a silent audio
 * loop so the system treats the app as playing audio (as a music player is)
 * rather than suspending it. Each bell is played from the app's bundled files
 * at its level; the service ends itself once the closing bell has rung out.
 */
public class SitService extends Service {

    static final String ACTION_START = "net.accidentalscientist.stillpoint.START_SIT";
    static final String EXTRA_PLAN = "plan";

    private static final String TAG = "StillPoint";
    private static final String CHANNEL_ID = "sit";
    private static final int NOTIFICATION_ID = 1;
    // a bell this late (the app was paused past it) is skipped rather than rung out of time
    private static final long LATE_LIMIT_MS = 5_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final List<MediaPlayer> ringing = new ArrayList<>();
    private MediaPlayer silence;
    private PowerManager.WakeLock wakeLock;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || !ACTION_START.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        clearSit();
        try {
            JSONObject plan = new JSONObject(intent.getStringExtra(EXTRA_PLAN));
            long endAt = plan.getLong("endAt");
            showNotification(endAt);
            holdAwake(endAt);
            startSilence();
            scheduleBells(plan.getJSONArray("bells"));
        } catch (JSONException | RuntimeException e) {
            Log.e(TAG, "Could not start the sit", e);
            finishSit();
        }
        return START_NOT_STICKY;
    }

    private void scheduleBells(JSONArray bells) throws JSONException {
        long now = System.currentTimeMillis();
        int last = bells.length() - 1;
        for (int i = 0; i <= last; i++) {
            JSONObject bell = bells.getJSONObject(i);
            long at = bell.getLong("at");
            String url = bell.getString("url");
            float level = (float) bell.getDouble("level");
            boolean closing = i == last;
            if (at < now - LATE_LIMIT_MS) {
                if (closing) finishSit();
                continue;
            }
            handler.postDelayed(() -> ring(url, level, closing), Math.max(0, at - now));
        }
        if (last < 0) finishSit();
    }

    private void ring(String url, float level, boolean closing) {
        MediaPlayer player = new MediaPlayer();
        try (AssetFileDescriptor file = getAssets().openFd("public/" + url)) {
            player.setDataSource(file.getFileDescriptor(), file.getStartOffset(), file.getLength());
            player.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build());
            player.setVolume(level, level);
            player.setOnCompletionListener(done -> {
                done.release();
                ringing.remove(done);
                if (closing) finishSit();
            });
            player.prepare();
            player.start();
            ringing.add(player);
        } catch (Exception e) {
            Log.e(TAG, "Could not ring " + url, e);
            player.release();
            if (closing) finishSit();
        }
    }

    private void showNotification(long endAt) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "Sit in progress", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Shown while a sit runs, so its bells can ring with the screen off.");
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
        }
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_sit)
            .setContentTitle("Sitting")
            .setContentText("The bell will ring when it's time.")
            .setWhen(endAt)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setContentIntent(tap)
            .build();
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type);
    }

    private void holdAwake(long endAt) {
        PowerManager power = getSystemService(PowerManager.class);
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StillPoint:sit");
        // released when the sit ends; the timeout is only a safety net (sit + the closing bell + margin)
        wakeLock.acquire(Math.max(0, endAt - System.currentTimeMillis()) + 3 * 60_000);
    }

    private void startSilence() {
        silence = MediaPlayer.create(this, R.raw.silence, new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build(), 0);
        if (silence == null) return;
        silence.setLooping(true);
        silence.setVolume(0f, 0f);
        silence.start();
    }

    private void finishSit() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    /** Silences and releases everything this sit holds. */
    private void clearSit() {
        handler.removeCallbacksAndMessages(null);
        for (MediaPlayer player : ringing) {
            try { player.stop(); } catch (IllegalStateException ignored) { }
            player.release();
        }
        ringing.clear();
        if (silence != null) {
            try { silence.stop(); } catch (IllegalStateException ignored) { }
            silence.release();
            silence = null;
        }
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Swiping the app away mid-sit ends the sit, as leaving the page does on the website.
        finishSit();
    }

    @Override
    public void onDestroy() {
        clearSit();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
