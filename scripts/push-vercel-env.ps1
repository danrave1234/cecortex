# Copies the web app's settings from apps/web/.env.local into the linked Vercel project's
# Production environment. Values are piped straight to the Vercel CLI and never printed.
# Run from the repository root after `vercel link`.
$ErrorActionPreference = "Stop"

# Local-only settings stay out: Voicebox runs on this PC, NEXT_DIST_DIR is a dev build folder.
$skip = @("VOICEBOX_URL", "NEXT_DIST_DIR")

$envFile = Join-Path $PSScriptRoot "..\apps\web\.env.local"
if (-not (Test-Path $envFile)) { throw "apps/web/.env.local was not found." }

$added = @()
foreach ($line in Get-Content $envFile) {
  if ($line -match '^\s*#' -or $line -notmatch '^\s*([A-Z0-9_]+)\s*=(.*)$') { continue }
  $name = $Matches[1]
  $value = $Matches[2].Trim().Trim('"').Trim("'")
  if ($skip -contains $name -or $value -eq "") { continue }
  $value | vercel env add $name production --force | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Vercel did not accept $name." }
  $added += $name
}
Write-Host "Added to Vercel Production: $($added -join ', ')"
