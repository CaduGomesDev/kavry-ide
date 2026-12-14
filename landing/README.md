# Landing page do Kavry

Página de apresentação e download do Kavry IDE.

- `index.html`: página estática (HTML/CSS/JS, sem build).
- `termos.html`, `privacidade.html`: páginas legais.
- `llms.txt`, `robots.txt`, `sitemap.xml`, `og.png`: SEO e prévia de compartilhamento.
- O instalador (`kavry-setup.exe`) não fica no repositório: é gerado com `pnpm tauri build --bundles nsis` e copiado para o servidor junto da página.
- Os pacotes do Linux são publicados por `scripts/publicar-linux.sh`. A página só mostra os links deles quando o `latest-linux.json` existe no servidor.
