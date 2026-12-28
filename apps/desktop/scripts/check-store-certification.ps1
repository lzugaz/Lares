# Runs the Windows App Certification Kit on the Store package and prints what it failed.
# Run by store-lares-windows with the test-signed copy that check-store-package.mjs made.
param([Parameter(Mandatory)][string]$Package, [Parameter(Mandatory)][string]$Report)
$ErrorActionPreference = 'Stop'
$appcert = 'C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe'
if (-not (Test-Path $appcert)) {
  Write-Host '::warning::The Windows App Certification Kit is not on this runner, so it did not run.'
  exit 0
}
& $appcert reset
& $appcert test -appxpackagepath $Package -reportoutputpath $Report
Write-Host "appcert exited with $LASTEXITCODE"
if (-not (Test-Path $Report)) {
  Write-Host '::warning::The Windows App Certification Kit wrote no report, so nothing was certified here.'
  exit 0
}
[xml]$xml = Get-Content $Report -Raw
Write-Host "Overall result: $($xml.REPORT.OVERALL_RESULT)"
foreach ($test in $xml.SelectNodes('//TEST')) {
  $result = "$($test.RESULT.InnerText)".Trim()
  Write-Host "$result  $($test.NAME)  (optional: $($test.OPTIONAL))"
  if ($result -ne 'PASS') {
    foreach ($message in $test.SelectNodes('.//MESSAGE')) { Write-Host "      $($message.TEXT)" }
  }
}
if ($xml.REPORT.OVERALL_RESULT -ne 'PASS') {
  Write-Host '::warning::The Windows App Certification Kit reported failures; see the log above.'
}
