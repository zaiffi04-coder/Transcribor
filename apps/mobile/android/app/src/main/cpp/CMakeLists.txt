cmake_minimum_required(VERSION 3.22.1)

project(transcriptor_whisper LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# JNI entry points for the local Whisper adapter.
# PENDING: pin whisper.cpp under ../../../../../../../third_party/whisper.cpp (or a
# git submodule), then add_subdirectory(...) and link its static library here.
# Until then this library exists only to fail loudly with ENGINE_NOT_CONFIGURED.
add_library(transcriptor_whisper SHARED whisper_jni.cpp)

find_library(android_log_lib log)
target_link_libraries(transcriptor_whisper ${android_log_lib})
