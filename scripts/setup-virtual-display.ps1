<#
  Couch Stream: adds a virtual monitor so a game can run at a size your real monitor can't show,
  e.g. 1920x2160 so each half of a top/bottom split screen is a full 1920x1080 for one laptop.

  Uses the free, open-source Virtual Display Driver (github.com/VirtualDrivers/Virtual-Display-Driver).
  Run from an administrator PowerShell:

      powershell -ExecutionPolicy Bypass -File scripts\setup-virtual-display.ps1            # 1920x2160
      powershell -ExecutionPolicy Bypass -File scripts\setup-virtual-display.ps1 -Width 3840 -Height 1080   # side by side

  The host window can do all of this too (Virtual screen card). Remove it again from
  Settings > Apps > Virtual Display Driver.
#>
param(
  [int]$Width = 1920,
  [int]$Height = 2160,
  [int]$Refresh = 60
)
$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Run this from an administrator PowerShell (right-click PowerShell > Run as administrator).' -ForegroundColor Red
  exit 1
}

function Get-VirtualDisplayDevice {
  Get-PnpDevice -Class Display -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -like '*Virtual Display*' }
}

# 1. Install the driver if it is not there yet: the project's official installer, checked against a known hash.
#    (The winget package only contains the driver's control app, not the driver.)
if (-not (Get-VirtualDisplayDevice)) {
  $url = 'https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/25.5.2/Virtual.Display.Driver-v25.05.03-setup-x64.exe'
  $sha = 'CA10B85BABECFB636C85B3F04D2306968D4F940DD3DD35767F866207BFBA846E'
  $exe = Join-Path $env:TEMP 'Virtual.Display.Driver-v25.05.03-setup-x64.exe'
  Write-Host 'Downloading the Virtual Display Driver...'
  Invoke-WebRequest -Uri $url -OutFile $exe -UseBasicParsing
  if ((Get-FileHash $exe -Algorithm SHA256).Hash -ne $sha) {
    Write-Host 'The download is not the expected file, so it was not run.' -ForegroundColor Red
    exit 1
  }
  Write-Host 'Installing. Windows may ask "Would you like to install this device software?": click Install.'
  Start-Process -FilePath $exe -ArgumentList '/SILENT','/SUPPRESSMSGBOXES','/NORESTART' -Wait
  Start-Sleep -Seconds 5
}

# 1b. The driver inside that installer loads on Windows 10 but never shows a monitor (upstream issue #364).
#     The project's signed 24.12.24 driver works on Windows 10 and 11: put it on top.
$devs = @(Get-PnpDevice -ErrorAction SilentlyContinue | Where-Object { $_.HardwareID -contains 'Root\MttVDD' } | Sort-Object { $_.Status -ne 'OK' })
if ($devs.Count -eq 0) {
  Write-Host 'The driver did not show up. Install it by hand from github.com/VirtualDrivers/Virtual-Display-Driver/releases, then run this again.' -ForegroundColor Red
  exit 1
}
$version = ($devs[0] | Get-PnpDeviceProperty DEVPKEY_Device_DriverVersion -ErrorAction SilentlyContinue).Data
if ($version -ne '11.30.4.434') {
  $zipUrl = 'https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/24.12.24/Signed-Driver-v24.12.24-x64.zip'
  $zipSha = 'F93E7CE3D640C83C419B1B72D2C83B2D8E34D83E8B7BA11F3328A40D2DA82FA4'
  $zip = Join-Path $env:TEMP 'Signed-Driver-v24.12.24-x64.zip'
  Write-Host 'Downloading the Windows 10/11 driver (24.12.24)...'
  Invoke-WebRequest -Uri $zipUrl -OutFile $zip -UseBasicParsing
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $zipSha) {
    Write-Host 'The download is not the expected file, so it was not used.' -ForegroundColor Red
    exit 1
  }
  $drv = Join-Path $env:TEMP 'vdd-driver'
  Expand-Archive -LiteralPath $zip -DestinationPath $drv -Force
  Write-Host 'Installing it. If Windows asks "Would you like to install this device software?", click Install.'
  pnputil /add-driver (Join-Path $drv 'MttVDD.inf') /install | Out-Null
}
# A declined earlier install can leave a second, driverless device: keep only the working one.
$devs | Select-Object -Skip 1 | ForEach-Object { pnputil /remove-device $_.InstanceId | Out-Null }

# 2. Add the resolution to the driver's settings (a backup of the file is kept).
$settings = 'C:\VirtualDisplayDriver\vdd_settings.xml'
if (-not (Test-Path $settings)) {
  Write-Host "Settings file not found at $settings. Add ${Width}x${Height} with the driver's control app instead." -ForegroundColor Yellow
} else {
  [xml]$xml = Get-Content -Raw $settings
  $list = $xml.vdd_settings.resolutions
  $exists = $false
  foreach ($r in $list.resolution) {
    if ([int]$r.width -eq $Width -and [int]$r.height -eq $Height) { $exists = $true }
  }
  if ($exists) {
    Write-Host "${Width}x${Height} is already in the driver settings."
  } else {
    Copy-Item $settings "$settings.bak" -Force
    $node = $xml.CreateElement('resolution')
    foreach ($pair in @(@('width', $Width), @('height', $Height), @('refresh_rate', $Refresh))) {
      $e = $xml.CreateElement($pair[0]); $e.InnerText = [string]$pair[1]; [void]$node.AppendChild($e)
    }
    [void]$list.AppendChild($node)
    $xml.Save($settings)
    Write-Host "Added ${Width}x${Height} @ ${Refresh} Hz (backup: $settings.bak)."
  }
}

# 3. Restart the virtual adapter so it picks up the new list.
Write-Host 'Restarting the virtual display...'
Get-PnpDevice | Where-Object { $_.HardwareID -contains 'Root\MttVDD' } | ForEach-Object { pnputil /restart-device $_.InstanceId | Out-Null }
Start-Sleep -Seconds 6

# 4. Switch the virtual monitor to the new size.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Disp {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DISPLAY_DEVICE {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
    public int dmFields, dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput;
    public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels;
    public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
    public int dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool EnumDisplayDevices(string dev, int i, ref DISPLAY_DEVICE dd, int flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool EnumDisplaySettings(string dev, int mode, ref DEVMODE dm);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int ChangeDisplaySettingsEx(string dev, ref DEVMODE dm, IntPtr hwnd, int flags, IntPtr lParam);
}
"@
$target = $null
for ($i = 0; $i -lt 16; $i++) {
  $dd = New-Object Disp+DISPLAY_DEVICE
  $dd.cb = [Runtime.InteropServices.Marshal]::SizeOf($dd)
  if (-not [Disp]::EnumDisplayDevices($null, $i, [ref]$dd, 0)) { break }
  if ($dd.DeviceString -like '*Virtual Display*' -and ($dd.StateFlags -band 1)) { $target = $dd.DeviceName }
}
if (-not $target) {
  Write-Host 'The virtual monitor is not active yet. Open Settings > System > Display, choose "Extend these displays" for it, then run this again.' -ForegroundColor Yellow
  exit 0
}
$dm = New-Object Disp+DEVMODE
$dm.dmSize = [Runtime.InteropServices.Marshal]::SizeOf($dm)
[void][Disp]::EnumDisplaySettings($target, -1, [ref]$dm)
$dm.dmPelsWidth = $Width
$dm.dmPelsHeight = $Height
$dm.dmDisplayFrequency = $Refresh
$dm.dmFields = 0x80000 -bor 0x100000 -bor 0x400000  # width, height, frequency
$r = [Disp]::ChangeDisplaySettingsEx($target, [ref]$dm, [IntPtr]::Zero, 0x1, [IntPtr]::Zero)  # CDS_UPDATEREGISTRY
if ($r -eq 0) {
  Write-Host "Done: $target is now ${Width}x${Height}." -ForegroundColor Green
} else {
  Write-Host "Windows refused ${Width}x${Height} on $target (code $r). Pick it in Settings > System > Display instead." -ForegroundColor Yellow
}
Write-Host ''
Write-Host 'Next:'
Write-Host '  1. Move the game to the virtual screen (Win+Shift+Arrow) and run it borderless at that size.'
Write-Host '  2. In Couch Stream Host, set Capture to the virtual screen.'
Write-Host '  3. Optional: open "Play here" so this PC shows its own half full size on your real monitor.'
