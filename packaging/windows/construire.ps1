# Fabrique l'installateur Windows de ZraNexus : packaging\sortie\ZraNexus-Setup-<version>.exe
#
#   powershell -ExecutionPolicy Bypass -File packaging\windows\construire.ps1 -Version 1.0.0
#
# Prérequis (une seule fois) : Node.js, Python 3.13, et dans packaging\outils\ :
#   postgresql-16.15-1-windows-x64-binaries.zip, WinSW-x64.exe, InnoSetup6\ISCC.exe,
#   vc_redist.x64.exe (https://aka.ms/vs/17/release/vc_redist.x64.exe, signé Microsoft)
# Le venv backend\.venv-build est créé automatiquement s'il manque.
# Si ce fichier disparaît après une exécution (antivirus), le restaurer avec : git checkout -- packaging/windows/construire.ps1
param([string]$Version = "1.0.0")

$ErrorActionPreference = "Stop"
$Racine = (Resolve-Path "$PSScriptRoot\..\..").Path
$Outils = "$Racine\packaging\outils"
$Construction = "$Racine\packaging\construction"
$VersionPostgres = "16.15"

function Etape($Texte) { Write-Host "`n=== $Texte ===" -ForegroundColor Cyan }
function Verifier($Message) { if ($LASTEXITCODE -ne 0) { throw $Message } }

# PATH réduit : PyInstaller ne doit pas ramasser des DLL étrangères (JRE, autres Python…)
$env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\Wbem;" + (Split-Path (Get-Command node).Source) + ";" + (Split-Path (Get-Command python).Source)
Remove-Item Env:PYTHONPATH -ErrorAction SilentlyContinue

Etape "Interface React"
Push-Location "$Racine\frontend"
npm run build; Verifier "échec du build de l'interface"
Pop-Location

Etape "Environnement Python de fabrication"
$Python = "$Racine\backend\.venv-build\Scripts\python.exe"
if (-not (Test-Path $Python)) {
    python -m venv "$Racine\backend\.venv-build"; Verifier "création du venv impossible"
    & $Python -m pip install --upgrade pip; Verifier "pip"
    & $Python -m pip install -r "$Racine\backend\requirements.txt" pyinstaller==6.16.0; Verifier "installation des dépendances"
}

Etape "ZraNexus.exe (PyInstaller)"
Push-Location "$Racine\packaging\windows"
Remove-Item -Recurse -Force "$Construction\dist" -ErrorAction SilentlyContinue
# python -m PyInstaller plutôt que pyinstaller.exe : le lanceur garde le chemin absolu du venv à sa création
& $Python -m PyInstaller --noconfirm --clean --distpath "$Construction\dist" --workpath "$Construction\pyinstaller" zranexus.spec
Verifier "échec de PyInstaller"
Pop-Location

Etape "PostgreSQL $VersionPostgres (binaires allégés)"
if (-not (Test-Path "$Construction\pgsql\bin\postgres.exe")) {
    $Zip = "$Outils\postgresql-$VersionPostgres-1-windows-x64-binaries.zip"
    if (-not (Test-Path $Zip)) { throw "Archive PostgreSQL absente : $Zip" }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $Archive = [IO.Compression.ZipFile]::OpenRead($Zip)
    $Exclus = "pgsql/pgAdmin 4/", "pgsql/doc/", "pgsql/include/", "pgsql/StackBuilder/", "pgsql/symbols/"
    foreach ($Entree in $Archive.Entries) {
        if ($Entree.Name -eq "" -or ($Exclus | Where-Object { $Entree.FullName.StartsWith($_) })) { continue }
        if ($Entree.Name -match "^(stackbuilder\.exe|pgAdmin_.*|StackBuilder_.*)$") { continue }
        $Cible = Join-Path $Construction $Entree.FullName
        New-Item -ItemType Directory -Force (Split-Path $Cible) | Out-Null
        [IO.Compression.ZipFileExtensions]::ExtractToFile($Entree, $Cible, $true)
    }
    $Archive.Dispose()
}

Etape "Installateur (Inno Setup)"
if (-not (Test-Path "$Outils\vc_redist.x64.exe")) { throw "Runtime Visual C++ absent : $Outils\vc_redist.x64.exe" }
& "$Outils\InnoSetup6\ISCC.exe" "/DVersion=$Version" "$Racine\packaging\windows\zranexus.iss"
Verifier "échec de la compilation de l'installateur"

Write-Host "`nInstallateur prêt : $Racine\packaging\sortie\ZraNexus-Setup-$Version.exe" -ForegroundColor Green
