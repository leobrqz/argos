param(
    [switch]$PurgeData
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$bin = Join-Path $root 'bin'

try {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    if ($key) {
        $raw = $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        $existing = [string]$raw
        $parts = @($existing.Split(';') | Where-Object { $_ -and $_.Trim().TrimEnd('\') -ine $bin.TrimEnd('\') })
        $updated = ($parts -join ';')
        if ($updated -ne $existing) {
            $kind = if ($raw -eq $null) { [Microsoft.Win32.RegistryValueKind]::ExpandString } else { $key.GetValueKind('Path') }
            $key.SetValue('Path', $updated, $kind)
            Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ArgosUninstallEnvironment {
    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);
    public static void Notify() {
        UIntPtr result;
        SendMessageTimeout(new IntPtr(0xffff), 0x001A, UIntPtr.Zero, "Environment", 2, 5000, out result);
    }
}
"@
            [ArgosUninstallEnvironment]::Notify()
        }
        $key.Close()
    }
} catch {
    Write-Warning "Não consegui remover o Argos do Path do usuário: $($_.Exception.Message)"
}

Remove-Item -LiteralPath (Join-Path $root 'app') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $root '.updates') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $bin -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $root 'install.log') -Force -ErrorAction SilentlyContinue

if ($PurgeData) {
    Remove-Item -LiteralPath (Join-Path $root 'data') -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host 'Argos removido, incluindo os dados locais.'
} else {
    Write-Host "Argos removido. Seus dados foram preservados em $(Join-Path $root 'data')."
    Write-Host 'Use -PurgeData para apagar também o histórico.'
}

Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
