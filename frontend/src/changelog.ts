/** Histórico de versões exibido em Preferências → Versões. A mais recente primeiro. */
export const CHANGELOG: { version: string; date: string; notes: string[] }[] = [
  {
    version: "0.2.17",
    date: "2026-12-10",
    notes: [
      "Diagramas agora usam o Excalidraw, o editor de diagramas open source: formas, setas coladas nas caixas, texto livre, desenho à mão e zoom.",
      "Os diagramas que você já tinha foram migrados, e o Claude Code continua desenhando e lendo pelo MCP.",
    ],
  },
  {
    version: "0.2.16",
    date: "2026-12-10",
    notes: [
      "Biblioteca de queries: campo de busca corrigido (ícone e texto na mesma linha) e estrela de salvar ao lado de cada query.",
      "Nova estrela na barra do editor salva a query atual (ou a seleção) direto na biblioteca.",
      "Limpar o histórico respeita a conexão filtrada; Esc no nome da query não fecha mais a biblioteca.",
    ],
  },
  {
    version: "0.2.15",
    date: "2026-12-09",
    notes: [
      "Diálogos de diagramas, confirmações e senhas agora seguem o tema do Kavry.",
      "Dicas, caixas de seleção e controle de opacidade com aparência personalizada.",
    ],
  },
  {
    version: "0.2.14",
    date: "2026-12-09",
    notes: [
      "Biblioteca de queries: o histórico abre num popup com busca, queries salvas e filtro de falhas.",
      "Listas de seleção no tema do Kavry em todo o app; o plano de execução foi para o botão direito do editor (Ctrl+E).",
    ],
  },
  {
    version: "0.2.13",
    date: "2026-12-09",
    notes: [
      "Diagramas: desenhe caixas e setas, e o Claude Code desenha junto pelo MCP.",
      "Nova barra da query: conexão e estado à esquerda, limite de linhas por aba e botão Executar com atalho.",
    ],
  },
  {
    version: "0.2.12",
    date: "2026-12-09",
    notes: ["O Kavry agora é focado só no PostgreSQL."],
  },
  {
    version: "0.2.11",
    date: "2026-12-08",
    notes: ["Nova logo: K bordô no app, no ícone e no instalador."],
  },
  {
    version: "0.2.10",
    date: "2026-12-08",
    notes: ["Nova logo: camadas borgonha no app, no ícone e no instalador."],
  },
  {
    version: "0.2.9",
    date: "2026-12-08",
    notes: ["Nova logo: o bloco Kavry no app e no ícone."],
  },
  {
    version: "0.2.8",
    date: "2026-12-07",
    notes: ["Túnel SSH com botão de ligar/desligar.", "Senhas sempre salvas no cofre do sistema."],
  },
  {
    version: "0.2.7",
    date: "2026-12-07",
    notes: ["Menus de clique direito com o tamanho certo.", "Menu Explicar não fica mais cortado."],
  },
  {
    version: "0.2.6",
    date: "2026-12-07",
    notes: ["Nova logo: K centralizado no escudo.", "Clique direito na célula: copiar valor ou linha, editar, definir NULL e filtrar por este valor."],
  },
  {
    version: "0.2.5",
    date: "2026-12-07",
    notes: ["Aba de tabela mais limpa: sem a lista de tabelas do meio, a grade usa a largura toda."],
  },
  {
    version: "0.2.4",
    date: "2026-12-07",
    notes: ["Logo oficial do Kavry com o escudo.", "Nova paleta de cores."],
  },
  {
    version: "0.2.3",
    date: "2026-12-07",
    notes: ["Nova logo com escudo.", "Nova cor do app: carmim, no lugar do laranja."],
  },
  {
    version: "0.2.2",
    date: "2026-12-07",
    notes: ["Nova logo: só o nome kavry, sem o K."],
  },
  {
    version: "0.2.1",
    date: "2026-12-07",
    notes: ["Nova identidade visual: logo branca, sem o ícone laranja."],
  },
  {
    version: "0.2.0",
    date: "2026-12-07",
    notes: [
      "Painel de Versões nas Preferências, com histórico de mudanças.",
      "Atualização automática: baixa e instala a versão nova sem sair do app.",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-12-07",
    notes: [
      "Primeira versão pública do Kavry.",
      "Editor de queries, grade editável e editor de estrutura de tabelas.",
      "Login com GitHub e Google.",
      "Atualização automática pelas Preferências.",
    ],
  },
];
