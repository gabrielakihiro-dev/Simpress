export interface MotionEnv {
  matchMedia?: (query: string) => MediaQueryList;
  setTimeout: typeof window.setTimeout;
  clearTimeout: typeof window.clearTimeout;
  document: Document;
}

export function createMotion(env: MotionEnv) {
  const duration = Object.freeze({ fast: 160, normal: 220, exit: 180 });
  const easing = "cubic-bezier(0.22, 1, 0.36, 1)";
  const preference = env.matchMedia?.("(prefers-reduced-motion: reduce)");
  const running = new Map<Element, { animation: Animation; finish: () => void }>();
  const loaders = new WeakMap<object, () => void>();
  const frames: Record<string, Keyframe[]> = {
    content: [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
    page: [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "translateY(0)" }],
    modal: [{ transform: "translateY(10px) scale(0.985)" }, { transform: "translateY(0) scale(1)" }],
    drawer: [{ transform: "translateX(24px)" }, { transform: "translateX(0)" }],
    fade: [{ opacity: 0 }, { opacity: 1 }],
  };

  function cancel(element: Element | null | undefined): void {
    const entry = running.get(element as Element);
    if (!entry) return;
    running.delete(element as Element);
    entry.animation.cancel();
  }

  // No geometry reads, forced reflow, per-frame JS, or permanent compositor hints.
  function animate(element: Element | null | undefined, keyframes: Keyframe[], time: number = duration.normal, complete: () => void = () => {}, delay: number = 0): void {
    if (!element) { complete(); return; }
    cancel(element);
    if (preference?.matches || typeof element.animate !== "function") { complete(); return; }
    const animation = element.animate(keyframes, { duration: time, easing, fill: "both", delay });
    const entry = { animation, finish };
    running.set(element, entry);
    function finish() {
      if (running.get(element!) !== entry) return;
      running.delete(element!);
      animation.cancel();
      complete();
    }
    animation.finished.then(finish, () => {
      if (running.get(element!) === entry) {
        running.delete(element!);
        complete();
      }
    });
  }

  // A changed OS preference also finishes pending closes and releases their DOM.
  preference?.addEventListener?.("change", () => {
    if (preference.matches) [...running.values()].forEach(entry => entry.finish());
  });

  function reveal(element: Element | null | undefined, preset: string = "content"): void {
    animate(element, frames[preset] || frames.content);
  }

  // Short cascade for a freshly rendered group; items past the cap appear with the last one.
  function stagger(elements: Iterable<Element> | ArrayLike<Element> | null | undefined, preset: string = "content", { step = 30, max = 6 }: { step?: number; max?: number } = {}): void {
    Array.from(elements || []).forEach((element, index) => {
      animate(element, frames[preset] || frames.content, duration.normal, undefined, Math.min(index, max - 1) * step);
    });
  }

  function openOverlay(overlay: HTMLElement): void {
    cancel(overlay);
    cancel(overlay.firstElementChild);
    delete overlay.dataset.motionClosing;
    overlay.inert = false;
    overlay.removeAttribute("aria-hidden");
    overlay.classList.remove("hidden");
    reveal(overlay, "fade");
    reveal(overlay.firstElementChild, overlay.dataset.motion === "drawer" ? "drawer" : "modal");
  }

  function closeOverlay(overlay: HTMLElement, complete: () => void): void {
    if (overlay.dataset.motionClosing === "true") return;
    overlay.dataset.motionClosing = "true";
    overlay.inert = true;
    overlay.setAttribute("aria-hidden", "true");
    const preset = overlay.dataset.motion === "drawer" ? "drawer" : "modal";
    animate(overlay.firstElementChild, [...frames[preset]].reverse(), duration.exit);
    animate(overlay, [...frames.fade].reverse(), duration.exit, () => {
      complete();
      delete overlay.dataset.motionClosing;
      overlay.inert = false;
      overlay.removeAttribute("aria-hidden");
    });
  }

  function dismiss(element: Element | null | undefined, complete: () => void): void {
    animate(element, [...frames.content].reverse(), duration.exit, complete);
  }

  // One cancellable loader per container. Fast responses never flash a skeleton.
  // Removing only our own node preserves results and appended pagination rows.
  function startLoading(container: Element | null | undefined, label: string = "Carregando dados…", { rows = 3, delay = 150 }: { rows?: number; delay?: number } = {}): () => void {
    if (!container) return () => {};
    loaders.get(container)?.();
    const previousBusy = container.getAttribute("aria-busy");
    container.setAttribute("aria-busy", "true");
    let skeleton: HTMLDivElement | undefined;
    const timer = env.setTimeout(() => {
      skeleton = env.document.createElement("div");
      skeleton.className = "ui-skeleton-list";
      const status = env.document.createElement("span");
      status.className = "ui-sr-only";
      status.setAttribute("role", "status");
      status.textContent = label;
      skeleton.appendChild(status);
      for (let index = 0; index < Math.min(5, Math.max(1, rows)); index += 1) {
        const row = env.document.createElement("div");
        row.className = "ui-skeleton-row";
        row.setAttribute("aria-hidden", "true");
        for (const size of ["title", "text", "short"]) {
          const bar = env.document.createElement("span");
          bar.className = `ui-skeleton ui-skeleton--${size}`;
          row.appendChild(bar);
        }
        skeleton.appendChild(row);
      }
      container.appendChild(skeleton);
    }, delay);
    function stop() {
      env.clearTimeout(timer);
      skeleton?.remove();
      if (loaders.get(container!) !== stop) return;
      loaders.delete(container!);
      if (previousBusy === null) container!.removeAttribute("aria-busy");
      else container!.setAttribute("aria-busy", previousBusy);
    }
    loaders.set(container, stop);
    return stop;
  }

  // Delegation covers dynamically created fields without observers or per-field handlers.
  function installFeedback(document: Document = env.document): void {
    document.addEventListener("invalid", (event: Event) => {
      const field = event.target as HTMLElement;
      if (!field.matches?.("input, select, textarea")) return;
      field.setAttribute("aria-invalid", "true");
      animate(field, [{ opacity: 0.65 }, { opacity: 1 }], duration.fast);
    }, true);
    document.addEventListener("input", (event: Event) => {
      const field = event.target as HTMLInputElement;
      if (field.getAttribute?.("aria-invalid") === "true" && field.validity?.valid) {
        field.removeAttribute("aria-invalid");
      }
    });
  }

  return Object.freeze({ duration, reveal, stagger, openOverlay, closeOverlay, dismiss, startLoading, installFeedback });
}

// Publicação em window, lida por frontend/src/aplicacao/app.ts (context.motion) e pelos montar.tsx de frontend/src/paineis.
if (typeof window !== "undefined") window.SimpressMotion = createMotion(window);
