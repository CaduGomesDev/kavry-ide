<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.png" />
    <img src="docs/brand/logo-light.png" width="320" alt="Kavry" />
  </picture>
</p>

# Kavry

IDE de banco de dados (estilo Navicat) com agentes de código integrados: Claude Code, Codex e GitHub CLI rodando em terminais reais dentro do app.

Feito com **Tauri 2** (Rust) + **React/TypeScript**.

## Recursos (MVP)

- **PostgreSQL**: perfis de conexão; senha guardada no cofre do sistema (Windows Credential Manager / Keychain), nunca em disco
- Árvore de objetos: schemas → tabelas/views → colunas (duplo clique na tabela abre os dados)
- Editor SQL (Monaco) — `Ctrl+Enter` / `F5` executa a seleção ou o script inteiro; vários statements geram várias abas de resultado
- Grade de resultados virtualizada (limite de linhas configurável)
- Conexões marcadas como **produção** só aceitam consultas de leitura
- Layout estilo VS Code: consultas e terminais (Claude Code, Codex, gh, shell) são abas que podem ser arrastadas, divididas e redimensionadas; o layout é salvo entre sessões
- Diagramas com o [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT), salvos no app; o Claude Code desenha e lê os diagramas pelo MCP
- Conta: login com GitHub via `gh auth login` (o mesmo login serve para PRs e para os agentes)
- Preferências (Ctrl+,): busca, temas Sistema/Ocre/Siena/Umbra, zoom, fontes, editor SQL (limite de linhas, timeout, confirmação de UPDATE/DELETE sem WHERE), agentes (comandos, shell, pasta) e conexões (importar/exportar sem senhas)

## Pré-requisitos

- Node 20+ e pnpm
- Rust (rustup) e, no Windows, Visual Studio Build Tools com C++
- `claude`, `codex` e `gh` instalados no PATH para usar o painel de agentes

## Rodando

```bash
pnpm install:frontend
pnpm tauri dev      # desenvolvimento
pnpm tauri build    # instalador
```

> `backend/.cargo/config.toml` limita a compilação a 2 jobs para não estourar memória no Windows. Aumente se tiver folga.

## Login

Ao abrir, o Kavry pede login com **GitHub** ou **Google** (sem cadastro nem senha).

- **GitHub**: usa o GitHub CLI (`gh auth login --web`); o app mostra o código para digitar no navegador.
- **Google**: OAuth para apps desktop (PKCE + retorno em `127.0.0.1`). Só o perfil (nome, e-mail, foto) é salvo,
  em `google-account.json` na pasta de dados do app; nenhum token fica guardado.

### Configurar o Google

1. No [Google Cloud Console](https://console.cloud.google.com/apis/credentials), configure a tela de consentimento
   OAuth e crie um **ID do cliente OAuth** do tipo **App para computador**.
2. Defina as variáveis antes de rodar ou compilar (no build elas ficam embutidas no app):

```powershell
$env:KAVRY_GOOGLE_CLIENT_ID = "xxxx.apps.googleusercontent.com"
$env:KAVRY_GOOGLE_CLIENT_SECRET = "GOCSPX-..."
pnpm tauri dev
```

Sem elas, o botão "Continuar com Google" avisa que o login não está configurado.

## Estrutura

```
frontend/             React (UI) com Vite
  src/api.ts          ponte com os comandos Rust
  src/components/     Sidebar, ResultGrid, Terminal, AgentPanel, ConnectionDialog
backend/              Rust (Tauri)
  src/profiles.rs     perfis + cofre de senhas
  src/db.rs           conexões e queries Postgres (tokio-postgres)
  src/pty.rs          terminais reais (ConPTY) para os agentes
```

## MCP do Kavry

O Kavry roda um servidor MCP local (`http://127.0.0.1:47821/mcp`, token em `%APPDATA%/com.cadu-gomes.kavry/mcp-token`).
O Claude Code aberto pelo botão da barra superior já entra conectado (`--mcp-config`). Ferramentas:

| Ferramenta | O que faz |
|---|---|
| `list_connections` | conexões salvas, abertas, ativa e de produção |
| `list_schemas`, `list_tables`, `describe_table` | explorar o schema |
| `run_query` | SQL somente leitura, devolve as linhas |
| `execute_sql` | SQL de escrita — o usuário aprova na IDE; produção sempre recusa |
| `open_query_tab` | abre uma aba de consulta com SQL (opcionalmente executando) |
| `get_editor` | SQL da aba ativa e conexão ativa |
| `set_active_connection` | troca a conexão ativa |

Para usar fora do Kavry: Preferências → IA e terminais → copiar o comando `claude mcp add ...`.

## Próximos passos

- TLS/SSL nas conexões e túnel SSH
- Edição inline na grade, exportação CSV/JSON/XLSX
- Autocomplete de SQL a partir do schema
- Diagrama ER
- MCP também no Codex
