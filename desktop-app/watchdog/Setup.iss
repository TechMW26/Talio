[Setup]
AppId=TalioWatchdog
AppName=Talio Watchdog
AppVersion=1.1.0
AppPublisher=MW FutureTech
DefaultDirName={localappdata}\Programs\Talio Watchdog
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=out
OutputBaseFilename=Talio-Watchdog-Setup
SetupIconFile=Watchdog.ico
UninstallDisplayIcon={app}\Talio Watchdog.exe
AppMutex=Local\TalioWatchdogV1
WizardStyle=modern
[Files]
Source: "Talio Watchdog.exe"; DestDir: "{app}"; Flags: ignoreversion
[Icons]
Name: "{userprograms}\Talio Watchdog"; Filename: "{app}\Talio Watchdog.exe"
Name: "{userstartup}\Talio Watchdog"; Filename: "{app}\Talio Watchdog.exe"; Parameters: "--sign-in"; Comment: "Reconnect Talio Watchdog when you sign in to Windows"
[UninstallDelete]
Type: files; Name: "{localappdata}\Talio Watchdog\pairing.bin"
Type: files; Name: "{localappdata}\Talio Watchdog\pairing.bin.tmp"
Type: dirifempty; Name: "{localappdata}\Talio Watchdog"
[Run]
Filename: "{app}\Talio Watchdog.exe"; Description: "Open Talio Watchdog to connect"; Flags: nowait postinstall skipifsilent
[Messages]
WelcomeLabel2=Installs Talio Watchdog and adds it to Startup for your Windows account. After you connect, it remembers this pairing and starts in the system tray at sign-in. It reports Talio status and can reopen Talio after an unexpected exit.%n%nStop it from the tray, manage Startup in Windows Settings, or uninstall it to remove the pairing and shortcut. No administrator access is needed.
