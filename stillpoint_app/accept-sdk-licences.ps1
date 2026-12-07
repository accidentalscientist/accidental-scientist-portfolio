# Shows Google's Android SDK licences one at a time and asks you to accept
# each: type y and press Enter. Needed once, before the first app build.
# Run from the portfolio folder:  .\stillpoint_app\accept-sdk-licences.ps1
$env:JAVA_HOME = "$env:LOCALAPPDATA\Programs\jdk-21"
$sdk = Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'android-sdk'  # the android-sdk folder beside the repo, in C:/thibault/code
& "$sdk\cmdline-tools\latest\bin\sdkmanager.bat" "--sdk_root=$sdk" --licenses
