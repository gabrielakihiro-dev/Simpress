export type AnnotationConflictCandidate = {
  anotacao?: string;
};

export type AnnotationVersion = {
  anotacao_conflito?: boolean;
  anotacao_conflitos?: AnnotationConflictCandidate[];
  anotacao_bases_ausentes?: unknown[];
  anotacao_integridade_invalida?: boolean;
  anotacao_revisoes: string[];
};

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type AutosaveWindow = {
  addEventListener?: (type: string, listener: (event: BeforeUnloadEvent) => void) => void;
  localStorage?: DraftStorage | null;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  crypto?: Crypto;
};

export type AutosaveResponse = {
  ok?: boolean;
  status?: number;
  json?: () => Promise<unknown>;
};

export type AutosaveAcknowledgement = Partial<AnnotationVersion> & {
  sucesso?: boolean;
  sincronizacao?: string;
};

export type RetryOptions = {
  retryDelays?: readonly number[];
  isCurrent?: () => boolean;
  onRetry?: (attempt: number, error?: unknown) => void;
  sleep?: (delay: number) => Promise<void>;
};

export type RetryResult =
  | { stale: true }
  | { stale: false; response: AutosaveResponse };

export type AutosaveRequestPayload = {
  eventId: string | number;
  itemId: string | number;
  annotation: string;
  storageKey: string;
  revisionId: string | undefined;
  baseRevisions: string[];
  resolveConflict: boolean;
};

type RequestAttempt = {
  key: string;
  id: string | undefined;
};

type StatusElement = {
  textContent: string | null;
  className: string;
};

type RetryButtonElement = {
  hidden: string | boolean;
  disabled: boolean;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

// Em Node (testes) o "window" não existe: o padrão é o global, como no código antigo.
const root: AutosaveWindow = typeof window !== "undefined" ? window : globalThis;

export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = Object.freeze([500, 1000, 2000]);
const pendingAnnotationKeys = new Set<string>();
const annotationRevisions = new Map<string, number>();
const annotationOwners = new Map<string, object>();
const unloadGuardWindows = new WeakSet<object>();

export function getErrorMessage(detail: unknown, fallback = "Não foi possível salvar a anotação."): string {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map(item => typeof item === "string" ? item : (item as { msg?: unknown } | null | undefined)?.msg)
      .filter(message => typeof message === "string" && message.trim());
    if (messages.length) return messages.join(" ");
  }
  if (detail && typeof detail === "object") {
    if (typeof (detail as { message?: unknown }).message === "string" && ((detail as { message: string }).message).trim()) return (detail as { message: string }).message;
    if (typeof (detail as { msg?: unknown }).msg === "string" && ((detail as { msg: string }).msg).trim()) return (detail as { msg: string }).msg;
  }
  return fallback;
}

export function isRetryableError(error: unknown): boolean {
  if ((error as { name?: unknown } | null | undefined)?.name === "AbortError") return false;
  const status = Number((error as { status?: unknown } | null | undefined)?.status);
  return !Number.isFinite(status) || status === 408 || status === 425 || status === 429 || status >= 500;
}

export async function requestWithRetries(
  send: () => Promise<AutosaveResponse>,
  options: RetryOptions = {},
): Promise<RetryResult> {
  const retryDelays = options.retryDelays || DEFAULT_RETRY_DELAYS_MS;
  const isCurrent = options.isCurrent || (() => true);
  const sleep = options.sleep || ((delay: number) => new Promise<void>(resolve => setTimeout(resolve, delay)));
  const onRetry = options.onRetry || (() => {});

  for (let retries = 0; ; retries += 1) {
    if (!isCurrent()) return { stale: true };
    try {
      const response = await send();
      if (!isCurrent()) return { stale: true };
      if (!response?.ok) {
        let data: { detail?: unknown } = {};
        if (typeof response?.json === "function") {
          try {
            data = (await response.json()) as { detail?: unknown };
          } catch (error) {
            data = {};
          }
        }
        const failure = new Error(getErrorMessage(data.detail)) as Error & { status?: number };
        failure.status = response?.status;
        throw failure;
      }
      return { stale: false, response };
    } catch (error) {
      if (!isCurrent()) return { stale: true };
      if (!isRetryableError(error) || retries >= retryDelays.length) throw error;
      const attempt = retries + 1;
      onRetry(attempt, error);
      await sleep(retryDelays[retries]);
    }
  }
}

export function installPendingNavigationGuard(windowObject: AutosaveWindow = root): void {
  if (!windowObject?.addEventListener || unloadGuardWindows.has(windowObject)) return;
  unloadGuardWindows.add(windowObject);
  windowObject.addEventListener("beforeunload", (event: BeforeUnloadEvent) => {
    if (!pendingAnnotationKeys.size) return;
    event.preventDefault();
    event.returnValue = "";
  });
}

export function createDraftStorageKey(eventId: string | number, itemId: string | number): string {
  return "simpress:historico-anotacao:"
    + encodeURIComponent(eventId)
    + ":"
    + encodeURIComponent(itemId);
}

export function readAnnotationVersion(textarea: Pick<HTMLTextAreaElement, "dataset">): AnnotationVersion | null {
  try {
    return JSON.parse(textarea.dataset.annotationVersion || "null") as AnnotationVersion | null;
  } catch (error) {
    return null;
  }
}

function createRevisionId(): string {
  if (typeof root.crypto?.randomUUID === "function") return root.crypto.randomUUID().replace(/-/g, "");
  const bytes = root.crypto!.getRandomValues(new Uint8Array(16));
  return Array.from(bytes as Uint8Array, byte => byte.toString(16).padStart(2, "0")).join("");
}

export function attachAnnotationAutosave({
  textarea,
  status,
  retryButton,
  eventId,
  itemId,
  send,
  retryOptions = {},
  storage,
  windowObject = root,
}: {
  textarea: HTMLTextAreaElement;
  status: StatusElement;
  retryButton?: RetryButtonElement | null;
  eventId: string | number;
  itemId: string | number;
  send: (request: AutosaveRequestPayload) => Promise<AutosaveResponse>;
  retryOptions?: RetryOptions;
  storage?: DraftStorage | null;
  windowObject?: AutosaveWindow;
}) {
  const key = createDraftStorageKey(eventId, itemId);
  installPendingNavigationGuard(windowObject);
  let draftStorage = storage;
  if (draftStorage === undefined) {
    try {
      draftStorage = windowObject.localStorage;
    } catch (error) {
      draftStorage = null;
    }
  }
  const owner = {};
  let disposed = false;
  let revision = annotationRevisions.get(key) || 0;
  const isMounted = () => !disposed && textarea.isConnected !== false;
  const ownsCurrentRevision = () => isMounted() && annotationOwners.get(key) === owner;
  const claimRevision = () => {
    revision = (annotationRevisions.get(key) || 0) + 1;
    annotationRevisions.set(key, revision);
    annotationOwners.set(key, owner);
  };
  if (!pendingAnnotationKeys.has(key)) claimRevision();
  let dirty = false;
  let saving = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let version: AnnotationVersion | null = readAnnotationVersion(textarea);
  let conflicted = Boolean(version?.anotacao_conflito);
  let resolvingConflict = false;
  let conflictPanel: HTMLDivElement | null = null;
  let requestAttempt: RequestAttempt | null = null;
  let draftBases: string[] | null = null;

  const updateVersion = (data: AutosaveAcknowledgement | AnnotationVersion | null | undefined) => {
    if (!Array.isArray(data?.anotacao_revisoes)) return;
    version = data as AnnotationVersion;
    textarea.dataset.annotationVersion = JSON.stringify(data);
    conflicted = Boolean(data.anotacao_conflito);
    resolvingConflict = false;
    renderConflict();
  };
  const renderConflict = () => {
    conflictPanel?.remove();
    conflictPanel = null;
    textarea.readOnly = conflicted;
    if (!conflicted || !textarea.ownerDocument) return;
    const doc = textarea.ownerDocument;
    conflictPanel = doc.createElement("div");
    conflictPanel.className = "mt-2 space-y-2 text-xs text-amber-200";
    conflictPanel.setAttribute("role", "group");
    conflictPanel.setAttribute("aria-label", "Resolver conflito de anotação");
    const notice = doc.createElement("p");
    notice.textContent = "Conflito de anotação. As versões foram preservadas. Escolha ou componha um texto e confirme a resolução.";
    conflictPanel.append(notice);
    for (const candidate of version!.anotacao_conflitos || []) {
      const text = doc.createElement("p");
      text.className = "whitespace-pre-wrap break-words";
      text.textContent = candidate.anotacao || "(Anotação vazia)";
      const choose = doc.createElement("button");
      choose.type = "button";
      choose.className = "rounded border border-line-firm px-2 py-1";
      choose.textContent = "Usar esta versão";
      choose.addEventListener("click", () => { textarea.value = candidate.anotacao!; });
      conflictPanel.append(text, choose);
    }
    const compose = doc.createElement("button");
    compose.type = "button";
    compose.className = "rounded border border-line-firm px-2 py-1";
    compose.textContent = "Editar texto para resolução";
    compose.addEventListener("click", () => { textarea.readOnly = false; textarea.focus(); });
    const resolve = doc.createElement("button");
    resolve.type = "button";
    resolve.className = "rounded border border-amber-400 px-2 py-1";
    resolve.textContent = "Resolver conflito com este texto";
    resolve.disabled = Boolean(version!.anotacao_bases_ausentes?.length || version!.anotacao_integridade_invalida);
    resolve.addEventListener("click", () => {
      conflicted = false;
      resolvingConflict = true;
      draftBases = [...version!.anotacao_revisoes];
      onInput();
      scheduleSave(0);
    });
    if (version!.anotacao_integridade_invalida) notice.textContent += " Há arquivos de revisão inconsistentes; preserve-os para análise.";
    else if (resolve.disabled) notice.textContent += " Aguarde a chegada das revisões-base pela sincronização e reabra o resultado.";
    conflictPanel.append(compose, resolve);
    textarea.parentElement!.append(conflictPanel);
    setStatus("Conflito de anotação; resolução necessária", "text-amber-300");
  };

  const setPending = (pending: boolean) => {
    textarea.dataset.annotationPending = String(pending);
    if (pending) pendingAnnotationKeys.add(key);
    else if (ownsCurrentRevision()) pendingAnnotationKeys.delete(key);
  };
  const setStatus = (message: string, colorClass: string, canRetry = false) => {
    status.textContent = message;
    const stateClass = ({
      "text-emerald-300": "is-saved",
      "text-amber-300": "is-warn",
      "text-rose-300": "is-error",
      "text-cyan-300": "is-busy",
    } as Record<string, string>)[colorClass] || "";
    status.className = "annotation-status mt-1 " + stateClass;
    if (retryButton) {
      retryButton.hidden = !canRetry;
      retryButton.disabled = saving;
    }
  };
  const persistDraft = (value: string) => {
    try {
      const saved = version ? JSON.stringify({
        format: "simpress-annotation-draft-v2", text: value,
        bases: draftBases ?? version.anotacao_revisoes ?? [],
        attempt: requestAttempt, resolveConflict: resolvingConflict,
      }) : value;
      draftStorage?.setItem(key, saved);
    } catch (error) {
      return false;
    }
    return true;
  };
  const removeDraft = () => {
    try {
      draftStorage?.removeItem(key);
    } catch (error) {
      return false;
    }
    return true;
  };
  const scheduleSave = (delay: number) => {
    if (!ownsCurrentRevision()) return;
    windowObject.clearTimeout(timer as ReturnType<typeof setTimeout> | undefined);
    timer = windowObject.setTimeout(() => {
      timer = null;
      void saveAnnotation();
    }, delay);
  };

  async function saveAnnotation(): Promise<void> {
    if (!ownsCurrentRevision()) return;
    version = readAnnotationVersion(textarea) || version;
    conflicted = Boolean(version?.anotacao_conflito) && !resolvingConflict;
    if (saving || !dirty || conflicted) return;
    const annotation = textarea.value;
    const requestRevision = revision;
    const baseRevisions = draftBases ?? version?.anotacao_revisoes ?? [];
    const resolveConflict = resolvingConflict;
    const attemptKey = JSON.stringify([annotation, baseRevisions, resolveConflict]);
    if (!requestAttempt || requestAttempt.key !== attemptKey) {
      requestAttempt = { key: attemptKey, id: version ? createRevisionId() : undefined };
    }
    const revisionId = requestAttempt.id;
    const isRequestCurrent = () => ownsCurrentRevision()
      && revision === requestRevision && textarea.value === annotation;
    let responseData: AutosaveAcknowledgement | undefined;
    persistDraft(annotation);
    saving = true;
    setStatus("Salvando...", "text-cyan-300");
    if (retryButton) retryButton.disabled = true;

    try {
      const result = await requestWithRetries(
        async () => {
          const response = await send({
            eventId,
            itemId,
            annotation,
            storageKey: key,
            revisionId, baseRevisions, resolveConflict,
          });
          if (response?.ok && ownsCurrentRevision()) {
            // Read the acknowledgement before deciding whether this edit is current.
            const acknowledgement = (await response.json!()) as AutosaveAcknowledgement | null | undefined;
            if (!acknowledgement || acknowledgement.sucesso === false
                || (acknowledgement.sucesso !== true && !Array.isArray(acknowledgement.anotacao_revisoes))
                || (acknowledgement.anotacao_conflito && !Array.isArray(acknowledgement.anotacao_revisoes))
                || (revisionId && !acknowledgement.anotacao_conflito
                  && (!Array.isArray(acknowledgement.anotacao_revisoes)
                    || !acknowledgement.anotacao_revisoes.includes(revisionId)))) {
              throw new Error("Confirmação de salvamento inválida.");
            }
            responseData = acknowledgement;
          }
          return response;
        },
        {
          ...retryOptions,
          isCurrent: isRequestCurrent,
          onRetry: (attempt: number) => setStatus(
            "Falha temporária. Tentando salvar novamente (" + attempt + "/3)...",
            "text-amber-300"
          ),
        }
      );
      if (!ownsCurrentRevision()) return;
      // A successful older request from this field can still supply the causal
      // bases for its next edit, but cannot acknowledge that edit.
      updateVersion(responseData);
      if (version && responseData && revision !== requestRevision) {
        draftBases = [...version.anotacao_revisoes];
      }
      if (conflicted) {
        dirty = true;
        persistDraft(textarea.value);
        setPending(true);
        setStatus("Conflito de anotação; versões preservadas", "text-amber-300");
        return;
      }
      if (result.stale) {
        dirty = true;
        persistDraft(textarea.value);
        setPending(true);
        setStatus("Salvando alteração mais recente...", "text-cyan-300");
        return;
      }
      const synchronizationPending = responseData?.sincronizacao === "pendente";
      const savedOnThisDevice = responseData?.sincronizacao === "local";
      dirty = false;
      draftBases = null;
      removeDraft();
      setPending(false);
      setStatus(
        synchronizationPending
          ? "Salvo neste dispositivo; sincronização pendente"
          : savedOnThisDevice
            ? "Salvo neste dispositivo"
            : "Salvo automaticamente",
        synchronizationPending
          ? "text-amber-300"
          : "text-emerald-300",
        synchronizationPending
      );
    } catch (error: unknown) {
      if (!ownsCurrentRevision()) return;
      dirty = true;
      setPending(true);
      setStatus(
        (error as { status?: unknown }).status
          ? (error as Error).message
          : "Falha de conexão após três tentativas. Tente novamente.",
        "text-rose-300",
        true
      );
    } finally {
      saving = false;
      if (ownsCurrentRevision()) {
        if (retryButton) retryButton.disabled = false;
        if (dirty && !conflicted && revision !== requestRevision) scheduleSave(0);
      }
    }
  }

  const onInput = () => {
    if (!isMounted()) return;
    if (!dirty) draftBases = version ? [...version.anotacao_revisoes] : null;
    claimRevision();
    requestAttempt = null;
    dirty = true;
    setPending(true);
    persistDraft(textarea.value);
    setStatus("Pendente de salvamento...", "text-fg-subtle");
    scheduleSave(500);
  };
  const onBlur = () => scheduleSave(0);
  const onRetry = () => {
    if (!isMounted()) return;
    if (!ownsCurrentRevision()) onInput();
    if (!dirty) {
      dirty = true;
      setPending(true);
      persistDraft(textarea.value);
    }
    scheduleSave(0);
  };
  const onVersionChange = () => { if (isMounted()) updateVersion(readAnnotationVersion(textarea)); };

  textarea.addEventListener("input", onInput);
  textarea.addEventListener("blur", onBlur);
  textarea.addEventListener("annotationversionchange", onVersionChange);
  retryButton?.addEventListener("click", onRetry);

  try {
    const savedDraft = draftStorage?.getItem(key);
    if (typeof savedDraft === "string") {
      textarea.value = savedDraft;
      if (version) {
        // Plain legacy drafts have no causal basis. Keep them independent of newer notes.
        draftBases = [];
        try {
          const recovered = JSON.parse(savedDraft);
          if (recovered?.format === "simpress-annotation-draft-v2"
              && typeof recovered.text === "string" && Array.isArray(recovered.bases)
              && recovered.bases.every((id: unknown) => typeof id === "string")) {
            textarea.value = recovered.text;
            draftBases = recovered.bases;
            if (/^[a-f0-9]{32}$/.test(recovered.attempt?.id)) requestAttempt = recovered.attempt;
            resolvingConflict = recovered.resolveConflict === true;
          }
        } catch (error) { /* A legacy draft remains plain text. */ }
      }
      dirty = true;
      claimRevision();
      setPending(true);
      setStatus("Rascunho recuperado. Tentando salvar...", "text-amber-300");
      scheduleSave(0);
    } else {
      setPending(false);
    }
  } catch (error) {
    setPending(false);
  }
  renderConflict();

  return {
    dispose() {
      disposed = true;
      if (annotationOwners.get(key) === owner) annotationOwners.delete(key);
      windowObject.clearTimeout(timer as ReturnType<typeof setTimeout> | undefined);
      textarea.removeEventListener("input", onInput);
      textarea.removeEventListener("blur", onBlur);
      textarea.removeEventListener("annotationversionchange", onVersionChange);
      retryButton?.removeEventListener("click", onRetry);
      conflictPanel?.remove();
    },
  };
}

// Publicação em window, lida por frontend/src/aplicacao/app.ts e pelos painéis resultado-comparacao e ferramentas-cockpit.
if (typeof window !== "undefined") {
  window.HistoryAnnotationAutosave = {
    DEFAULT_RETRY_DELAYS_MS,
    attachAnnotationAutosave,
    createDraftStorageKey,
    getErrorMessage,
    installPendingNavigationGuard,
    isRetryableError,
    requestWithRetries,
    readAnnotationVersion,
  };
}
