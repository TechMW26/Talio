$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
Add-Type -AssemblyName System.Drawing
# Package the existing Talio tray silhouette as a black-on-white Windows icon.
$glyph = [System.Drawing.Bitmap]::new((Resolve-Path '../build/trayIconTemplate@2x.png').Path)
$img = [System.Drawing.Bitmap]::new(64,64)
$canvas = [System.Drawing.Graphics]::FromImage($img)
$canvas.Clear([System.Drawing.Color]::White)
$canvas.DrawImage($glyph, 7,7,50,50)
$canvas.Dispose()
for ($x=0;$x -lt 64;$x++) {
  for ($y=0;$y -lt 64;$y++) {
    $pixel = $img.GetPixel($x,$y)
    $gray = [Math]::Max(0, [int]$pixel.R * 2 - 255)
    $img.SetPixel($x,$y,[System.Drawing.Color]::FromArgb($gray,$gray,$gray))
  }
}
$icon = [System.Drawing.Icon]::FromHandle($img.GetHicon())
$stream = [IO.File]::Create((Join-Path $PSScriptRoot 'Watchdog.ico'))
try { $icon.Save($stream) } finally { $stream.Dispose(); $icon.Dispose(); $img.Dispose(); $glyph.Dispose() }
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$refs = '/r:System.Net.Http.dll,System.Drawing.dll,System.Windows.Forms.dll,System.Security.dll'
& $compiler /nologo /target:winexe /platform:x64 /win32icon:Watchdog.ico $refs '/out:Talio Watchdog.exe' TalioWatchdog.cs
if ($LASTEXITCODE) { throw 'Compile failed' }
& $compiler /nologo /platform:x64 $refs /main:Verify /out:Verify.exe TalioWatchdog.cs Verify.cs
if ($LASTEXITCODE) { throw 'Test compile failed' }
$iscc = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe'
& $iscc Setup.iss
if ($LASTEXITCODE) { throw 'Installer build failed' }
$setup = 'out\Talio-Watchdog-Setup.exe'
$install = Join-Path $env:RUNNER_TEMP 'WatchdogSmoke'
$exe = Join-Path $install 'Talio Watchdog.exe'
if (Test-Path $install) { throw 'Expected an empty test location' }
$shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'Talio Watchdog.lnk'
$pairing = Join-Path $env:LOCALAPPDATA 'Talio Watchdog\pairing.bin'
if ((Test-Path $shortcut) -or (Test-Path $pairing)) { throw 'Expected a clean Windows test profile' }
$result = Start-Process $setup -ArgumentList "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /DIR=""$install""" -Wait -PassThru
if ($result.ExitCode -or (Get-FileHash $exe).Hash -ne (Get-FileHash 'Talio Watchdog.exe').Hash) { throw 'Install failed' }
if (!(Test-Path $shortcut)) { throw 'No Startup shortcut' }
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if ($link.TargetPath -ne $exe -or $link.Arguments -ne '--sign-in') { throw 'Invalid Startup shortcut' }
& .\Verify.exe $exe
if ($LASTEXITCODE) { throw 'Smoke tests failed' }
$result = Start-Process (Join-Path $install 'unins000.exe') -ArgumentList '/VERYSILENT /NORESTART' -Wait -PassThru
if ($result.ExitCode -or (Test-Path $exe) -or (Test-Path $shortcut) -or (Test-Path $pairing)) { throw 'Uninstall failed' }
Get-FileHash $setup | Format-List
