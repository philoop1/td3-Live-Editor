#include "Projects.h"
#include "Log.h"

namespace td3proj
{
static const char* const subfolders[] = { "All 64", "Groups", "Patterns", "Songs", "Import", "Backups" };

juce::File root()
{
    // tests: TD3VST_FILES_DIR instead of the real Documents folder
    const auto test = juce::SystemStats::getEnvironmentVariable("TD3VST_FILES_DIR", {});
    if (test.isNotEmpty()) return juce::File(test);
    return juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("TD-3 Live Pattern");
}

juce::String legalName(const juce::String& name)
{
    auto n = juce::File::createLegalFileName(name.trim()).trim();
    while (n.endsWithChar('.')) n = n.dropLastCharacters(1).trim();
    return n.substring(0, 60);
}

juce::File folder(const juce::String& project)
{
    migrateOldLayout();
    const auto n = legalName(project);
    const auto dir = root().getChildFile(n.isEmpty() ? defaultName : n);
    for (auto* sub : subfolders) dir.getChildFile(sub).createDirectory();
    return dir;
}

juce::StringArray list()
{
    migrateOldLayout();
    juce::StringArray out;
    for (const auto& d : root().findChildFiles(juce::File::findDirectories, false))
        out.add(d.getFileName());
    if (!out.contains(defaultName)) out.add(defaultName);
    out.sortNatural();
    return out;
}

juce::File webData(const juce::String& project)
{
    const auto n = legalName(project);
    if (n.isEmpty() || n == defaultName) return td3::dataFolder().getChildFile("WebView2");   // as before projects
    return td3::dataFolder().getChildFile("Projects").getChildFile(n).getChildFile("WebView2");
}

juce::String subfolderFor(const juce::String& fileName)
{
    const auto n = fileName.toLowerCase();
    if (n.startsWith("td3-backup") || n.startsWith("td3-song-slot") || n.startsWith("backup")) return "Backups";
    if (n.startsWith("td-3 song")) return "Songs";
    if (n.startsWith("td3-all-patterns") || n.startsWith("td-3 all 64")) return "All 64";
    if (n.startsWith("td3-group") || n.startsWith("td-3 group")) return "Groups";
    if (n.startsWith("td3-pattern") || n.contains("pattern")) return "Patterns";
    return {};
}

// Earlier versions saved straight into Documents\TD-3 Live Pattern (Alle 64, Gruppen, Patterns,
// Import, Backups and loose files). Those move into Default, with the English folder names.
static void moveInto(const juce::File& from, const juce::File& to)
{
    if (!from.exists()) return;
    if (!to.exists() && from.moveFileTo(to)) return;
    to.createDirectory();
    for (const auto& f : from.findChildFiles(juce::File::findFilesAndDirectories, false))
    {
        auto dest = to.getChildFile(f.getFileName());
        if (dest.exists()) dest = dest.getNonexistentSibling(true);
        f.moveFileTo(dest);
    }
    if (from.getNumberOfChildFiles(juce::File::findFilesAndDirectories) == 0) from.deleteRecursively();
}

void migrateOldLayout()
{
    static bool done = false;
    if (done) return;
    done = true;
    const auto r = root();
    const bool old = r.getChildFile("Alle 64").isDirectory() || r.getChildFile("Gruppen").isDirectory()
                     || (r.getChildFile("Backups").isDirectory() && !r.getChildFile("Backups").getChildFile("All 64").isDirectory());
    const auto loose = r.findChildFiles(juce::File::findFiles, false);
    if (!old && loose.isEmpty()) return;
    const auto def = r.getChildFile(defaultName);
    def.createDirectory();
    if (old)
    {
        moveInto(r.getChildFile("Alle 64"), def.getChildFile("All 64"));
        moveInto(r.getChildFile("Gruppen"), def.getChildFile("Groups"));
        for (auto* same : { "Patterns", "Import", "Backups" })
            moveInto(r.getChildFile(same), def.getChildFile(same));
    }
    for (const auto& f : loose)
    {
        auto dest = def.getChildFile(f.getFileName());
        if (dest.exists()) dest = dest.getNonexistentSibling(true);
        f.moveFileTo(dest);
    }
    td3::log("files of earlier versions moved to " + def.getFullPathName());
}
}
