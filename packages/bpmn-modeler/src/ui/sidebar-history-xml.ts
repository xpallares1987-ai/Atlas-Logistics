/**
 * @file sidebar-history-xml.ts
 * @description Local version history timeline and live XML source panels for the BPMN
 *              logistics sidebar, constructed exclusively via safe programmatic DOM APIs (ADR 0020).
 * @module @atlas/bpmn-modeler/ui/sidebar-history-xml
 */

import { importDiagram } from "../services/modeler-service";
import type { AppState } from "../state";
import { Toast } from "@atlas/ui";
import { showConfirmDialog } from "./dialog";

export function createSidebarAlertBox(message: string): HTMLDivElement {
  const alert = document.createElement("div");
  alert.className = "no-selection-alert";
  alert.textContent = message;
  return alert;
}

// ============================================================================
// 1. LOCAL VERSION HISTORY PANEL
// ============================================================================

export async function renderHistoryPanel(
  state: AppState,
  container: HTMLElement,
) {
  const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
  if (!activeTab) {
    container.replaceChildren(
      createSidebarAlertBox(
        "No active tab available to track version history.",
      ),
    );
    return;
  }

  const { historyService } = await import("../services/history-service");
  const versions = await historyService.getVersions(activeTab.id);

  const scrollable = document.createElement("div");
  scrollable.className = "sidebar-scrollable";

  const panelSection = document.createElement("div");
  panelSection.className = "panel-section";

  const title = document.createElement("h3");
  title.className = "panel-section__title";
  title.textContent = "Version History";

  const desc = document.createElement("p");
  desc.className = "section-desc";
  desc.textContent = "Create local restore checkpoints (commits) for this tab.";

  const formGroup = document.createElement("div");
  formGroup.className = "form-group";

  const inputCommit = document.createElement("input");
  inputCommit.type = "text";
  inputCommit.id = "historyCommitMsg";
  inputCommit.className = "input";
  inputCommit.placeholder = "Version message...";
  formGroup.appendChild(inputCommit);

  const btnSave = document.createElement("button");
  btnSave.id = "btnSaveHistoryVersion";
  btnSave.className = "btn btn--primary btn--full-width";
  btnSave.type = "button";
  btnSave.style.marginTop = "8px";
  btnSave.textContent = "Save Checkpoint";

  panelSection.append(title, desc, formGroup, btnSave);
  scrollable.appendChild(panelSection);

  const timelineSection = document.createElement("div");
  timelineSection.className = "panel-section";

  const timelineTitle = document.createElement("h3");
  timelineTitle.className = "panel-section__title";
  timelineTitle.textContent = "Timeline";
  timelineSection.appendChild(timelineTitle);

  if (versions.length === 0) {
    const emptyMsg = document.createElement("div");
    emptyMsg.className = "no-versions-msg";
    emptyMsg.textContent = "No saved versions yet. Create a checkpoint above.";
    timelineSection.appendChild(emptyMsg);
  } else {
    const timeline = document.createElement("div");
    timeline.className = "history-timeline";

    for (const v of versions) {
      const item = document.createElement("div");
      item.className = "history-timeline__item";

      const point = document.createElement("div");
      point.className = "history-timeline__point";

      const content = document.createElement("div");
      content.className = "history-timeline__content";

      const header = document.createElement("div");
      header.className = "history-timeline__header";

      const dateSpan = document.createElement("span");
      dateSpan.className = "history-timeline__date";
      dateSpan.textContent = new Date(v.timestamp).toLocaleString();
      header.appendChild(dateSpan);

      const label = document.createElement("div");
      label.className = "history-timeline__label";
      label.textContent = v.label;

      const actions = document.createElement("div");
      actions.className = "history-timeline__actions";
      actions.style.marginTop = "8px";

      const btnRestore = document.createElement("button");
      btnRestore.className = "btn btn-restore btn--transparent";
      btnRestore.type = "button";
      btnRestore.style.cssText = "padding: 2px 6px; font-size:11px;";
      btnRestore.textContent = "Restore";
      btnRestore.setAttribute("data-version-id", v.id);

      btnRestore.addEventListener("click", async () => {
        const confirmed = await showConfirmDialog({
          title: "Restore Checkpoint",
          message:
            "Are you sure you want to restore this checkpoint? Unsaved changes will be lost.",
          confirmLabel: "Restore",
          cancelLabel: "Cancel",
          destructive: true,
        });
        if (!confirmed) {
          return;
        }

        const tabVersions = await historyService.getVersions(activeTab.id);
        const version = tabVersions.find((ver) => ver.id === v.id);
        if (version && state.modeler) {
          try {
            await importDiagram(state.modeler, version.xml);
            activeTab.xml = version.xml;
            activeTab.isDirty = true;
            Toast.show("Checkpoint restored successfully", "success");
            void renderHistoryPanel(state, container);
          } catch {
            Toast.show("Failed to restore checkpoint", "error");
          }
        }
      });

      const btnDelete = document.createElement("button");
      btnDelete.className = "btn btn-delete btn--transparent";
      btnDelete.type = "button";
      btnDelete.style.cssText =
        "padding: 2px 6px; font-size:11px; color: var(--danger);";
      btnDelete.textContent = "Delete";
      btnDelete.setAttribute("data-version-id", v.id);

      btnDelete.addEventListener("click", async () => {
        if (await historyService.deleteVersion(activeTab.id, v.id)) {
          Toast.show("Checkpoint deleted", "success");
          void renderHistoryPanel(state, container);
        }
      });

      actions.append(btnRestore, btnDelete);
      content.append(header, label, actions);
      item.append(point, content);
      timeline.appendChild(item);
    }

    timelineSection.appendChild(timeline);
  }

  scrollable.appendChild(timelineSection);
  container.replaceChildren(scrollable);

  btnSave.addEventListener("click", async () => {
    const commitLabel =
      inputCommit.value.trim() ||
      `Checkpoint - ${new Date().toLocaleTimeString()}`;
    if (!state.modeler) return;

    try {
      const xml = await state.modeler.saveXML({ format: true });
      if (xml && xml.xml) {
        await historyService.saveVersion(activeTab.id, commitLabel, xml.xml);
        Toast.show("Checkpoint saved successfully", "success");
        inputCommit.value = "";
        void renderHistoryPanel(state, container);
      }
    } catch {
      Toast.show("Failed to save checkpoint", "error");
    }
  });
}

// ============================================================================
// 2. LIVE XML PANEL
// ============================================================================

export async function renderXmlPanel(state: AppState, container: HTMLElement) {
  if (!state.modeler) return;
  try {
    const { xml } = await state.modeler.saveXML({ format: true });
    if (!xml) throw new Error("XML is empty");

    const scrollable = document.createElement("div");
    scrollable.className = "sidebar-scrollable";

    const section = document.createElement("div");
    section.className = "panel-section";
    section.style.height = "100%";
    section.style.display = "flex";
    section.style.flexDirection = "column";

    const headerRow = document.createElement("div");
    headerRow.style.display = "flex";
    headerRow.style.justifyContent = "space-between";
    headerRow.style.alignItems = "center";
    headerRow.style.marginBottom = "8px";

    const heading = document.createElement("h3");
    heading.className = "panel-section__title";
    heading.style.marginBottom = "0";
    heading.textContent = "Live XML Source";

    const btnCopy = document.createElement("button");
    btnCopy.id = "btnCopyLiveXml";
    btnCopy.type = "button";
    btnCopy.className = "btn btn--transparent";
    btnCopy.style.padding = "2px 8px";
    btnCopy.style.fontSize = "11px";
    btnCopy.textContent = "Copy";
    btnCopy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(xml);
        Toast.show("XML copied to clipboard", "success");
      } catch {
        Toast.show("Failed to copy XML", "error");
      }
    });

    headerRow.append(heading, btnCopy);

    const desc = document.createElement("p");
    desc.className = "section-desc";
    desc.textContent = "Source updates automatically with every canvas change.";

    const pre = document.createElement("pre");
    pre.style.flex = "1";
    pre.style.background = "var(--bg-surface)";
    pre.style.padding = "8px";
    pre.style.borderRadius = "4px";
    pre.style.overflow = "auto";
    pre.style.fontSize = "11px";
    pre.style.border = "1px solid var(--border-color)";
    pre.style.whiteSpace = "pre-wrap";
    pre.style.wordBreak = "break-all";
    pre.style.marginTop = "8px";

    const code = document.createElement("code");
    code.textContent = xml;
    pre.appendChild(code);

    section.append(headerRow, desc, pre);
    scrollable.appendChild(section);
    container.replaceChildren(scrollable);
  } catch {
    container.replaceChildren(
      createSidebarAlertBox("Unable to load XML at this time."),
    );
  }
}
