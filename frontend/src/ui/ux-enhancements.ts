// Melhorias de uso da página (validação inline, chip de pendências, atalhos, feedback de cópia, recentes).
// Este arquivo só exporta funções; quem instala no navegador é frontend/src/arranque/instalar-ux-enhancements.ts,
// depois do app (os testes carregam este arquivo por require, sem instalar nada).

// Mirrors validarCamposObrigatoriosPlanilha() in frontend/src/paineis/transporte/estado.ts, which stays the gate for generating the sheet.
export type CampoObrigatorio = { id: string, label: string, conditional?: boolean };
export type PendingField = { id: string, label: string, field: HTMLElement, problem: string };
type UxFormField = HTMLElement & {
  value?: unknown;
  type?: string;
  checkValidity?: () => boolean;
  required?: boolean;
};
type CopyEntry = {
  minWidth: string;
  label: HTMLElement | null;
  text: string | null;
  check: Element | null;
  timer: number;
};
export type UxWindow = Window & typeof globalThis & {
  ativarAbaTransferencia?: (tab: string) => void;
  adicionarObsChamado?: (text: string) => void;
  SimpressApp?: { state: { currentEquipamento?: unknown } };
};
export const REQUIRED_FIELDS: readonly Readonly<CampoObrigatorio>[] = Object.freeze([
  { id: "retirada-contato", label: "Nome do contato na retirada" },
  { id: "retirada-email", label: "E-mail do contato na retirada" },
  { id: "entrega-email", label: "E-mail do destinatário" },
  { id: "entrega-horario", label: "Expediente da entrega" },
  { id: "entrega-almoco", label: "Almoço da entrega" },
  { id: "entrega-pausa-duracao", label: "Duração da pausa da entrega", conditional: true },
].map((campo: CampoObrigatorio) => Object.freeze(campo)));
// Celular é opcional: vazio passa, mas preenchido é conferido no formato.
export const OPTIONAL_PHONE_FIELDS: readonly Readonly<CampoObrigatorio>[] = Object.freeze([
  { id: "retirada-telefone", label: "Celular da retirada" },
  { id: "entrega-telefone", label: "Celular do destinatário" },
].map((campo: CampoObrigatorio) => Object.freeze(campo)));
const OPTIONAL_PHONE_IDS = new Set(OPTIONAL_PHONE_FIELDS.map((field: CampoObrigatorio) => field.id));
const VALIDATED_FIELDS: readonly Readonly<CampoObrigatorio>[] = [...REQUIRED_FIELDS, ...OPTIONAL_PHONE_FIELDS];
const REQUIRED_IDS = new Set(VALIDATED_FIELDS.map((field: CampoObrigatorio) => field.id));
export const MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  required: "Campo obrigatório.",
  email: "E-mail em formato inválido.",
  phone: "Celular inválido: informe DDD e número.",
});
const RECENT_UNITS_KEY = "simpress:recent-units";
const RECENT_OBS_KEY = "simpress:recent-obs";
const RECENT_LIMIT = 5;
const COPY_SELECTOR = '[data-on-click^="copiar"], [data-copy-field], .ticket-template-copy';
const COPY_STATES: Readonly<Record<string, string>> = Object.freeze({ success: "copied", warning: "warning", error: "error" });
const COPY_MATCH_WINDOW_MS = 2500;
const COPY_FEEDBACK_MS = 1800;
const COPIED_LABEL = "Copiado!";
const CHECK_ICON = '<svg class="ux-copy-check" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5"></path></svg>';

// Mirrors TransferenciaPayload.validate_phone (routers/transfers.py): DDD + 8/9 digits, optional +55 and ramal.
export function phoneProblem(value?: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const main = text.replace(/\s*(?:ramal|ram\.?|ext\.?|x)\s*[:.]?\s*\d+\s*$/i, "");
  let digits = main.replace(/\D/g, "");
  if (main.trimStart().startsWith("+") && digits.startsWith("55")) digits = digits.slice(2);
  else if (digits.startsWith("0055") && (digits.length === 14 || digits.length === 15)) digits = digits.slice(4);
  else if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) digits = digits.slice(2);
  return digits.length === 10 || digits.length === 11 ? null : "phone";
}

// Masks plain Brazilian numbers while typing; anything with +, letters or a ramal is left untouched.
export function formatPhone(value?: unknown): string {
  const text = String(value ?? "");
  if (/[^\d\s()-]/.test(text)) return text;
  const digits = text.replace(/\D/g, "").slice(0, 11);
  if (!digits) return "";
  if (digits.length <= 2) return `(${digits}`;
  const area = digits.slice(0, 2);
  const rest = digits.slice(2);
  if (rest.length <= 4) return `(${area}) ${rest}`;
  const split = digits.length === 11 ? 5 : 4;
  return `(${area}) ${rest.slice(0, split)}-${rest.slice(split)}`;
}

export function fieldProblem(field?: { value?: unknown; type?: string; checkValidity?: () => boolean; id?: string } | null): string | null {
  if (!field) return null;
  if (!String(field.value ?? "").trim()) return OPTIONAL_PHONE_IDS.has(String(field.id || "")) ? null : "required";
  if (field.type === "email" && typeof field.checkValidity === "function" && !field.checkValidity()) return "email";
  if (/-telefone$/.test(String(field.id || "")) && phoneProblem(field.value)) return "phone";
  return null;
}

// Keyboard shortcuts: "/" or Ctrl/Cmd+K focus the search, Ctrl/Cmd+Enter generates the sheet.
export function shortcutAction(
  event: {
    defaultPrevented?: boolean;
    isComposing?: boolean;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
    key?: unknown;
  },
  { typing = false, modalOpen = false, transferVisible = false }: { typing?: boolean, modalOpen?: boolean, transferVisible?: boolean } = {},
): string | null {
  if (modalOpen || event.defaultPrevented || event.isComposing || event.altKey) return null;
  const key = String(event.key || "");
  const command = event.ctrlKey || event.metaKey;
  if (command && !event.shiftKey && key.toLowerCase() === "k") return "search";
  if (key === "/" && !command && !typing) return "search";
  if (command && key === "Enter" && transferVisible) return "generate";
  if (command || event.shiftKey || (typing && !/^F([1-9]|10)$/.test(key))) return null; // teclas F não digitam texto: valem com o cursor num campo (senão F5 recarrega a página); F9 também fecha o chat do Assistente
  const porTecla: Record<string, string> = {
    F1: "tab-home",
    F2: "tab-transferencia",
    F3: "tool-resumo",
    F4: "tab-automacao",
    F5: "tool-sebrae-chamados",
    F6: "tool-os",
    F7: "tool-apelidos",
    F8: "tool-relatorio",
    F9: "tool-assistente",
    F10: "tool-cobertura",
  };
  const porLetra: Record<string, string> = { t: "equipment-transport", e: "equipment-edit", c: "copy-ticket" };
  return porTecla[key] || porLetra[key.toLowerCase()] || null;
}

export function shouldCloseCockpitToolsMenu(menu?: { open?: boolean; contains: (target: Node | null) => boolean } | null, target?: EventTarget | null): boolean {
  if (!menu?.open) return false;
  return !menu.contains(target as Node | null) || Boolean((target as Element | null)?.closest?.(".ck-menu__item"));
}

export function pushRecent(list?: unknown, value?: unknown, limit = RECENT_LIMIT): string[] {
  const text = String(value ?? "").trim();
  if (!text) return Array.isArray(list) ? list.slice(0, limit) : [];
  const rest = (Array.isArray(list) ? list : []).filter((item: unknown) => String(item) !== text);
  return [text, ...rest].slice(0, limit);
}

// The lunch-break duration is only required while the form keeps it `required`.
export function isFieldActive(definition: CampoObrigatorio, field?: { required?: boolean } | null): boolean {
  return Boolean(field) && (!definition.conditional || field!.required !== false);
}

export function listPendingFields(getElementById: (id: string) => HTMLElement | null): PendingField[] {
  return VALIDATED_FIELDS.flatMap((definition: CampoObrigatorio) => {
    const field = getElementById(definition.id) as UxFormField | null;
    if (!isFieldActive(definition, field)) return [];
    const problem = fieldProblem(field);
    return problem ? [{ id: definition.id, label: definition.label, field: field!, problem }] : [];
  });
}

export function describePending(count: number): string {
  if (count <= 0) return "Campos obrigatórios completos";
  return count === 1 ? "1 campo pendente" : `${count} campos pendentes`;
}

// Bottom-bar status shown while no equipment message replaces it: it must agree with the pending chip.
export function describeReadiness(count: number): string {
  if (count <= 0) return "Pronto para emissão.";
  return count === 1 ? "Falta 1 campo obrigatório." : `Faltam ${count} campos obrigatórios.`;
}

// Visible chip text: the count badge already shows the number, so "4" + "pendentes" reads "4 pendentes".
export function shortPendingLabel(count: number): string {
  if (count <= 0) return "Campos completos";
  return count === 1 ? "pendente" : "pendentes";
}

export function isCopyTrigger(element?: Element | null): element is HTMLButtonElement {
  if (!element || typeof element.getAttribute !== "function") return false;
  if (String(element.tagName || "").toUpperCase() !== "BUTTON") return false;
  const action = element.getAttribute("data-on-click") || "";
  return /^copiar[A-Z]\w*$/.test(action)
    || element.hasAttribute?.("data-copy-field") === true
    || element.classList?.contains?.("ticket-template-copy") === true;
}

export function copyStateFor(type?: string | null): string | null {
  return COPY_STATES[type as string] || null;
}

export function overflowState(scrollLeft: number, clientWidth: number, scrollWidth: number): string | null {
  const max = scrollWidth - clientWidth;
  if (!(max > 2)) return null;
  if (scrollLeft <= 2) return "end";
  if (scrollLeft >= max - 2) return "start";
  return "both";
}

export function dismissInfoTips(doc: Document): number {
  const open = [...doc.querySelectorAll(".info-tip:is(:hover, :focus-within):not([data-tip-dismissed])")];
  open.forEach((tip: Element) => tip.setAttribute("data-tip-dismissed", ""));
  return open.length;
}

export function install(win: UxWindow): void {
  const doc = win.document;
  const html = doc?.documentElement;
  if (!doc || !html || html.dataset.uxEnhanced === "true") return;
  html.dataset.uxEnhanced = "true";

  const byId = (id: string): HTMLElement | null => doc.getElementById(id);
  const copyTimers = new WeakMap<object, CopyEntry>();
  const observedTables = new WeakSet<object>();
  const reducedMotion = () => Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  const resizeObserver = typeof win.ResizeObserver === "function"
    ? new win.ResizeObserver((entries: ResizeObserverEntry[]) => entries.forEach(entry => updateOverflow((entry.target.closest?.(".accessible-table-wrap") || entry.target) as HTMLElement)))
    : null;
  let pendingCopy: { trigger: HTMLButtonElement; at: number } | null = null;
  const storage = (() => { try { return win.localStorage || null; } catch (error) { return null; } })();
  const readRecent = (key: string): string[] => {
    try {
      const parsed = JSON.parse(storage?.getItem(key) || "[]");
      return Array.isArray(parsed) ? parsed.filter((item: unknown): item is string => typeof item === "string") : [];
    } catch (error) { return []; }
  };
  const writeRecent = (key: string, list: string[]) => { try { storage?.setItem(key, JSON.stringify(list)); } catch (error) { /* optional */ } };
  // Destinos recentes foram removidos: apaga o histórico salvo neste navegador.
  try { storage?.removeItem(RECENT_UNITS_KEY); } catch (error) { /* optional */ }
  let refreshQueued = false;

  // ---------- Copy feedback on the clicked button ----------
  function visibleLabel(button: HTMLElement): HTMLElement | null {
    if (button.id === "btn-copiar-serie") return byId("transfer-serial-status");
    const spans = Array.from(button.children).filter(child =>
      child.tagName === "SPAN" && child.getAttribute("aria-hidden") !== "true" && !child.classList.contains("sr-only")) as HTMLElement[];
    return spans[spans.length - 1] || null;
  }

  function restoreCopyState(button: HTMLElement): void {
    const entry = copyTimers.get(button);
    if (!entry) return;
    copyTimers.delete(button);
    win.clearTimeout(entry.timer);
    entry.check?.remove();
    // The form may have rewritten the label meanwhile (e.g. "Aguardando"); never clobber that.
    if (entry.label && entry.label.textContent === COPIED_LABEL) entry.label.textContent = entry.text;
    button.style.minWidth = entry.minWidth;
    delete button.dataset.copyState;
  }

  function showCopyState(button: HTMLElement, state: string): void {
    restoreCopyState(button);
    const entry: CopyEntry = { minWidth: button.style.minWidth, label: null, text: "", check: null, timer: 0 };
    if (state === "copied") {
      const width = button.getBoundingClientRect?.().width;
      if (width) button.style.minWidth = `${Math.ceil(width)}px`;
      const label = visibleLabel(button);
      if (label) {
        entry.label = label;
        entry.text = label.textContent;
        label.textContent = COPIED_LABEL;
      }
      const template = doc.createElement("template");
      template.innerHTML = CHECK_ICON;
      entry.check = template.content.firstElementChild;
      button.insertBefore(entry.check!, button.firstChild);
    }
    button.dataset.copyState = state;
    entry.timer = win.setTimeout(() => restoreCopyState(button), COPY_FEEDBACK_MS);
    copyTimers.set(button, entry);
  }

  doc.addEventListener("simpress:notify", (event: Event) => {
    scheduleRefresh();
    if (!pendingCopy) return;
    const { trigger, at } = pendingCopy;
    pendingCopy = null;
    const state = copyStateFor((event as CustomEvent<{ type?: string }>).detail?.type);
    if (state && Date.now() - at <= COPY_MATCH_WINDOW_MS && trigger.isConnected) showCopyState(trigger, state);
  });

  // ---------- Inline validation ----------
  function errorIdFor(field: HTMLElement): string {
    return `${field.id}-ux-erro`;
  }

  function renderFieldState(field: HTMLElement, problem: string | null): void {
    const errorId = errorIdFor(field);
    let message = byId(errorId);
    const describedBy = new Set(String(field.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
    if (problem) {
      if (!message) {
        message = doc.createElement("p");
        message.id = errorId;
        message.className = "ux-field-error";
        field.insertAdjacentElement("afterend", message);
      }
      message.textContent = MESSAGES[problem];
      message.hidden = false;
      field.setAttribute("aria-invalid", "true");
      field.dataset.uxInvalid = "true";
      describedBy.add(errorId);
    } else {
      if (field.dataset.uxInvalid === "true") field.removeAttribute("aria-invalid");
      delete field.dataset.uxInvalid;
      if (message) message.hidden = true;
      describedBy.delete(errorId);
    }
    if (describedBy.size) field.setAttribute("aria-describedby", Array.from(describedBy).join(" "));
    else field.removeAttribute("aria-describedby");
  }

  function validateTouchedFields(): void {
    VALIDATED_FIELDS.forEach((definition: CampoObrigatorio) => {
      const field = byId(definition.id) as UxFormField | null;
      if (!field) return;
      const problem = isFieldActive(definition, field) ? fieldProblem(field) : null;
      if (field.dataset.uxTouched === "true") renderFieldState(field, problem);
      else if (field.dataset.uxInvalid === "true") renderFieldState(field, null);
    });
  }

  function setTouched(touched: boolean): void {
    VALIDATED_FIELDS.forEach(({ id }: CampoObrigatorio) => {
      const field = byId(id);
      if (!field) return;
      if (touched) field.dataset.uxTouched = "true";
      else {
        delete field.dataset.uxTouched;
        delete field.dataset.uxDirty;
      }
    });
  }

  // ---------- Pending-fields chip in the bottom bar ----------
  function ensureChip(): HTMLElement | null {
    const existing = byId("ux-pending-chip");
    if (existing) return existing;
    const host = doc.querySelector(".ck-acoes-barra");
    if (!host) return null;
    const chip = doc.createElement("button");
    chip.type = "button";
    chip.id = "ux-pending-chip";
    chip.className = "ck-btn ck-btn--fantasma ck-pendentes";
    chip.innerHTML = '<svg class="ck-ico" aria-hidden="true" focusable="false"><use href="#i-alerta"></use></svg>'
      + '<span class="ck-pendentes__n" aria-hidden="true"><span data-ux-count>0</span></span>'
      + '<span data-ux-label aria-hidden="true"></span>';
    chip.addEventListener("click", () => {
      const [next] = listPendingFields(byId);
      if (!next) return;
      next.field.focus({ preventScroll: true });
      next.field.scrollIntoView?.({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
    });
    host.appendChild(chip);
    return chip;
  }

  function updateChip(pending: PendingField[]): void {
    const chip = ensureChip();
    if (!chip) return;
    const count = pending.length;
    chip.dataset.status = count ? "pending" : "success";
    chip.querySelector("[data-ux-count]")!.textContent = count ? String(count) : "✓";
    chip.querySelector("[data-ux-label]")!.textContent = shortPendingLabel(count);
    const readyStatus = byId("status-summary")?.querySelector("[data-ux-ready-status]");
    if (readyStatus) {
      const readyText = describeReadiness(count);
      if (readyStatus.textContent !== readyText) readyStatus.textContent = readyText;
    }
    if (count) {
      const shortText = `${count} ${shortPendingLabel(count)}`;
      chip.removeAttribute("aria-disabled");
      chip.title = `${describePending(count)}. Próximo: ${pending[0].label}`;
      chip.setAttribute("aria-label", `Ir ao próximo campo pendente: ${shortText}. Próximo: ${pending[0].label}`);
    } else {
      chip.setAttribute("aria-disabled", "true");
      chip.title = "Todos os campos obrigatórios estão preenchidos";
      chip.setAttribute("aria-label", "Todos os campos obrigatórios estão preenchidos");
    }
  }

  // ---------- Tables & state messages ----------
  function updateOverflow(wrap: HTMLElement): void {
    const state = overflowState(wrap.scrollLeft, wrap.clientWidth, wrap.scrollWidth);
    if (state) wrap.dataset.uxOverflow = state;
    else delete wrap.dataset.uxOverflow;
  }

  function scanDynamicContent(): void {
    doc.querySelectorAll<HTMLElement>(".accessible-table-wrap").forEach((wrap: HTMLElement) => {
      if (resizeObserver && !observedTables.has(wrap)) {
        observedTables.add(wrap);
        resizeObserver.observe(wrap);
        // A tabela pode alargar sem o wrap mudar de tamanho (ex.: marcador de usuário logado); vigiá-la mantém a dica de rolagem certa.
        const table = wrap.querySelector("table");
        if (table) resizeObserver.observe(table);
      }
      updateOverflow(wrap);
    });
    doc.querySelectorAll<HTMLElement>('p.text-center[role="status"], [data-ux-loading]').forEach((node: HTMLElement) => {
      if (/^\s*Carregando/i.test(node.textContent || "")) node.dataset.uxLoading = "true";
      else delete node.dataset.uxLoading;
    });
  }

  function refresh(): void {
    refreshQueued = false;
    validateTouchedFields();
    updateChip(listPendingFields(byId));
  }

  function scheduleRefresh(): void {
    if (refreshQueued) return;
    refreshQueued = true;
    (win.requestAnimationFrame || ((callback: FrameRequestCallback) => win.setTimeout(callback, 16)))(refresh);
  }

  // ---------- Event wiring (capture phase so the app handlers still run normally) ----------
  doc.addEventListener("click", (event: MouseEvent) => {
    const target = event.target as Element | null;
    const copyTrigger = target?.closest?.(COPY_SELECTOR) as HTMLButtonElement | null;
    if (isCopyTrigger(copyTrigger) && !copyTrigger.disabled) pendingCopy = { trigger: copyTrigger, at: Date.now() };
    if (target?.closest?.("#btn-gerar-planilha")) setTouched(true);
    win.setTimeout(scheduleRefresh, 0);
  }, true);

  doc.addEventListener("input", (event: Event) => {
    const target = event.target as HTMLInputElement;
    if (REQUIRED_IDS.has(target?.id)) target.dataset.uxDirty = "true";
    const typedAtEnd = target?.selectionStart == null || target.selectionStart === target.value.length;
    if (/-telefone$/.test(String(target?.id || "")) && typedAtEnd && !/^(deleteContent)/.test((event as InputEvent).inputType || "")) {
      const masked = formatPhone(target.value);
      if (masked !== target.value) target.value = masked;
    }
    scheduleRefresh();
  }, true);
  doc.addEventListener("change", scheduleRefresh, true);
  doc.addEventListener("focusout", (event: FocusEvent) => {
    const field = event.target as HTMLInputElement;
    if (/-telefone$/.test(String(field?.id || ""))) {
      const masked = formatPhone(field.value);
      if (masked !== field.value) field.value = masked;
    }
    if (REQUIRED_IDS.has(field?.id) && field.dataset.uxDirty === "true") field.dataset.uxTouched = "true";
    scheduleRefresh();
  }, true);
  // Fires only after the reset was confirmed and applied, so a cancelled dialog keeps the validation state.
  doc.addEventListener("simpress:form-reset", () => { setTouched(false); scheduleRefresh(); });
  // Other modules swap the status text (clear selection, reset); recompute it when they do.
  const statusSummary = byId("status-summary");
  if (statusSummary && win.MutationObserver) new win.MutationObserver(scheduleRefresh).observe(statusSummary, { childList: true });

  // Info tips: Esc hides the open tip until the pointer or focus leaves it (WCAG 1.4.13).
  doc.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    // Balão aberto pelo foco: o Esc só fecha o balão (nem o painel nem o diálogo, que ouve o Esc no document). Aberto só pelo mouse: fecha e o Esc segue (ex.: fecha o painel).
    const focado = doc.activeElement?.closest?.(".info-tip:not([data-tip-dismissed])");
    if (dismissInfoTips(doc) && focado) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  doc.addEventListener("click", (event: MouseEvent) => {
    const menu = doc.querySelector<HTMLDetailsElement>(".cockpit-tools-dropdown[open]");
    if (shouldCloseCockpitToolsMenu(menu, event.target)) menu!.open = false;
  }, true);
  doc.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    const menu = doc.querySelector<HTMLDetailsElement>(".cockpit-tools-dropdown[open]");
    if (!menu) return;
    event.preventDefault();
    menu.open = false;
    byId("cockpit-tools-trigger")?.focus();
  }, true);
  doc.addEventListener("keydown", (event: KeyboardEvent) => {
    const chip = byId("readiness-panel") as HTMLDetailsElement | null;
    if (event.key !== "Escape" || !chip?.open || !chip.contains(event.target as Node | null)) return;
    event.preventDefault();
    chip.open = false;
    chip.querySelector("summary")?.focus();
  }, true);
  const resetTip = (event: FocusEvent | MouseEvent) => {
    const tip = (event.target as Element | null)?.closest?.(".info-tip");
    if (tip && !tip.contains(event.relatedTarget as Node | null)) tip.removeAttribute("data-tip-dismissed");
  };
  doc.addEventListener("mouseout", resetTip, true);
  doc.addEventListener("focusout", resetTip, true);

  doc.addEventListener("keydown", (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const typing = Boolean(target) && (/^(INPUT|TEXTAREA|SELECT)$/.test(String(target!.tagName || "")) || target!.isContentEditable === true);
    const panel = byId("tab-panel-retirada-entrega");
    const action = shortcutAction(event, {
      typing,
      modalOpen: Boolean(doc.querySelector('[data-accessible-modal="true"]:not(.hidden):not([data-motion-closing="true"])')),
      transferVisible: Boolean(panel) && !panel!.hidden && !byId("main-content")?.hidden && byId("ck-transp")?.dataset.modo !== "coleta",
    });
    if (action === "search") {
      const input = byId("input-serial") as HTMLInputElement | null;
      if (!input) return;
      event.preventDefault();
      if (typeof win.ativarAbaTransferencia === "function") win.ativarAbaTransferencia("home");
      input.focus();
      input.select?.();
    } else if (action === "tab-home") {
      event.preventDefault();
      if (typeof win.ativarAbaTransferencia === "function") win.ativarAbaTransferencia("home");
    } else if (action === "tab-transferencia") {
      event.preventDefault();
      if (typeof win.ativarAbaTransferencia === "function") win.ativarAbaTransferencia("transferencia");
    } else if (action === "tab-automacao") {
      event.preventDefault();
      if (typeof win.ativarAbaTransferencia === "function") win.ativarAbaTransferencia("automacao");
    } else if (action?.startsWith("equipment-") || action === "copy-ticket") {
      if (!win.SimpressApp?.state.currentEquipamento || byId("main-content")?.hidden || byId("tab-panel-home")?.hidden) return;
      const button = (action === "equipment-transport" ? byId("btn-ir-para-transporte")
        : action === "copy-ticket" ? byId("btn-copiar-chamado-atual")
          : byId("btn-editar-equipamento")) as HTMLButtonElement | null;
      if (!button || button.disabled) return;
      event.preventDefault();
      button.click();
    } else if (action?.startsWith("tool-")) {
      const buttonIds: Record<string, string> = {
        "tool-sebrae-chamados": "btn-sebrae-chamados-aba",
        "tool-os": "btn-acompanhamento-chamados",
        "tool-resumo": "btn-resumo-aba",
        "tool-apelidos": "btn-historico-apelidos",
        "tool-relatorio": "btn-relatorio-mensal",
        "tool-assistente": "btn-assistente",
        "tool-cobertura": "btn-cobertura",
      };
      const button = byId(buttonIds[action]);
      if (!button) return;
      event.preventDefault();
      button.click();
    } else if (action === "generate") {
      const button = byId("btn-gerar-planilha") as HTMLButtonElement | null;
      if (!button || button.disabled) return;
      event.preventDefault();
      button.click();
    }
  });

  // ---------- Recent destinations and observations ----------
  function ensureRecentRow(id: string, label: string, anchor: Element | null | undefined): HTMLElement | null {
    let row = byId(id);
    if (!row && anchor) {
      row = doc.createElement("div");
      row.id = id;
      row.className = "ux-recent";
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", label);
      anchor.insertAdjacentElement("afterend", row);
    }
    return row;
  }

  function fillRecentRow(row: HTMLElement | null, label: string, items: string[], onPick: (item: string) => void): void {
    if (!row) return;
    row.replaceChildren();
    row.hidden = items.length === 0;
    if (!items.length) return;
    const caption = doc.createElement("span");
    caption.className = "ux-recent-label";
    caption.textContent = label;
    row.appendChild(caption);
    items.forEach(item => {
      const chip = doc.createElement("button");
      chip.type = "button";
      chip.className = "ux-recent-chip";
      chip.textContent = item.length > 34 ? `${item.slice(0, 33)}…` : item;
      chip.title = item;
      chip.addEventListener("click", () => onPick(item));
      row.appendChild(chip);
    });
  }

  function pickRecentObservation(text: string): void {
    if (typeof win.adicionarObsChamado === "function") win.adicionarObsChamado(text);
    else {
      const field = byId("entrega-obs") as HTMLTextAreaElement | null;
      if (!field) return;
      field.value = field.value.trim() ? `${field.value} ${text}` : text;
      field.dispatchEvent(new win.Event("input", { bubbles: true }));
    }
    byId("entrega-obs")?.focus();
  }

  function renderRecents(): void {
    const obs = byId("entrega-obs");
    const quickChips = obs?.parentElement?.querySelector(".flex.flex-wrap");
    const obsRow = ensureRecentRow("ux-recent-obs", "Observações recentes", quickChips || obs);
    fillRecentRow(obsRow, "Já usadas:", readRecent(RECENT_OBS_KEY), pickRecentObservation);
  }

  doc.addEventListener("simpress:transfer-generated", (event: Event) => {
    const payload = (event as CustomEvent<{ payload?: { entrega_obs?: unknown } }>).detail?.payload || {};
    writeRecent(RECENT_OBS_KEY, pushRecent(readRecent(RECENT_OBS_KEY), payload.entrega_obs));
    renderRecents();
  });

  doc.addEventListener("scroll", (event: Event) => {
    if ((event.target as HTMLElement | null)?.classList?.contains("accessible-table-wrap")) updateOverflow(event.target as HTMLElement);
  }, true);

  let scanQueued = false;
  function scheduleScan(): void {
    if (scanQueued) return;
    scanQueued = true;
    win.setTimeout(() => { scanQueued = false; scanDynamicContent(); }, 50);
  }
  // Quem gera o que scanDynamicContent trata avisa por evento, sem observer no body:
  // tabelas .accessible-table-wrap (comparison-result.js, transfer-history.js) e
  // "Carregando…" em p.text-center[role=status] (comparison-history.js, transfer-history.js).
  doc.addEventListener("simpress:tabelas-renderizadas", scheduleScan);
  doc.addEventListener("simpress:carregando-exibido", scheduleScan);

  function start(): void {
    scanDynamicContent();
    renderRecents();
    refresh();
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}
