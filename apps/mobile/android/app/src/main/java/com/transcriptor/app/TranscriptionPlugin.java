package com.transcriptor.app;

import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Log;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Capacitor 7 Android adapter for the shared transcription contract.
 *
 * Design constraints (see docs/ARCHITECTURE.md):
 *  - No cloud STT. All inference is local through the pinned whisper.cpp JNI library.
 *  - No audio blobs cross the bridge: pickMedia() copies a SAF document into app cache and
 *    returns only { path, name }; every later stage passes file paths.
 *  - Long work is cancellable, emits phased progress, and cleans up temp files.
 *
 * Note: Capacitor 7 removed the old JSResponse helper; JSObject and JSArray are the
 * plain map/array response containers used here.
 */
@CapacitorPlugin(name = "Transcription")
public class TranscriptionPlugin extends Plugin {

    private static final String TAG = "TranscriptionPlugin";
    private static final String EVENT_NAME = "jobEvent";
    private static final String EVENT_TARGET = "transcription";

    private static final String MODELS_DIR = "models";
    private static final String MEDIA_CACHE_DIR = "media";
    private static final String JOB_CACHE_DIR = "jobs";
    private static final String MODEL_REVISION = "5359861c739e955e79d9a303bcbc70fb988958b1";

    /** Native inference consumes 16 kHz mono PCM16 WAV only. */
    private static final String AUDIO_CONTRACT = "16kHz mono PCM16 WAV";
    private static final long CHUNK_MS = 30_000L;
    private static final int OVERLAP_MS = 1_000;
    private static final long TIMEOUT_US = 100_000L;
    private static final String KEY_PCM_ENCODING = "pcm-encoding";
    private static final int PCM_ENCODING_FLOAT = 4;

    private static final String ERR_ENGINE = "ENGINE_NOT_CONFIGURED";
    private static final String ERR_EXTRACTION = "EXTRACTION_FAILED";
    private static final String ERR_MODEL_SOURCE = "MODEL_SOURCE_NOT_CONFIGURED";
    private static final String ERR_CHECKSUM = "CHECKSUM_MISMATCH";

    private static final boolean NATIVE_LIBRARY_LOADED = loadNativeLibrary();

    private final ConcurrentMap<String, Job> jobs = new ConcurrentHashMap<>();
    /** Lets the static JNI progress callback find the owning plugin/job. */
    private static final ConcurrentMap<String, TranscriptionPlugin> jobOwners = new ConcurrentHashMap<>();
    private final AtomicInteger jobSequence = new AtomicInteger();
    private final ExecutorService workers = Executors.newCachedThreadPool(runnable -> {
        Thread thread = new Thread(runnable, "transcriptor-worker");
        thread.setDaemon(true);
        return thread;
    });

    private ActivityResultLauncher<String[]> pickLauncher;
    private ActivityResultLauncher<String> saveLauncher;
    private PluginCall pendingPickCall;
    private PendingExport pendingExport;

    // ---------------------------------------------------------------------
    // Native bridge. Paths only: no audio bytes cross the Capacitor/JNI boundary.
    // See cpp/whisper_jni.cpp for the matching JNI signatures.
    // ---------------------------------------------------------------------

    static boolean loadNativeLibrary() {
        try {
            System.loadLibrary("transcriptor_whisper");
            return true;
        } catch (UnsatisfiedLinkError | SecurityException ex) {
            Log.w(TAG, "Native whisper library unavailable", ex);
            return false;
        }
    }

    private static native boolean nativeIsAvailable();

    /** Returns a JSON array of { startMs, endMs, text, confidence? } segments. */
    private static native String nativeTranscribe(String jobId, String wavPath, String modelPath,
                                                  String language, long chunkMs, int overlapMs);

    private static native void nativeCancel(String jobId);

    /** Called from native code while decoding chunks; keep in sync with whisper_jni.cpp. */
    private static void nativeOnProgress(String jobId, int chunkIndex, int chunkTotal, int percent) {
        if (jobId == null) {
            return;
        }
        TranscriptionPlugin plugin = jobOwners.get(jobId);
        if (plugin == null) {
            return;
        }
        Job job = plugin.jobs.get(jobId);
        if (job == null || job.cancelled.get() || isTerminal(job.status)) {
            return;
        }
        int bounded = Math.max(20, Math.min(85, percent));
        long etaMs = -1L;
        if (chunkTotal > 0 && job.durationMs > 0 && percent > 0) {
            etaMs = Math.round(job.durationMs * (100.0 - percent) / 100.0);
        }
        plugin.emitProgress(job, bounded, "Decoding chunk", chunkIndex, chunkTotal, etaMs);
    }

    private static boolean isEngineAvailable() {
        if (!NATIVE_LIBRARY_LOADED) {
            return false;
        }
        try {
            return nativeIsAvailable();
        } catch (Throwable ex) {
            return false;
        }
    }

    // ---------------------------------------------------------------------
    // Lifecycle
    // ---------------------------------------------------------------------

    @Override
    public void load() {
        // SAF document picker. Capacitor registers launchers with the host Activity.
        pickLauncher = getBridge().registerForActivityResult(
            new ActivityResultContracts.OpenDocument(),
            uri -> handlePickedDocument(uri)
        );
        // SAF export destination. MIME type is fixed to */* because the concrete
        // type depends on the selected export format; the suggested name carries it.
        saveLauncher = getBridge().registerForActivityResult(
            new ActivityResultContracts.CreateDocument("*/*"),
            uri -> handleSavedDocument(uri)
        );
    }

    // ---------------------------------------------------------------------
    // Contract methods
    // ---------------------------------------------------------------------

    @PluginMethod
    public void capabilities(PluginCall call) {
        JSObject audio = new JSObject()
            .put("container", "wav")
            .put("encoding", "PCM16")
            .put("sampleRateHz", 16000)
            .put("channels", 1);

        JSObject caps = new JSObject()
            .put("id", "android-capacitor")
            .put("platform", "android")
            .put("localTranscription", true)
            .put("cloudTranscription", false)
            .put("engine", "whisper.cpp (via JNI)")
            .put("engineAvailable", isEngineAvailable())
            .put("audioContract", AUDIO_CONTRACT)
            .put("audio", audio)
            .put("chunkMs", CHUNK_MS)
            .put("overlapMs", OVERLAP_MS)
            .put("pickMedia", true)
            .put("modelManagement", true)
            .put("modelDownloads", true)
            .put("saveExport", true)
            .put("getJob", true)
            .put("foregroundService", true);
        call.resolve(caps);
    }

    @PluginMethod
    public void listModels(PluginCall call) {
        File dir = modelsDir();
        JSArray models = new JSArray();
        for (ModelSpec spec : MODEL_CATALOG) {
            File binary = modelFile(spec);
            JSObject meta = readMetadata(new File(dir, spec.id + ".json"));
            boolean installed = binary.isFile() && meta != null && meta.optBoolean("installed", false);

            JSObject item = new JSObject()
                .put("id", spec.id)
                .put("name", spec.name)
                .put("description", spec.description)
                .put("sizeBytes", installed ? binary.length() : spec.sizeBytes)
                .put("installed", installed)
                .put("recommended", spec.recommended)
                .put("quantization", spec.quantization)
                .put("sha256", meta != null ? meta.optString("sha256", spec.sha256) : spec.sha256)
                .put("source", meta != null ? meta.optString("source", spec.url) : spec.url);
            if (meta != null && meta.has("installedAt")) {
                item.put("installedAt", meta.optString("installedAt", ""));
            }
            models.put(item);
        }
        // Capacitor resolves JSObject only; wrap the array. The TS wrapper unwraps it.
        call.resolve(new JSObject().put("models", models));
    }

    @PluginMethod
    public void downloadModel(PluginCall call) {
        String id = call.getString("id");
        ModelSpec spec = findSpec(id);
        if (spec == null) {
            reject(call, "INVALID_MODEL_ID", "Unknown model id: " + String.valueOf(id));
            return;
        }
        if (isModelInstalled(spec.id)) {
            File binary = modelFile(spec);
            call.resolve(new JSObject()
                .put("id", spec.id)
                .put("installed", true)
                .put("sizeBytes", binary.length()));
            return;
        }

        // The catalog is pinned to a trusted HF revision; explicit overrides are optional.
        writeMetadata(spec, false, 0L, spec.sha256, spec.url);

        String requestedUrl = call.getString("url");
        String requestedSha = call.getString("sha256");
        boolean override = !isBlank(requestedUrl) || !isBlank(requestedSha);
        String url = override ? requestedUrl : spec.url;
        String expectedSha = override ? requestedSha : spec.sha256;
        if (override && (isBlank(url) || isBlank(expectedSha))) {
            reject(call, ERR_MODEL_SOURCE,
                "Provide both an explicit HTTPS url and a pinned sha256, or neither.");
            return;
        }
        if (isBlank(url) || !url.toLowerCase(Locale.US).startsWith("https://")) {
            reject(call, ERR_MODEL_SOURCE, "Model downloads must use HTTPS from a trusted source.");
            return;
        }
        if (isBlank(expectedSha) || !expectedSha.matches("(?i)^[0-9a-f]{64}$")) {
            reject(call, "INVALID_CHECKSUM", "sha256 must be a 64-character hex digest.");
            return;
        }

        call.setKeepAlive(true);
        workers.execute(() -> downloadAndVerify(spec, url, expectedSha, call));
    }

    @PluginMethod
    public void deleteModel(PluginCall call) {
        String id = call.getString("id");
        ModelSpec spec = findSpec(id);
        if (spec == null) {
            reject(call, "INVALID_MODEL_ID", "Unknown model id: " + String.valueOf(id));
            return;
        }
        File dir = modelsDir();
        boolean deleted = false;
        File[] candidates = new File[] {
            modelFile(spec),
            new File(dir, spec.fileName + ".part"),
            new File(dir, spec.id + ".json"),
            // Legacy locations from before filenames were pinned to upstream names.
            new File(dir, spec.id + ".bin"),
            new File(dir, spec.id + ".bin.part"),
        };
        for (File file : candidates) {
            if (file.exists()) {
                deleted |= file.delete();
            }
        }
        call.resolve(new JSObject().put("id", spec.id).put("deleted", deleted));
    }

    @PluginMethod
    public void pickMedia(PluginCall call) {
        if (pickLauncher == null) {
            call.unavailable("SAF picker is not initialized yet.");
            return;
        }
        if (pendingPickCall != null) {
            reject(call, "PICK_IN_PROGRESS", "Another media picker is already open.");
            return;
        }
        pendingPickCall = call;
        call.setKeepAlive(true);
        // SAF: never assume File.path for the returned Uri; copy bytes instead.
        pickLauncher.launch(new String[] { "audio/*", "video/*", "*/*" });
    }

    @PluginMethod
    public void startJob(PluginCall call) {
        String mediaPath = call.getString("mediaPath");
        String mediaName = call.getString("mediaName");
        String modelId = call.getString("modelId");
        String language = call.getString("language", "auto");
        JSArray requestedFormats = call.getArray("outputFormats");

        if (isBlank(mediaPath) || isBlank(mediaName) || isBlank(modelId)) {
            reject(call, "INVALID_REQUEST", "mediaPath, mediaName and modelId are required.");
            return;
        }
        File media = new File(mediaPath);
        if (!media.isFile()) {
            reject(call, "MEDIA_NOT_FOUND", "Selected media file is no longer available.");
            return;
        }
        if (findSpec(modelId) == null) {
            reject(call, "INVALID_MODEL_ID", "Unknown model id: " + modelId);
            return;
        }
        List<String> formats = new ArrayList<>();
        if (requestedFormats != null) {
            try {
                for (Object value : requestedFormats.toList()) {
                    if (value instanceof String) {
                        formats.add((String) value);
                    }
                }
            } catch (JSONException ex) {
                reject(call, "INVALID_REQUEST", "outputFormats must be an array of strings.");
                return;
            }
        }

        Job job = new Job(media, mediaName, modelId, language, formats);
        jobs.put(job.id, job);
        jobOwners.put(job.id, this);
        call.resolve(new JSObject().put("jobId", job.id));

        emitStatus(job, "queued", "Queued");
        startForegroundService(job.id);
        workers.execute(() -> runJob(job));
    }

    @PluginMethod
    public void cancelJob(PluginCall call) {
        String jobId = call.getString("jobId");
        Job job = jobId == null ? null : jobs.get(jobId);
        if (job == null) {
            reject(call, "JOB_NOT_FOUND", "No job with id " + String.valueOf(jobId));
            return;
        }
        job.cancelled.set(true);
        if (NATIVE_LIBRARY_LOADED) {
            try {
                nativeCancel(job.id);
            } catch (Throwable ex) {
                Log.w(TAG, "Unable to signal native cancellation", ex);
            }
        }
        if (!isTerminal(job.status)) {
            finishCancelled(job);
        }
        cleanupTempFiles(job);
        stopForegroundService(job.id);
        call.resolve(new JSObject().put("jobId", job.id).put("cancelled", true));
    }

    @PluginMethod
    public void exportTranscript(PluginCall call) {
        String jobId = call.getString("jobId");
        String format = call.getString("format", "txt");
        Job job = jobId == null ? null : jobs.get(jobId);
        if (job == null) {
            reject(call, "JOB_NOT_FOUND", "No job with id " + String.valueOf(jobId));
            return;
        }
        if (!isKnownFormat(format)) {
            reject(call, "INVALID_FORMAT", "Unsupported export format: " + format);
            return;
        }
        if (job.transcript == null) {
            reject(call, "NO_TRANSCRIPT", "Job has no completed transcript to export.");
            return;
        }
        try {
            emitExporting(job, format, 0, "Formatting transcript");
            JSObject result = new JSObject()
                .put("jobId", job.id)
                .put("format", format)
                .put("content", formatTranscript(job.transcript, format))
                .put("suggestedName", suggestedName(job.mediaName, format));
            emitExporting(job, format, 100, "Export ready");
            call.resolve(result);
        } catch (JSONException ex) {
            reject(call, "INTERNAL_ERROR", "Unable to format transcript: " + ex.getClass().getSimpleName());
        }
    }

    @PluginMethod
    public void saveExport(PluginCall call) {
        String jobId = call.getString("jobId");
        String format = call.getString("format", "txt");
        String suggestedName = call.getString("suggestedName");
        Job job = jobId == null ? null : jobs.get(jobId);
        if (job == null) {
            reject(call, "JOB_NOT_FOUND", "No job with id " + String.valueOf(jobId));
            return;
        }
        if (saveLauncher == null) {
            call.unavailable("SAF save launcher is not initialized yet.");
            return;
        }
        if (pendingExport != null) {
            reject(call, "SAVE_IN_PROGRESS", "Another export save is already open.");
            return;
        }
        if (!isKnownFormat(format)) {
            reject(call, "INVALID_FORMAT", "Unsupported export format: " + format);
            return;
        }
        if (job.transcript == null) {
            reject(call, "NO_TRANSCRIPT", "Job has no completed transcript to export.");
            return;
        }
        String content;
        try {
            content = formatTranscript(job.transcript, format);
        } catch (JSONException ex) {
            reject(call, "INTERNAL_ERROR", "Unable to format transcript: " + ex.getClass().getSimpleName());
            return;
        }
        String name = isBlank(suggestedName) ? suggestedName(job.mediaName, format) : sanitizeFileName(suggestedName);
        emitExporting(job, format, 50, "Waiting for save destination");
        pendingExport = new PendingExport(job.id, format, name, content, call);
        call.setKeepAlive(true);
        saveLauncher.launch(name);
    }

    @PluginMethod
    public void getJob(PluginCall call) {
        String jobId = call.getString("jobId");
        Job job = jobId == null ? null : jobs.get(jobId);
        if (job == null) {
            // Capacitor cannot resolve null; the TS wrapper maps found:false to null.
            call.resolve(new JSObject().put("found", false));
            return;
        }
        JSObject snapshot = new JSObject()
            .put("found", true)
            .put("jobId", job.id)
            .put("status", job.status)
            .put("phase", job.phase == null ? "" : job.phase)
            .put("percent", job.percent)
            .put("detail", job.detail == null ? "" : job.detail)
            .put("chunkIndex", job.chunkIndex)
            .put("chunkTotal", job.chunkTotal)
            .put("etaMs", job.etaMs)
            .put("hasTranscript", job.transcript != null);
        if (job.errorCode != null) {
            snapshot.put("code", job.errorCode);
        }
        if (job.errorMessage != null) {
            snapshot.put("message", job.errorMessage);
        }
        call.resolve(snapshot);
    }

    // ---------------------------------------------------------------------
    // SAF result handlers
    // ---------------------------------------------------------------------

    private void handlePickedDocument(Uri uri) {
        PluginCall call = pendingPickCall;
        pendingPickCall = null;
        if (call == null) {
            return;
        }
        if (uri == null) {
            reject(call, "PICK_CANCELLED", "Media selection was cancelled.");
            return;
        }
        try {
            ContentResolverHolder holder = new ContentResolverHolder(getContext(), uri);
            String displayName = holder.displayName();
            File copied = holder.copyIntoCache();
            JSObject result = new JSObject()
                .put("path", copied.getAbsolutePath())
                .put("name", displayName);
            settle(call, result);
        } catch (Exception ex) {
            Log.e(TAG, "Media import failed", ex);
            reject(call, "MEDIA_IMPORT_FAILED", "Unable to import the selected document.");
        }
    }

    private void handleSavedDocument(Uri uri) {
        PendingExport export = pendingExport;
        pendingExport = null;
        if (export == null) {
            return;
        }
        if (uri == null) {
            reject(export.call, "SAVE_CANCELLED", "Export destination was not selected.");
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
            if (out == null) {
                throw new IOException("Unable to open export destination");
            }
            out.write(export.content.getBytes(StandardCharsets.UTF_8));
            out.flush();
            JSObject result = new JSObject()
                .put("path", uri.toString())
                .put("name", export.suggestedName);
            Job job = jobs.get(export.jobId);
            if (job != null) {
                emitExporting(job, export.format, 100, "Export saved");
            }
            settle(export.call, result);
        } catch (Exception ex) {
            Log.e(TAG, "Export save failed", ex);
            reject(export.call, "SAVE_FAILED", "Unable to save the export file.");
        }
    }

    /** Small helper that keeps SAF name lookup and copying in one place. */
    private final class ContentResolverHolder {
        private final Context context;
        private final Uri uri;

        ContentResolverHolder(Context context, Uri uri) {
            this.context = context;
            this.uri = uri;
        }

        String displayName() {
            String name = null;
            Cursor cursor = context.getContentResolver().query(
                uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (cursor != null) {
                try {
                    if (cursor.moveToFirst()) {
                        int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        if (index >= 0) {
                            name = cursor.getString(index);
                        }
                    }
                } finally {
                    cursor.close();
                }
            }
            if (isBlank(name)) {
                name = "media-" + System.currentTimeMillis();
            }
            return sanitizeFileName(name);
        }

        File copyIntoCache() throws IOException {
            File dir = new File(context.getCacheDir(), MEDIA_CACHE_DIR);
            if (!dir.isDirectory() && !dir.mkdirs()) {
                throw new IOException("Unable to create media cache directory");
            }
            File destination = uniqueFile(dir, displayName());
            try (InputStream in = context.getContentResolver().openInputStream(uri);
                 OutputStream out = new FileOutputStream(destination)) {
                if (in == null) {
                    throw new IOException("Selected document cannot be opened");
                }
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                }
                out.flush();
            }
            return destination;
        }
    }

    // ---------------------------------------------------------------------
    // Job pipeline
    // ---------------------------------------------------------------------

    private void runJob(Job job) {
        MediaProbe probe = null;
        try {
            emitStatus(job, "probing", "Probing media");
            emitProgress(job, 2, "Reading media container", -1, -1, -1);
            // Container probe also sets up the audio track before any inference work.
            probe = probeMedia(job);
            checkCancelled(job);

            // Fail clearly instead of fabricating transcripts.
            if (!isEngineAvailable()) {
                throw new JobFailure(ERR_ENGINE,
                    "Local whisper.cpp engine is not available. Check the bundled native library.");
            }

            emitStatus(job, "extracting", "Normalizing audio");
            File wav = extractWav(job, probe);
            probe.release();
            probe = null;
            checkCancelled(job);
            emitProgress(job, 18, "Audio normalized to " + AUDIO_CONTRACT, -1, -1, -1);

            emitStatus(job, "transcribing", "Running local Whisper model");
            emitProgress(job, 20, "Starting local inference", -1, -1, -1);
            List<SegmentData> segments = transcribe(job, wav);
            job.segments.addAll(segments);
            emitPartial(job);
            checkCancelled(job);

            emitStatus(job, "merging", "Merging chunk segments");
            emitProgress(job, 92, "Merging", -1, -1, -1);
            List<SegmentData> merged = mergeSegments(job.segments);
            job.segments.clear();
            job.segments.addAll(merged);
            job.transcript = buildTranscript(job);
            emitPartial(job);
            emitResult(job);
            emitProgress(job, 100, "Done", -1, -1, 0L);
            emitStatus(job, "done", "Transcription complete");
        } catch (JobFailure failure) {
            finishWithError(job, failure.code, failure.getMessage());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            finishCancelled(job);
        } catch (Exception ex) {
            Log.e(TAG, "Job " + job.id + " failed", ex);
            finishWithError(job, "INTERNAL_ERROR", "Transcription failed: " + ex.getClass().getSimpleName());
        } finally {
            if (probe != null) {
                probe.release();
            }
            jobOwners.remove(job.id);
            cleanupTempFiles(job);
            stopForegroundService(job.id);
        }
    }

    /** Probe reads the container duration (when present) and selects an audio track. */
    private MediaProbe probeMedia(Job job) throws JobFailure {
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(job.mediaFile.getAbsolutePath());
            int track = findAudioTrack(extractor);
            if (track < 0) {
                throw new JobFailure(ERR_EXTRACTION, "No audio track found in the selected media.");
            }
            extractor.selectTrack(track);
            MediaFormat format = extractor.getTrackFormat(track);
            long durationUs = format.containsKey(MediaFormat.KEY_DURATION)
                ? format.getLong(MediaFormat.KEY_DURATION) : -1L;
            if (durationUs > 0) {
                job.durationMs = durationUs / 1000L;
            }
            String detail = durationUs > 0
                ? "Audio track found; duration " + Math.round(durationUs / 1000.0) + " ms"
                : "Audio track found; duration unavailable";
            emitProgress(job, 6, detail, -1, -1, -1);
            return new MediaProbe(extractor, format);
        } catch (JobFailure failure) {
            extractor.release();
            throw failure;
        } catch (Exception ex) {
            extractor.release();
            throw new JobFailure(ERR_EXTRACTION,
                "Unable to probe media: " + ex.getClass().getSimpleName());
        }
    }

    private static int findAudioTrack(MediaExtractor extractor) {
        for (int i = 0; i < extractor.getTrackCount(); i++) {
            MediaFormat format = extractor.getTrackFormat(i);
            String mime = format.getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) {
                return i;
            }
        }
        return -1;
    }

    /**
     * Streams decoded audio into a 16 kHz mono PCM16 WAV in the job temp dir.
     * PCM is written incrementally; the whole file is never held in memory.
     */
    private File extractWav(Job job, MediaProbe probe) throws JobFailure, InterruptedException {
        File dir = new File(getContext().getCacheDir(), JOB_CACHE_DIR + "/" + job.id);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new JobFailure(ERR_EXTRACTION, "Unable to create the job temp directory.");
        }
        File wav = new File(dir, "audio.wav");
        job.addTempFile(wav);
        job.addTempFile(dir);

        MediaCodec codec = null;
        WavWriter writer = null;
        try {
            String mime = probe.format.getString(MediaFormat.KEY_MIME);
            if (isBlank(mime)) {
                throw new JobFailure(ERR_EXTRACTION, "Audio track has no MIME type.");
            }
            MediaFormat decodeFormat = probe.format;
            // Some decoders ignore this; the actual output format is checked below.
            decodeFormat.setInteger(KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT);
            codec = MediaCodec.createDecoderByType(mime);
            codec.configure(decodeFormat, null, null, 0);
            codec.start();

            writer = new WavWriter(wav);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            PcmResampler resampler = null;
            boolean inputDone = false;
            boolean outputDone = false;
            int lastPercent = -1;
            long lastEmitMs = 0L;

            while (!outputDone) {
                checkCancelled(job);

                if (!inputDone) {
                    int inputIndex = codec.dequeueInputBuffer(TIMEOUT_US);
                    if (inputIndex >= 0) {
                        ByteBuffer input = codec.getInputBuffer(inputIndex);
                        if (input == null) {
                            throw new JobFailure(ERR_EXTRACTION, "Decoder input buffer unavailable.");
                        }
                        input.clear();
                        int size = probe.extractor.readSampleData(input, 0);
                        if (size < 0) {
                            codec.queueInputBuffer(inputIndex, 0, 0, 0L,
                                MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(inputIndex, 0, size,
                                probe.extractor.getSampleTime(), 0);
                            probe.extractor.advance();
                        }
                    } else if (inputIndex < 0 && inputIndex != MediaCodec.INFO_TRY_AGAIN_LATER) {
                        throw new JobFailure(ERR_EXTRACTION,
                            "Decoder input failed with status " + inputIndex + ".");
                    }
                }

                int outputIndex = codec.dequeueOutputBuffer(info, TIMEOUT_US);
                if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    resampler = createResampler(codec.getOutputFormat(), probe.format, writer);
                } else if (outputIndex == MediaCodec.INFO_TRY_AGAIN_LATER ||
                           outputIndex == MediaCodec.INFO_OUTPUT_BUFFERS_CHANGED) {
                    continue;
                } else if (outputIndex < 0) {
                    throw new JobFailure(ERR_EXTRACTION,
                        "Decoder output failed with status " + outputIndex + ".");
                } else if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                    codec.releaseOutputBuffer(outputIndex, false);
                    outputDone = true;
                } else if (info.size > 0) {
                    if (resampler == null) {
                        resampler = createResampler(codec.getOutputFormat(), probe.format, writer);
                    }
                    ByteBuffer output = codec.getOutputBuffer(outputIndex);
                    if (output == null) {
                        throw new JobFailure(ERR_EXTRACTION, "Decoder output buffer unavailable.");
                    }
                    output.order(ByteOrder.LITTLE_ENDIAN);
                    output.position(info.offset);
                    output.limit(info.offset + info.size);
                    int channels = resampler.channels;
                    int frames = info.size / (channels * (resampler.floatSamples ? 4 : 2));
                    resampler.write(output, frames);
                    codec.releaseOutputBuffer(outputIndex, false);

                    long positionUs = info.presentationTimeUs >= 0
                        ? info.presentationTimeUs : probe.extractor.getSampleTime();
                    int percent = -1;
                    long etaMs = -1L;
                    if (positionUs >= 0 && job.durationMs > 0) {
                        long positionMs = positionUs / 1000L;
                        percent = 15 + (int) Math.round(
                            (10.0 * Math.min(positionMs, job.durationMs)) / job.durationMs);
                        etaMs = Math.max(0L, job.durationMs - positionMs);
                    }
                    long now = System.currentTimeMillis();
                    if ((percent >= 0 && percent != lastPercent) || now - lastEmitMs > 1000L) {
                        emitProgress(job, percent >= 0 ? percent : 15,
                            "Decoding audio to " + AUDIO_CONTRACT, -1, -1,
                            etaMs >= 0 ? etaMs : -1L);
                        lastPercent = percent;
                        lastEmitMs = now;
                    }
                } else {
                    codec.releaseOutputBuffer(outputIndex, false);
                }
            }

            if (writer.dataBytes() == 0L) {
                throw new JobFailure(ERR_EXTRACTION, "Audio decoder produced no PCM samples.");
            }
            writer.finish();
            return wav;
        } catch (JobFailure failure) {
            throw failure;
        } catch (InterruptedException interrupted) {
            throw interrupted;
        } catch (Exception ex) {
            Log.e(TAG, "Audio extraction failed", ex);
            throw new JobFailure(ERR_EXTRACTION,
                "Audio decode failed: " + ex.getClass().getSimpleName());
        } finally {
            if (codec != null) {
                try {
                    codec.stop();
                } catch (IllegalStateException ignored) {
                    // Codec may already be stopped after an error.
                }
                codec.release();
            }
            if (writer != null) {
                writer.closeQuietly();
            }
            probe.release();
        }
    }

    private static PcmResampler createResampler(MediaFormat outputFormat, MediaFormat trackFormat,
                                                WavWriter writer) throws JobFailure {
        int sampleRate = outputFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)
            ? outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            : trackFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE);
        int channels = outputFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)
            ? outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            : trackFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
        int encoding = outputFormat.containsKey(KEY_PCM_ENCODING)
            ? outputFormat.getInteger(KEY_PCM_ENCODING)
            : AudioFormat.ENCODING_PCM_16BIT;
        boolean floatSamples = encoding == PCM_ENCODING_FLOAT;
        if (sampleRate <= 0 || channels <= 0 ||
            (encoding != AudioFormat.ENCODING_PCM_16BIT && !floatSamples)) {
            throw new JobFailure(ERR_EXTRACTION,
                "Unsupported decoder audio format: " + sampleRate + " Hz, " + channels +
                " channels, encoding " + encoding + ".");
        }
        return new PcmResampler(sampleRate, channels, floatSamples, writer);
    }

    private List<SegmentData> transcribe(Job job, File wav) throws JobFailure, JSONException, InterruptedException {
        ModelSpec spec = findSpec(job.modelId);
        File model = spec == null ? null : modelFile(spec);
        if (model == null || !model.isFile()) {
            throw new JobFailure("MODEL_NOT_INSTALLED", "Model '" + job.modelId + "' is not installed.");
        }

        String raw;
        try {
            raw = nativeTranscribe(
                job.id,
                wav.getAbsolutePath(),
                model.getAbsolutePath(),
                isBlank(job.language) ? "auto" : job.language,
                CHUNK_MS,
                OVERLAP_MS
            );
        } catch (Throwable ex) {
            if (job.cancelled.get()) {
                throw new InterruptedException("cancelled");
            }
            String message = String.valueOf(ex.getMessage());
            if (message.contains("CANCELLED")) {
                throw new InterruptedException("cancelled");
            }
            if (message.contains(ERR_ENGINE)) {
                throw new JobFailure(ERR_ENGINE, message);
            }
            if (message.contains("INVALID_WAV") || message.contains("AUDIO_READ_FAILED")) {
                throw new JobFailure(ERR_EXTRACTION, message);
            }
            throw new JobFailure("INFERENCE_FAILED",
                "Native inference failed: " + (message.isEmpty()
                    ? ex.getClass().getSimpleName() : message));
        }
        checkCancelled(job);
        if (raw == null) {
            throw new JobFailure("INFERENCE_FAILED", "Native engine returned no segments.");
        }

        JSONArray array = new JSONArray(raw);
        List<SegmentData> segments = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            checkCancelled(job);
            JSONObject item = array.getJSONObject(i);
            SegmentData segment = new SegmentData();
            segment.startMs = item.optLong("startMs", 0L);
            segment.endMs = item.optLong("endMs", segment.startMs);
            segment.text = item.optString("text", "");
            if (item.has("confidence") && !item.isNull("confidence")) {
                segment.confidence = item.optDouble("confidence");
            }
            segments.add(segment);
        }
        emitProgress(job, 86, "Decoded " + segments.size() + " segments", -1, -1, -1L);
        return segments;
    }

    /** Conservative overlap dedupe, mirroring packages/core/src/chunk-merge.ts. */
    private List<SegmentData> mergeSegments(List<SegmentData> input) {
        List<SegmentData> sorted = new ArrayList<>(input);
        Collections.sort(sorted, Comparator.comparingLong(s -> s.startMs));
        List<SegmentData> merged = new ArrayList<>();
        for (SegmentData candidate : sorted) {
            candidate.text = normalizeText(candidate.text);
            String key = normalizeKey(candidate.text);
            if (key.isEmpty()) {
                continue;
            }
            if (!merged.isEmpty()) {
                SegmentData previous = merged.get(merged.size() - 1);
                if (candidate.startMs < previous.endMs) {
                    SegmentData duplicate = null;
                    int from = Math.max(0, merged.size() - 8);
                    for (int i = from; i < merged.size(); i++) {
                        SegmentData recent = merged.get(i);
                        boolean sameText = normalizeKey(recent.text).equals(key);
                        boolean closeTime = Math.abs(recent.startMs - candidate.startMs)
                            <= OVERLAP_MS + 1500L;
                        boolean covered = candidate.startMs >= recent.startMs - 250L
                            && candidate.endMs <= recent.endMs + 250L;
                        if (sameText && (closeTime || covered)) {
                            duplicate = recent;
                            break;
                        }
                    }
                    if (duplicate != null) {
                        duplicate.endMs = Math.max(duplicate.endMs, candidate.endMs);
                        continue;
                    }
                    candidate.startMs = Math.max(candidate.startMs, previous.endMs);
                }
            }
            merged.add(candidate);
        }
        return merged;
    }

    private static String normalizeKey(String text) {
        String normalized = normalizeText(text).toLowerCase(Locale.ROOT);
        StringBuilder out = new StringBuilder();
        boolean pendingSpace = false;
        for (int i = 0; i < normalized.length(); i++) {
            char c = normalized.charAt(i);
            if (Character.isWhitespace(c)) {
                if (out.length() > 0) {
                    pendingSpace = true;
                }
            } else if (Character.isLetterOrDigit(c) || c >= 0x80) {
                if (pendingSpace) {
                    out.append(' ');
                    pendingSpace = false;
                }
                out.append(c);
            }
        }
        return out.toString().trim();
    }

    private JSObject buildTranscript(Job job) {
        JSArray segments = new JSArray();
        for (SegmentData segment : job.segments) {
            JSObject item = new JSObject()
                .put("id", "seg-" + (segments.length() + 1))
                .put("startMs", segment.startMs)
                .put("endMs", Math.max(segment.endMs, segment.startMs + 1))
                .put("text", normalizeText(segment.text));
            if (segment.confidence != null) {
                item.put("confidence", segment.confidence.doubleValue());
            }
            segments.put(item);
        }
        JSObject transcript = new JSObject()
            .put("jobId", job.id)
            .put("mediaName", job.mediaName)
            .put("modelId", job.modelId)
            .put("createdAt", utcNow())
            // mediaPath is intentionally omitted from exports for privacy.
            .put("segments", segments);
        if (!isBlank(job.language) && !"auto".equalsIgnoreCase(job.language)) {
            transcript.put("language", job.language);
        }
        if (job.durationMs > 0) {
            transcript.put("durationMs", job.durationMs);
        }
        return transcript;
    }

    private void checkCancelled(Job job) throws InterruptedException {
        if (job.cancelled.get()) {
            throw new InterruptedException("cancelled");
        }
    }

    private void finishWithError(Job job, String code, String message) {
        job.errorCode = code;
        job.errorMessage = message;
        if (isTerminal(job.status)) {
            return;
        }
        job.status = "error";
        job.phase = "error";
        JSObject payload = errorEvent(job, code, message);
        emitEvent(payload);
        emitEvent(new JSObject()
            .put("type", "status")
            .put("jobId", job.id)
            .put("status", "error")
            .put("detail", message));
    }

    private void finishCancelled(Job job) {
        if (isTerminal(job.status)) {
            return;
        }
        job.status = "cancelled";
        job.phase = "cancelled";
        emitStatus(job, "cancelled", "Cancelled; temporary files removed");
    }

    private static boolean isTerminal(String status) {
        return "done".equals(status) || "error".equals(status) || "cancelled".equals(status);
    }

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    private void emitStatus(Job job, String status, String detail) {
        job.status = status;
        job.phase = status;
        job.detail = detail;
        emitEvent(new JSObject()
            .put("type", "status")
            .put("jobId", job.id)
            .put("status", status)
            .put("detail", detail == null ? "" : detail));
        updateForegroundService(job.id, status, job.percent);
    }

    private void emitProgress(Job job, int percent, String detail, int chunkIndex, int chunkTotal, long etaMs) {
        job.percent = percent;
        job.detail = detail;
        job.chunkIndex = chunkIndex;
        job.chunkTotal = chunkTotal;
        job.etaMs = etaMs;
        emitEvent(new JSObject()
            .put("type", "progress")
            .put("jobId", job.id)
            .put("phase", job.phase == null ? job.status : job.phase)
            .put("percent", percent)
            .put("detail", detail == null ? "" : detail)
            .put("chunkIndex", chunkIndex)
            .put("chunkTotal", chunkTotal)
            .put("etaMs", etaMs));
        updateForegroundService(job.id, job.phase, percent);
    }

    private void emitExporting(Job job, String format, int percent, String detail) {
        // 'exporting' is a progress phase, not a JobStatus in the shared contract.
        emitEvent(new JSObject()
            .put("type", "progress")
            .put("jobId", job.id)
            .put("phase", "exporting")
            .put("percent", percent)
            .put("detail", detail + " (" + format + ")")
            .put("chunkIndex", -1)
            .put("chunkTotal", -1)
            .put("etaMs", -1L));
    }

    private void emitPartial(Job job) {
        JSArray segments = new JSArray();
        for (SegmentData segment : job.segments) {
            segments.put(new JSObject()
                .put("id", "seg-" + (segments.length() + 1))
                .put("startMs", segment.startMs)
                .put("endMs", segment.endMs)
                .put("text", normalizeText(segment.text)));
        }
        emitEvent(new JSObject()
            .put("type", "partial")
            .put("jobId", job.id)
            .put("segments", segments));
    }

    private void emitResult(Job job) {
        emitEvent(new JSObject()
            .put("type", "result")
            .put("jobId", job.id)
            .put("transcript", job.transcript));
    }

    private static JSObject errorEvent(Job job, String code, String message) {
        return new JSObject()
            .put("type", "error")
            .put("jobId", job.id)
            .put("code", code == null ? "" : code)
            .put("message", message == null ? "" : message);
    }

    private void emitEvent(JSObject payload) {
        // Legacy DOM event path (explicitly required by the adapter contract).
        getBridge().triggerJSEvent(EVENT_NAME, EVENT_TARGET, payload.toString());
        // Capacitor 7 registerPlugin().addListener() resolves through the native
        // listener registry, so notify here as well to guarantee delivery.
        notifyListeners(EVENT_NAME, payload);
    }

    // ---------------------------------------------------------------------
    // Foreground service helpers
    // ---------------------------------------------------------------------

    private void startForegroundService(String jobId) {
        Intent intent = new Intent(getContext(), TranscriptionForegroundService.class);
        intent.setAction(TranscriptionForegroundService.ACTION_START);
        intent.putExtra(TranscriptionForegroundService.EXTRA_JOB_ID, jobId);
        try {
            ContextCompat.startForegroundService(getContext(), intent);
        } catch (Exception ex) {
            Log.w(TAG, "Unable to start foreground service", ex);
        }
    }

    private void updateForegroundService(String jobId, String phase, int percent) {
        Intent intent = new Intent(getContext(), TranscriptionForegroundService.class);
        intent.setAction(TranscriptionForegroundService.ACTION_UPDATE);
        intent.putExtra(TranscriptionForegroundService.EXTRA_JOB_ID, jobId);
        intent.putExtra(TranscriptionForegroundService.EXTRA_PHASE, phase);
        intent.putExtra(TranscriptionForegroundService.EXTRA_PERCENT, percent);
        try {
            getContext().startService(intent);
        } catch (Exception ex) {
            Log.w(TAG, "Unable to update foreground service", ex);
        }
    }

    private void stopForegroundService(String jobId) {
        Intent intent = new Intent(getContext(), TranscriptionForegroundService.class);
        intent.setAction(TranscriptionForegroundService.ACTION_STOP);
        intent.putExtra(TranscriptionForegroundService.EXTRA_JOB_ID, jobId);
        try {
            getContext().stopService(intent);
        } catch (Exception ex) {
            Log.w(TAG, "Unable to stop foreground service", ex);
        }
    }

    // ---------------------------------------------------------------------
    // Model metadata
    // ---------------------------------------------------------------------

    /** Pinned HF revision shared with the desktop adapter. */
    private static final String MODEL_BASE_URL =
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/" + MODEL_REVISION + "/";

    private static final ModelSpec[] MODEL_CATALOG = new ModelSpec[] {
        new ModelSpec("tiny.en-q5_1", "ggml-tiny.en-q5_1.bin", "Whisper Tiny (EN)", 32166155L,
            "mobile", "q5_1", "Fastest local model; English only.",
            MODEL_BASE_URL + "ggml-tiny.en-q5_1.bin?download=true",
            "c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b"),
        new ModelSpec("base-q5_1", "ggml-base-q5_1.bin", "Whisper Base", 59707625L,
            "both", "q5_1", "Balanced accuracy and speed on phones.",
            MODEL_BASE_URL + "ggml-base-q5_1.bin?download=true",
            "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898"),
        new ModelSpec("small-q5_1", "ggml-small-q5_1.bin", "Whisper Small", 190085487L,
            "desktop", "q5_1", "Higher accuracy; may be slow on mobile.",
            MODEL_BASE_URL + "ggml-small-q5_1.bin?download=true",
            "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb"),
    };

    private static final class ModelSpec {
        final String id;
        final String fileName;
        final String name;
        final long sizeBytes;
        final String recommended;
        final String quantization;
        final String description;
        final String url;
        final String sha256;

        ModelSpec(String id, String fileName, String name, long sizeBytes, String recommended,
                  String quantization, String description, String url, String sha256) {
            this.id = id;
            this.fileName = fileName;
            this.name = name;
            this.sizeBytes = sizeBytes;
            this.recommended = recommended;
            this.quantization = quantization;
            this.description = description;
            this.url = url;
            this.sha256 = sha256;
        }
    }

    private static ModelSpec findSpec(String id) {
        if (isBlank(id)) {
            return null;
        }
        for (ModelSpec spec : MODEL_CATALOG) {
            if (spec.id.equals(id)) {
                return spec;
            }
        }
        return null;
    }

    private File modelsDir() {
        File dir = new File(getContext().getFilesDir(), MODELS_DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            Log.w(TAG, "Unable to create models directory");
        }
        return dir;
    }

    private boolean isModelInstalled(String id) {
        ModelSpec spec = findSpec(id);
        if (spec == null) {
            return false;
        }
        JSObject meta = readMetadata(new File(modelsDir(), id + ".json"));
        return modelFile(spec).isFile() && meta != null && meta.optBoolean("installed", false);
    }

    private File modelFile(ModelSpec spec) {
        return new File(modelsDir(), spec.fileName);
    }

    private void downloadAndVerify(ModelSpec spec, String url, String expectedSha, PluginCall call) {
        File dir = modelsDir();
        File part = new File(dir, spec.fileName + ".part");
        File target = modelFile(spec);
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(15_000);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestMethod("GET");
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new IOException("HTTP " + status);
            }
            // getContentLengthLong() is API 24+; use the widely supported int form.
            int total = connection.getContentLength();
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long received = 0L;
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    digest.update(buffer, 0, read);
                    received += read;
                    int percent = total > 0 ? (int) ((received * 100L) / total) : -1;
                    emitModelProgress(spec.id, percent, "Downloading model");
                }
                out.flush();
            }
            if (received != spec.sizeBytes) {
                if (part.exists() && !part.delete()) {
                    Log.w(TAG, "Unable to remove incomplete model file");
                }
                reject(call, "DOWNLOAD_FAILED", "Model size mismatch; file discarded.");
                return;
            }
            String actualSha = hex(digest.digest());
            if (!actualSha.equalsIgnoreCase(expectedSha)) {
                if (part.exists() && !part.delete()) {
                    Log.w(TAG, "Unable to remove unverified model file");
                }
                reject(call, ERR_CHECKSUM, "Model checksum mismatch; file discarded.");
                return;
            }
            if (target.exists() && !target.delete()) {
                throw new IOException("Unable to replace existing model file");
            }
            if (!part.renameTo(target)) {
                throw new IOException("Unable to install downloaded model");
            }
            writeMetadata(spec, true, target.length(), actualSha, url);
            emitModelProgress(spec.id, 100, "Installed");
            settle(call, new JSObject()
                .put("id", spec.id)
                .put("installed", true)
                .put("sizeBytes", target.length())
                .put("sha256", actualSha));
        } catch (Exception ex) {
            if (part.exists() && !part.delete()) {
                Log.w(TAG, "Unable to remove partial model file");
            }
            Log.e(TAG, "Model download failed for " + spec.id, ex);
            reject(call, "DOWNLOAD_FAILED", "Unable to download model: " + ex.getClass().getSimpleName());
        }
    }

    private void emitModelProgress(String id, int percent, String detail) {
        emitEvent(new JSObject()
            .put("type", "model-progress")
            .put("id", id)
            .put("percent", percent)
            .put("detail", detail));
    }

    private void writeMetadata(ModelSpec spec, boolean installed, long sizeBytes, String sha256, String source) {
        JSObject meta = new JSObject()
            .put("id", spec.id)
            .put("name", spec.name)
            .put("description", spec.description)
            .put("recommended", spec.recommended)
            .put("quantization", spec.quantization)
            .put("sizeBytes", sizeBytes)
            .put("installed", installed)
            .put("sha256", sha256)
            .put("source", source);
        if (installed) {
            meta.put("installedAt", utcNow());
        }
        try (OutputStream out = new FileOutputStream(new File(modelsDir(), spec.id + ".json"))) {
            out.write(meta.toString().getBytes(StandardCharsets.UTF_8));
            out.flush();
        } catch (IOException ex) {
            Log.w(TAG, "Unable to write model metadata", ex);
        }
    }

    private static JSObject readMetadata(File file) {
        if (!file.isFile()) {
            return null;
        }
        StringBuilder content = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                content.append(line);
            }
            return new JSObject(content.toString());
        } catch (Exception ex) {
            Log.w(TAG, "Unable to read model metadata", ex);
            return null;
        }
    }

    // ---------------------------------------------------------------------
    // Export formatting (mirrors packages/core formatters)
    // ---------------------------------------------------------------------

    private static String formatTranscript(JSObject transcript, String format) throws JSONException {
        JSONArray segments = transcript.optJSONArray("segments");
        if (segments == null) {
            segments = new JSONArray();
        }
        switch (format) {
            case "txt": {
                StringBuilder out = new StringBuilder();
                for (int i = 0; i < segments.length(); i++) {
                    String text = normalizeText(segments.getJSONObject(i).optString("text", ""));
                    if (!text.isEmpty()) {
                        if (out.length() > 0) {
                            out.append('\n');
                        }
                        out.append(text);
                    }
                }
                return out.toString();
            }
            case "srt": {
                StringBuilder out = new StringBuilder();
                int index = 1;
                for (int i = 0; i < segments.length(); i++) {
                    JSONObject segment = segments.getJSONObject(i);
                    String text = normalizeText(segment.optString("text", ""));
                    if (text.isEmpty()) {
                        continue;
                    }
                    long start = segment.optLong("startMs", 0L);
                    long end = Math.max(segment.optLong("endMs", start), start + 1);
                    if (out.length() > 0) {
                        out.append('\n');
                    }
                    out.append(index++).append('\n')
                        .append(srtTimestamp(start)).append(" --> ").append(srtTimestamp(end)).append('\n')
                        .append(text).append('\n');
                }
                return out.toString();
            }
            case "vtt": {
                StringBuilder out = new StringBuilder("WEBVTT\n\n");
                for (int i = 0; i < segments.length(); i++) {
                    JSONObject segment = segments.getJSONObject(i);
                    String text = normalizeText(segment.optString("text", ""));
                    if (text.isEmpty()) {
                        continue;
                    }
                    long start = segment.optLong("startMs", 0L);
                    long end = Math.max(segment.optLong("endMs", start), start + 1);
                    out.append(srtTimestamp(start).replace(',', '.'))
                        .append(" --> ")
                        .append(srtTimestamp(end).replace(',', '.'))
                        .append('\n')
                        .append(text)
                        .append("\n\n");
                }
                return out.toString();
            }
            case "json":
                return transcript.toString(2) + "\n";
            default:
                throw new JSONException("Unsupported format: " + format);
        }
    }

    private static String srtTimestamp(long ms) {
        long safe = Math.max(0L, ms);
        long hours = safe / 3_600_000L;
        long minutes = (safe % 3_600_000L) / 60_000L;
        long seconds = (safe % 60_000L) / 1_000L;
        long millis = safe % 1_000L;
        return pad(hours, 2) + ":" + pad(minutes, 2) + ":" + pad(seconds, 2) + "," + pad(millis, 3);
    }

    private static String pad(long value, int width) {
        String text = Long.toString(value);
        StringBuilder out = new StringBuilder();
        for (int i = text.length(); i < width; i++) {
            out.append('0');
        }
        return out.append(text).toString();
    }

    private static String normalizeText(String text) {
        return String.valueOf(text == null ? "" : text).replaceAll("\\s+", " ").trim();
    }

    private static String suggestedName(String mediaName, String format) {
        String base = sanitizeFileName(mediaName);
        int dot = base.lastIndexOf('.');
        if (dot > 0) {
            base = base.substring(0, dot);
        }
        if (base.isEmpty()) {
            base = "transcript";
        }
        return base + "." + format;
    }

    // ---------------------------------------------------------------------
    // Small helpers
    // ---------------------------------------------------------------------

    private static boolean isBlank(String value) {
        return value == null || value.trim().isEmpty();
    }

    private static boolean isKnownFormat(String format) {
        return "txt".equals(format) || "srt".equals(format) || "vtt".equals(format) || "json".equals(format);
    }

    private static String sanitizeFileName(String name) {
        String safe = String.valueOf(name == null ? "" : name).replaceAll("[^A-Za-z0-9._-]", "_").trim();
        if (safe.isEmpty()) {
            safe = "media";
        }
        if (safe.length() > 120) {
            safe = safe.substring(0, 120);
        }
        return safe;
    }

    private static File uniqueFile(File dir, String name) {
        File candidate = new File(dir, name);
        int suffix = 1;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String extension = dot > 0 ? name.substring(dot) : "";
        while (candidate.exists()) {
            candidate = new File(dir, stem + "-" + suffix++ + extension);
        }
        return candidate;
    }

    private static String utcNow() {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date());
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) {
            out.append(String.format(Locale.US, "%02x", value & 0xff));
        }
        return out.toString();
    }

    private void settle(PluginCall call, JSObject result) {
        call.setKeepAlive(false);
        getBridge().releaseCall(call);
        call.resolve(result);
    }

    private void reject(PluginCall call, String code, String message) {
        call.setKeepAlive(false);
        getBridge().releaseCall(call);
        call.reject(message, code);
    }

    private void cleanupTempFiles(Job job) {
        synchronized (job.tempFiles) {
            for (File file : job.tempFiles) {
                if (file.exists() && !file.delete()) {
                    Log.w(TAG, "Unable to delete temp file: " + file.getName());
                }
            }
            job.tempFiles.clear();
        }
    }

    // ---------------------------------------------------------------------
    // Extraction helpers
    // ---------------------------------------------------------------------

    /** Owns the extractor created during probing; release is idempotent. */
    private static final class MediaProbe {
        final MediaExtractor extractor;
        final MediaFormat format;
        private boolean released;

        MediaProbe(MediaExtractor extractor, MediaFormat format) {
            this.extractor = extractor;
            this.format = format;
        }

        void release() {
            if (!released) {
                released = true;
                extractor.release();
            }
        }
    }

    /** Incremental little-endian RIFF/WAVE writer; sizes are patched on finish. */
    private static final class WavWriter {
        private static final int HEADER_BYTES = 44;
        private final File file;
        private final OutputStream out;
        private final byte[] pcmBuffer = new byte[16 * 1024];
        private int buffered;
        private long dataBytes;

        WavWriter(File file) throws IOException {
            this.file = file;
            this.out = new BufferedOutputStream(new FileOutputStream(file), 64 * 1024);
            byte[] header = new byte[HEADER_BYTES];
            copyAscii("RIFF", header, 0);
            putLe32(header, 4, 0L);
            copyAscii("WAVE", header, 8);
            copyAscii("fmt ", header, 12);
            putLe32(header, 16, 16L);
            putLe16(header, 20, 1);   // PCM
            putLe16(header, 22, 1);   // mono
            putLe32(header, 24, 16000L);
            putLe32(header, 28, 32000L); // byte rate
            putLe16(header, 32, 2);   // block align
            putLe16(header, 34, 16);  // bits per sample
            copyAscii("data", header, 36);
            putLe32(header, 40, 0L);
            out.write(header);
        }

        long dataBytes() {
            return dataBytes;
        }

        void writeSample(short sample) throws IOException {
            if (buffered + 2 > pcmBuffer.length) {
                flushPcm();
            }
            pcmBuffer[buffered++] = (byte) (sample & 0xff);
            pcmBuffer[buffered++] = (byte) ((sample >> 8) & 0xff);
            dataBytes += 2L;
        }

        void finish() throws IOException {
            flushPcm();
            out.flush();
            if (dataBytes > Integer.MAX_VALUE - HEADER_BYTES) {
                throw new IOException("WAV data exceeds the 32-bit RIFF size limit");
            }
            try (RandomAccessFile random = new RandomAccessFile(file, "rw")) {
                random.seek(4);
                random.write(leInt(dataBytes + HEADER_BYTES - 8L));
                random.seek(40);
                random.write(leInt(dataBytes));
            }
        }

        void closeQuietly() {
            try {
                out.close();
            } catch (IOException ex) {
                Log.w(TAG, "Unable to close WAV writer", ex);
            }
        }

        private void flushPcm() throws IOException {
            if (buffered > 0) {
                out.write(pcmBuffer, 0, buffered);
                buffered = 0;
            }
        }

        private static void copyAscii(String value, byte[] target, int offset) {
            byte[] bytes = value.getBytes(StandardCharsets.US_ASCII);
            System.arraycopy(bytes, 0, target, offset, bytes.length);
        }

        private static void putLe16(byte[] target, int offset, int value) {
            target[offset] = (byte) (value & 0xff);
            target[offset + 1] = (byte) ((value >> 8) & 0xff);
        }

        private static void putLe32(byte[] target, int offset, long value) {
            target[offset] = (byte) (value & 0xffL);
            target[offset + 1] = (byte) ((value >> 8) & 0xffL);
            target[offset + 2] = (byte) ((value >> 16) & 0xffL);
            target[offset + 3] = (byte) ((value >> 24) & 0xffL);
        }

        private static byte[] leInt(long value) {
            byte[] bytes = new byte[4];
            putLe32(bytes, 0, value);
            return bytes;
        }
    }

    /** Downmixes interleaved decoder output and linearly resamples to 16 kHz. */
    private static final class PcmResampler {
        final int channels;
        final boolean floatSamples;
        private final double step;
        private final WavWriter writer;
        private long nextOutput;
        private long previousIndex = -1L;
        private float previousSample;

        PcmResampler(int sourceRate, int channels, boolean floatSamples, WavWriter writer) {
            this.channels = channels;
            this.floatSamples = floatSamples;
            this.step = (double) sourceRate / 16000.0;
            this.writer = writer;
        }

        void write(ByteBuffer buffer, int frames) throws IOException {
            for (int frame = 0; frame < frames; frame++) {
                float sum = 0f;
                for (int channel = 0; channel < channels; channel++) {
                    float sample = floatSamples
                        ? buffer.getFloat()
                        : buffer.getShort() / 32768f;
                    sum += sample;
                }
                float mono = sum / channels;
                if (previousIndex < 0L) {
                    previousIndex = 0L;
                    previousSample = mono;
                    writer.writeSample(toPcm16(mono));
                    nextOutput = 1L;
                    continue;
                }
                long index = previousIndex + 1L;
                while ((double) nextOutput * step <= (double) index) {
                    double position = (double) nextOutput * step;
                    double fraction = (position - previousIndex) / (double) (index - previousIndex);
                    float value = previousSample + (mono - previousSample) * (float) fraction;
                    writer.writeSample(toPcm16(value));
                    nextOutput++;
                }
                previousIndex = index;
                previousSample = mono;
            }
        }

        private static short toPcm16(float sample) {
            int value = Math.round(sample * 32767f);
            if (value > 32767) {
                value = 32767;
            } else if (value < -32768) {
                value = -32768;
            }
            return (short) value;
        }
    }

    // ---------------------------------------------------------------------
    // Registry types
    // ---------------------------------------------------------------------

    private static final class Job {
        final String id;
        final File mediaFile;
        final String mediaName;
        final String modelId;
        final String language;
        final List<String> outputFormats;
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        final List<File> tempFiles = new ArrayList<>();
        final List<SegmentData> segments = new ArrayList<>();

        volatile String status = "queued";
        volatile String phase = "queued";
        volatile String detail = "";
        volatile int percent = 0;
        volatile int chunkIndex = -1;
        volatile int chunkTotal = -1;
        volatile long etaMs = -1L;
        volatile long durationMs = -1L;
        volatile String errorCode;
        volatile String errorMessage;
        volatile JSObject transcript;

        Job(File mediaFile, String mediaName, String modelId, String language, List<String> outputFormats) {
            this.id = "job-" + System.currentTimeMillis() + "-" + UUID.randomUUID().toString().substring(0, 8);
            this.mediaFile = mediaFile;
            this.mediaName = mediaName;
            this.modelId = modelId;
            this.language = language;
            this.outputFormats = outputFormats;
        }

        void addTempFile(File file) {
            synchronized (tempFiles) {
                tempFiles.add(file);
            }
        }
    }

    private static final class SegmentData {
        long startMs;
        long endMs;
        String text;
        Double confidence;
    }

    private static final class PendingExport {
        final String jobId;
        final String format;
        final String suggestedName;
        final String content;
        final PluginCall call;

        PendingExport(String jobId, String format, String suggestedName, String content, PluginCall call) {
            this.jobId = jobId;
            this.format = format;
            this.suggestedName = suggestedName;
            this.content = content;
            this.call = call;
        }
    }

    private static final class JobFailure extends Exception {
        final String code;

        JobFailure(String code, String message) {
            super(message);
            this.code = code;
        }
    }
}
