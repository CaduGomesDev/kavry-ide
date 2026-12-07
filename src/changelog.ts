/** Histórico de versões exibido em Preferências → Versões. A mais recente primeiro. */
export const CHANGELOG: { version: string; date: string; notes: string[] }[] = [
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
