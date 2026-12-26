#requires -Version 5.1
# Runs at the start of every PowerShell in a space. ASCII only: 5.1 reads UTF-8 without BOM as ANSI.
param(
    [Parameter(Mandatory)][string] $Modules,
    [Parameter(Mandatory)][string] $SystemModules,
    # Only in 5.1 with a list of system modules: names of all other modules, separated by |
    [string] $Load,
    [string] $Module,
    # Only in terminals: text for the prompt
    [string] $Label
)
& {
    param($Modules, $SystemModules, $Load, $Module, $Label)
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
    if ($Load) {
        # 5.1 would find the commands of every module of Windows, also of those that are not in
        # PSModulePath. Without automatic loading only what is loaded here exists. See P16.
        $global:PSModuleAutoLoadingPreference = 'None'
        foreach ($name in $Load.Split('|')) { Import-Module $name -Global }
    }
    if ($Label) {
        if ($PSVersionTable.PSVersion.Major -eq 5) {
            # Editing, colors and history of the command line. It comes with Windows, but not in the
            # folder of the system modules. Only the version of Windows, not one installed later.
            # The history itself is in the space.
            $edit = [IO.Path]::Combine($env:ProgramFiles, 'WindowsPowerShell', 'Modules', 'PSReadLine', '2.0.0', 'PSReadLine.psd1')
            if (Test-Path -LiteralPath $edit) { Import-Module $edit -Global -ErrorAction SilentlyContinue }
        }
        ${function:global:prompt} = [scriptblock]::Create("'[Space $Label] ' + `$PWD.ProviderPath + '> '")
    }
    if ($Module) { Import-Module $Module -Global -Force }
} $Modules $SystemModules $Load $Module $Label
