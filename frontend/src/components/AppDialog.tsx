import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

interface Request {
  id: number;
  kind: "text" | "password" | "confirm" | "notice";
  message: string;
  initialValue: string;
  finish: (value: string | null) => void;
}

let nextId = 0;
let active: Request | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function ask(kind: Request["kind"], message: string, initialValue = "") {
  if (active) return Promise.resolve(null);
  return new Promise<string | null>((resolve) => {
    active = {
      id: ++nextId, kind, message, initialValue,
      finish(value) {
        active = null;
        listeners.forEach((listener) => listener());
        resolve(value);
      },
    };
    listeners.forEach((listener) => listener());
  });
}

export const appDialog = {
  text: (message: string, initialValue?: string) => ask("text", message, initialValue),
  password: (message: string) => ask("password", message),
  confirm: async (message: string) => (await ask("confirm", message)) !== null,
  notice: (message: string) => ask("notice", message),
};

function Dialog({ request }: { request: Request }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const editing = request.kind === "text" || request.kind === "password";
  const dismiss = request.kind !== "notice";

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    (input.current ?? cancel.current ?? submit.current)?.focus();
    input.current?.select();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className="modal kavry-dialog" aria-labelledby="kavry-dialog-title"
      aria-describedby={editing ? undefined : "kavry-dialog-message"}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => { event.preventDefault(); request.finish(null); }}>
      <form onSubmit={(event) => {
        event.preventDefault();
        request.finish(input.current?.value ?? "");
      }}>
        <h2 id="kavry-dialog-title">
          {request.kind === "confirm" ? "Confirmar ação" : request.kind === "notice" ? "Aviso" :
            request.kind === "password" ? "Autenticação" : "Editar informação"}
        </h2>
        {editing ? (
          <label>
            {request.message}
            <input ref={input} type={request.kind} defaultValue={request.initialValue} autoComplete="off" spellCheck={false} />
          </label>
        ) : <p id="kavry-dialog-message">{request.message}</p>}
        <div className="actions">
          {dismiss && <button ref={cancel} type="button" onClick={() => request.finish(null)}>Cancelar</button>}
          <button ref={submit} className="primary" type="submit">{dismiss ? "Confirmar" : "Fechar"}</button>
        </div>
      </form>
    </dialog>
  );
}

export function AppDialogHost() {
  const request = useSyncExternalStore(subscribe, () => active);
  return request && <Dialog key={request.id} request={request} />;
}
