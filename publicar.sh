#!/usr/bin/env bash
# Uso: ./publicar.sh https://github.com/SEU_USUARIO/trace.git "mensagem"
set -e
REPO="$1"; MSG="${2:-Atualiza Trace}"
if grep -qE "define\('DB_PASS'|\$pass = '" db.php api.php; then
  echo "ABORTADO: db.php ou api.php contem senha. Use db.config.php (ignorado pelo git)."; exit 1
fi
[ -d .git ] || { git init; git branch -M main; }
if [ -n "$REPO" ]; then git remote remove origin 2>/dev/null || true; git remote add origin "$REPO"; fi
git add .
if git diff --cached --quiet; then echo "Nada novo."; else git commit -m "$MSG"; fi
git push -u origin main
