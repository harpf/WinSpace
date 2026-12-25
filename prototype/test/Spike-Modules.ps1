param([string] $Mode, [string] $Space)
$sw = [Diagnostics.Stopwatch]::StartNew()
$core = 'Microsoft.PowerShell.Management', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Security'
foreach ($c in $core) { Import-Module ([IO.Path]::Combine($PSHOME, 'Modules', $c, "$c.psd1")) -Global }
$win = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
$sources = @("$PSHOME\Modules", $win) | Select-Object -Unique
$listed = 'Microsoft.PowerShell.Archive', 'Dism'
if ($Mode -eq 'list') {
    $sys = "$Space\system"; $null = [IO.Directory]::CreateDirectory($sys)
    foreach ($n in $listed) {
        $from = $sources | ForEach-Object { "$_\$n" } | Where-Object { Test-Path $_ } | Select-Object -First 1
        $null = New-Item -ItemType Junction -Path "$sys\$n" -Target $from
    }
    $env:PSModulePath = "$Space\Modules;$sys"
    if ($PSVersionTable.PSVersion.Major -eq 5) {
        # 5.1 auto-loads system modules regardless of PSModulePath
        foreach ($n in $listed + 'Pester', 'Sample') { Import-Module $n -Global }
        $global:PSModuleAutoLoadingPreference = 'None'
    }
} else { $env:PSModulePath = (@("$Space\Modules") + $sources) -join ';' }
$r = [ordered]@{ ps = "$($PSVersionTable.PSVersion)"; mode = $Mode; startMs = $sw.ElapsedMilliseconds }
function Try-It([string] $n, [scriptblock] $b) { $t = $sw.ElapsedMilliseconds; try { $v = & $b } catch { $v = 'ERR ' + $_.Exception.Message }; $r[$n] = "$v"; $r["$n.ms"] = $sw.ElapsedMilliseconds - $t }
Try-It 'unknownCommand' { [bool] (Get-Command Get-DoesNotExist -ErrorAction SilentlyContinue) }
Try-It 'available' { $m = @(Get-Module -ListAvailable | ForEach-Object Name | Sort-Object -Unique); if ($m.Count -gt 8) { $m.Count } else { $m -join ',' } }
Try-It 'decoysVisible' { [bool] (Get-Module -ListAvailable WsDecoy*) }
Try-It 'decoyCommand' { [bool] (Get-Command Get-WsDecoy -ErrorAction SilentlyContinue) }
Try-It 'archive' { 'x' | Set-Content "$Space\a.txt"; Compress-Archive "$Space\a.txt" "$Space\a.zip"; Test-Path "$Space\a.zip" }
Try-It 'dism' { [bool] (Get-Command Get-WindowsEdition -ErrorAction SilentlyContinue) }
Try-It 'dismLoads' { Import-Module Dism; (Get-Module Dism).ModuleBase }
Try-It 'unlistedStorage' { [bool] (Get-Command Get-Disk -ErrorAction SilentlyContinue) }
Try-It 'unlistedCall' { $null = Get-Volume -ErrorAction Stop; 'ran' }
Try-It 'inFunction' { function f { [bool] (Get-Command Get-NetAdapter -ErrorAction SilentlyContinue) }; f }
Try-It 'ownModule' { Get-Sample }
Try-It 'unlistedImport' { Import-Module Storage -ErrorAction Stop; 'loaded' }
Try-It 'core' { (@{a = 1 } | ConvertTo-Json -Compress) + (Get-FileHash "$Space\a.txt").Algorithm + (ConvertTo-SecureString x -AsPlainText -Force).Length + (Get-ExecutionPolicy) }
Try-It 'pester' { Import-Module Pester; $c = New-PesterConfiguration; $c.Output.Verbosity = 'None'; $c.Run.PassThru = $true; $c.Run.ScriptBlock = { Describe 'a' { It 'b' { 1 | Should -Be 1 }; It 'unlisted in test' { { Get-Volume -ErrorAction Stop } | Should -Throw -ExceptionType ([Management.Automation.CommandNotFoundException]) }; It 'mock' { Mock Get-Date { 5 }; Get-Date | Should -Be 5 } } }; (Invoke-Pester -Configuration $c).PassedCount }
[Console]::Out.WriteLine('SPIKE ' + ($r | ConvertTo-Json -Compress))
