# Builds dist\WorkerPayroll.apk without Gradle or Android Studio.
# Needs: JDK 17+ (javac, keytool) on PATH, and Android SDK packages
#   platforms;android-34  and  build-tools;36.0.0  (build-tools 34's d8 crashes on inner classes;
#   36.0.0 is required).
# SDK is found from -Sdk, $env:ANDROID_SDK_ROOT, $env:ANDROID_HOME or %LOCALAPPDATA%\Android\Sdk.
#
# Usage (from the project folder):  powershell -ExecutionPolicy Bypass -File scripts\build_android.ps1

param(
  [string]$Sdk = $(if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' })
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$android = Join-Path $root 'android'
$build = Join-Path $android 'build'
$javaDir = Join-Path $android 'java'
$resDir = Join-Path $android 'res'
$manifest = Join-Path $android 'AndroidManifest.xml'
$bt = Join-Path $Sdk 'build-tools\36.0.0'
$platformJar = Join-Path $Sdk 'platforms\android-34\android.jar'
$aapt2 = Join-Path $bt 'aapt2.exe'
$d8 = Join-Path $bt 'd8.bat'
$zipalign = Join-Path $bt 'zipalign.exe'
$apksigner = Join-Path $bt 'apksigner.bat'
$javacCmd = Get-Command javac -ErrorAction SilentlyContinue
$keytoolCmd = Get-Command keytool -ErrorAction SilentlyContinue

$missing = @()
if (-not (Test-Path $aapt2)) { $missing += $aapt2 }
if (-not (Test-Path $d8)) { $missing += $d8 }
if (-not (Test-Path $zipalign)) { $missing += $zipalign }
if (-not (Test-Path $apksigner)) { $missing += $apksigner }
if (-not (Test-Path $platformJar)) { $missing += $platformJar }
if (-not $javacCmd) { $missing += 'javac (install JDK 17+ and add it to PATH)' }
if (-not $keytoolCmd) { $missing += 'keytool (comes with JDK)' }
if ($missing.Count -gt 0) {
  Write-Host 'Missing build tools:' -ForegroundColor Red
  $missing | ForEach-Object { Write-Host "  - $_" }
  Write-Host ''
  Write-Host "Install the SDK packages (once):"
  Write-Host "  `"$Sdk\cmdline-tools\latest\bin\android.exe`" --sdk=`"$Sdk`" sdk install platforms/android-34"
  Write-Host "  `"$Sdk\cmdline-tools\latest\bin\android.exe`" --sdk=`"$Sdk`" sdk install build-tools/36.0.0"
  exit 1
}
$javac = $javacCmd.Source
$keytool = $keytoolCmd.Source

function Step([string]$name) { Write-Host "== $name" -ForegroundColor Cyan }
function Check([string]$what) {
  if ($LASTEXITCODE -ne 0) { throw "Step failed ($LASTEXITCODE): $what" }
}

if (Test-Path $build) { Remove-Item -Recurse -Force $build }
$genDir = Join-Path $build 'gen'
$classesDir = Join-Path $build 'classes'
$dexDir = Join-Path $build 'dex'
New-Item -ItemType Directory -Force -Path $genDir, $classesDir, $dexDir | Out-Null
$resZip = Join-Path $build 'res.zip'
$baseApk = Join-Path $build 'base.apk'

Step '1/6 Compile resources (aapt2 compile)'
& $aapt2 compile --dir $resDir -o $resZip
Check 'aapt2 compile'

Step '2/6 Link resources + manifest (aapt2 link)'
& $aapt2 link -o $baseApk -I $platformJar --manifest $manifest --min-sdk-version 24 --target-sdk-version 34 --java $genDir $resZip
Check 'aapt2 link'

Step '3/6 Compile Java sources (javac)'
$sources = @(Get-ChildItem -Path $genDir, $javaDir -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$javacArgs = @('-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-classpath', $platformJar, '-d', $classesDir) + $sources
& $javac @javacArgs
Check 'javac'

Step '4/6 Convert bytecode to classes.dex (d8)'
$classFiles = @(Get-ChildItem -Path $classesDir -Recurse -Filter *.class | ForEach-Object { $_.FullName })
$d8Args = @('--release', '--lib', $platformJar, '--min-api', '24', '--output', $dexDir) + $classFiles
& $d8 @d8Args
Check 'd8'

Step '5/6 Add classes.dex + align (zipalign)'
$dexFile = Join-Path $dexDir 'classes.dex'
if (-not (Test-Path $dexFile)) { throw 'd8 did not produce classes.dex' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$unsigned = Join-Path $build 'unsigned.apk'
Copy-Item $baseApk $unsigned -Force
$zip = [System.IO.Compression.ZipFile]::Open($unsigned, 'Update')
try {
  [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $dexFile, 'classes.dex', [System.IO.Compression.CompressionLevel]::Optimal)
} finally {
  $zip.Dispose()
}
$aligned = Join-Path $build 'aligned.apk'
& $zipalign -f -p 4 $unsigned $aligned
Check 'zipalign'

Step '6/6 Sign APK (apksigner)'
# Keep the signing key in android\ so later rebuilds install as an update over the same app.
$ks = Join-Path $android 'workerpayroll.keystore'
$ksPass = 'workerpayroll'
$alias = 'workerpayroll'
if (-not (Test-Path $ks)) {
  Write-Host 'Creating signing key android\workerpayroll.keystore (self-signed, local personal app)'
  & $keytool -genkeypair -keystore $ks -storepass $ksPass -keypass $ksPass -alias $alias -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=WorkerPayroll, OU=Personal, O=WorkerPayroll, C=IN'
  Check 'keytool'
}
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$outApk = Join-Path $dist 'WorkerPayroll.apk'
& $apksigner sign --v4-signing-enabled false --ks $ks --ks-key-alias $alias --ks-pass "pass:$ksPass" --key-pass "pass:$ksPass" --out $outApk $aligned
Check 'apksigner sign'

Step 'Verify'
& $zipalign -c 4 $outApk
Check 'zipalign -c'
Write-Host 'zipalign check: OK'
& $apksigner verify --verbose --print-certs $outApk
Check 'apksigner verify'
Write-Host ''
& $aapt2 dump badging $outApk | Select-String -Pattern '^(package|sdkVersion|targetSdkVersion|application-label|launchable-activity|uses-permission):'
Write-Host ''
Write-Host ("APK ready: {0} ({1:N1} KB)" -f $outApk, ((Get-Item $outApk).Length / 1KB)) -ForegroundColor Green
