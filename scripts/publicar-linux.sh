#!/usr/bin/env bash
# Publica a versão Linux do Kavry (.deb e AppImage) para download e
# atualização automática. Não mexe na versão do Windows.
#
# Uso:   ./scripts/publicar-linux.sh 0.2.0 "Novidade 1; Novidade 2"
#
# Antes: rode o workflow "Pacotes Linux" no GitHub, no commit da versão.
# Faz:   baixa os pacotes do último workflow que deu certo, assina, cria o
#        latest-linux.json e envia tudo para o servidor de download.
#
# Para usar pacotes que já estão no computador: KAVRY_PACOTES=pasta
#
# Requisitos: gh, chave privada em ~/.tauri/kavry.key e acesso SSH ao servidor.
set -euo pipefail

VERSAO="${1:?informe a versão, ex.: 0.2.0}"
NOTAS="${2:-Melhorias e correções.}"
SERVIDOR="${KAVRY_SERVIDOR:?defina KAVRY_SERVIDOR (usuario@servidor)}"
CHAVE_SSH="${KAVRY_CHAVE_SSH:-$HOME/.ssh/id_ed25519_kavry}"
URL_BASE="${KAVRY_URL_BASE:-https://ide.kavry.com.br}"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"

DEB="kavry_${VERSAO}_amd64.deb"
APPIMAGE="kavry_${VERSAO}_amd64.AppImage"

ORIGEM="${KAVRY_PACOTES:-}"
if [ -z "$ORIGEM" ]; then
  ORIGEM=backend/target/pacotes-linux
  rm -rf "$ORIGEM"
  EXECUCAO="$(gh run list --workflow linux.yml --status success --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
  [ -n "$EXECUCAO" ] || { echo "Nenhuma execução do workflow \"Pacotes Linux\" deu certo ainda."; exit 1; }
  echo "==> Baixando os pacotes do workflow $EXECUCAO"
  gh run download "$EXECUCAO" --name kavry-linux --dir "$ORIGEM"
fi

PASTA=backend/target/publicar-linux
rm -rf "$PASTA"
mkdir -p "$PASTA"
for ARQUIVO in "$DEB" "$APPIMAGE"; do
  ACHADO="$(find "$ORIGEM" -type f -name "$ARQUIVO" | head -n 1)"
  [ -n "$ACHADO" ] || { echo "$ARQUIVO não encontrado em $ORIGEM. O workflow rodou no commit da versão $VERSAO?"; exit 1; }
  cp "$ACHADO" "$PASTA/"
done

echo "==> Assinando"
for ARQUIVO in "$DEB" "$APPIMAGE"; do
  pnpm tauri signer sign --app-version "$VERSAO" --private-key-path "$HOME/.tauri/kavry.key" --password "" "$RAIZ/$PASTA/$ARQUIVO" >/dev/null
  [ -f "$PASTA/$ARQUIVO.sig" ] || { echo "Assinatura de $ARQUIVO não foi gerada"; exit 1; }
done

echo "==> latest-linux.json"
node -e '
const fs=require("fs"),[v,notas,base,pasta,deb,appimage]=process.argv.slice(1);
const p=f=>({ signature: fs.readFileSync(`${pasta}/${f}.sig`,"utf8").trim(), url: `${base}/releases/${f}` });
fs.writeFileSync(`${pasta}/latest-linux.json`, JSON.stringify({
  version: v, notes: notas, pub_date: new Date().toISOString(),
  platforms: { "linux-x86_64-deb": p(deb), "linux-x86_64-appimage": p(appimage), "linux-x86_64": p(appimage) }
}, null, 2));
' "$VERSAO" "$NOTAS" "$URL_BASE" "$PASTA" "$DEB" "$APPIMAGE"

echo "==> Enviando para $SERVIDOR"
SSH=(-i "$CHAVE_SSH" -o IdentitiesOnly=yes)
ssh "${SSH[@]}" "$SERVIDOR" "mkdir -p ~/kavry-download/www/releases"
scp -q "${SSH[@]}" "$PASTA/$DEB" "$PASTA/$APPIMAGE" "$SERVIDOR:kavry-download/www/releases/"
# Por último: é este arquivo que faz os apps instalados atualizarem.
scp -q "${SSH[@]}" "$PASTA/latest-linux.json" "$SERVIDOR:kavry-download/www/latest-linux.json"

echo "==> Publicado: $URL_BASE/latest-linux.json (v$VERSAO)"
