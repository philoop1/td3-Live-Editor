# TD-3 Live Pattern - VST3 instrument: the web app (web/) in WebView2, the plugin owns the
# TD-3 USB MIDI port. See PLAN.md. Configure + build (Developer PowerShell for VS 2022, or the
# cmake.exe that comes with Visual Studio):
#   cmake -S vst3 -B vst3/build -G "Visual Studio 17 2022" -A x64 -DJUCE_DIR=C:/Users/Philoop/Desktop/JUCE
#   cmake --build vst3/build --config Release --target TD3LivePattern_VST3 TD3LivePattern_Standalone plugin_smoke
# Needs the NuGet package Microsoft.Web.WebView2 in %USERPROFILE%\AppData\Local\PackageManagement\NuGet\Packages
# (or -DJUCE_WEBVIEW2_PACKAGE_LOCATION=...).
# macOS (VST3 + AU, WKWebView, CoreMIDI): see .github/workflows/mac-build.yml
#   cmake -S vst3 -B vst3/build -G Xcode -DJUCE_DIR=<JUCE> -DCMAKE_OSX_ARCHITECTURES="arm64;x86_64"
#   cmake --build vst3/build --config Release --target TD3LivePattern_VST3 TD3LivePattern_AU
cmake_minimum_required(VERSION 3.22)
project(TD3_LIVE_PATTERN VERSION 0.2.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>") # no VC runtime DLL needed
set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "oldest macOS")

set(JUCE_DIR "C:/Users/Philoop/Desktop/JUCE" CACHE PATH "JUCE source folder")
add_subdirectory(${JUCE_DIR} ${CMAKE_BINARY_DIR}/juce EXCLUDE_FROM_ALL)

# --- pages served to the WebView (https://juce.backend/...) ------------------
# the web app v2 as it is (web/v2/), plus the Web MIDI stand-in injected before its scripts
juce_add_binary_data(td3_ui
    NAMESPACE TD3UI
    SOURCES
        ../web/v2/index.html
        ../web/v2/td3config.js
        ../web/v2/td3fw.js
        ../web/v2/td3scale.js
        ../web/v2/td3random.js
        ../web/v2/td3versions.js
        ../web/v2/td3library.js
        ../web/v2/td3sync.js
        ../web/td3core.js
        ../web/maxmidi.js
        ui/vstmidi.js)

# --- plugin -----------------------------------------------------------------
# -DTD3_JUCE_MIDI_IN=ON on Windows: the macOS input (JUCE's MidiInput) instead of WinMM - to test it
option(TD3_JUCE_MIDI_IN "use JUCE's MidiInput for the TD-3 input (always on macOS)" OFF)
if(APPLE)
    set(TD3_FORMATS VST3 AU Standalone)
    set(TD3_MIDI_IN src/MidiInJuce.cpp)     # CoreMIDI through JUCE
else()
    set(TD3_FORMATS VST3 Standalone)
    set(TD3_MIDI_IN src/WinMidiIn.cpp)      # own WinMM input
    if(TD3_JUCE_MIDI_IN)
        set(TD3_MIDI_IN src/MidiInJuce.cpp)
    endif()
endif()
juce_add_plugin(TD3LivePattern
    COMPANY_NAME "philoop"
    PLUGIN_MANUFACTURER_CODE Phlp
    PLUGIN_CODE Td3L
    IS_SYNTH TRUE            # Live takes no VST3 MIDI effects: an instrument (silent) at the end of a MIDI track
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT TRUE   # the notes of the sequencer, for other tracks (MIDI From)
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS TRUE
    NEEDS_WEBVIEW2 TRUE      # Windows: WebView2LoaderStatic.lib, no WebView2Loader.dll next to the plugin (ignored on macOS)
    BUNDLE_ID com.philoop.td3livepattern
    AU_MAIN_TYPE kAudioUnitType_MusicDevice
    COPY_PLUGIN_AFTER_BUILD FALSE
    VST3_CATEGORIES Instrument
    FORMATS ${TD3_FORMATS}
    PRODUCT_NAME "TD-3 Live Pattern")

target_sources(TD3LivePattern PRIVATE
    src/PluginProcessor.cpp
    src/PluginEditor.cpp
    src/Log.cpp
    src/TD3Port.cpp
    ${TD3_MIDI_IN}
    src/MidiSender.cpp
    src/Projects.cpp
    ../ios/seq.cpp)          # the sequencer, the same as in the iPad plug-in
target_include_directories(TD3LivePattern PRIVATE ../ios)

target_compile_definitions(TD3LivePattern PUBLIC
    JUCE_WEB_BROWSER=1
    JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0)

target_link_libraries(TD3LivePattern
    PRIVATE
        td3_ui
        juce::juce_audio_utils
        juce::juce_gui_extra
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_warning_flags)

if(APPLE)
    return()   # the test tools below are Windows-only (WinMM, the Windows test setup)
endif()

# --- host-side smoke test of the built VST3 ---------------------------------
juce_add_console_app(plugin_smoke PRODUCT_NAME "plugin_smoke")
target_sources(plugin_smoke PRIVATE tools/plugin_smoke.cpp)
target_compile_definitions(plugin_smoke PRIVATE JUCE_PLUGINHOST_VST3=1 JUCE_MODAL_LOOPS_PERMITTED=1 JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0)
target_link_libraries(plugin_smoke PRIVATE juce::juce_audio_processors juce::juce_audio_devices juce::juce_gui_basics
    PUBLIC juce::juce_recommended_config_flags)

# --- reads one slot from the TD-3 without Live (only the dump request 0x77) --
juce_add_console_app(td3_read PRODUCT_NAME "td3_read")
target_sources(td3_read PRIVATE tools/td3_read.cpp src/WinMidiIn.cpp)
target_compile_definitions(td3_read PRIVATE JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0)
target_link_libraries(td3_read PRIVATE juce::juce_audio_devices
    PUBLIC juce::juce_recommended_config_flags)
