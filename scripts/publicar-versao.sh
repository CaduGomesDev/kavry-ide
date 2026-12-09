#!/usr/bin/env bash
# Publica uma versão nova do Kavry para a atualização automática.
#
# Uso:   ./scripts/publicar-versao.sh 0.2.0 "Novidade 1; Novidade 2"
#
# Antes: acrescente a versão em frontend/src/changelog.ts.
# Faz:   ajusta a versão, gera o instalador assinado, cria o latest.json
#        e envia tudo para o servidor de download (o app instalado detecta
#        a versão nova em Preferências → Versões).
#
# Requisitos: chave privada em ~/.tauri/kavry.key e acesso SSH ao servidor.
set -euo pipefail

VERSAO="${1:?informe a versão, ex.: 0.2.0}"
NOTAS="${2:-Melhorias e correções.}"
SERVIDOR="${KAVRY_SERVIDOR:?defina KAVRY_SERVIDOR (usuario@servidor)}"
CHAVE_SSH="${KAVRY_CHAVE_SSH:-$HOME/.ssh/id_ed25519_kavry}"
URL_BASE="${KAVRY_URL_BASE:-https://ide.kavry.com.br}"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"

grep -q "\"$VERSAO\"" frontend/src/changelog.ts || { echo "Adicione a versão $VERSAO em frontend/src/changelog.ts antes de publicar."; exit 1; }

echo "==> Versão $VERSAO"
node -e '
const fs=require("fs"),v=process.argv[1];
for (const f of ["frontend/package.json","backend/tauri.conf.json"]) { const j=JSON.parse(fs.readFileSync(f,"utf8")); j.version=v; fs.writeFileSync(f, JSON.stringify(j,null,2)+"\n"); }
const t="backend/Cargo.toml"; fs.writeFileSync(t, fs.readFileSync(t,"utf8").replace(/^version = ".*"/m, `version = "${v}"`));
' "$VERSAO"

echo "==> Build assinado"
export TAURI_SIGNING_PRIVATE_KEY="$(cat "$HOME/.tauri/kavry.key")"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
pnpm tauri build --bundles nsis

PASTA=backend/target/release/bundle/nsis
EXE="kavry_${VERSAO}_x64-setup.exe"
[ -f "$PASTA/$EXE" ] && [ -f "$PASTA/$EXE.sig" ] || { echo "Instalador ou assinatura não encontrados em $PASTA"; exit 1; }

echo "==> latest.json"
node -e '
const fs=require("fs"),[v,notas,url,sig]=process.argv.slice(1);
fs.writeFileSync(process.argv[5], JSON.stringify({
  version: v, notes: notas, pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": { signature: fs.readFileSync(sig,"utf8").trim(), url } }
}, null, 2));
' "$VERSAO" "$NOTAS" "$URL_BASE/releases/$EXE" "$PASTA/$EXE.sig" "$PASTA/latest.json"

echo "==> Enviando para $SERVIDOR"
SSH=(-i "$CHAVE_SSH" -o IdentitiesOnly=yes)
ssh "${SSH[@]}" "$SERVIDOR" "mkdir -p ~/kavry-download/www/releases"
scp -q "${SSH[@]}" "$PASTA/$EXE" "$SERVIDOR:kavry-download/www/releases/"
scp -q "${SSH[@]}" "$PASTA/$EXE" "$SERVIDOR:kavry-download/www/kavry-setup.exe"
scp -q "${SSH[@]}" "$PASTA/latest.json" "$SERVIDOR:kavry-download/www/latest.json"

echo "==> Publicado: $URL_BASE/latest.json (v$VERSAO)"
echo "Lembre de commitar a mudança de versão (package.json, tauri.conf.json, Cargo.toml, changelog)."
