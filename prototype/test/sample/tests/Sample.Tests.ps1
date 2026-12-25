BeforeAll { Import-Module Sample -Force }
Describe 'Sample' {
    It 'laedt das Modul aus dem Space' {
        Get-Sample | Should -Be 'ok'
        (Get-Module Sample).ModuleBase | Should -BeLike "$env:PSSPACE*"
        (Get-Module Pester).ModuleBase | Should -BeLike "$env:PSSPACE*"
    }
    It 'findet keine Spur des letzten Laufs' {
        foreach ($d in $env:APPDATA, $env:LOCALAPPDATA, $env:TEMP, $HOME) {
            $d | Should -BeLike "$env:PSSPACE*"
            Join-Path $d 'spur.txt' | Should -Not -Exist
            Set-Content -LiteralPath (Join-Path $d 'spur.txt') -Value x
        }
    }
    It 'laeuft in der erwarteten Version' {
        "$($PSVersionTable.PSVersion.Major)" | Should -Be $env:EXPECT_MAJOR
    }
}
