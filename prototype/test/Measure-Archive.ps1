# Times the steps decision 2 needs for every space: check the archive, unpack it, delete it.
param([Parameter(Mandatory)][string] $Url, [Parameter(Mandatory)][string] $Folder)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem
$null = New-Item -ItemType Directory -Force -Path $Folder
$zip = Join-Path $Folder 'archive.zip'
function Measure-Ms([scriptblock] $Code) { [int] (Measure-Command $Code).TotalMilliseconds }
$r = [ordered]@{}
$r.download = Measure-Ms { (New-Object Net.WebClient).DownloadFile($Url, $zip) }
$r.hash = @(1..3 | ForEach-Object { Measure-Ms { Get-FileHash -LiteralPath $zip -Algorithm SHA256 } })
$r.unpackNet = @(1..3 | ForEach-Object { $d = Join-Path $Folder "net$_"; Measure-Ms { [IO.Compression.ZipFile]::ExtractToDirectory($zip, $d) } })
$r.unpackTar = @(1..3 | ForEach-Object {
        $d = Join-Path $Folder "tar$_"; $null = New-Item -ItemType Directory -Path $d
        Measure-Ms { & "$env:SystemRoot\System32\tar.exe" -xf $zip -C $d }
    })
$r.files = @(Get-ChildItem -LiteralPath (Join-Path $Folder 'net1') -Recurse -File).Count
$r.delete = @(1..3 | ForEach-Object { $d = Join-Path $Folder "net$_"; Measure-Ms { [IO.Directory]::Delete($d, $true) } })
$defender = try { [string] (Get-MpComputerStatus).RealTimeProtectionEnabled } catch { 'unknown' }
$r.defenderRealTime = $defender
$r.windows = [Environment]::OSVersion.Version.ToString()
$r.powershell51 = $PSVersionTable.PSVersion.ToString()
ConvertTo-Json $r -Compress
