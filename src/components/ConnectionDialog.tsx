import { useState } from "react";
import { api, Profile } from "../api";

const empty: Profile = {
  id: "",
  name: "",
  host: "localhost",
  port: 5432,
  database: "postgres",
  user: "postgres",
  production: false,
};

interface Props {
  initial?: Profile;
  onClose: () => void;
  onSaved: (p: Profile) => void;
}

export function ConnectionDialog({ initial, onClose, onSaved }: Props) {
  const [p, setP] = useState<Profile>(initial ?? empty);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const editing = !!initial;

  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setP({ ...p, [k]: v });

  async function save() {
    try {
      // Editing with an empty password field keeps the stored one.
      const saved = await api.saveProfile(
        { ...p, name: p.name || `${p.user}@${p.host}/${p.database}` },
        editing && !password ? undefined : password,
      );
      onSaved(saved);
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{editing ? "Editar conexão" : "Nova conexão PostgreSQL"}</h2>
        <label>Nome<input value={p.name} onChange={(e) => set("name", e.target.value)} placeholder="opcional" /></label>
        <div className="row">
          <label className="grow">Host<input value={p.host} onChange={(e) => set("host", e.target.value)} /></label>
          <label>Porta<input type="number" value={p.port} onChange={(e) => set("port", Number(e.target.value))} /></label>
        </div>
        <label>Banco<input value={p.database} onChange={(e) => set("database", e.target.value)} /></label>
        <label>Usuário<input value={p.user} onChange={(e) => set("user", e.target.value)} /></label>
        <label>
          Senha
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={editing ? "deixe vazio para manter" : ""}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={p.production} onChange={(e) => set("production", e.target.checked)} />
          Produção (bloqueia comandos de escrita)
        </label>
        {error && <div className="error">{error}</div>}
        <div className="actions">
          <button onClick={onClose}>Cancelar</button>
          <button className="primary" onClick={save}>Salvar</button>
        </div>
      </div>
    </div>
  );
}
