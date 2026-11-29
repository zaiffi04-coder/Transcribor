package com.transcriptor.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

/**
 * Minimal foreground service for long-running local transcription jobs.
 *
 * The plugin starts it when a job is queued, updates phase/percent while native
 * work runs, and stops it on success/cancel/failure. No audio data is passed here;
 * only job metadata travels in the intents.
 */
public class TranscriptionForegroundService extends Service {

    public static final String ACTION_START = "com.transcriptor.app.action.TRANSCRIPTION_START";
    public static final String ACTION_UPDATE = "com.transcriptor.app.action.TRANSCRIPTION_UPDATE";
    public static final String ACTION_STOP = "com.transcriptor.app.action.TRANSCRIPTION_STOP";

    public static final String EXTRA_JOB_ID = "jobId";
    public static final String EXTRA_PHASE = "phase";
    public static final String EXTRA_PERCENT = "percent";

    private static final String TAG = "TranscriptionForegroundService";
    private static final String CHANNEL_ID = "transcription_jobs";
    private static final int NOTIFICATION_ID = 4271;

    private String jobId = "";
    private String phase = "queued";
    private int percent = 0;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            dismissNotification();
            stopSelf();
            return START_NOT_STICKY;
        }

        String incomingJobId = intent.getStringExtra(EXTRA_JOB_ID);
        if (incomingJobId != null && !incomingJobId.isEmpty()) {
            jobId = incomingJobId;
        }
        String incomingPhase = intent.getStringExtra(EXTRA_PHASE);
        if (incomingPhase != null && !incomingPhase.isEmpty()) {
            phase = incomingPhase;
        }
        percent = intent.getIntExtra(EXTRA_PERCENT, percent);

        startForeground(NOTIFICATION_ID, buildNotification());
        return START_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Transcription",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Progress of local, on-device transcription jobs");
        manager.createNotificationChannel(channel);
    }

    private Notification buildNotification() {
        Intent openApp = new Intent(this, MainActivity.class);
        openApp.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openApp, flags);

        String status = phase + " · " + Math.max(0, Math.min(100, percent)) + "%";
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("Transcribing locally")
            .setContentText(status)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setContentIntent(contentIntent)
            .build();
    }

    private void dismissNotification() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Exception ex) {
            Log.w(TAG, "Unable to dismiss notification", ex);
        }
    }
}
