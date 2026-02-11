$ErrorActionPreference = "Stop"

$urls = @(
  "http://localhost:7000/metrics",
  "http://localhost:7010/metrics",
  "http://localhost:7020/metrics",
  "http://localhost:7030/metrics"
)

foreach ($u in $urls) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri $u -TimeoutSec 5
    Write-Host "OK  $u  $($r.StatusCode)  $($r.Headers['Content-Type'])"
  } catch {
    Write-Host "FAIL $u  $($_.Exception.Message)"
  }
}

