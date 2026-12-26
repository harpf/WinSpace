<#
.SYNOPSIS
Returns the value of a setting, or all settings as an ordered dictionary.
#>
function Get-Setting {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [string] $Path,
        [string] $Name
    )
    $settings = [ordered]@{}
    # Without -Encoding, 5.1 reads files without a byte order mark as ANSI, but 7 as UTF-8
    foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8 -ErrorAction Stop) {
        if ($line -match '^\s*([^#=][^=]*?)\s*=\s*(.*?)\s*$') { $settings[$Matches[1]] = $Matches[2] }
    }
    if (-not $Name) { return $settings }
    if (-not $settings.Contains($Name)) { throw "The setting '$Name' does not exist in '$Path'." }
    $settings[$Name]
}

<#
.SYNOPSIS
Changes or adds a setting. Comments and all other lines stay as they are.
#>
function Set-Setting {
    [CmdletBinding(SupportsShouldProcess)]
    param(
        [Parameter(Mandatory)] [string] $Path,
        [Parameter(Mandatory)] [ValidatePattern('^[^\s#=]([^=\r\n]*[^\s=])?\z')] [string] $Name,
        [Parameter(Mandatory)] [AllowEmptyString()] [ValidatePattern('^[^\r\n]*\z')] [string] $Value
    )
    $lines = @(if (Test-Path -LiteralPath $Path) { Get-Content -LiteralPath $Path -Encoding UTF8 -ErrorAction Stop })
    $found = $false
    $lines = @(foreach ($line in $lines) {
        if ($line -match '^\s*([^#=][^=]*?)\s*=' -and $Matches[1] -eq $Name) {
            $found = $true
            "$Name = $Value"
        } else { $line }
    })
    if (-not $found) { $lines += "$Name = $Value" }
    if ($PSCmdlet.ShouldProcess($Path, "Set '$Name'")) {
        # Set-Content -Encoding UTF8 adds a byte order mark in 5.1, but not in 7
        $file = $PSCmdlet.GetUnresolvedProviderPathFromPSPath($Path)
        [IO.File]::WriteAllLines($file, [string[]] $lines, [Text.UTF8Encoding]::new($false))
    }
}

Export-ModuleMember -Function Get-Setting, Set-Setting
