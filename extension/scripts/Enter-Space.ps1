#requires -Version 5.1
# Runs at the start of every PowerShell in a space. ASCII only: 5.1 reads UTF-8 without BOM as ANSI.
param(
    [Parameter(Mandatory)][string] $Modules,
    [Parameter(Mandatory)][string] $SystemModules,
    # Only in 5.1 with a list of system modules: names of all other modules, separated by |
    [string] $Load,
    [string] $Module,
    # Only in terminals: text for the prompt
    [string] $Label,
    # Only in tests: runs before Remove-Module
    [scriptblock] $BeforeRemoval
)
& {
    param($Modules, $SystemModules, $Load, $Module, $Label, $BeforeRemoval)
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
    # These commands would change modules of the computer. The lookup of commands is the only place
    # that also covers calls from modules, aliases and PowerShellGet\Install-Module. Own functions
    # and mocks with these names still work. See P02.
    $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($verb in 'Install', 'Update', 'Uninstall') { foreach ($noun in 'Module', 'Script', 'PSResource', 'Package') { $null = $names.Add("$verb-$noun") } }
    $sources = 'PowerShellGet', 'Microsoft.PowerShell.PSResourceGet', 'PackageManagement'
    $hint = 'is blocked in a space, because it would change modules of the computer. '
    if ($Label) { $hint += 'Use Install-SpaceModule <name> [version] for this space only, or name' } else { $hint += 'Name' }
    $hint += ' the module under powershell.dependencies in winspace.yaml.'
    # Pester only asks for the command to mock it. It must get the real one then.
    $isQuestion = { [Environment]::StackTrace -match 'CommandInvocationIntrinsics\.GetCommand' }
    $ExecutionContext.InvokeCommand.PostCommandLookupAction = {
        [Diagnostics.DebuggerHidden()] param($Name, $Lookup)
        $found = $Lookup.Command
        if ($found.CommandType -eq 'Alias') { $found = $found.ResolvedCommand }
        if ($BeforeRemoval -and $found -and $found.Name -eq 'Remove-Module') { & $BeforeRemoval }
        if ($found -and $names.Contains($found.Name) -and $sources -contains $found.ModuleName -and -not (& $isQuestion)) {
            $Lookup.CommandScriptBlock = [scriptblock]::Create("throw '$($found.Name) $hint'")
        }
    }.GetNewClosure()
    # 5.1 does not have the commands at all, because their module is not part of the space
    $ExecutionContext.InvokeCommand.CommandNotFoundAction = {
        [Diagnostics.DebuggerHidden()] param($Name, $Lookup)
        if ($names.Contains($Name) -and -not (& $isQuestion)) { $Lookup.CommandScriptBlock = [scriptblock]::Create("throw '$Name $hint'") }
    }.GetNewClosure()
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
        function global:Install-SpaceModule {
            <#
            .SYNOPSIS
            Loads a module from the PowerShell Gallery into this space. The next space does not have it.
            #>
            [CmdletBinding()]
            param([Parameter(Mandatory, Position = 0)][string] $Name, [Parameter(Position = 1)][Alias('RequiredVersion')][string] $Version)
            $ErrorActionPreference = 'Stop'
            $file = [IO.Path]::Combine($env:WINSPACE, 'requests', [guid]::NewGuid().ToString('N'))
            [IO.File]::WriteAllText("$file.new", (ConvertTo-Json @{ name = $Name; version = $Version }))
            [IO.File]::Move("$file.new", "$file.json")
            Write-Host "Loading $Name ..."
            # WinSpace removes the request when it begins to work on it
            $limit = [DateTime]::UtcNow.AddSeconds(30)
            while (-not [IO.File]::Exists("$file.answer")) {
                if ([DateTime]::UtcNow -gt $limit -and [IO.File]::Exists("$file.json")) {
                    [IO.File]::Delete("$file.json")
                    throw 'WinSpace does not answer. Is the space still running in VS Code?'
                }
                Start-Sleep -Milliseconds 200
            }
            $answer = [IO.File]::ReadAllText("$file.answer") | ConvertFrom-Json
            [IO.File]::Delete("$file.answer")
            if ($answer.PSObject.Properties['error']) { throw $answer.error }
            Import-Module $Name -Global
            foreach ($m in $answer.modules) { Write-Host "$($m.name) $($m.version)" }
            Write-Host 'Only in this space. To keep it, name it under powershell.dependencies in winspace.yaml.'
        }
        ${function:global:prompt} = [scriptblock]::Create("'[Space $Label] ' + `$PWD.ProviderPath + '> '")
    }
    if ($Module) { Import-Module $Module -Global -Force }
} $Modules $SystemModules $Load $Module $Label $BeforeRemoval
