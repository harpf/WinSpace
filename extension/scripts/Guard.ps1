#requires -Version 5.1
# Keeps the processes of a space together. Reads process IDs, adds each process to a job object of Windows
# and answers "<id> True" or "<id> False". Windows ends all processes in the job, and everything they have
# started, as soon as this script ends, no matter why. See P20 in docs/problems.md.
# ASCII only, see Enter-Space.ps1. No commands, only .NET: with an empty cache the first command takes
# seconds, see P14.
$ErrorActionPreference = 'Stop'
# Same as [DllImport] in C#, but without a compiler and without files
$type = [AppDomain]::CurrentDomain.DefineDynamicAssembly([Reflection.AssemblyName]::new('WinSpaceGuard'), 'Run').DefineDynamicModule('Guard').DefineType('Job', 'Public,Class')
$functions = @{
    CreateJobObjectW         = [IntPtr], [Type[]] ([IntPtr], [IntPtr])
    SetInformationJobObject  = [bool], [Type[]] ([IntPtr], [int], [byte[]], [int])
    AssignProcessToJobObject = [bool], [Type[]] ([IntPtr], [IntPtr])
}
foreach ($name in $functions.Keys) {
    $method = $type.DefinePInvokeMethod($name, 'kernel32.dll', 'Public,Static,PinvokeImpl', 'Standard', $functions[$name][0], $functions[$name][1], 'Winapi', 'Unicode')
    $method.SetImplementationFlags('PreserveSig')
}
$api = $type.CreateType()
$job = $api::CreateJobObjectW([IntPtr]::Zero, [IntPtr]::Zero)
if ($job -eq [IntPtr]::Zero) { throw 'Windows did not create a job object.' }
# JOBOBJECT_EXTENDED_LIMIT_INFORMATION for x64: 144 bytes, LimitFlags at 16.
# JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE is 0x2000.
$limits = [byte[]]::new(144)
$limits[17] = 0x20
if (-not $api::SetInformationJobObject($job, 9, $limits, $limits.Length)) { throw 'Windows did not accept the settings of the job object.' }
[Console]::Out.WriteLine('ready')
# The input also closes if WinSpace itself ends without cleaning up
while ($null -ne ($line = [Console]::In.ReadLine())) {
    $ok = $false
    try { $ok = $api::AssignProcessToJobObject($job, [Diagnostics.Process]::GetProcessById([int] $line).Handle) }
    catch { $ok = $false } # already ended
    [Console]::Out.WriteLine("$line $ok")
}
