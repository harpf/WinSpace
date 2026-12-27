#requires -Version 5.1
# Runs Pester tests in a test space. ASCII only, see Enter-Space.ps1.
# Tests can see the variables of this script, therefore only one stays. It has no type, because
# it later holds more than the name of the file.
param(
    [Parameter(Mandatory)] $WinSpaceRequest,
    [Parameter(Mandatory)][string] $Modules,
    [Parameter(Mandatory)][string] $SystemModules,
    [string] $Load
)
# Tests often remove modules at their end, so one look after the run is not enough. The command is
# looked up now, because a test can mock it.
$WinSpaceRequest = & {
    param($File)
    $loaded = @{}
    $getModule = $ExecutionContext.InvokeCommand.GetCommand('Get-Module', 'Cmdlet')
    $collect = {
        try {
            $top = @(& $getModule | ForEach-Object { $_.Path })
            foreach ($m in & $getModule -All) {
                # Modules without a file, for example from New-Module, have a path without extension
                if (-not $m.Path -or -not [IO.Path]::GetExtension($m.Path)) { continue }
                $nested = $top -notcontains $m.Path
                if ($loaded.ContainsKey($m.Path) -and $nested) { continue }
                $loaded[$m.Path] = @{ name = $m.Name; version = "$($m.Version)"; path = $m.Path; nested = $nested }
            }
        }
        catch { Write-Warning "WinSpace cannot list the loaded modules: $($_.Exception.Message)" }
    }.GetNewClosure()
    @{ file = $File; loaded = $loaded; collect = $collect }
} $WinSpaceRequest
& ([IO.Path]::Combine($PSScriptRoot, 'Enter-Space.ps1')) -Modules $Modules -SystemModules $SystemModules -Load $Load -BeforeRemoval $WinSpaceRequest.collect
Remove-Variable Modules, SystemModules, Load

$WinSpaceRequest = & {
    param($Before)
    $ErrorActionPreference = 'Stop'
    $request = [IO.File]::ReadAllText($Before.file) | ConvertFrom-Json
    $state = @{ loaded = $Before.loaded; collect = $Before.collect; result = $request.result; error = $null; config = $null; run = $null }
    if ([Environment]::OSVersion.Platform -eq 'Win32NT') {
        # Pester creates this key itself, but fails if another run does so at the same moment. This call
        # does not mind an existing key. See P36.
        try { [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\Pester').Dispose() } catch { $null = $_ }
    }
    try {
        Import-Module Pester -Global
        $c = New-PesterConfiguration
        $c.Run.Path = [string[]] @($request.files)
        $c.Run.PassThru = $true
        $c.Output.Verbosity = 'Detailed'
        if ($request.PSObject.Properties['code']) {
            $c.CodeCoverage.Enabled = $true
            $c.CodeCoverage.Path = [string[]] @($request.code)
            # Pester always writes a file of its own and judges the result. Neither is wanted.
            $c.CodeCoverage.OutputPath = [IO.Path]::Combine($env:TEMP, 'winspace-coverage.xml')
            $c.CodeCoverage.CoveragePercentTarget = 0
        }
        $state.config = $c
    }
    catch { $state.error = "Pester cannot be loaded: $($_.Exception.Message)" }
    $state
} $WinSpaceRequest

# Pester starts out here on purpose, so that tests do not inherit 'Stop' from above
if (-not $WinSpaceRequest.error) {
    try { $WinSpaceRequest.run = Invoke-Pester -Configuration $WinSpaceRequest.config }
    catch { $WinSpaceRequest.error = $_.Exception.Message }
}

& {
    param($State)
    & $State.collect
    function Get-ErrorText($Records) {
        (@(foreach ($e in $Records) { if ($e) { "$($e.Exception.Message)`n$($e.ScriptStackTrace)".Trim() } }) -join "`n`n")
    }
    $run = $State.run
    $tests = @(foreach ($t in $run.Tests) {
            if (-not $t -or "$($t.Result)" -eq 'NotRun') { continue }
            $file = [string] $t.ScriptBlock.File
            $records = @($t.ErrorRecord)
            # A failed BeforeAll is recorded in the block, not in its tests
            $block = $t.Block
            while ("$($t.Result)" -eq 'Failed' -and -not (Get-ErrorText $records) -and $block) {
                $records = @($block.ErrorRecord)
                $block = $block.Parent
            }
            $message = [string] (Get-ErrorText $records)
            $line = 0
            if ($message -match ('(?i)' + [regex]::Escape($file) + ': line (\d+)')) { $line = [int] $Matches[1] }
            @{
                file      = $file
                line      = [int] $t.ScriptBlock.StartPosition.StartLine
                name      = [string] $t.ExpandedPath
                result    = [string] $t.Result
                duration  = [double] $t.Duration.TotalMilliseconds
                message   = $message
                errorLine = $line
            }
        })
    $errors = @(foreach ($c in $run.Containers) {
            $text = Get-ErrorText $c.ErrorRecord
            if ($text) { @{ file = [string] $c.Item; message = $text } }
        })
    # For example a failed AfterAll, although all tests have passed
    $errors += @(foreach ($b in $run.FailedBlocks) {
            $text = Get-ErrorText $b.ErrorRecord
            if ($text) { @{ file = [string] $b.BlockContainer.Item; message = "$($b.ExpandedPath): $text" } }
        })
    $covered = @(if ($run.CodeCoverage) {
            foreach ($c in @($run.CodeCoverage.CommandsExecuted) + @($run.CodeCoverage.CommandsMissed)) {
                if ($c) { @{ file = [string] $c.File; line = [int] $c.StartLine; column = [int] $c.StartColumn; endLine = [int] $c.EndLine; endColumn = [int] $c.EndColumn; hits = [int] $c.HitCount } }
            }
        })
    [IO.File]::WriteAllText($State.result, (ConvertTo-Json @{ error = $State.error; tests = $tests; errors = $errors; modules = @($State.loaded.Values); coverage = $covered } -Depth 4))
} $WinSpaceRequest
exit 0
