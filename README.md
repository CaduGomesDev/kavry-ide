<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.png" />
    <img src="docs/brand/logo-light.png" width="320" alt="Kavry" />
  </picture>
</p>

<p align="center">
  IDE de <b>PostgreSQL</b> com o Claude Code, o Codex e o GitHub CLI rodando dentro do app.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/Rust-backend-000000?logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/PostgreSQL-banco-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL" />
</p>

<p align="center">
  <a href="https://ide.kavry.com.br"><b>⬇️ Baixar o Kavry</b></a>
</p>

<p align="center">
  <img src="docs/screenshot.png" width="100%" alt="Kavry com a lista de conexões e o Claude Code aberto, com dados de exemplo" />
</p>

## ✨ Recursos

| Área | O que tem |
| --- | --- |
| 📝 **Editor SQL** | Monaco, biblioteca de queries, histórico e plano de execução |
| 📋 **Grade de dados** | Edição direto na grade, importação de CSV e exportação |
| 🌳 **Estrutura** | Schemas, tabelas, views, funções, tipos e gatilhos; editor de tabelas e DDL |
| 🗺️ **Diagramas** | Diagrama ER e desenho livre com [Excalidraw](https://github.com/excalidraw/excalidraw) |
| 🔍 **Administração** | Monitor do servidor, comparação de schemas, backup e restauração |
| 🤖 **Agentes de código** | Claude Code, Codex, `gh` e shell em abas de terminal |
| 🔐 **Segurança** | Senhas no cofre do sistema, TLS, túnel SSH e produção somente leitura |

## 🚀 Rodando

Requisitos:

- Node 20+ e pnpm
- Rust (rustup)
- No Windows, Visual Studio Build Tools com C++
- No Linux (Ubuntu/Debian): `sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev patchelf xdg-utils`
- `claude`, `codex` e `gh` no PATH, para usar o painel de agentes

```bash
pnpm install:frontend
pnpm tauri dev      # desenvolvimento
pnpm tauri build    # instalador
```

> `backend/.cargo/config.toml` limita a compilação a 2 jobs para não estourar memória no Windows. Aumente se tiver folga.

### Linux

`pnpm tauri build` gera um `.deb` e um AppImage. Para distribuir, use os pacotes do workflow **Pacotes Linux** (GitHub → Actions): ele compila no Ubuntu 22.04, e o resultado também abre nos sistemas mais antigos. Depois, `scripts/publicar-linux.sh` assina e publica.

- As senhas ficam no chaveiro do sistema (Secret Service), como o GNOME Keyring ou o KWallet.
- O AppImage precisa do FUSE 2 (`libfuse2t64` no Ubuntu 24.04 ou mais novo). O `.deb` não precisa.
- O desfoque do efeito de vidro só existe no Windows.

### Atalhos

| Atalho | Ação |
| --- | --- |
| `Ctrl+Enter` / `F5` | Executa a seleção ou o script |
| `Ctrl+E` | Plano de execução |
| `Ctrl+,` | Preferências |

## 🤖 MCP do Kavry

O Kavry roda um servidor MCP local (`http://127.0.0.1:47821/mcp`, protegido por token). O Claude Code aberto pelo app já entra conectado.

| Ferramenta | O que faz |
| --- | --- |
| `list_connections`, `set_active_connection` | Lista e troca a conexão ativa |
| `list_schemas`, `list_tables`, `describe_table` | Explora o schema |
| `run_query` | SQL somente leitura |
| `execute_sql` | SQL de escrita, **com sua aprovação**; produção sempre recusa |
| `open_query_tab`, `get_editor` | Abre e lê abas de consulta |
| `list_diagrams`, `get_diagram`, `create_diagram`, `update_diagram`, `open_diagram` | Lê e desenha diagramas |

Para usar fora do Kavry: Preferências → IA e terminais → copiar o comando `claude mcp add ...`.

## 🔑 Login

O app pede login com **GitHub** ou **Google** (sem cadastro nem senha).

- **GitHub:** usa o GitHub CLI (`gh auth login --web`).
- **Google:** OAuth para apps desktop (PKCE). Só nome, e-mail e foto são salvos no computador; nenhum token fica guardado.

<details>
<summary>Configurar o login com Google ao compilar</summary>

1. No [Google Cloud Console](https://console.cloud.google.com/apis/credentials), configure a tela de consentimento OAuth e crie um **ID do cliente OAuth** do tipo **App para computador**.
2. Defina as variáveis antes de rodar ou compilar (no build elas ficam embutidas no app):

```powershell
$env:KAVRY_GOOGLE_CLIENT_ID = "xxxx.apps.googleusercontent.com"
$env:KAVRY_GOOGLE_CLIENT_SECRET = "GOCSPX-..."
pnpm tauri dev
```

Sem elas, o botão "Continuar com Google" avisa que o login não está configurado.

</details>

## 🗂️ Estrutura

```
frontend/   interface (React + Vite)
backend/    app desktop em Rust (Tauri): conexões, cofre de senhas, terminais e MCP
landing/    página de apresentação e download
scripts/    publicação de novas versões
```
