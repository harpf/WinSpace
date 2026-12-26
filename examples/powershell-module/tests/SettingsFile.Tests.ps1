BeforeAll {
    # Loads the copy of the module in the fresh space, not one of this computer
    Import-Module SettingsFile -Force
    # "Muenchen" with an umlaut. Written like this because 5.1 reads this file as ANSI
    $city = "M$([char]0xFC)nchen"
}

Describe 'Get-Setting' {
    BeforeAll {
        $file = "$TestDrive/app.conf"
        [IO.File]::WriteAllText($file, "# Server`nhost = example.org`nport=8080`nquery = a=b`ncity = $city`n")
    }

    It 'returns the value of <name>' -ForEach @(
        @{ name = 'host'; value = 'example.org' }
        @{ name = 'port'; value = '8080' }
        @{ name = 'query'; value = 'a=b' }
    ) {
        Get-Setting -Path $file -Name $name | Should -Be $value
    }

    It 'reads umlauts in every version of PowerShell' {
        Get-Setting -Path $file -Name city | Should -Be $city
    }

    It 'returns all settings in their order' {
        (Get-Setting -Path $file).Keys -join ',' | Should -Be 'host,port,query,city'
    }

    It 'fails for an unknown setting' {
        { Get-Setting -Path $file -Name missing } | Should -Throw "*'missing' does not exist*"
    }
}

Describe 'Set-Setting' {
    BeforeEach {
        $file = "$TestDrive/new.conf"
        [IO.File]::WriteAllText($file, "# Server`nhost = old`n")
    }

    It 'changes a value and keeps the comment' {
        Set-Setting -Path $file -Name host -Value new
        Get-Content -LiteralPath $file | Should -Be '# Server', 'host = new'
    }

    It 'adds a missing setting' {
        Set-Setting -Path $file -Name city -Value $city
        Get-Setting -Path $file -Name city | Should -Be $city
        Get-Setting -Path $file -Name host | Should -Be 'old'
    }

    It 'creates the file with the same bytes in every version of PowerShell' {
        $created = "$TestDrive/created.conf"
        Set-Setting -Path $created -Name a -Value $city
        # "a" and no byte order mark, and two bytes for the umlaut
        $bytes = [IO.File]::ReadAllBytes($created)
        $bytes[0] | Should -Be 97
        $bytes.Count | Should -Be ("a = $city".Length + 1 + [Environment]::NewLine.Length)
    }

    It 'changes nothing with -WhatIf' {
        Set-Setting -Path $file -Name host -Value new -WhatIf
        Get-Setting -Path $file -Name host | Should -Be 'old'
    }
}
