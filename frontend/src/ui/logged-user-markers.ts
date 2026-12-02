/** Logged user shown next to a series (Histórico de Planilhas rows, ticket cards), with the Home rule. */

interface UsuarioLogadoInfo {
  usuario?: unknown;
  serial_cadastro?: unknown;
  origem?: unknown;
  informado_em?: unknown;
  candidatos?: unknown;
  nome_pessoa?: unknown;
  nome_pessoa_origem?: unknown;
}

export interface EquipamentoAtualizado extends Record<string, unknown> {
  serial?: string;
  usuarios_logados?: string;
  nome_pessoa?: string;
  nome_pessoa_origem?: string;
  usuarios_logados_origem?: string;
  usuarios_logados_informado_em?: string;
  usuarios_logados_candidatos?: unknown;
}

export interface LoggedUserMarkersContext {
  app: {
    apiFetch: <T = Record<string, unknown>>(url: string, options: RequestInit & { errorMessage?: string }) => Promise<T>;
    showToast: (message: string, type: string) => void;
    definirEquipamentoAtual: (equipamento: EquipamentoAtualizado) => void;
    atualizarUsuarioLogadoCard?: (equipamento: EquipamentoAtualizado) => void;
  };
  appState: {
    currentEquipamento?: EquipamentoAtualizado | null;
  };
  dom: {
    escapeHtml: (value: unknown) => string;
  };
  [chave: string]: unknown;
}

export function createLoggedUserMarkers(context: LoggedUserMarkersContext) {
  const { app, appState } = context;
  const { escapeHtml } = context.dom;

  // "2026-10-20T09:15:00-03:00" -> "20/10/2026", read as written so the time zone never shifts the day.
  const dataInformada = (valor: unknown): string => {
    const partes = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor || "").trim());
    return partes ? `${partes[3]}/${partes[2]}/${partes[1]}` : "";
  };
  // Manual users saved before the date was recorded have none.
  const tituloManual = (informadoEm: unknown): string => {
    const data = dataInformada(informadoEm);
    return data ? `Informado manualmente em ${data}` : "Informado manualmente (data não registrada)";
  };
  // A series repeated in the Endpoint: its users are shown, none is chosen as the logged user.
  const textoAmbiguo = (candidatos: unknown): string => {
    const lista = (Array.isArray(candidatos) ? candidatos : []).map(item => String(item || "").trim()).filter(Boolean);
    return lista.length ? `Endpoint ambíguo: ${lista.join(" / ")}` : "";
  };
  const TITULO_AMBIGUO = "A série aparece em mais de uma linha do Endpoint; nenhum usuário foi escolhido automaticamente.";

  // Empty placeholder filled by conectar(); a row without a series gets none. `sugestao` is a manual user
  // archived when the Endpoint informed one: it only pre-fills the field, and nothing is saved until confirmed.
  const marcador = (serie: unknown, { sugestao = "" }: { sugestao?: unknown } = {}): string => String(serie || "").trim()
    ? `<span class="logged-user" data-logged-user data-logged-user-serie="${escapeHtml(String(serie).trim())}"${String(sugestao || "").trim()
      ? ` data-logged-user-sugestao="${escapeHtml(String(sugestao).trim())}"`
      : ""}></span>`
    : "";

  // The Endpoint user wins and a manual user (M) fills the gap. Equipment in the Simpress base without a
  // user gets a field; the value saved here is the same one the Home search uses.
  function conectar(container: ParentNode | null | undefined): void {
    if (typeof container?.querySelectorAll !== "function") return;
    const marcadores = (): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>("[data-logged-user]"));
    const series = [...new Set(marcadores().map(item => item.dataset.loggedUserSerie).filter(Boolean) as string[])];
    if (!series.length) return;
    const usuarios: Record<string, UsuarioLogadoInfo> = {};

    const mostrar = (serie: string): void => {
      const info = usuarios[serie] || {};
      marcadores().filter(item => item.dataset.loggedUserSerie === serie).forEach(item => {
        const usuario = String(info.usuario || "").trim();
        const editavel = Boolean(info.serial_cadastro);
        const manual = info.origem === "manual";
        const ambiguo = textoAmbiguo(info.candidatos);
        const avisoAmbiguo = ambiguo
          ? `<span class="logged-user-ambiguous" data-logged-user-ambiguous title="${escapeHtml(TITULO_AMBIGUO)}">${escapeHtml(ambiguo)}</span>`
          : "";
        if (usuario) {
          const titulo = manual ? tituloManual(info.informado_em) : "";
          item.innerHTML = `<span class="logged-user-row"><span data-logged-user-value${titulo ? ` title="${escapeHtml(titulo)}"` : ""}>Usuário: ${escapeHtml(usuario)}${manual
            ? ` (M)<span class="sr-only">, ${escapeHtml(titulo.toLowerCase())}</span>`
            : ""}</span>${manual && editavel
            ? `<button type="button" class="btn btn-tertiary equipment-user-button" data-logged-user-edit title="Alterar o usuário informado manualmente">Editar</button>`
            : ""}</span>${avisoAmbiguo}`;
        } else if (editavel) {
          const sugestao = String(item.dataset.loggedUserSugestao || "").trim();
          item.innerHTML = `${avisoAmbiguo}${sugestao
            ? `<span class="logged-user-hint" data-logged-user-archived>Manual arquivado: ${escapeHtml(sugestao)}. Confirme para restaurar.</span>`
            : ""}${formularioUsuario(serie, sugestao, sugestao ? "Restaurar manual" : "Salvar usuário")}`;
        } else if (ambiguo) {
          item.innerHTML = avisoAmbiguo;
        } else {
          item.textContent = "Sem usuário no Endpoint";
        }
        if (String(info.nome_pessoa || "").trim()) {
          item.insertAdjacentHTML("beforeend", `<span class="logged-user-row" data-person-name>Nome: ${escapeHtml(String(info.nome_pessoa).trim())}${info.nome_pessoa_origem === "manual" ? " (manual)" : ""}</span>`);
        }
        item.querySelector("[data-logged-user-edit]")?.addEventListener("click", () => {
          item.innerHTML = avisoAmbiguo + formularioUsuario(serie, usuario);
          conectarFormulario(item, serie);
          item.querySelector("input")?.select();
        });
        conectarFormulario(item, serie);
      });
    };

    const formularioUsuario = (serie: string, valor: string, rotuloBotao: string = "Salvar usuário"): string => `
      <form class="logged-user-form" data-logged-user-form autocomplete="off">
        <input type="text" maxlength="160" class="equipment-user-input" value="${escapeHtml(valor)}" placeholder="Digite o usuário" aria-label="${escapeHtml(`Usuário logado da série ${serie}`)}">
        <button type="submit" class="btn btn-secondary equipment-user-button">${escapeHtml(rotuloBotao)}</button>
      </form>`;

    const conectarFormulario = (item: HTMLElement, serie: string): void => {
      const form = item.querySelector<HTMLFormElement>("[data-logged-user-form]");
      if (!form) return;
      form.addEventListener("submit", async (event: SubmitEvent) => {
        event.preventDefault();
        const campo = form.querySelector<HTMLInputElement>("input")!;
        const botao = form.querySelector<HTMLButtonElement>("button")!;
        const usuario = campo.value.trim();
        if (!usuario) {
          app.showToast("Digite o usuário antes de salvar.", "warning");
          campo.focus();
          return;
        }
        const serialCadastro = usuarios[serie]?.serial_cadastro;
        botao.disabled = true;
        botao.setAttribute("aria-busy", "true");
        try {
          const data = await app.apiFetch<{ equipamento?: EquipamentoAtualizado }>("/api/equipamento/atualizar-usuario", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ serial: serialCadastro, usuario }),
            errorMessage: "Falha ao salvar o usuário.",
          });
          const equipamento = data.equipamento || {};
          // Every copy of the same equipment (desktop table, mobile card, other sections) shows the new user.
          Object.keys(usuarios).filter(chave => usuarios[chave]?.serial_cadastro === serialCadastro).forEach(chave => {
            usuarios[chave] = {
              ...usuarios[chave],
              usuario: equipamento.usuarios_logados || "",
              nome_pessoa: equipamento.nome_pessoa || "",
              nome_pessoa_origem: equipamento.nome_pessoa_origem || "",
              origem: equipamento.usuarios_logados_origem || "",
              informado_em: equipamento.usuarios_logados_informado_em || "",
              candidatos: equipamento.usuarios_logados_candidatos || usuarios[chave]?.candidatos || [],
            };
            mostrar(chave);
          });
          if (appState.currentEquipamento && appState.currentEquipamento.serial === equipamento.serial) {
            app.definirEquipamentoAtual(equipamento);
            app.atualizarUsuarioLogadoCard?.(appState.currentEquipamento);
          }
          app.showToast("Usuário salvo e registrado no histórico de alterações.", "success");
          const EventConstructor = document.defaultView?.CustomEvent;
          if (EventConstructor) document.dispatchEvent(new EventConstructor("simpress:usuarios-equipamento-atualizados"));
        } catch (error: unknown) {
          console.error("Erro ao salvar usuário logado:", error);
          app.showToast((error as { message?: string }).message || "Falha ao salvar o usuário.", "error");
          botao.disabled = false;
          botao.removeAttribute("aria-busy");
        }
      });
    };

    app.apiFetch<{ usuarios?: Record<string, UsuarioLogadoInfo> }>("/api/equipamentos/usuarios-logados", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ series }),
      errorMessage: "Não foi possível consultar os usuários logados.",
    })
      .then((data: { usuarios?: Record<string, UsuarioLogadoInfo> } | null | undefined) => {
        Object.assign(usuarios, data?.usuarios || {});
        series.forEach(mostrar);
      })
      .catch((error: unknown) => console.error("Erro ao consultar usuários logados:", error));
  }

  return { marcador, conectar, tituloManual, textoAmbiguo, TITULO_AMBIGUO };
}

// Publicação em window, lida por frontend/src/aplicacao/app.ts e pelos montar.tsx de cartao-equipamento e resultado-comparacao.
if (typeof window !== "undefined") window.SimpressLoggedUserMarkers = createLoggedUserMarkers;
