# One-shot: seed the new internal code (from scripts/promos-v1.json) into
# production Firestore and disable the old codes passed as arguments.
# Run from cmd or PowerShell:
#   powershell -ExecutionPolicy Bypass -File c:\Projects\codex_project\tuvi\scripts\seed-nopay9.ps1 OLDCODE1 OLDCODE2
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$DisableCodes)

Set-Location c:\Projects\codex_project\tuvi
$cred = (Select-String -Path .\.env -Pattern '^GOOGLE_APPLICATION_CREDENTIALS=(.+)$').Matches[0].Groups[1].Value.Trim()
if (-not $cred -or -not (Test-Path $cred)) { Write-Error "GOOGLE_APPLICATION_CREDENTIALS not found in .env or file missing"; exit 1 }
$env:GOOGLE_APPLICATION_CREDENTIALS = $cred

Write-Host "--- dry-run against production ---"
node scripts/seed-promos.js --dry-run --confirm-production
Write-Host "--- seeding for real ---"
node scripts/seed-promos.js --confirm-production
if ($DisableCodes -and $DisableCodes.Count -gt 0) {
  Write-Host "--- disabling old codes ---"
  node scripts/disable-promos.js @DisableCodes --confirm-production
}
