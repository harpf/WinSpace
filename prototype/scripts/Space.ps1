#requires -Version 5.1
# Richtet einen frischen Space ein. Läuft in Windows PowerShell 5.1 und PowerShell 7.
param([Parameter(Mandatory)][string] $Request)

& {
    param($Request)
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    if ($PSVersionTable.PSVersion.Major -eq 5) {
        # Muss vor dem ersten Befehl stehen: Bei leerem Cache durchsucht 5.1 sonst alle Windows-Module (ueber 10 Sekunden).
        $core = [IO.Path]::Combine($PSHOME, 'Modules')
        Import-Module "$core\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1", "$core\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1" -Global
    }
    $req = [IO.File]::ReadAllText($Request) | ConvertFrom-Json
    $modules = Join-Path $req.space 'Modules'

    # PowerShell ergänzt beim Start Benutzer- und Systemordner. Erst hier lassen sie sich entfernen.
    $paths = @($modules, (Join-Path $PSHOME 'Modules'))
    if ($env:SystemRoot) { $paths += Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\Modules' }
    $env:PSModulePath = ($paths | Select-Object -Unique) -join [IO.Path]::PathSeparator

    function Read-Manifest([string] $Path) {
        try { Import-PowerShellDataFile -LiteralPath $Path }
        catch {
            Write-Warning "RequiredModules aus $(Split-Path $Path -Leaf) nicht lesbar, bitte in psspace.json unter dependencies eintragen. $($_.Exception.Message)"
            @{}
        }
    }

    # NuGet-Schreibweise: "1.0" und "[1.0,2.0)" ergeben 1.0, "[1.0]" ergibt 1.0, "(,2.0]" ergibt 2.0
    function Get-RangeVersion([string] $Range) {
        $parts = $Range.Trim('[', ']', '(', ')', ' ').Split(',') | ForEach-Object { $_.Trim() }
        $parts | Where-Object { $_ } | Select-Object -First 1
    }

    function Install-Package([string] $Name, [string] $Version) {
        $target = Join-Path $modules $Name
        $url = "$($req.gallery.TrimEnd('/'))/package/$Name"
        if ($Version -and $Version -ne 'latest') { $url += "/$Version" }
        $file = Join-Path $req.space "$Name.nupkg"
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $web = New-Object Net.WebClient
        try {
            if ($web.Proxy) { $web.Proxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials }
            $web.DownloadFile($url, $file)
        }
        catch { throw "$Name $Version konnte nicht geladen werden ($url): $($_.Exception.GetBaseException().Message)" }
        finally { $web.Dispose() }

        Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
        $root = [IO.Path]::GetFullPath($target) + [IO.Path]::DirectorySeparatorChar
        $zip = [IO.Compression.ZipFile]::OpenRead($file)
        try {
            $spec = $zip.Entries | Where-Object { $_.FullName -notmatch '[\\/]' -and $_.FullName -like '*.nuspec' } | Select-Object -First 1
            if (-not $spec) { throw "$Name ist kein gültiges Paket (nuspec fehlt)." }
            $reader = New-Object IO.StreamReader($spec.Open())
            try { $xml = [xml] $reader.ReadToEnd() } finally { $reader.Dispose() }
            foreach ($entry in $zip.Entries) {
                $rel = [Uri]::UnescapeDataString($entry.FullName).Replace('\', '/')
                if ($rel.EndsWith('/') -or $rel -match '^(_rels|package)/' -or $rel -eq '[Content_Types].xml' -or $rel -eq $spec.FullName) { continue }
                $dest = [IO.Path]::GetFullPath((Join-Path $target $rel))
                if (-not $dest.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw "Unsicherer Pfad im Paket ${Name}: $rel" }
                $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest)
            }
        }
        finally { $zip.Dispose() }
        [IO.File]::Delete($file)

        $got = $xml.SelectSingleNode("//*[local-name()='metadata']/*[local-name()='version']").InnerText
        Write-Host "  + $Name $got" -ForegroundColor DarkGray
        foreach ($d in $xml.SelectNodes("//*[local-name()='dependency']")) {
            [pscustomobject]@{ Name = $d.GetAttribute('id'); Version = Get-RangeVersion $d.GetAttribute('version') }
        }
    }

    function Install-All($Wanted) {
        $queue = New-Object Collections.Queue
        foreach ($w in $Wanted) { $queue.Enqueue($w) }
        while ($queue.Count) {
            $w = $queue.Dequeue()
            if ($w.Name -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { throw "Ungültiger Modulname: $($w.Name)" }
            # Schon im Space, oder Bestandteil von PowerShell bzw. Windows
            if (Test-Path -LiteralPath (Join-Path $modules $w.Name)) { continue }
            if (-not $w.Pinned -and ($paths | Where-Object { Test-Path -LiteralPath (Join-Path $_ $w.Name) })) { continue }
            Install-Package $w.Name $w.Version | ForEach-Object { $queue.Enqueue($_) }
        }
    }

    function Initialize-Space {
        $wanted = @()
        foreach ($d in $req.dependencies) { $wanted += [pscustomobject]@{ Name = $d.name; Version = $d.version; Pinned = $true } }
        if ($req.module -like '*.psd1') {
            foreach ($r in @((Read-Manifest $req.module).RequiredModules)) {
                if (-not $r) { continue }
                if ($r -is [string]) { $wanted += [pscustomobject]@{ Name = $r; Version = 'latest' } }
                else {
                    $v = @($r.RequiredVersion, $r.ModuleVersion, $r.MaximumVersion, 'latest') | Where-Object { $_ } | Select-Object -First 1
                    $wanted += [pscustomobject]@{ Name = $r.ModuleName; Version = $v }
                }
            }
        }
        if ($wanted) {
            Write-Host 'Lade Abhängigkeiten in den leeren Space ...' -ForegroundColor DarkGray
            Install-All $wanted
        }
    }

    if ($req.mode -eq 'test') {
        try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { Write-Verbose 'Keine Konsole' }
        $run = @{ result = $req.result; config = $null; error = $null }
        try {
            Initialize-Space
            Import-Module Pester -MinimumVersion 5.0 -Global
            $c = New-PesterConfiguration
            $c.Run.Path = [string[]] @($req.tests)
            $c.Run.PassThru = $true
            $c.Output.Verbosity = 'Detailed'
            $run.config = $c
        }
        catch {
            Write-Host ($_ | Out-String) -ForegroundColor Red
            $run.error = $_.Exception.Message
        }
        $global:PSSpaceRun = $run
        return
    }

    # --- Terminal ---
    # Install-Module schreibt immer in das echte Benutzerprofil, deshalb wird es im Space umgelenkt.
    $state = @{ InstallAll = ${function:Install-All}; InstallPackage = ${function:Install-Package}; Range = ${function:Get-RangeVersion}; Req = $req; Modules = $modules; Paths = $paths }
    $global:PSSpace = $state
    function global:Install-SpaceModule {
        <# .SYNOPSIS Lädt ein Modul samt Abhängigkeiten nur in diesen Space. #>
        param([Parameter(Mandatory, Position = 0)][string] $Name, [Parameter(Position = 1)][Alias('RequiredVersion')][string] $Version = 'latest')
        $ErrorActionPreference = 'Stop'
        $ProgressPreference = 'SilentlyContinue'
        $req = $PSSpace.Req; $modules = $PSSpace.Modules; $paths = $PSSpace.Paths
        ${function:Install-Package} = $PSSpace.InstallPackage
        ${function:Get-RangeVersion} = $PSSpace.Range
        ${function:Install-All} = $PSSpace.InstallAll
        Install-All @([pscustomobject]@{ Name = $Name; Version = $Version; Pinned = $true })
    }
    function global:Install-Module { throw 'In diesem Space bitte Install-SpaceModule <Name> [Version] verwenden. Install-Module würde in dein Benutzerprofil schreiben.' }
    function global:Install-PSResource { throw 'In diesem Space bitte Install-SpaceModule <Name> [Version] verwenden. Install-PSResource würde in dein Benutzerprofil schreiben.' }

    $label = 'PS {0}.{1}' -f $PSVersionTable.PSVersion.Major, $PSVersionTable.PSVersion.Minor
    ${function:global:prompt} = [scriptblock]::Create("'[Space $label] ' + `$PWD.Path + '> '")
    try {
        Initialize-Space
        Import-Module $req.module -Global -Force
        $name = [IO.Path]::GetFileNameWithoutExtension($req.module)
        Write-Host "Space bereit: PowerShell $($PSVersionTable.PSVersion), Modul $name geladen." -ForegroundColor Green
        Write-Host 'Nach Codeänderungen: Strg+Alt+R startet einen neuen, leeren Space.' -ForegroundColor DarkGray
    }
    catch { Write-Host "Space nicht vollständig: $($_.Exception.Message)" -ForegroundColor Red }
} $Request

# Pester startet bewusst hier außen: Tests sehen so weder Hilfsvariablen noch 'Stop' von oben.
if ($PSSpaceRun) {
    if ($PSSpaceRun.config) {
        try { $PSSpaceRun.pester = Invoke-Pester -Configuration $PSSpaceRun.config }
        catch { $PSSpaceRun.error = $_.Exception.Message }
    }
    & {
        $r = $PSSpaceRun.pester
        $out = @{ error = $PSSpaceRun.error; tests = @(); files = @() }
        if ($r) {
            $out.tests = @(foreach ($t in $r.Tests) {
                    if ($t.Result -eq 'NotRun') { continue }
                    @{
                        file     = [string] $t.ScriptBlock.File
                        line     = [int] $t.ScriptBlock.StartPosition.StartLine
                        name     = [string] $t.ExpandedPath
                        result   = [string] $t.Result
                        duration = [double] $t.Duration.TotalMilliseconds
                        message  = [string] (@($t.ErrorRecord | ForEach-Object { "$($_.Exception.Message)`n$($_.ScriptStackTrace)" }) -join "`n`n")
                    }
                })
            $out.files = @(foreach ($f in $r.Containers) {
                    if ($f.Result -eq 'Failed' -and $f.ErrorRecord) {
                        @{ file = [string] $f.Item; message = [string] (@($f.ErrorRecord | ForEach-Object { $_.Exception.Message }) -join "`n") }
                    }
                })
        }
        [IO.File]::WriteAllText($PSSpaceRun.result, (ConvertTo-Json $out -Depth 5))
    }
    exit [int] (-not $PSSpaceRun.pester -or $PSSpaceRun.pester.Result -ne 'Passed')
}
