param(
  [Parameter(Mandatory = $true)]
  [string]$Path
)

$parent = Split-Path -Parent $Path
if ($parent -and -not (Test-Path $parent)) {
  New-Item -ItemType Directory -Path $parent | Out-Null
}

$catalog = New-Object -ComObject ADOX.Catalog
$connStr = "Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$Path;Jet OLEDB:Engine Type=5;"
$catalog.Create($connStr)

Write-Output $Path

