param([string] $Way = 'emit')
$ErrorActionPreference = 'Stop'
if ($Way -eq 'addtype') {
    $api = Add-Type -PassThru -Name Api -Namespace WinSpace -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr CreateJobObjectW(IntPtr a, IntPtr n);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetInformationJobObject(IntPtr j, int c, byte[] i, int l);
[DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(int a, bool i, int p);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
'@
}
else {
    $name = New-Object Reflection.AssemblyName 'WinSpaceGuard'
    $type = [AppDomain]::CurrentDomain.DefineDynamicAssembly($name, 'Run').DefineDynamicModule('m').DefineType('Api', 'Public,Class')
    foreach ($d in @(
            , @('CreateJobObjectW', [IntPtr], @([IntPtr], [IntPtr])),
            @('SetInformationJobObject', [bool], @([IntPtr], [int], [byte[]], [int])),
            @('OpenProcess', [IntPtr], @([int], [bool], [int])),
            @('AssignProcessToJobObject', [bool], @([IntPtr], [IntPtr])),
            @('CloseHandle', [bool], @(, [IntPtr])))) {
        if ($d.Count -eq 1) { $d = $d[0] }
        $m = $type.DefinePInvokeMethod($d[0], 'kernel32.dll', 'Public,Static,PinvokeImpl', 'Standard', $d[1], [Type[]] $d[2], 'Winapi', 'Unicode')
        $m.SetImplementationFlags('PreserveSig')
    }
    $api = $type.CreateType()
}
$job = $api::CreateJobObjectW([IntPtr]::Zero, [IntPtr]::Zero)
$info = New-Object byte[] 144
$info[17] = 0x20   # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000
if (-not $api::SetInformationJobObject($job, 9, $info, 144)) { throw 'SetInformationJobObject failed' }
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
    $p = $api::OpenProcess(0x0101, $false, [int] $line)
    $ok = $p -ne [IntPtr]::Zero -and $api::AssignProcessToJobObject($job, $p)
    if ($p -ne [IntPtr]::Zero) { $null = $api::CloseHandle($p) }
    [Console]::Out.WriteLine("$line $ok")
}
