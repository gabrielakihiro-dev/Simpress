// Globais que frontend/src/aplicacao/app.ts, frontend/src/arranque e as publicações de frontend/src/comum e frontend/src/ui
// escrevem ou leem em window. Para o `tsc --project tsconfig.ui.json` (checkJs, sem emitir) e para o tsconfig.json.
// Script global: sem import/export. Cada global usa o tipo real do módulo fornecedor (sem `any`).

// Bibliotecas externas (static/vendor).
declare var lucide: Readonly<{
  createIcons: (options?: {
    icons?: import("lucide").Icons;
    nameAttr?: string;
    attrs?: import("lucide").SVGProps;
    root?: ParentNode | null;
    inTemplates?: boolean;
  }) => void;
  icons: Readonly<import("lucide").Icons>;
}>;

// Autosave das anotações (frontend/src/comum/history-annotation-autosave.ts); lido pelo painel resultado-comparacao.
declare var HistoryAnnotationAutosave: typeof import("../src/comum/history-annotation-autosave.ts");

// Módulos Simpress* (cada arquivo publica o seu em window).
declare var SimpressAccessibleDialogs: typeof import("../src/ui/accessible-dialogs.ts").createAccessibleDialogs;
declare var SimpressActionDispatcher: Pick<
  typeof import("../src/ui/action-dispatcher.ts"),
  "EVENTS" | "allow" | "dispatch" | "install" | "resolveArgs"
>;
declare var SimpressApiErrors: typeof import("../src/comum/api-errors.ts");
declare var SimpressApiFetch: Pick<typeof import("../src/api.ts"), "apiFetch" | "isAbortError">;
declare var SimpressApp: Readonly<{
  state: import("../src/estado-app.ts").EstadoApp & {
    currentEquipamento: import("../src/paineis/transporte/estado.ts").ContextoTransferencia["appState"]["currentEquipamento"];
    unidadesList: import("../src/paineis/transporte/estado.ts").ContextoTransferencia["appState"]["unidadesList"];
    movimentacaoPendente?: import("../src/paineis/transporte/estado.ts").ContextoTransferencia["appState"]["movimentacaoPendente"];
  };
}>;
declare var SimpressBento: ReturnType<typeof import("../src/ui/bento.ts").createBento>;
declare var SimpressCatalogSearch: typeof import("../src/comum/catalog-search-utils.ts");
declare var SimpressDomUtils: typeof import("../src/comum/dom-utils.ts").createDomUtils;
declare var SimpressEquipmentSearchRenderers: typeof import("../src/ui/equipment-search-renderers.ts").createEquipmentSearchRenderers;
declare var SimpressFormDraftGuard: typeof import("../src/comum/form-draft-guard.ts");
declare var SimpressHistoryFormat: typeof import("../src/comum/history-format.ts");
declare var SimpressLoggedUserMarkers: typeof import("../src/ui/logged-user-markers.ts").createLoggedUserMarkers;
declare var SimpressMotion: ReturnType<typeof import("../src/ui/ui-motion.ts").createMotion>;
declare var SimpressNotifications: typeof import("../src/ui/ui-notifications.ts").createNotifications;
declare var SimpressReact: Readonly<Record<string, import("../src/aplicacao/tipos.ts").Acoes>>; // ações dos painéis React, publicadas por frontend/src/main.tsx
declare var SimpressReactSobDemanda: Readonly<Record<string, () => Promise<import("../src/paineis.ts").Acoes>>>; // painéis React baixados na primeira chamada da ponte (frontend/src/main.tsx)
declare var SimpressRecentEquipment: Readonly<typeof import("../src/comum/recent-equipment.ts")>;
declare var SimpressSebraeDashboardModel: Readonly<typeof import("../src/comum/sebrae-dashboard-model.ts")>;
declare var SimpressTransferUtils: typeof import("../src/comum/transfer-utils.ts");

// Toast gravado em window por app.ts (pela `publish`); opcional porque só existe depois que o shell é publicado.
// Interface em vez de `declare var`: o nome solto `showToast` continua dando erro no tsc.
interface Window {
  showToast?: ReturnType<typeof import("../src/aplicacao/app-shell.ts").createShell>["showToast"];
}

// Funções de frontend/src/aplicacao lidas pelos scripts de ui.
declare var cancelarDadosCadastrais: import("../src/aplicacao/tipos.ts").Acao;
