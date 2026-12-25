#requires -Version 5.1
# Lädt ein portables PowerShell 7 von GitHub, prüft die Prüfsumme und entpackt es.
param(
    [Parameter(Mandatory)][string] $Version,
    [Parameter(Mandatory)][string] $Target,
    [ValidateSet('win-x64', 'win-arm64')][string] $Platform = 'win-x64'
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { Write-Verbose 'Keine Konsole' }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$base = "https://github.com/PowerShell/PowerShell/releases/download/v$Version"
$file = "PowerShell-$Version-$Platform.zip"
$tmp = "$Target.$PID.tmp"
$null = New-Item -ItemType Directory -Force -Path $tmp
$web = New-Object Net.WebClient
try {
    if ($web.Proxy) { $web.Proxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials }
    $zip = Join-Path $tmp $file
    $web.DownloadFile("$base/hashes.sha256", "$tmp/hashes")
    # ReadAllText erkennt UTF-8 und UTF-16 (beides kam in Releases schon vor) am BOM
    $line = [IO.File]::ReadAllText("$tmp/hashes") -split "`r?`n" | Where-Object { $_ -match "\*?$([regex]::Escape($file))\s*$" } | Select-Object -First 1
    if (-not $line) { throw "Für $file gibt es keine Prüfsumme." }
    $web.DownloadFile("$base/$file", $zip)
    $want = ($line.Trim() -split '\s+')[0]
    $got = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
    if ($want -ne $got) { throw "Prüfsumme von $file stimmt nicht: erwartet $want, erhalten $got" }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, "$tmp/files")
    for ($i = 0; ; $i++) {
        # Virenscanner halten frische Dateien kurz offen
        try { [IO.Directory]::Move("$tmp/files", $Target); break }
        catch {
            if (Test-Path -LiteralPath $Target) { break }
            if ($i -ge 40) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
}
catch { [Console]::Error.WriteLine($_.Exception.GetBaseException().Message); exit 1 }
finally {
    $web.Dispose()
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
