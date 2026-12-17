; Installateur Windows de ZraNexus (Inno Setup 6). Compilé par construire.ps1 :
;   ISCC.exe /DVersion=1.0.0 zranexus.iss
;
; Installe :
;   {app}\ZraNexus.exe (+ _internal\)      serveur : API, interface web, ping des équipements
;   {app}\pgsql\                           PostgreSQL 16 (service « ZraNexus-DB », local uniquement, port 5433)
;   {app}\service\ZraNexus-service.exe     WinSW : service « ZraNexus » (démarrage automatique)
; Données (conservées entre les mises à jour) : %ProgramData%\ZraNexus

#ifndef Version
  #define Version "1.0.0"
#endif
#define Construction "..\construction"

[Setup]
AppId={{707D1CD1-CF9B-4120-901F-DF554BEAA3D5}
AppName=ZraNexus
AppVersion={#Version}
AppVerName=ZraNexus {#Version}
AppPublisher=ZraNexus
VersionInfoVersion={#Version}
DefaultDirName={autopf}\ZraNexus
DefaultGroupName=ZraNexus
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SetupIconFile=..\..\zranexus.ico
UninstallDisplayIcon={app}\ZraNexus.exe
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
OutputDir=..\sortie
OutputBaseFilename=ZraNexus-Setup-{#Version}
CloseApplications=no

[Languages]
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"

[Tasks]
Name: "bureau"; Description: "Créer un raccourci sur le bureau"; GroupDescription: "Raccourcis :"

[Files]
Source: "{#Construction}\dist\ZraNexus\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Construction}\pgsql\*"; DestDir: "{app}\pgsql"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\outils\WinSW-x64.exe"; DestDir: "{app}\service"; DestName: "ZraNexus-service.exe"; Flags: ignoreversion
Source: "ZraNexus-service.xml"; DestDir: "{app}\service"; Flags: ignoreversion
; Runtime Visual C++ 2015-2022 : requis par PostgreSQL, absent d'un Windows neuf
Source: "..\outils\vc_redist.x64.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall

[INI]
Filename: "{app}\ZraNexus.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:{code:PortWeb}/"
Filename: "{app}\ZraNexus.url"; Section: "InternetShortcut"; Key: "IconFile"; String: "{app}\ZraNexus.exe"
Filename: "{app}\ZraNexus.url"; Section: "InternetShortcut"; Key: "IconIndex"; String: "0"

[Icons]
Name: "{group}\ZraNexus"; Filename: "{app}\ZraNexus.url"; IconFilename: "{app}\ZraNexus.exe"
Name: "{group}\Journaux de ZraNexus"; Filename: "{commonappdata}\ZraNexus\journaux"
Name: "{group}\Désinstaller ZraNexus"; Filename: "{uninstallexe}"
Name: "{autodesktop}\ZraNexus"; Filename: "{app}\ZraNexus.url"; IconFilename: "{app}\ZraNexus.exe"; Tasks: bureau

[Run]
Filename: "http://localhost:{code:PortWeb}/"; Description: "Ouvrir ZraNexus dans le navigateur"; Flags: postinstall shellexec nowait skipifsilent

[UninstallRun]
Filename: "{sys}\net.exe"; Parameters: "stop ZraNexus"; Flags: runhidden waituntilterminated; RunOnceId: "ArretServeur"
Filename: "{app}\service\ZraNexus-service.exe"; Parameters: "uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "SuppressionServeur"
Filename: "{sys}\net.exe"; Parameters: "stop ZraNexus-DB"; Flags: runhidden waituntilterminated; RunOnceId: "ArretBase"
Filename: "{app}\pgsql\bin\pg_ctl.exe"; Parameters: "unregister -N ZraNexus-DB"; Flags: runhidden waituntilterminated; RunOnceId: "SuppressionBase"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""ZraNexus"""; Flags: runhidden waituntilterminated; RunOnceId: "SuppressionParefeu"

[UninstallDelete]
Type: files; Name: "{app}\installation.log"
Type: files; Name: "{app}\ZraNexus.url"

[Code]
var
  PageConfig: TInputQueryWizardPage;
  ConfigExistante: Boolean;

function FichierConfig: String;
begin
  Result := ExpandConstant('{commonappdata}\ZraNexus\zranexus.env');
end;

{ Port lu dans la configuration existante (mise à jour) }
function PortExistant: String;
var
  Lignes: TArrayOfString;
  I: Integer;
begin
  Result := '8080';
  if LoadStringsFromFile(FichierConfig, Lignes) then
    for I := 0 to GetArrayLength(Lignes) - 1 do
      if Pos('ZRANEXUS_PORT=', Lignes[I]) = 1 then
        Result := Trim(Copy(Lignes[I], 15, 10));
end;

function PortWeb(Param: String): String;
begin
  if ConfigExistante then
    Result := PortExistant
  else
    Result := Trim(PageConfig.Values[0]);
end;

procedure InitializeWizard;
begin
  ConfigExistante := FileExists(FichierConfig);
  PageConfig := CreateInputQueryPage(wpSelectDir,
    'Configuration du serveur',
    'Port d''accès et compte administrateur',
    'Les utilisateurs du réseau ouvriront ZraNexus à l''adresse http://<nom-de-ce-serveur>:<port>/. ' +
    'Le compte administrateur sert à la première connexion ; les autres comptes se créent ensuite dans « Gestion des comptes ».');
  PageConfig.Add('Port web :', False);
  PageConfig.Add('Identifiant de l''administrateur :', False);
  PageConfig.Add('Mot de passe (8 caractères minimum) :', True);
  PageConfig.Add('Confirmer le mot de passe :', True);
  PageConfig.Values[0] := '8080';
  PageConfig.Values[1] := 'admin';
end;

{ Mise à jour : configuration et comptes conservés, la page de configuration est inutile }
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := ConfigExistante and (PageID = PageConfig.ID);
end;

// Vrai si un programme écoute déjà sur ce port TCP
function PortOccupe(Port: Integer): Boolean;
var
  Code: Integer;
begin
  Result := Exec(ExpandConstant('{cmd}'), '/C "netstat -an -p TCP | findstr /R /C:":' + IntToStr(Port) + ' .*LISTENING" >nul"',
                 '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Port: Integer;
begin
  Result := True;
  if CurPageID = PageConfig.ID then
  begin
    Port := StrToIntDef(Trim(PageConfig.Values[0]), 0);
    if (Port < 1) or (Port > 65535) then
    begin
      MsgBox('Le port doit être un nombre entre 1 et 65535 (par exemple 8080).', mbError, MB_OK);
      Result := False;
    end
    else if PortOccupe(Port) then
    begin
      MsgBox('Le port ' + IntToStr(Port) + ' est déjà utilisé par un autre programme sur ce serveur.' + #13#10 +
             'Choisissez-en un autre (par exemple 8088).', mbError, MB_OK);
      Result := False;
    end
    else if Trim(PageConfig.Values[1]) = '' then
    begin
      MsgBox('Indiquez l''identifiant de l''administrateur.', mbError, MB_OK);
      Result := False;
    end
    else if Length(PageConfig.Values[2]) < 8 then
    begin
      MsgBox('Le mot de passe doit contenir au moins 8 caractères.', mbError, MB_OK);
      Result := False;
    end
    else if PageConfig.Values[2] <> PageConfig.Values[3] then
    begin
      MsgBox('Les deux mots de passe ne correspondent pas.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

function ServiceExiste(Nom: String): Boolean;
var
  Code: Integer;
begin
  Result := Exec(ExpandConstant('{sys}\sc.exe'), 'query ' + Nom, '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

procedure ArreterService(Nom: String);
var
  Code: Integer;
begin
  if ServiceExiste(Nom) then
    Exec(ExpandConstant('{sys}\net.exe'), 'stop ' + Nom, '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

{ Mise à jour : les fichiers du serveur et de PostgreSQL doivent être libérés avant d'être remplacés }
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  ArreterService('ZraNexus');
  ArreterService('ZraNexus-DB');
  Result := '';
end;

// Dernières lignes du journal d'installation, pour afficher la cause d'un échec sans avoir à ouvrir le fichier
function FinDuJournal(Journal: String): String;
var
  Lignes: TArrayOfString;
  I, Debut: Integer;
begin
  Result := '';
  if not LoadStringsFromFile(Journal, Lignes) then
    Exit;
  Debut := GetArrayLength(Lignes) - 12;
  if Debut < 0 then
    Debut := 0;
  for I := Debut to GetArrayLength(Lignes) - 1 do
    if Trim(Lignes[I]) <> '' then
      Result := Result + Lignes[I] + #13#10;
end;

// Lance une commande en consignant sa sortie dans installation.log (dossier du programme) ; False en cas d'échec
function Etape(Libelle, Programme, Parametres: String): Boolean;
var
  Code: Integer;
  Journal: String;
begin
  WizardForm.StatusLabel.Caption := Libelle;
  Journal := ExpandConstant('{app}\installation.log');
  SaveStringToFile(Journal, #13#10 + '> ' + Libelle + #13#10, True);
  Result := Exec(ExpandConstant('{cmd}'), '/C ""' + Programme + '" ' + Parametres + ' >> "' + Journal + '" 2>&1"',
                 ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
  if not Result then
    MsgBox(Libelle + ' : échec (code ' + IntToStr(Code) + ').' + #13#10 + #13#10 +
           FinDuJournal(Journal) + #13#10 + 'Journal complet : ' + Journal, mbError, MB_OK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  FichierAdmin, Parametres, Port: String;
  Comptes: TArrayOfString;
  Code: Integer;
begin
  if CurStep <> ssPostInstall then
    Exit;

  // Runtime Visual C++ : 0 = installé, 1638 = version égale ou plus récente déjà présente, 3010 = redémarrage conseillé
  WizardForm.StatusLabel.Caption := 'Installation du runtime Visual C++…';
  if not Exec(ExpandConstant('{tmp}\vc_redist.x64.exe'), '/install /quiet /norestart', '', SW_HIDE, ewWaitUntilTerminated, Code)
     or not ((Code = 0) or (Code = 1638) or (Code = 3010)) then
  begin
    MsgBox('L''installation du runtime Visual C++ a échoué (code ' + IntToStr(Code) + ').' + #13#10 +
           'Installez « Microsoft Visual C++ Redistributable 2015-2022 (x64) » puis relancez cet installateur.', mbError, MB_OK);
    Exit;
  end;

  Parametres := 'configurer --service';
  if not ConfigExistante then
  begin
    { identifiants transmis par fichier temporaire (supprimé par ZraNexus.exe), jamais en ligne de commande }
    FichierAdmin := ExpandConstant('{tmp}\admin.txt');
    SetArrayLength(Comptes, 2);
    Comptes[0] := Trim(PageConfig.Values[1]);
    Comptes[1] := PageConfig.Values[2];
    SaveStringsToUTF8File(FichierAdmin, Comptes, False);
    Parametres := Parametres + ' --port ' + Trim(PageConfig.Values[0]) + ' --admin-fichier "' + FichierAdmin + '"';
  end;
  if not Etape('Préparation de la base de données…', ExpandConstant('{app}\ZraNexus.exe'), Parametres) then
    Exit;

  if not ServiceExiste('ZraNexus') then
    if not Etape('Installation du service ZraNexus…', ExpandConstant('{app}\service\ZraNexus-service.exe'), 'install') then
      Exit;
  Etape('Démarrage du service ZraNexus…', ExpandConstant('{sys}\net.exe'), 'start ZraNexus');

  { Accès depuis les autres postes du réseau (profils domaine et privé) }
  Port := PortWeb('');
  { ancienne règle éventuelle (absente à la première installation : échec normal, ignoré) }
  Exec(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall delete rule name="ZraNexus"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Etape('Ouverture du port ' + Port + ' dans le pare-feu…', ExpandConstant('{sys}\netsh.exe'),
        'advfirewall firewall add rule name="ZraNexus" dir=in action=allow protocol=TCP localport=' + Port + ' profile=domain,private');
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and DirExists(ExpandConstant('{commonappdata}\ZraNexus')) then
    if MsgBox('Supprimer aussi toutes les données de ZraNexus (base de données, plans, icônes, configuration) ?' + #13#10 + #13#10 +
              'Choisissez « Non » pour les conserver (réinstallation ou mise à jour ultérieure).',
              mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      DelTree(ExpandConstant('{commonappdata}\ZraNexus'), True, True, True);
end;
