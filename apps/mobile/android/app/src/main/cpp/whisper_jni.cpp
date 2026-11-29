#include <jni.h>
#include <android/log.h>

#include "whisper.h"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <fstream>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace {

constexpr const char* kLogTag = "transcriptor-whisper";
constexpr int64_t kSampleRate = 16000;
constexpr size_t kMaxTrackedJobs = 64;

void throw_java(JNIEnv* env, const char* class_name, const char* message) {
    if (env == nullptr || env->ExceptionCheck()) {
        return;
    }
    jclass exception_class = env->FindClass(class_name);
    if (exception_class == nullptr) {
        env->ExceptionClear();
        return;
    }
    env->ThrowNew(exception_class, message);
    env->DeleteLocalRef(exception_class);
}

std::string jstring_to_std(JNIEnv* env, jstring value) {
    if (value == nullptr) {
        return std::string();
    }
    const char* chars = env->GetStringUTFChars(value, nullptr);
    if (chars == nullptr) {
        return std::string();
    }
    std::string result(chars);
    env->ReleaseStringUTFChars(value, chars);
    return result;
}

// Per-job cancellation. nativeCancel() may arrive before nativeTranscribe()
// registers a job, so unknown ids are remembered as pre-cancelled and reused
// when the job starts. All flags are erased when their job finishes.
std::mutex g_registry_mutex;
std::unordered_map<std::string, std::shared_ptr<std::atomic_bool>> g_cancel_flags;
std::unordered_set<std::string> g_active_jobs;
std::deque<std::string> g_cancel_order;

void prune_cancel_flags_locked() {
    for (size_t attempts = 0;
         attempts < kMaxTrackedJobs && g_cancel_order.size() > kMaxTrackedJobs;
         ++attempts) {
        const std::string oldest = g_cancel_order.front();
        g_cancel_order.pop_front();
        if (g_active_jobs.count(oldest) == 0) {
            g_cancel_flags.erase(oldest);
        } else {
            // Keep active jobs even if they are old.
            g_cancel_order.push_back(oldest);
        }
    }
}

std::shared_ptr<std::atomic_bool> register_job(const std::string& job_id) {
    std::lock_guard<std::mutex> lock(g_registry_mutex);
    auto it = g_cancel_flags.find(job_id);
    if (it == g_cancel_flags.end()) {
        it = g_cancel_flags.emplace(job_id, std::make_shared<std::atomic_bool>(false)).first;
        g_cancel_order.push_back(job_id);
    }
    g_active_jobs.insert(job_id);
    return it->second;
}

void unregister_job(const std::string& job_id) {
    std::lock_guard<std::mutex> lock(g_registry_mutex);
    g_active_jobs.erase(job_id);
    g_cancel_flags.erase(job_id);
    g_cancel_order.erase(std::remove(g_cancel_order.begin(), g_cancel_order.end(), job_id),
                         g_cancel_order.end());
}

struct JobGuard {
    std::string id;

    explicit JobGuard(std::string job_id) : id(std::move(job_id)) {}
    ~JobGuard() { unregister_job(id); }
};

bool abort_callback(void* data) {
    auto* flag = static_cast<std::atomic_bool*>(data);
    return flag != nullptr && flag->load(std::memory_order_relaxed);
}

// JNI callback used to report chunk progress while whisper is running.
struct ProgressContext {
    JNIEnv* env = nullptr;
    jclass plugin_class = nullptr;
    jmethodID method = nullptr;
    std::string job_id;
    int chunk_index = 0;
    int chunk_total = 1;
};

struct ProgressClassGuard {
    JNIEnv* env;
    jclass global_class = nullptr;

    explicit ProgressClassGuard(JNIEnv* jni_env) : env(jni_env) {}
    ~ProgressClassGuard() {
        if (global_class != nullptr) {
            env->DeleteGlobalRef(global_class);
        }
    }
};

void progress_callback(struct whisper_context*, struct whisper_state*, int progress, void* data) {
    auto* context = static_cast<ProgressContext*>(data);
    if (context == nullptr || context->env == nullptr || context->plugin_class == nullptr ||
        context->method == nullptr || context->env->ExceptionCheck()) {
        return;
    }
    jstring job_id = context->env->NewStringUTF(context->job_id.c_str());
    if (job_id == nullptr) {
        context->env->ExceptionClear();
        return;
    }
    const int bounded = std::min(100, std::max(0, progress));
    const double fraction = static_cast<double>(context->chunk_index - 1) +
                            (static_cast<double>(bounded) / 100.0);
    const int percent = 20 + static_cast<int>((65.0 * fraction) /
                                              static_cast<double>(std::max(1, context->chunk_total)));
    context->env->CallStaticVoidMethod(context->plugin_class, context->method, job_id,
                                       context->chunk_index, context->chunk_total,
                                       std::min(85, percent));
    if (context->env->ExceptionCheck()) {
        context->env->ExceptionClear();
    }
    context->env->DeleteLocalRef(job_id);
}

struct WavInfo {
    std::ifstream stream;
    std::streamoff data_offset = 0;
    uint64_t data_bytes = 0;
    uint32_t sample_rate = 0;
    uint16_t channels = 0;
    uint16_t bits_per_sample = 0;
};

uint16_t read_u16_le(std::istream& in) {
    unsigned char bytes[2] = {0, 0};
    in.read(reinterpret_cast<char*>(bytes), 2);
    return static_cast<uint16_t>(bytes[0] | (bytes[1] << 8));
}

uint32_t read_u32_le(std::istream& in) {
    unsigned char bytes[4] = {0, 0, 0, 0};
    in.read(reinterpret_cast<char*>(bytes), 4);
    return static_cast<uint32_t>(bytes[0]) | (static_cast<uint32_t>(bytes[1]) << 8) |
           (static_cast<uint32_t>(bytes[2]) << 16) | (static_cast<uint32_t>(bytes[3]) << 24);
}

bool open_wav(const std::string& path, WavInfo& info, std::string& error) {
    info.stream.open(path, std::ios::binary);
    if (!info.stream.good()) {
        error = "INVALID_WAV: cannot open the normalized audio file";
        return false;
    }

    char riff[12] = {};
    info.stream.read(riff, sizeof(riff));
    if (info.stream.gcount() != static_cast<std::streamsize>(sizeof(riff)) ||
        std::memcmp(riff, "RIFF", 4) != 0 || std::memcmp(riff + 8, "WAVE", 4) != 0) {
        error = "INVALID_WAV: expected a RIFF/WAVE container";
        return false;
    }

    bool have_fmt = false;
    bool have_data = false;
    uint16_t audio_format = 0;
    while (info.stream.good()) {
        char chunk_id[4] = {};
        info.stream.read(chunk_id, sizeof(chunk_id));
        if (info.stream.gcount() != static_cast<std::streamsize>(sizeof(chunk_id))) {
            break;
        }
        const uint32_t chunk_size = read_u32_le(info.stream);
        if (info.stream.fail()) {
            break;
        }
        const std::streamoff payload = info.stream.tellg();
        if (std::memcmp(chunk_id, "fmt ", 4) == 0 && chunk_size >= 16) {
            audio_format = read_u16_le(info.stream);
            info.channels = read_u16_le(info.stream);
            info.sample_rate = read_u32_le(info.stream);
            /* byte_rate */ read_u32_le(info.stream);
            /* block_align */ read_u16_le(info.stream);
            info.bits_per_sample = read_u16_le(info.stream);
            have_fmt = !info.stream.fail();
        } else if (std::memcmp(chunk_id, "data", 4) == 0) {
            info.data_offset = payload;
            info.data_bytes = chunk_size;
            have_data = true;
        }
        const std::streamoff next = payload + static_cast<std::streamoff>(chunk_size) +
                                    static_cast<std::streamoff>(chunk_size & 1U);
        info.stream.clear();
        info.stream.seekg(next, std::ios::beg);
        if (have_fmt && have_data) {
            break;
        }
    }

    if (!have_fmt || !have_data) {
        error = "INVALID_WAV: missing fmt or data chunk";
        return false;
    }
    info.stream.clear();
    info.stream.seekg(0, std::ios::end);
    const std::streamoff file_size = info.stream.tellg();
    if (info.data_bytes == 0) {
        info.data_bytes = static_cast<uint64_t>(file_size - info.data_offset);
    }
    if (audio_format != 1 || info.sample_rate != kSampleRate || info.channels != 1 ||
        info.bits_per_sample != 16 || info.data_bytes == 0 || (info.data_bytes % 2) != 0 ||
        info.data_offset < 0 || file_size < info.data_offset ||
        static_cast<uint64_t>(file_size - info.data_offset) < info.data_bytes) {
        error = "INVALID_WAV: expected 16 kHz mono PCM16 samples";
        return false;
    }
    info.stream.clear();
    return true;
}

bool read_window(WavInfo& info, int64_t sample_index, size_t sample_count,
                 std::vector<float>& samples, std::string& error) {
    samples.assign(sample_count == 0 ? 0 : sample_count, 0.0f);
    if (sample_count == 0) {
        return true;
    }
    std::ifstream& in = info.stream;
    in.clear();
    in.seekg(info.data_offset + static_cast<std::streamoff>(sample_index) * 2, std::ios::beg);
    if (!in.good()) {
        error = "AUDIO_READ_FAILED: unable to seek in the normalized audio file";
        return false;
    }
    std::vector<int16_t> pcm(sample_count);
    in.read(reinterpret_cast<char*>(pcm.data()), static_cast<std::streamsize>(sample_count * 2));
    if (static_cast<size_t>(in.gcount()) != sample_count * 2) {
        error = "AUDIO_READ_FAILED: truncated normalized audio file";
        return false;
    }
    for (size_t i = 0; i < sample_count; ++i) {
        samples[i] = static_cast<float>(pcm[i]) / 32768.0f;
    }
    return true;
}

std::string trim_copy(const std::string& value) {
    size_t begin = 0;
    while (begin < value.size() &&
           std::isspace(static_cast<unsigned char>(value[begin])) != 0) {
        ++begin;
    }
    size_t end = value.size();
    while (end > begin && std::isspace(static_cast<unsigned char>(value[end - 1])) != 0) {
        --end;
    }
    return value.substr(begin, end - begin);
}

// Mirrors packages/core/src/chunk-merge.ts: lower-case, drop punctuation,
// keep letters/digits/whitespace (bytes >= 0x80 are kept for non-Latin text).
std::string normalize_key(const std::string& value) {
    const std::string trimmed = trim_copy(value);
    std::string result;
    bool pending_space = false;
    for (unsigned char raw : trimmed) {
        if (std::isspace(raw) != 0) {
            if (!result.empty()) {
                pending_space = true;
            }
            continue;
        }
        if (std::isalnum(raw) == 0 && raw < 0x80) {
            continue;
        }
        if (pending_space) {
            result.push_back(' ');
            pending_space = false;
        }
        result.push_back(raw < 0x80 ? static_cast<char>(std::tolower(raw))
                                    : static_cast<char>(raw));
    }
    return result;
}

struct NativeSegment {
    int64_t start_ms = 0;
    int64_t end_ms = 0;
    std::string text;
    double confidence = 0.0;
    bool has_confidence = false;
};

void append_segment(std::vector<NativeSegment>& all, const NativeSegment& candidate,
                    int64_t overlap_end_ms, int overlap_ms) {
    const std::string key = normalize_key(candidate.text);
    if (key.empty()) {
        return;
    }
    if (candidate.start_ms < overlap_end_ms) {
        const size_t from = all.size() > 8 ? all.size() - 8 : 0;
        for (size_t i = from; i < all.size(); ++i) {
            NativeSegment& previous = all[i];
            if (normalize_key(previous.text) != key) {
                continue;
            }
            const bool close_time = std::llabs(previous.start_ms - candidate.start_ms) <=
                                    static_cast<int64_t>(overlap_ms) + 1500;
            const bool covered = candidate.start_ms >= previous.start_ms - 250 &&
                                 candidate.end_ms <= previous.end_ms + 250;
            if (close_time || covered) {
                previous.end_ms = std::max(previous.end_ms, candidate.end_ms);
                return;
            }
        }
    }
    all.push_back(candidate);
}

void append_json_string(std::string& out, const std::string& value) {
    out.push_back('"');
    for (unsigned char c : value) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    static const char* hex = "0123456789abcdef";
                    out += "\\u00";
                    out.push_back(hex[c >> 4]);
                    out.push_back(hex[c & 0x0f]);
                } else {
                    out.push_back(static_cast<char>(c));
                }
        }
    }
    out.push_back('"');
}

std::string segments_to_json(const std::vector<NativeSegment>& segments) {
    std::string json = "[";
    for (size_t i = 0; i < segments.size(); ++i) {
        if (i != 0) {
            json.push_back(',');
        }
        const NativeSegment& segment = segments[i];
        json += "{\"startMs\":" + std::to_string(segment.start_ms) +
                ",\"endMs\":" + std::to_string(segment.end_ms) + ",\"text\":";
        append_json_string(json, segment.text);
        if (segment.has_confidence && std::isfinite(segment.confidence)) {
            const double confidence = std::min(1.0, std::max(0.0, segment.confidence));
            json += ",\"confidence\":" + std::to_string(confidence);
        }
        json.push_back('}');
    }
    json.push_back(']');
    return json;
}

struct ContextGuard {
    whisper_context* context = nullptr;

    ~ContextGuard() {
        if (context != nullptr) {
            whisper_free(context);
        }
    }
};

struct StateGuard {
    whisper_state* state = nullptr;

    ~StateGuard() {
        if (state != nullptr) {
            whisper_free_state(state);
        }
    }
};

}  // namespace

/*
 * Path-based JNI contract for the Android adapter. No audio bytes cross the
 * bridge: Java writes a 16 kHz mono PCM16 WAV into the job temp directory and
 * passes paths only. Output is a JSON array of absolute-time segments:
 *   [{"startMs":0,"endMs":1200,"text":"...","confidence":0.8}, ...]
 */

extern "C" JNIEXPORT jboolean JNICALL
Java_com_transcriptor_app_TranscriptionPlugin_nativeIsAvailable(JNIEnv*, jclass) {
    return whisper_version() != nullptr ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT void JNICALL
Java_com_transcriptor_app_TranscriptionPlugin_nativeCancel(JNIEnv* env, jclass, jstring jobId) {
    const std::string id = jstring_to_std(env, jobId);
    if (id.empty()) {
        return;
    }
    std::lock_guard<std::mutex> lock(g_registry_mutex);
    auto it = g_cancel_flags.find(id);
    if (it == g_cancel_flags.end()) {
        it = g_cancel_flags.emplace(id, std::make_shared<std::atomic_bool>(false)).first;
        g_cancel_order.push_back(id);
    }
    it->second->store(true, std::memory_order_release);
    prune_cancel_flags_locked();
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_transcriptor_app_TranscriptionPlugin_nativeTranscribe(
        JNIEnv* env,
        jclass,
        jstring jobId,
        jstring wavPath,
        jstring modelPath,
        jstring language,
        jlong chunkMs,
        jint overlapMs) {
    if (env == nullptr) {
        return nullptr;
    }
    std::string job_id = jstring_to_std(env, jobId);
    if (job_id.empty()) {
        job_id = "native-unknown";
    }
    const std::string wav_path = jstring_to_std(env, wavPath);
    const std::string model_path = jstring_to_std(env, modelPath);
    std::string lang = jstring_to_std(env, language);
    if (lang.empty()) {
        lang = "auto";
    }
    if (wav_path.empty() || model_path.empty()) {
        throw_java(env, "java/lang/IllegalArgumentException",
                   "INVALID_ARGUMENT: wavPath and modelPath are required");
        return nullptr;
    }

    JobGuard job_guard(job_id);
    std::shared_ptr<std::atomic_bool> cancel_flag = register_job(job_id);
    if (cancel_flag->load(std::memory_order_relaxed)) {
        throw_java(env, "java/lang/IllegalStateException", "CANCELLED: job was cancelled");
        return nullptr;
    }

    WavInfo wav;
    std::string error;
    if (!open_wav(wav_path, wav, error)) {
        throw_java(env, "java/lang/IllegalStateException", error.c_str());
        return nullptr;
    }

    int64_t chunk_ms = chunkMs > 0 ? static_cast<int64_t>(chunkMs) : 30000;
    chunk_ms = std::min<int64_t>(60000, std::max<int64_t>(5000, chunk_ms));
    int overlap_ms = overlapMs > 0 ? static_cast<int>(overlapMs) : 1000;
    overlap_ms = std::min(overlap_ms, static_cast<int>(chunk_ms / 2));
    overlap_ms = std::min(overlap_ms, 5000);
    const int64_t chunk_samples = chunk_ms * (kSampleRate / 1000);
    const int64_t overlap_samples = overlap_ms * (kSampleRate / 1000);
    const int64_t step_samples = chunk_samples - overlap_samples;
    const int64_t total_samples = static_cast<int64_t>(wav.data_bytes / 2);
    const int64_t duration_ms = (total_samples * 1000) / kSampleRate;
    const int chunk_total = step_samples > 0
                                ? static_cast<int>((total_samples + step_samples - 1) / step_samples)
                                : 0;

    whisper_context_params cparams = whisper_context_default_params();
    cparams.use_gpu = false;
    ContextGuard context_guard;
    context_guard.context = whisper_init_from_file_with_params_no_state(model_path.c_str(), cparams);
    if (context_guard.context == nullptr) {
        throw_java(env, "java/lang/IllegalStateException",
                   "MODEL_LOAD_FAILED: whisper.cpp could not load the local model");
        return nullptr;
    }

    ProgressClassGuard class_guard(env);
    jclass local_class = env->FindClass("com/transcriptor/app/TranscriptionPlugin");
    if (local_class != nullptr) {
        class_guard.global_class = static_cast<jclass>(env->NewGlobalRef(local_class));
        env->DeleteLocalRef(local_class);
    } else {
        env->ExceptionClear();
    }
    ProgressContext progress;
    progress.env = env;
    progress.plugin_class = class_guard.global_class;
    if (progress.plugin_class != nullptr) {
        progress.method = env->GetStaticMethodID(
            progress.plugin_class, "nativeOnProgress", "(Ljava/lang/String;III)V");
        if (progress.method == nullptr) {
            env->ExceptionClear();
            progress.plugin_class = nullptr;
        }
    }

    const bool detect_language = lang == "auto" || lang.empty();
    std::vector<float> samples;
    std::vector<NativeSegment> all_segments;
    int chunk_index = 0;

    for (int64_t offset = 0; offset < total_samples; offset += step_samples) {
        if (cancel_flag->load(std::memory_order_relaxed)) {
            throw_java(env, "java/lang/IllegalStateException", "CANCELLED: job was cancelled");
            return nullptr;
        }
        const int64_t count = std::min(chunk_samples, total_samples - offset);
        if (!read_window(wav, offset, static_cast<size_t>(count), samples, error)) {
            throw_java(env, "java/lang/IllegalStateException", error.c_str());
            return nullptr;
        }

        StateGuard state_guard;
        state_guard.state = whisper_init_state(context_guard.context);
        if (state_guard.state == nullptr) {
            throw_java(env, "java/lang/IllegalStateException",
                       "INFERENCE_FAILED: unable to allocate a whisper state");
            return nullptr;
        }

        whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
        const unsigned int hardware_threads = std::thread::hardware_concurrency();
        params.n_threads = std::min(4, std::max(2, static_cast<int>(hardware_threads)));
        params.print_progress = false;
        params.print_realtime = false;
        params.print_timestamps = false;
        params.print_special = false;
        params.single_segment = false;
        params.translate = false;
        params.no_context = true;
        params.suppress_blank = true;
        params.suppress_nst = true;
        params.language = detect_language ? nullptr : lang.c_str();
        params.detect_language = detect_language;
        params.abort_callback = &abort_callback;
        params.abort_callback_user_data = cancel_flag.get();
        params.progress_callback = &progress_callback;
        params.progress_callback_user_data = &progress;
        progress.chunk_index = chunk_index + 1;
        progress.chunk_total = std::max(1, chunk_total);

        const int result = whisper_full_with_state(context_guard.context, state_guard.state,
                                                   params, samples.data(),
                                                   static_cast<int>(count));
        if (result != 0) {
            if (cancel_flag->load(std::memory_order_relaxed)) {
                throw_java(env, "java/lang/IllegalStateException", "CANCELLED: job was cancelled");
            } else {
                throw_java(env, "java/lang/IllegalStateException",
                           "INFERENCE_FAILED: whisper decoding failed");
            }
            return nullptr;
        }

        const int64_t chunk_offset_ms = (offset * 1000) / kSampleRate;
        const int n_segments = whisper_full_n_segments_from_state(state_guard.state);
        for (int i = 0; i < n_segments; ++i) {
            if (cancel_flag->load(std::memory_order_relaxed)) {
                throw_java(env, "java/lang/IllegalStateException", "CANCELLED: job was cancelled");
                return nullptr;
            }
            NativeSegment segment;
            segment.text = trim_copy(
                whisper_full_get_segment_text_from_state(state_guard.state, i));
            segment.start_ms = chunk_offset_ms +
                               whisper_full_get_segment_t0_from_state(state_guard.state, i) * 10;
            segment.end_ms = std::min(
                duration_ms,
                chunk_offset_ms + whisper_full_get_segment_t1_from_state(state_guard.state, i) * 10);
            if (segment.end_ms <= segment.start_ms) {
                segment.end_ms = segment.start_ms + 1;
            }
            const int n_tokens = whisper_full_n_tokens_from_state(state_guard.state, i);
            if (n_tokens > 0) {
                double sum = 0.0;
                for (int token = 0; token < n_tokens; ++token) {
                    sum += whisper_full_get_token_p_from_state(state_guard.state, i, token);
                }
                segment.confidence = sum / n_tokens;
                segment.has_confidence = true;
            }
            append_segment(all_segments, segment, chunk_offset_ms + overlap_ms, overlap_ms);
        }
        ++chunk_index;
    }

    if (cancel_flag->load(std::memory_order_relaxed)) {
        throw_java(env, "java/lang/IllegalStateException", "CANCELLED: job was cancelled");
        return nullptr;
    }
    __android_log_print(ANDROID_LOG_INFO, kLogTag, "decoded %d chunks into %zu segments",
                        chunk_index, all_segments.size());
    return env->NewStringUTF(segments_to_json(all_segments).c_str());
}
