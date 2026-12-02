/** Seletor de arquivo do Cockpit (label.ckp-arquivo): estado, arrastar e soltar, remover e botões [data-requer]. */

const tamanho = (bytes: number): string => bytes > 1048576
  ? `${(bytes / 1048576).toFixed(1).replace(".", ",")} MB`
  : `${Math.max(1, Math.round(bytes / 1024))} KB`;

function validarRequisitos(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-requer]").forEach(botao => {
    const escopo = document.getElementById(botao.dataset.requer as string);
    if (!escopo) return;
    botao.disabled = ![...escopo.querySelectorAll<HTMLInputElement>("input[data-obrigatorio]")].every(input => input.files?.length);
  });
}

// Redesenha o rótulo a partir do input; chame após mudar input.files/value por código.
export function atualizar(rotulo: HTMLElement): void {
  const input = rotulo.querySelector("input[type=file]") as HTMLInputElement;
  const nome = rotulo.querySelector(".ckp-arquivo__nome") as HTMLElement;
  const meta = rotulo.querySelector(".ckp-arquivo__meta") as HTMLElement;
  const trocar = rotulo.querySelector(".ckp-arquivo__trocar");
  const arquivo = input.files?.[0];
  rotulo.dataset.estado = arquivo ? "selecionado" : "vazio";
  nome.textContent = arquivo ? arquivo.name : nome.dataset.vazio!;
  nome.title = arquivo ? arquivo.name : "";
  meta.textContent = arquivo ? `${tamanho(arquivo.size)} · pronto para importar` : meta.dataset.vazio!;
  if (trocar) trocar.textContent = arquivo ? "Trocar" : "Escolher";
  const secao = rotulo.closest<HTMLElement>(".ckp-secao");
  if (secao) secao.dataset.pronta = String(Boolean(arquivo));
  validarRequisitos();
}

export function atualizarTodos(raiz: ParentNode = document): void {
  raiz.querySelectorAll<HTMLElement>(".ckp-arquivo").forEach(atualizar);
}

// Efeitos no carregamento (frontend/src/arranque/entrada.ts importa este módulo): ouvintes delegados no document e o desenho inicial dos seletores.
if (typeof window !== "undefined") {
  document.addEventListener("change", (event) => {
    const rotulo = (event.target as Element).closest?.<HTMLElement>(".ckp-arquivo");
    if (rotulo && (event.target as Element).matches("input[type=file]")) atualizar(rotulo);
  });
  document.addEventListener("dragover", (event) => {
    const rotulo = (event.target as Element).closest?.<HTMLElement>(".ckp-arquivo");
    if (!rotulo) return;
    event.preventDefault();
    rotulo.dataset.arrastando = "true";
  });
  document.addEventListener("dragleave", (event) => {
    const rotulo = (event.target as Element).closest?.<HTMLElement>(".ckp-arquivo");
    if (rotulo) rotulo.dataset.arrastando = "false";
  });
  document.addEventListener("drop", (event) => {
    const rotulo = (event.target as Element).closest?.<HTMLElement>(".ckp-arquivo");
    if (!rotulo) return;
    event.preventDefault();
    rotulo.dataset.arrastando = "false";
    if (!event.dataTransfer?.files?.length) return;
    const input = rotulo.querySelector("input[type=file]") as HTMLInputElement;
    input.files = event.dataTransfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  document.addEventListener("click", (event) => {
    const remover = (event.target as Element).closest?.(".ckp-arquivo [data-remover]");
    if (!remover) return;
    event.preventDefault();
    event.stopPropagation();
    const input = remover.closest(".ckp-arquivo")!.querySelector("input[type=file]") as HTMLInputElement;
    input.value = "";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

  atualizarTodos();
}
