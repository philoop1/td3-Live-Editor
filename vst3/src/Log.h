#pragma once
#include <juce_core/juce_core.h>

// One log file for all instances: %APPDATA%\TD3LivePattern\log.txt (for diagnosis in Live,
// and read by plugin_smoke to see that the page loaded). Thread-safe.
namespace td3
{
juce::File dataFolder();   // %APPDATA%\TD3LivePattern
juce::File logFile();
void log(const juce::String& msg);
}
