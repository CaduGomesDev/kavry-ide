import { useEffect } from "react";

export interface AgentConfirmRequest {
  connection: string;
  sql: string;
  reason?: string;
}

interface Props {
  request: AgentConfirmRequest;
  onAnswer: (approved: boolean) => void;
}

/** Shown when an agent (via MCP) wants to run SQL that changes the database. */
export function AgentConfirm({ request, onAnswer }: Props) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onAnswer(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onAnswer]);

  return (
    <div className="modal-backdrop">
      <div className="modal agent-confirm" role="alertdialog" aria-label="Confirmar comando do agente">
        <h2>O agente quer alterar o banco</h2>
        <p className="muted">
          Conexão <strong>{request.connection}</strong>. Revise o comando antes de aprovar.
        </p>
        {request.reason && <p className="ac-reason">“{request.reason}”</p>}
        <pre className="ac-sql">{request.sql}</pre>
        <div className="actions">
          <button autoFocus onClick={() => onAnswer(false)}>Recusar</button>
          <button className="primary" onClick={() => onAnswer(true)}>Executar</button>
        </div>
      </div>
    </div>
  );
}
