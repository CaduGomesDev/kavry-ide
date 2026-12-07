# Landing page do Kavry

Página de apresentação e download do Kavry IDE.

- `index.html`: página estática (HTML/CSS/JS, sem build).
- `logo.png`: ícone do app.
- O instalador (`kavry-setup.exe`) não fica no repositório: é gerado com `pnpm tauri build --bundles nsis` e copiado para o servidor junto da página.
