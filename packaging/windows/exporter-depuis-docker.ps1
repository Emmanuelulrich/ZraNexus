# Exporte les données de la version Docker (base + plans + icônes) dans un dossier de sauvegarde,
# à restaurer ensuite dans la version installée :
#
#   powershell -ExecutionPolicy Bypass -File packaging\windows\exporter-depuis-docker.ps1 -Dossier D:\sauvegarde-zranexus
#   (sur le serveur, dans une invite de commandes administrateur)
#   net stop ZraNexus
#   "C:\Program Files\ZraNexus\ZraNexus.exe" importer D:\sauvegarde-zranexus --confirmer
#   net start ZraNexus
param([Parameter(Mandatory = $true)][string]$Dossier)

$ErrorActionPreference = "Stop"
$Racine = (Resolve-Path "$PSScriptRoot\..\..").Path

New-Item -ItemType Directory -Force $Dossier | Out-Null

# pg_dump écrit dans le conteneur puis docker cp : une redirection PowerShell corromprait le fichier binaire
docker exec zranexus-db pg_dump -U zranexus -Fc -f /tmp/zranexus.dump zranexus
if ($LASTEXITCODE -ne 0) { throw "pg_dump a échoué (le conteneur zranexus-db est-il démarré ?)" }
docker cp zranexus-db:/tmp/zranexus.dump "$Dossier\zranexus.dump"
docker exec zranexus-db rm -f /tmp/zranexus.dump

# Fichiers importés (plans de site, icônes des types), montés depuis backend\uploads
Copy-Item -Recurse -Force "$Racine\backend\uploads" "$Dossier\uploads"

Write-Host "Sauvegarde Docker exportée dans $Dossier" -ForegroundColor Green
