# Publica o Trace no GitHub (Windows / PowerShell).
#   .\publicar.ps1 -Repo https://github.com/SEU_USUARIO/trace.git     (primeira vez)
#   .\publicar.ps1 -Msg "o que mudou"                                  (proximas)
param([string]$Repo = "", [string]$Msg = "Atualiza Trace")

# Trava: nao publica se houver senha de banco no codigo
if (Select-String -Path db.php,api.php -SimpleMatch -Pattern "define('DB_PASS'", '$pass = ''' -Quiet) {
  Write-Host "ABORTADO: db.php ou api.php contem senha. Use db.config.php (ignorado pelo git)." -ForegroundColor Red; exit 1
}
if (Test-Path .git) {} else { git init; git branch -M main }
if ($Repo -ne "") { git remote remove origin 2>$null; git remote add origin $Repo }

git add .
git diff --cached --quiet
if ($LASTEXITCODE -eq 0) { Write-Host "Nada novo para commitar." } else { git commit -m $Msg }
git push -u origin main
