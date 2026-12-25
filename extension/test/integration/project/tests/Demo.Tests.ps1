Describe 'Demo' {
    It 'uses the module of the space' {
        Import-Module Demo
        Get-Demo | Should -Be 'ok'
        (Get-Module Demo).ModuleBase | Should -BeLike "$env:WINSPACE*"
        @(Get-Module Pester)[0].ModuleBase | Should -BeLike "$env:WINSPACE*"
        $ErrorActionPreference | Should -Be 'Continue'
    }
    It 'leaves no trace' {
        foreach ($folder in $env:TEMP, $env:APPDATA, $env:LOCALAPPDATA) {
            "$folder\trace.txt" | Should -Not -Exist
            Set-Content -LiteralPath "$folder\trace.txt" -Value x
        }
    }
    It 'fails' {
        Get-Demo | Out-Null
        1 | Should -Be 2
    }
    It 'is skipped' -Skip { }
}
