# Builds the release zip: vst3\build\release\TD-3-Live-Pattern-VST3-<version>-win64.zip
# with the plugin, the user guide, the licence and the third-party notices.
# Run after a Release build:  powershell -File vst3\tools\make_release.ps1
$ErrorActionPreference = 'Stop'
$vst3 = Split-Path -Parent $PSScriptRoot
$repo = Split-Path -Parent $vst3
$version = ([regex]::Match((Get-Content "$vst3\CMakeLists.txt" -Raw -Encoding UTF8), 'VERSION (\d+\.\d+\.\d+) LANGUAGES')).Groups[1].Value
$plugin = "$vst3\build\TD3LivePattern_artefacts\Release\VST3\TD-3 Live Pattern.vst3"
if (-not (Test-Path $plugin)) { throw "no Release build: $plugin" }

$out = "$vst3\build\release"
$stage = "$out\TD-3 Live Pattern $version"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $stage | Out-Null
Copy-Item -Recurse $plugin $stage
Copy-Item "$vst3\USER_GUIDE.md" "$stage\README.txt"
Copy-Item "$repo\LICENSE" "$stage\LICENSE.txt"

# third-party notices: JUCE (AGPLv3), Steinberg VST3 SDK (MIT), Microsoft WebView2 SDK
$juce = if ($env:JUCE_DIR) { $env:JUCE_DIR } else { "$env:USERPROFILE\Desktop\JUCE" }
$vstSdk = Get-ChildItem -Recurse -Filter LICENSE.txt "$juce\modules" | Where-Object { $_.Directory.Name -eq 'VST3_SDK' } | Select-Object -First 1
$wv2 = Get-ChildItem "$env:USERPROFILE\AppData\Local\PackageManagement\NuGet\Packages" -Directory -Filter 'Microsoft.Web.WebView2*' | Sort-Object Name | Select-Object -Last 1
$notes = @(
  'TD-3 Live Pattern uses the following third-party software.', '',
  '== JUCE (https://juce.com) ==',
  'The JUCE Framework modules are used under the GNU AGPL v3 (see LICENSE.txt).', '',
  '== Steinberg VST3 SDK ==', (Get-Content $vstSdk.FullName -Raw -Encoding UTF8), '',
  '== Microsoft WebView2 SDK (WebView2LoaderStatic) ==', (Get-Content "$($wv2.FullName)\LICENSE.txt" -Raw -Encoding UTF8)
)
if (Test-Path "$($wv2.FullName)\NOTICE.txt") { $notes += (Get-Content "$($wv2.FullName)\NOTICE.txt" -Raw -Encoding UTF8) }
$notes -join "`r`n" | Out-File -Encoding utf8 "$stage\THIRD_PARTY_NOTICES.txt"

$zip = "$out\TD-3-Live-Pattern-VST3-$version-win64.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $stage -DestinationPath $zip
Write-Output $zip

