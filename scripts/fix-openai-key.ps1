# One-shot: push the real OPENAI_API_KEY from local .env to Cloud Run tuvi-app.
# Run from cmd or PowerShell:
#   powershell -ExecutionPolicy Bypass -File c:\Projects\codex_project\tuvi\scripts\fix-openai-key.ps1
$envPath = 'c:\Projects\codex_project\tuvi\.env'
$key = (Select-String -Path $envPath -Pattern '^OPENAI_API_KEY=(.+)$').Matches[0].Groups[1].Value.Trim()
if (-not $key -or -not $key.StartsWith('sk-')) {
  Write-Error "OPENAI_API_KEY not found or malformed in $envPath"
  exit 1
}
Write-Host "Key loaded from .env (length $($key.Length)) - updating Cloud Run..."
gcloud run services update tuvi-app --region=asia-southeast1 --project=tu-vi-phong-thuy-ee994 --update-env-vars "^|^OPENAI_API_KEY=$key|OPENAI_VISION_MODEL=gpt-5-mini"
