#requires -Version 5.1
# Runs Pester tests in a test space. ASCII only, see Enter-Space.ps1.
# Tests can see the variables of this script, therefore only one stays. It has no type, because
# it later holds more than the name of the file.
param(
    [Parameter(Mandatory)] $WinSpaceRequest,
    [Parameter(Mandatory)][string] $Modules,
    [Parameter(Mandatory)][string] $SystemModules
)
& ([IO.Path]::Combine($PSScriptRoot, 'Enter-Space.ps1')) -Modules $Modules -SystemModules $SystemModules
Remove-Variable Modules, SystemModules

$WinSpaceRequest = & {
    param($File)
    $ErrorActionPreference = 'Stop'
    $request = [IO.File]::ReadAllText($File) | ConvertFrom-Json
    $state = @{ result = $request.result; files = [string[]] @($request.files); error = $null; config = $null; runs = @() }
    try {
        Import-Module Pester -Global
        if ((Get-Module Pester).Version.Major -ge 5) {
            $c = New-PesterConfiguration
            $c.Run.Path = $state.files
            $c.Run.PassThru = $true
            $c.Output.Verbosity = 'Detailed'
            $state.config = $c
        }
    }
    catch { $state.error = "Pester cannot be loaded: $($_.Exception.Message)" }
    $state
} $WinSpaceRequest

# Pester starts out here on purpose, so that tests do not inherit 'Stop' from above
if (-not $WinSpaceRequest.error) {
    try {
        if ($WinSpaceRequest.config) { $WinSpaceRequest.runs = @(Invoke-Pester -Configuration $WinSpaceRequest.config) }
        # Pester 4 does not say which file a test is from, so each file runs on its own
        else { $WinSpaceRequest.files.ForEach({ $WinSpaceRequest.runs += @{ file = $_; result = Invoke-Pester -Script $_ -PassThru } }) }
    }
    catch { $WinSpaceRequest.error = $_.Exception.Message }
}

& {
    param($State)
    function Get-ErrorText($Records) {
        (@(foreach ($e in $Records) { if ($e) { "$($e.Exception.Message)`n$($e.ScriptStackTrace)".Trim() } }) -join "`n`n")
    }
    $tests = @()
    $errors = @()
    if ($State.config) {
        foreach ($run in $State.runs) {
            $tests += @(foreach ($t in $run.Tests) {
                if ("$($t.Result)" -eq 'NotRun') { continue }
                $records = @($t.ErrorRecord)
                # A failed BeforeAll is recorded in the block, not in its tests
                $block = $t.Block
                while ("$($t.Result)" -eq 'Failed' -and -not (Get-ErrorText $records) -and $block) {
                    $records = @($block.ErrorRecord)
                    $block = $block.Parent
                }
                $target = @($records | Where-Object { $_ -and $_.TargetObject -is [Collections.IDictionary] -and $_.TargetObject['Line'] })[0]
                @{
                    file      = [string] $t.ScriptBlock.File
                    line      = [int] $t.ScriptBlock.StartPosition.StartLine
                    name      = [string] $t.ExpandedPath
                    result    = [string] $t.Result
                    duration  = [double] $t.Duration.TotalMilliseconds
                    message   = [string] (Get-ErrorText $records)
                    errorFile = [string] $(if ($target) { $target.TargetObject['File'] })
                    errorLine = [int] $(if ($target) { $target.TargetObject['Line'] })
                }
            })
            $errors += @(foreach ($c in $run.Containers) {
                $text = Get-ErrorText $c.ErrorRecord
                if ($text) { @{ file = [string] $c.Item; message = $text } }
            })
            # For example a failed AfterAll, although all tests have passed
            $errors += @(foreach ($b in $run.FailedBlocks) {
                $text = Get-ErrorText $b.ErrorRecord
                if ($text) { @{ file = [string] $b.BlockContainer.Item; message = "$($b.ExpandedPath): $text" } }
            })
        }
    }
    else {
        foreach ($run in $State.runs) {
            $tests += @(foreach ($t in $run.result.TestResult) {
                $line = 0
                if ("$($t.StackTrace)" -match ('(?i)' + [regex]::Escape($run.file) + ': line (\d+)')) { $line = [int] $Matches[1] }
                @{
                    file      = [string] $run.file
                    line      = 0
                    name      = (@("$($t.Describe)", "$($t.Context)", "$($t.Name)") | Where-Object { $_ }) -join '.'
                    result    = [string] $t.Result
                    duration  = [double] $t.Time.TotalMilliseconds
                    message   = "$($t.FailureMessage)`n$($t.StackTrace)".Trim()
                    errorFile = [string] $run.file
                    errorLine = $line
                }
            })
        }
    }
    [IO.File]::WriteAllText($State.result, (ConvertTo-Json @{ error = $State.error; tests = @($tests); errors = @($errors) } -Depth 4))
} $WinSpaceRequest
exit 0
