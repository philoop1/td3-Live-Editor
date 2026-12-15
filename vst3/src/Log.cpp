#include "Log.h"
#include <mutex>

namespace td3
{
juce::File dataFolder()
{
    return juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("TD3LivePattern");
}

juce::File logFile() { return dataFolder().getChildFile("log.txt"); }

void log(const juce::String& msg)
{
    static std::mutex m;
    static std::unique_ptr<juce::FileLogger> logger;
    std::lock_guard<std::mutex> lock(m);
    if (!logger)
    {
        dataFolder().createDirectory();
        logger = std::make_unique<juce::FileLogger>(logFile(), "TD-3 Live Pattern log", 256 * 1024);
    }
    logger->logMessage(juce::Time::getCurrentTime().toString(true, true, true, true) + "  " + msg);
}
}
