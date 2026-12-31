[Setup]
AppId=TalioWatchdog
AppName=Talio Watchdog
AppVersion=1.0.0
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
[Run]
Filename: "{app}\Talio Watchdog.exe"; Description: "Open Talio Watchdog to connect"; Flags: nowait postinstall skipifsilent
[Messages]
WelcomeLabel2=Installs Talio Watchdog for your Windows account. While connected it reports Talio status and can reopen Talio after an unexpected exit.%n%nYou can stop it from the tray or remove it in Windows Settings. It does not start at login or require administrator access.
