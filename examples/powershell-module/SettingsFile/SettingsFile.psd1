@{
    RootModule           = 'SettingsFile.psm1'
    ModuleVersion        = '1.0.0'
    GUID                 = 'b0c1f0de-6f0b-4b0e-9a55-3d1c7a6f2e84'
    Author               = 'WinSpace contributors'
    Description          = 'Reads and writes text files with lines such as "name = value".'
    PowerShellVersion    = '5.1'
    CompatiblePSEditions = @('Desktop', 'Core')
    FunctionsToExport    = @('Get-Setting', 'Set-Setting')
    CmdletsToExport      = @()
    VariablesToExport    = @()
    AliasesToExport      = @()
}
