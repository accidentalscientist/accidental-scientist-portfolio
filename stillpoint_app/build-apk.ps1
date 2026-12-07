# Builds the StillPoint app and copies the installable file to StillPoint.apk here.
# Run from the portfolio folder:  .\stillpoint_app\build-apk.ps1
# (Each step's exit code is checked, rather than stopping on any error-stream
# text, because Gradle and javac print routine notes there.)
$env:JAVA_HOME = "$env:LOCALAPPDATA\Programs\jdk-21"
$env:ANDROID_HOME = Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'android-sdk'  # the android-sdk folder beside the repo, in C:/thibault/code
Set-Location $PSScriptRoot

npm run build
if ($LASTEXITCODE -ne 0) { throw "The web build failed (exit code $LASTEXITCODE)." }

Push-Location android
.\gradlew.bat assembleDebug --console=plain 2>&1 | ForEach-Object { "$_" }
$gradle = $LASTEXITCODE
Pop-Location
if ($gradle -ne 0) { throw "The Android build failed (exit code $gradle)." }

Copy-Item android\app\build\outputs\apk\debug\app-debug.apk StillPoint.apk -Force
Write-Host "Built $PSScriptRoot\StillPoint.apk"
