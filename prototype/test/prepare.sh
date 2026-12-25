#!/bin/sh
# Baut Beispielprojekt und nachgebaute Gallery-Pakete in $1; erwartet Pester.nupkg dort schon in pkgs/
set -e
cd "$1"; rm -rf proj neu home src; mkdir -p proj/Demo proj/tests pkgs src home/spaces/99999999-deadbeef  # Rest eines toten Prozesses
pkg() { d="src/$1"; mkdir -p "$d"
  printf "@{ RootModule='%s.psm1'; ModuleVersion='%s'; GUID='%s'; FunctionsToExport='*' }" "$1" "$2" "$(cat /proc/sys/kernel/random/uuid)" > "$d/$1.psd1"
  printf "function Get-%s { '%s' }" "$(echo "$1" | tr -d .)" "$2" > "$d/$1.psm1"
  printf '<package xmlns="http://x/nuspec"><metadata><id>%s</id><version>%s</version><dependencies>%s</dependencies></metadata></package>' "$1" "$2" "$3" > "$d/$1.nuspec"
  rm -f "pkgs/$1.nupkg"; (cd "$d" && zip -qr "../../pkgs/$1.nupkg" .); }
pkg Dep 1.0.0 '<dependency id="Dep.Sub" version="[2.0.0, 3.0.0)"/>'
pkg Dep.Sub 2.0.0 ''
pkg Extra 3.0.0 ''
cat > proj/psspace.json <<'J'
{ "module": "Demo/Demo.psd1", "dependencies": { "Pester": "5.7.1" }, "env": { "MY": "äö" } }
J
cat > proj/Demo/Demo.psd1 <<'J'
@{ RootModule='Demo.psm1'; ModuleVersion='0.1.0'; GUID='7d1f7a1e-5a50-4b8c-9f0a-3f3f6d1f0001'; FunctionsToExport='*'
   RequiredModules=@(@{ModuleName='Dep';ModuleVersion='1.0.0'}, 'Microsoft.PowerShell.Utility') }
J
echo "function Get-Value { 'v1' }" > proj/Demo/Demo.psm1
cat > proj/tests/Demo.Tests.ps1 <<'J'
BeforeAll { Import-Module Demo }
Describe 'D' {
    It 'Modul und Abhaengigkeiten' { Get-Value | Should -Be 'v1'; Get-DepSub | Should -Be '2.0.0' }
    It 'nichts vom letzten Lauf' {
        foreach ($d in $env:APPDATA, $env:LOCALAPPDATA, $env:TEMP, $HOME) { Join-Path $d 'spur.txt' | Should -Not -Exist; Set-Content (Join-Path $d 'spur.txt') x }
    }
    It 'Host ist unsichtbar' { $env:LEAK | Should -BeNullOrEmpty; $env:MY | Should -Be 'äö'; @($env:PSModulePath -split [IO.Path]::PathSeparator).Count | Should -Be 2 }
    It 'gleich <x>' -ForEach @(@{x=1},@{x=1}) { $x | Should -Be 1 }
    It 'schlaegt fehl' { 1 | Should -Be 2 }
    It 'neutrale Voreinstellungen' { "$ErrorActionPreference|$ProgressPreference|$req$modules$c$out" | Should -Be 'Continue|Continue|' }
    It 'uebersprungen' -Skip { }
}
J
echo "Describe 'kaputt' { throw 'Discovery kaputt' }" > proj/tests/Bad.Tests.ps1
