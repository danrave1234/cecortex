# Sets the Cloudflare worker's secrets without printing them.
# - Supabase and OpenAI keys are copied from apps/web/.env.local.
# - Webhook tokens are generated once and kept in apps/api/.dev.vars (git-ignored), so the
#   same values can be given to Facebook later and are reused on the next run.
# Run from the repository root. Set CLOUDFLARE_ACCOUNT_ID first when signed in to several accounts.
$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot ".."

function Read-EnvFile([string]$path) {
  $values = @{}
  if (Test-Path $path) {
    foreach ($line in Get-Content $path) {
      if ($line.TrimStart([char]0xFEFF) -match '^\s*([A-Z0-9_]+)\s*=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'") }
    }
  }
  return $values
}

function New-Token {
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return ([BitConverter]::ToString($bytes) -replace '-', '').ToLower()
}

$web = Read-EnvFile (Join-Path $root "apps\web\.env.local")
$devVarsPath = Join-Path $root "apps\api\.dev.vars"
$devVars = Read-EnvFile $devVarsPath

# Worker name <- web app setting.
$copied = [ordered]@{
  SUPABASE_URL              = "NEXT_PUBLIC_SUPABASE_URL"
  SUPABASE_PUBLISHABLE_KEY  = "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
  SUPABASE_SERVICE_ROLE_KEY = "SUPABASE_SERVICE_ROLE_KEY"
  OPENAI_API_KEY            = "OPENAI_API_KEY"
}
$generated = @("FACEBOOK_WEBHOOK_VERIFY_TOKEN", "CUSTOM_WEBHOOK_SECRET", "CECORTEX_INTERNAL_API_KEY")

$secrets = [ordered]@{}
foreach ($name in $copied.Keys) {
  $value = $web[$copied[$name]]
  if (-not $value) { throw "apps/web/.env.local has no $($copied[$name])." }
  $secrets[$name] = $value
}
$changedDevVars = $false
foreach ($name in $generated) {
  if (-not $devVars[$name]) { $devVars[$name] = New-Token; $changedDevVars = $true }
  $secrets[$name] = $devVars[$name]
}
if ($changedDevVars) {
  # UTF-8 without a byte-order mark, which would otherwise end up in the first name.
  $lines = $devVars.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }
  [System.IO.File]::WriteAllLines($devVarsPath, [string[]]$lines, (New-Object System.Text.UTF8Encoding($false)))
}

# One bulk upload from a temporary JSON file: piping each value to `secret put` from Windows
# PowerShell appends a line ending that becomes part of the secret.
$tempFile = Join-Path ([System.IO.Path]::GetTempPath()) ("cecortex-secrets-" + [guid]::NewGuid() + ".json")
Push-Location (Join-Path $root "apps\api")
try {
  [System.IO.File]::WriteAllText($tempFile, ($secrets | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
  npx wrangler secret bulk $tempFile | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Cloudflare did not accept the secrets." }
} finally {
  Remove-Item $tempFile -Force -ErrorAction SilentlyContinue
  Pop-Location
}
Write-Host "Set worker secrets: $($secrets.Keys -join ', ')"
Write-Host "Webhook tokens are saved in apps/api/.dev.vars."
