#requires -Version 5.1
# Runs a script or a text for the command line of WinSpace. ASCII only, see Enter-Space.ps1.
param(
    # File with the text to run. A file, because Windows changes quotes in arguments.
    [Parameter(Mandatory)][string] $WinSpaceRequest,
    [Parameter(Mandatory)][string] $Modules,
    [Parameter(Mandatory)][string] $SystemModules,
    [string] $Load,
    [string] $Module
)
& ([IO.Path]::Combine($PSScriptRoot, 'Enter-Space.ps1')) -Modules $Modules -SystemModules $SystemModules -Load $Load -Module $Module
Remove-Variable Modules, SystemModules, Load, Module
$global:LASTEXITCODE = 0
. ([scriptblock]::Create([IO.File]::ReadAllText($WinSpaceRequest)))
exit $LASTEXITCODE
