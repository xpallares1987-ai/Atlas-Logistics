import { ensureElement } from "@atlas/shared";
import { AppUi } from "../types";
import { bpmnT } from "../i18n";

export interface Toolbar {
  destroy: () => void;
}

function bindClick(
  element: HTMLElement,
  handler: ((ev: MouseEvent) => void) | undefined,
) {
  if (typeof handler !== "function") return () => {};
  element.addEventListener("click", handler);
  return () => element.removeEventListener("click", handler);
}

export function createToolbar(
  elements: Partial<AppUi> = {},
  handlers: Record<string, (ev: MouseEvent) => void> = {},
): Toolbar {
  const btns = {
    btnNew: ensureElement(
      elements.btnNew as HTMLButtonElement,
      bpmnT("toolbar.new"),
    ),
    btnOpen: ensureElement(
      elements.btnOpen as HTMLButtonElement,
      bpmnT("toolbar.open"),
    ),
    btnSave: ensureElement(
      elements.btnSave as HTMLButtonElement,
      bpmnT("toolbar.save"),
    ),
    btnExport: ensureElement(
      elements.btnExport as HTMLButtonElement,
      bpmnT("toolbar.export"),
    ),
    btnTheme: ensureElement(
      elements.btnTheme as HTMLButtonElement,
      bpmnT("toolbar.theme"),
    ),
    btnShortcuts: ensureElement(
      elements.btnShortcuts as HTMLButtonElement,
      bpmnT("toolbar.shortcuts"),
    ),
    btnCloud: ensureElement(
      elements.btnCloud as HTMLButtonElement,
      bpmnT("toolbar.cloud"),
    ),
    btnLogistics: ensureElement(
      elements.btnLogistics as HTMLButtonElement,
      bpmnT("toolbar.logistics"),
    ),
    btnFit: ensureElement(
      elements.btnFit as HTMLButtonElement,
      bpmnT("toolbar.fit"),
    ),
    btnZoomIn: ensureElement(
      elements.btnZoomIn as HTMLButtonElement,
      bpmnT("toolbar.zoomIn"),
    ),
    btnZoomOut: ensureElement(
      elements.btnZoomOut as HTMLButtonElement,
      bpmnT("toolbar.zoomOut"),
    ),
    btnToggleProperties: ensureElement(
      elements.btnToggleProperties as HTMLButtonElement,
      bpmnT("toolbar.properties"),
    ),
    btnDiff: ensureElement(
      elements.btnDiff as HTMLButtonElement,
      bpmnT("toolbar.diff"),
    ),
    btnVersions: ensureElement(
      elements.btnVersions as HTMLButtonElement,
      bpmnT("toolbar.versions"),
    ),
  };

  const cleanups = [
    bindClick(btns.btnNew, handlers.onNew),
    bindClick(btns.btnOpen, handlers.onOpen),
    bindClick(btns.btnSave, handlers.onSave),
    bindClick(btns.btnExport, handlers.onExport),
    bindClick(btns.btnTheme, handlers.onTheme),
    bindClick(btns.btnShortcuts, handlers.onShortcuts),
    bindClick(btns.btnCloud, handlers.onCloud),
    bindClick(btns.btnLogistics, handlers.onLogistics),
    bindClick(btns.btnFit, handlers.onFit),
    bindClick(btns.btnZoomIn, handlers.onZoomIn),
    bindClick(btns.btnZoomOut, handlers.onZoomOut),
    bindClick(btns.btnToggleProperties, handlers.onToggleProperties),
    bindClick(btns.btnDiff, handlers.onDiff),
    bindClick(btns.btnVersions, handlers.onVersions),
  ];

  return {
    destroy: () => cleanups.forEach((cleanup) => cleanup()),
  };
}
