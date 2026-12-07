# Reports whether this PC's Android build tools are where the app build expects them.
# Run from the portfolio folder:  .\stillpoint_app\check-tools.ps1
$jdk = "$env:LOCALAPPDATA\Programs\jdk-21\bin\java.exe"
$sdk = Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'android-sdk'  # the android-sdk folder beside the repo, in C:/thibault/code
"Java 21:          $(Test-Path $jdk)  ($jdk)"
"Android SDK:      $(Test-Path $sdk)  ($sdk)"
"Command-line SDK: $(Test-Path "$sdk\cmdline-tools\latest\bin\sdkmanager.bat")"
