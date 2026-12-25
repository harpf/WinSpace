# Finds out which step is slow in Windows PowerShell 5.1 with an empty module analysis cache.
param([switch] $PreImport, [string] $Pester)
$sw = [Diagnostics.Stopwatch]::StartNew(); $script:last = 0; $lines = [Collections.ArrayList]::new() # no cmdlet before the pre-import
function Mark([string] $n) { $t = $sw.ElapsedMilliseconds; $null = $lines.Add("$n=$($t - $script:last)"); $script:last = $t }
if ($PreImport) {
    $m = [IO.Path]::Combine($PSHOME, 'Modules')
    Import-Module "$m\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1", "$m\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1"
    Mark 'preimport'
}
$null = Join-Path 'a' 'b'; Mark 'Join-Path'
$null = '{}' | ConvertFrom-Json; Mark 'ConvertFrom-Json'
$null = Import-PowerShellDataFile -LiteralPath "$PSScriptRoot\sample\Sample\Sample.psd1"; Mark 'Import-PowerShellDataFile'
$web = New-Object Net.WebClient; Mark 'New-Object'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
$null = $web.DownloadData('https://www.powershellgallery.com/api/v2/package/Pester/5.7.1'); Mark 'download'
Import-Module $Pester; Mark 'Import-Module Pester'
$c = New-PesterConfiguration; $c.Output.Verbosity = 'None'; $c.Run.PassThru = $true
$c.Run.ScriptBlock = { Describe 'a' { It 'b' { 1 | Should -Be 1 } } }
$null = Invoke-Pester -Configuration $c; Mark 'Invoke-Pester'
[Console]::Out.WriteLine('TRACE ' + ($lines -join ' '))
