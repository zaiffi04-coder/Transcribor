cmake_minimum_required(VERSION 3.22.1)

project(transcriptor_whisper LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# Pinned whisper.cpp submodule (v1.9.6, commit 96ec4d9823e9d0211944172da35f9f29134af990).
# Build it as static libraries so the single JNI .so is self-contained.
set(WHISPER_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../../third_party/whisper.cpp")
if (NOT EXISTS "${WHISPER_DIR}/CMakeLists.txt")
    message(FATAL_ERROR
        "whisper.cpp submodule is missing at ${WHISPER_DIR}. "
        "Run `git submodule update --init --recursive` before building the Android app.")
endif ()

set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_IS_DEV OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(WHISPER_CURL OFF CACHE BOOL "" FORCE)
set(WHISPER_COREML OFF CACHE BOOL "" FORCE)
set(GGML_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(GGML_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_METAL OFF CACHE BOOL "" FORCE)
set(GGML_BLAS OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)

add_subdirectory(${WHISPER_DIR} ${CMAKE_CURRENT_BINARY_DIR}/whisper.cpp EXCLUDE_FROM_ALL)

# JNI entry points for the local Whisper adapter.
add_library(transcriptor_whisper SHARED whisper_jni.cpp)
target_include_directories(transcriptor_whisper PRIVATE
    ${WHISPER_DIR}/include
    ${WHISPER_DIR}/ggml/include
)

find_library(android_log_lib log)
# `whisper` links ggml and Threads transitively.
target_link_libraries(transcriptor_whisper whisper ${android_log_lib})
