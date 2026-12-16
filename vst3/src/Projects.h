#pragma once
#include <juce_core/juce_core.h>

// Projects: Documents\TD-3 Live Pattern\<project>\ with the folders All 64, Groups, Patterns,
// Songs, Import and Backups. Each plugin instance picks its project (kept in the Live set). The
// app's own data (slot copies, song, settings in WebView2's storage) is per project too, so two
// TD-3s in two projects never mix their overviews. "Default" keeps the data of earlier versions.
namespace td3proj
{
const juce::String defaultName { "Default" };
juce::File root();                                // Documents\TD-3 Live Pattern
juce::String legalName(const juce::String& name); // a usable folder name, or "" when there is none
juce::File folder(const juce::String& project);   // the project's folder, created with its subfolders
juce::StringArray list();                         // the projects there are (Default always)
juce::File webData(const juce::String& project);  // WebView2's data folder for the project
juce::String subfolderFor(const juce::String& fileName);   // where a file of the app goes
void migrateOldLayout();                          // files of earlier versions -> Default (once)
}
