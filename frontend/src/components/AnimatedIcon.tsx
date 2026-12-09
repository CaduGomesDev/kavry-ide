// Lucide-style inline SVG icons whose parts are animated by motion.css.
// The animation runs on hover of the nearest clickable ancestor marked
// `.ai-hover` (button, link, menu item), not only of the icon itself.

export type IconName =
  | "bolt" | "table-add" | "wrench" | "server" | "plus" | "settings" | "trash" | "logout" | "edit" | "play"
  | "x" | "github" | "chevron" | "terminal" | "user" | "monitor" | "check" | "search" | "download" | "upload" | "refresh" | "copy" | "star"
  | "moon" | "sun" | "keyboard" | "activity" | "chevron-down" | "minimize" | "maximize" | "restore" | "diagram"
  | "database" | "history" | "code" | "sparkles";

interface Props {
  name: IconName;
  size?: number;
  className?: string;
}

export function AnimatedIcon({ name, size = 16, className = "" }: Props) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  switch (name) {
    case "bolt":
      return <svg {...common} className={className}><path d="m13 2-9 12h7l-1 8 9-12h-7l1-8Z" /></svg>;
    case "table-add":
      return (
        <svg {...common} className={className}>
          <path d="M12 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M3 9h18m-12 0v11m8-6v8m-4-4h8" />
        </svg>
      );
    case "wrench":
      return (
        <svg {...common} className={className}>
          <path d="M14.7 6.3a5 5 0 0 0-5.4 6.4l-6 6a2 2 0 0 0 2.8 2.8l6-6a5 5 0 0 0 6.4-5.4l-3 3-2.8-.8-.8-2.8 2.8-3.2Z" />
        </svg>
      );
    case "server":
      return (
        <svg {...common} className={className}>
          <rect x="3" y="3" width="18" height="7" rx="1" />
          <rect x="3" y="14" width="18" height="7" rx="1" />
          <path d="M7 6.5h.01M7 17.5h.01" />
        </svg>
      );
    case "plus": // Adicionar · gira 90°
      return (
        <svg {...common} className={`ai-plus ${className}`}>
          <path d="M5 12h14" /><path d="M12 5v14" />
        </svg>
      );
    case "settings": // Config · gira
      return (
        <svg {...common} className={`ai-settings ${className}`}>
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case "trash": // Lixeira · abre a tampa
      return (
        <svg {...common} className={`ai-trash ${className}`}>
          <g className="ai-trash-lid"><path d="M3 6h18" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></g>
          <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
          <line x1="10" x2="10" y1="11" y2="17" /><line x1="14" x2="14" y1="11" y2="17" />
        </svg>
      );
    case "logout": // Sair · seta empurra (desconectar)
      return (
        <svg {...common} className={`ai-logout ${className}`}>
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <g className="ai-logout-arrow"><polyline points="16 17 21 12 16 7" /><line x1="21" x2="9" y1="12" y2="12" /></g>
        </svg>
      );
    case "edit": // genérica (lápis)
      return (
        <svg {...common} className={`ai-generic ${className}`}>
          <path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z" />
          <path d="m15 5 4 4" />
        </svg>
      );
    case "play": // genérica (executar)
      return (
        <svg {...common} className={`ai-play ${className}`}>
          <polygon points="6 3 20 12 6 21 6 3" fill="currentColor" />
        </svg>
      );
    case "x": // genérica (fechar)
      return (
        <svg {...common} className={`ai-generic ai-x ${className}`}>
          <path d="M18 6 6 18" /><path d="m6 6 12 12" />
        </svg>
      );
    case "chevron": // Seta · desliza
      return (
        <svg {...common} className={`ai-arrow ${className}`}>
          <path d="m9 18 6-6-6-6" />
        </svg>
      );
    case "user": // Perfil · pulo
      return (
        <svg {...common} className={`ai-user ${className}`}>
          <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
          <circle className="ai-user-head" cx="12" cy="7" r="4" />
        </svg>
      );
    case "check": // Check · desenha
      return (
        <svg {...common} className={`ai-check ${className}`}>
          <polyline className="ai-check-path" pathLength={1} points="20 6 9 17 4 12" />
        </svg>
      );
    case "search": // Busca · inclina
      return (
        <svg {...common} className={`ai-search ${className}`}>
          <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
        </svg>
      );
    case "download": // Download · seta desce
      return (
        <svg {...common} className={`ai-download ${className}`}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <g className="ai-dl-arrow"><polyline points="7 10 12 15 17 10" /><line x1="12" x2="12" y1="15" y2="3" /></g>
        </svg>
      );
    case "upload": // Upload · seta sobe
      return (
        <svg {...common} className={`ai-upload ${className}`}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <g className="ai-up-arrow"><polyline points="17 8 12 3 7 8" /><line x1="12" x2="12" y1="3" y2="15" /></g>
        </svg>
      );
    case "refresh": // Atualizar · gira 360°
      return (
        <svg {...common} className={`ai-refresh ${className}`}>
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" />
        </svg>
      );
    case "copy": // Copiar · folhas separam
      return (
        <svg {...common} className={`ai-copy ${className}`}>
          <rect className="ai-copy-front" width="14" height="14" x="8" y="8" rx="2" ry="2" />
          <path className="ai-copy-back" d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
        </svg>
      );
    case "star": // Estrela · gira e cresce
      return (
        <svg {...common} className={`ai-star ${className}`}>
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
      );
    case "moon": // tema: a lua balança
      return (
        <svg {...common} className={`ai-moon ${className}`}>
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
      );
    case "sun":
      return (
        <svg {...common} className={`ai-moon ${className}`}>
          <circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" />
        </svg>
      );
    case "keyboard": // atalhos: teclas pressionam
      return (
        <svg {...common} className={`ai-keyboard ${className}`}>
          <path d="M10 8h.01" /><path d="M12 12h.01" /><path d="M14 8h.01" /><path d="M16 12h.01" /><path d="M18 8h.01" />
          <path d="M6 8h.01" /><path d="M7 16h10" /><path d="M8 12h.01" /><rect width="20" height="16" x="2" y="4" rx="2" />
        </svg>
      );
    case "activity": // atividade: gira enquanto algo roda
      return (
        <svg {...common} className={`ai-activity ${className}`}>
          <path d="M12 2v4" /><path d="m16.2 7.8 2.9-2.9" /><path d="M18 12h4" /><path d="m16.2 16.2 2.9 2.9" />
          <path d="M12 18v4" /><path d="m4.9 19.1 2.9-2.9" /><path d="M2 12h4" /><path d="m4.9 4.9 2.9 2.9" />
        </svg>
      );
    case "chevron-down":
      return (
        <svg {...common} className={`ai-chev-down ${className}`}><path d="m6 9 6 6 6-6" /></svg>
      );
    case "minimize":
      return <svg {...common} className={className}><path d="M5 12h14" /></svg>;
    case "maximize":
      return <svg {...common} className={className}><rect width="14" height="14" x="5" y="5" rx="1" /></svg>;
    case "restore":
      return (
        <svg {...common} className={className}>
          <rect width="11" height="11" x="5" y="8" rx="1" /><path d="M9 8V6a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-1" />
        </svg>
      );
    case "monitor": // decorativo (máquina)
      return (
        <svg {...common} className={className}>
          <rect width="20" height="14" x="2" y="3" rx="2" /><line x1="8" x2="16" y1="21" y2="21" /><line x1="12" x2="12" y1="17" y2="21" />
        </svg>
      );
    case "database": // genérica (banco)
      return (
        <svg {...common} className={`ai-generic ${className}`}>
          <ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v14a9 3 0 0 0 18 0V5" /><path d="M3 12a9 3 0 0 0 18 0" />
        </svg>
      );
    case "history": // genérica (relógio com seta)
      return (
        <svg {...common} className={`ai-generic ${className}`}>
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" />
        </svg>
      );
    case "code": // genérica (formatar)
      return (
        <svg {...common} className={`ai-generic ${className}`}>
          <polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" />
        </svg>
      );
    case "sparkles": // genérica (plano de execução)
      return (
        <svg {...common} className={`ai-generic ${className}`}>
          <path d="M12 2v4" /><path d="m16.2 7.8 2.9-2.9" /><path d="M18 12h4" /><path d="m16.2 16.2 2.9 2.9" />
          <path d="M12 18v4" /><path d="m4.9 19.1 2.9-2.9" /><path d="M2 12h4" /><path d="m4.9 4.9 2.9 2.9" />
        </svg>
      );
    case "diagram": // genérica (caixas ligadas)
      return (
        <svg {...common} className={`ai-generic ${className}`}>
          <rect width="8" height="6" x="2" y="3" rx="1" /><rect width="8" height="6" x="14" y="15" rx="1" /><path d="M6 9v3a3 3 0 0 0 3 3h5" />
        </svg>
      );
    case "terminal": // genérica
      return (
        <svg {...common} className={`ai-generic ${className}`}>
          <polyline points="4 17 10 11 4 5" /><line x1="12" x2="20" y1="19" y2="19" />
        </svg>
      );
    case "github": // genérica (marca)
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden className={`ai-generic ${className}`}>
          <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z" />
        </svg>
      );
  }
}
