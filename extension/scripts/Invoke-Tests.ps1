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
& ([IO.Path]::Combine($PSScriptRoot, 'Enter-Space.ps1')) -Modules $Modules -SystemModules $SystemModules -Load $Load
Remove-Variable Modules, SystemModules, Load

$WinSpaceRequest = & {
    param($File)
    $ErrorActionPreference = 'Stop'
    $request = [IO.File]::ReadAllText($File) | ConvertFrom-Json
    $state = @{ result = $request.result; error = $null; config = $null; run = $null }
    try {
        Import-Module Pester -Global
        $c = New-PesterConfiguration
        $c.Run.Path = [string[]] @($request.files)
        $c.Run.PassThru = $true
        $c.Output.Verbosity = 'Detailed'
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
    [IO.File]::WriteAllText($State.result, (ConvertTo-Json @{ error = $State.error; tests = $tests; errors = $errors } -Depth 4))
} $WinSpaceRequest
exit 0
