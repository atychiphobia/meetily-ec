# whisper-rs-sys forwards CMAKE_* variables, so inject this after project().
# Avoid specializing native code for the CI runner; the x64 baseline retains AVX2.
set(GGML_NATIVE OFF CACHE BOOL "Build without host CPU specialization" FORCE)

# whisper-rs-sys 0.11.1 probes Vulkan even when using the CPU registry.
# A missing or broken driver must leave that registry usable.
set(vk_source "${CMAKE_CURRENT_SOURCE_DIR}/ggml/src/ggml-vulkan.cpp")
if(GGML_VULKAN AND EXISTS "${vk_source}")
    file(READ "${vk_source}" vk_code)
    set(vk_changed OFF)
    if(NOT vk_code MATCHES "Meetily: allow CPU-only systems")
        string(REPLACE
            "            GGML_ABORT(\"fatal error\");\n        }\n\n        // Default to using all dedicated GPUs"
            "            return; // Meetily: allow CPU-only systems\n        }\n\n        // Default to using all dedicated GPUs"
            vk_code "${vk_code}")
        string(REPLACE
            "void ggml_vk_instance_init() {\n"
            "void ggml_vk_instance_init() {\n    static std::mutex instance_mutex;\n    const std::lock_guard<std::mutex> lock(instance_mutex);\n"
            vk_code "${vk_code}")
        string(REPLACE
            "static int ggml_vk_get_device_count() {\n    ggml_vk_instance_init();"
            "static int ggml_vk_get_device_count() {\n    try {\n        ggml_vk_instance_init();\n    } catch (...) {\n        return 0;\n    }"
            vk_code "${vk_code}")
        if(NOT vk_code MATCHES "Meetily: allow CPU-only systems")
            message(FATAL_ERROR "The pinned Whisper Vulkan fallback patch did not apply")
        endif()
        set(vk_changed ON)
    endif()
    if(NOT vk_code MATCHES "Meetily: handle missing Vulkan drivers")
        # A C++ Vulkan-Hpp exception must never unwind into the Rust process.
        string(REPLACE
            "    vk_instance.instance = vk::createInstance(instance_create_info);"
            "    // Meetily: handle missing Vulkan drivers without a C++ exception.\n    vk::Instance instance;\n    if (vk::createInstance(&instance_create_info, nullptr, &instance) != vk::Result::eSuccess) {\n        return;\n    }\n    uint32_t device_count = 0;\n    if (instance.enumeratePhysicalDevices(&device_count, nullptr) != vk::Result::eSuccess || device_count == 0) {\n        instance.destroy();\n        return;\n    }\n    vk_instance.instance = instance;"
            vk_code "${vk_code}")
        if(NOT vk_code MATCHES "Meetily: handle missing Vulkan drivers")
            message(FATAL_ERROR "The pinned Whisper Vulkan driver check did not apply")
        endif()
        set(vk_changed ON)
    endif()
    if(vk_changed)
        file(WRITE "${vk_source}" "${vk_code}")
    endif()
endif()
