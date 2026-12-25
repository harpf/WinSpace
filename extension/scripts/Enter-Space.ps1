#requires -Version 5.1
# Runs at the start of every PowerShell in a space. ASCII only: 5.1 reads UTF-8 without BOM as ANSI.
param(
    [Parameter(Mandatory)][string] $Modules,
    [Parameter(Mandatory)][string] $SystemModules,
    [string] $Module
)
& {
    param($Modules, $SystemModules, $Module)
    $ErrorActionPreference = 'Stop'
    if ($PSVersionTable.PSVersion.Major -eq 5) {
        # Before any other command: with an empty cache 5.1 searches all Windows modules, which
        # takes more than 10 seconds. See P14 in docs/problems.md.
        $core = [IO.Path]::Combine($PSHOME, 'Modules')
        Import-Module "$core\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1", "$core\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1" -Global
    }
    if ([Console]::IsOutputRedirected) {
        # WinSpace reads UTF-8. Without this, special characters arrive in the old encoding of Windows.
        [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    }
    # PowerShell has added the module folders of the computer by now. Only this removes them.
    $env:PSModulePath = $Modules + [IO.Path]::PathSeparator + $SystemModules
    if ($Module) { Import-Module $Module -Global -Force }
} $Modules $SystemModules $Module
