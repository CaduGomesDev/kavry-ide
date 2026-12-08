/** Histórico de versões exibido em Preferências → Versões. A mais recente primeiro. */
export const CHANGELOG: { version: string; date: string; notes: string[] }[] = [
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
