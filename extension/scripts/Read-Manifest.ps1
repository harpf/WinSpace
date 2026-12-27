#requires -Version 5.1
# Writes version and required modules of a manifest as JSON. ASCII only, see Enter-Space.ps1.
param(
    [Parameter(Mandatory)][string] $Manifest,
    [Parameter(Mandatory)][string] $Result
)
$ErrorActionPreference = 'Stop'
# Not left to automatic loading, see P15 and P35 in docs/problems.md
Import-Module ([IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1'))
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
    $data = Import-PowerShellDataFile -LiteralPath $Manifest
    $required = @(foreach ($r in $data.RequiredModules) {
            if (-not $r) { continue }
            if ($r -is [string]) { @{ name = $r; min = $null; max = $null; exact = $null } }
            else { @{ name = "$($r.ModuleName)"; min = "$($r.ModuleVersion)"; max = "$($r.MaximumVersion)"; exact = "$($r.RequiredVersion)" } }
        })
    $version = "$($data.ModuleVersion)"
    if ($data.PrivateData -is [hashtable] -and $data.PrivateData.PSData -is [hashtable] -and $data.PrivateData.PSData.Prerelease) {
        $version += '-' + "$($data.PrivateData.PSData.Prerelease)".TrimStart('-')
    }
    [IO.File]::WriteAllText($Result, (ConvertTo-Json @{ version = $version; required = $required } -Depth 4))
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
