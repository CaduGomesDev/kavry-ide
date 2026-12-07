# Kavry

IDE de banco de dados (estilo Navicat) com agentes de código integrados: Claude Code, Codex e GitHub CLI rodando em terminais reais dentro do app.

Feito com **Tauri 2** (Rust) + **React/TypeScript**.

## Recursos (MVP)

- **PostgreSQL**: perfis de conexão; senha guardada no cofre do sistema (Windows Credential Manager / Keychain), nunca em disco
- Árvore de objetos: schemas → tabelas/views → colunas (duplo clique na tabela abre os dados)
- Editor SQL (Monaco) — `Ctrl+Enter` / `F5` executa a seleção ou o script inteiro; vários statements geram várias abas de resultado
- Grade de resultados virtualizada (até 10.000 linhas por statement)
- Conexões marcadas como **produção** só aceitam consultas de leitura
- Painel de agentes: abas de terminal com `claude`, `codex`, shell para `gh` ou shell livre

## Pré-requisitos

- Node 20+ e pnpm
- Rust (rustup) e, no Windows, Visual Studio Build Tools com C++
- `claude`, `codex` e `gh` instalados no PATH para usar o painel de agentes

## Rodando

```bash
pnpm install
pnpm tauri dev      # desenvolvimento
pnpm tauri build    # instalador
```

> `src-tauri/.cargo/config.toml` limita a compilação a 2 jobs para não estourar memória no Windows. Aumente se tiver folga.

## Estrutura

```
src/                  React (UI)
  api.ts              ponte com os comandos Rust
  components/         Sidebar, ResultGrid, Terminal, AgentPanel, ConnectionDialog
src-tauri/src/
  profiles.rs         perfis + cofre de senhas
  db.rs               conexões e queries Postgres (tokio-postgres)
  pty.rs              terminais reais (ConPTY) para os agentes
```

## Próximos passos

- Servidor MCP do Kavry: expor a conexão ativa (schema, consultas só-leitura, EXPLAIN) para o Claude Code e o Codex
- TLS/SSL nas conexões e túnel SSH
- Edição inline na grade, exportação CSV/JSON/XLSX
- Autocomplete de SQL a partir do schema
- Diagrama ER
