#include <jni.h>
#include <android/log.h>

namespace {

constexpr const char* kLogTag = "transcriptor-whisper";

void throw_java(JNIEnv* env, const char* class_name, const char* message) {
    jclass exception_class = env->FindClass(class_name);
    if (exception_class == nullptr) {
        return;
    }
    env->ThrowNew(exception_class, message);
    env->DeleteLocalRef(exception_class);
}

}  // namespace

/*
 * Audio contract for nativeTranscribe:
 *   - wavPath points to a RIFF/WAVE file on the local filesystem.
 *   - Samples MUST be 16 kHz, mono, signed 16-bit little-endian PCM.
 *   - The Android adapter normalizes audio (MediaCodec/MediaExtractor, PENDING)
 *     before calling this function; no audio bytes are passed through JNI.
 *   - modelPath points to a locally installed, checksum-verified GGML model.
 *   - language is "auto" or a BCP-47/ISO code.
 *
 * Output contract:
 *   - A JSON array string of segments:
 *     [{"startMs":0,"endMs":1200,"text":"...","confidence":0.8}, ...]
 *
 * PENDING: vendor/pin whisper.cpp, initialize whisper_context with the model,
 * run per-chunk inference (30 s windows with ~1 s overlap), and return real
 * segments. Until then every call throws ENGINE_NOT_CONFIGURED.
 */

extern "C" JNIEXPORT jboolean JNICALL
Java_com_transcriptor_app_TranscriptionPlugin_nativeIsAvailable(JNIEnv*, jclass) {
    // Flip to true only after whisper.cpp is pinned and linked in CMakeLists.txt.
    return JNI_FALSE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_transcriptor_app_TranscriptionPlugin_nativeTranscribe(
        JNIEnv* env,
        jclass,
        jstring wavPath,
        jstring modelPath,
        jstring language) {
    (void)wavPath;
    (void)modelPath;
    (void)language;

    __android_log_print(ANDROID_LOG_WARN, kLogTag,
                        "nativeTranscribe called before whisper.cpp is configured");

    throw_java(env, "java/lang/IllegalStateException",
               "ENGINE_NOT_CONFIGURED: whisper.cpp is not pinned/built. "
               "No local inference performed.");
    return nullptr;
}
