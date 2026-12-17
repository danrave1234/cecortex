# Creates the key that signs the CeCortex Android app, and stores it as GitHub secrets for the
# release workflow (.github/workflows/mobile-release.yml). Run it once, on your own computer:
#
#   powershell -ExecutionPolicy Bypass -File scripts\create-android-signing-key.ps1
#
# The key and its password are written to %USERPROFILE%\cecortex-release\, outside the
# repository, and never printed. Back both files up somewhere safe (a password manager). Every
# update to the app must be signed with this same key, or Android refuses to install it over the
# old version. If the key is lost, people have to uninstall and install the app again.

$ErrorActionPreference = "Stop"

$dir = Join-Path $env:USERPROFILE "cecortex-release"
$keystore = Join-Path $dir "cecortex-release.jks"
$notes = Join-Path $dir "cecortex-release-password.txt"
$alias = "cecortex"

if (Test-Path $keystore) {
    Write-Host "A signing key already exists at $keystore. Nothing was changed." -ForegroundColor Yellow
    Write-Host "Replacing it would stop installed apps from updating. Delete it yourself only if you are sure."
    exit 1
}

$keytool = (Get-Command keytool -ErrorAction SilentlyContinue).Source
if (-not $keytool) {
    $keytool = Get-ChildItem "C:\Program Files\Eclipse Adoptium", "C:\Program Files\Java", "C:\Program Files\Android\Android Studio\jbr" `
        -Recurse -Filter keytool.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $keytool) { throw "keytool was not found. Install a JDK (for example Eclipse Temurin 21) and run this again." }

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw "The GitHub CLI (gh) is needed. Install it and run 'gh auth login' first." }

New-Item -ItemType Directory -Force -Path $dir | Out-Null

# A long random password. PKCS12 keystores use one password for the store and the key.
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$password = [Convert]::ToBase64String($bytes).TrimEnd("=").Replace("+", "A").Replace("/", "B")

# keytool reads the password from an environment variable, so it never appears in a command line.
$env:CECORTEX_SIGNING_PASSWORD = $password
try {
    & $keytool -genkeypair -noprompt -storetype PKCS12 -keystore $keystore -alias $alias `
        -keyalg RSA -keysize 4096 -validity 10000 `
        -storepass:env CECORTEX_SIGNING_PASSWORD -keypass:env CECORTEX_SIGNING_PASSWORD `
        -dname "CN=CeCortex, O=CeCortex, C=PH" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "keytool could not create the key." }
} finally {
    Remove-Item Env:\CECORTEX_SIGNING_PASSWORD -ErrorAction SilentlyContinue
}

@"
CeCortex Android signing key
Keystore: $keystore
Alias:    $alias
Password (store and key): $password

Keep this file and the .jks file safe and private. Every app update must be signed with them.
"@ | Set-Content -Path $notes -Encoding utf8

# The release workflow reads these four secrets. Values go to gh on standard input, not the command line.
$keystoreBase64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($keystore))
$keystoreBase64 | gh secret set CECORTEX_ANDROID_KEYSTORE_BASE64
$password | gh secret set CECORTEX_ANDROID_KEYSTORE_PASSWORD
$alias | gh secret set CECORTEX_ANDROID_KEY_ALIAS
$password | gh secret set CECORTEX_ANDROID_KEY_PASSWORD

Write-Host ""
Write-Host "Done. The signing key is in $dir and the four GitHub secrets are set." -ForegroundColor Green
Write-Host "Back up both files in that folder now (a password manager is ideal)."
