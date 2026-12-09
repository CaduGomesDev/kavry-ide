import { useState } from "react";
import { api } from "../api";
import { POSTGRES_COLUMN_TYPES } from "./designerSql";
import { Select } from "../components/Select";
import { fqn, ident, literal } from "./tableSql";

interface Props {
  conn: string;
  schema: string;
  table: string;
  onClose: () => void;
  onAdded: () => void;
}

export function AddColumnDialog({ conn, schema, table, onClose, onAdded }: Props) {
  const [name, setName] = useState("");
  const [type, setType] = useState("text");
  const [nullable, setNullable] = useState(true);
  const [defaultValue, setDefaultValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function addColumn() {
    const column = name.trim();
    if (busy) return;
    if (!column) return setError("Informe o nome da coluna.");
    if (column.includes("\0") || new TextEncoder().encode(column).length > 63) {
      setError("Use um nome de até 63 bytes, sem caracteres nulos.");
      return;
    }
    setBusy(true);
    setError("");
    const defaultClause = defaultValue === "" ? "" : " DEFAULT " + literal(defaultValue);
    const nullClause = nullable ? "" : " NOT NULL";
    const sql = "ALTER TABLE " + fqn(schema, table) + " ADD COLUMN " + ident(column) + " " + type + defaultClause + nullClause;
    try {
      await api.runQuery(conn, sql);
      onAdded();
    } catch (error) {
      setError(String(error));
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => { if (!busy) onClose(); }}>
      <form className="modal te-add-column" noValidate role="dialog" aria-modal="true" aria-label="Inserir coluna"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.stopPropagation();
            onClose();
          }
        }}
        onSubmit={(e) => { e.preventDefault(); void addColumn(); }}>
        <h2>Inserir coluna</h2>
        <span className="muted">{schema}.{table}</span>
        <label>Nome
          <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
        </label>
        <label>Tipo
          <Select value={type} onChange={setType} disabled={busy} aria-label="Tipo"
            options={(POSTGRES_COLUMN_TYPES as readonly string[]).map((t) => ({ value: t, label: t }))} />
        </label>
        <label>Valor padrão (opcional)
          <input value={defaultValue} onChange={(e) => setDefaultValue(e.target.value)} disabled={busy} />
        </label>
        <label className="check">
          <input type="checkbox" checked={nullable} onChange={(e) => setNullable(e.target.checked)} disabled={busy} />
          Permitir NULL
        </label>
        {error && <div className="cd-result fail" role="alert">{error}</div>}
        <div className="actions">
          <button type="button" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Adicionando..." : "Adicionar coluna"}
          </button>
        </div>
      </form>
    </div>
  );
}
