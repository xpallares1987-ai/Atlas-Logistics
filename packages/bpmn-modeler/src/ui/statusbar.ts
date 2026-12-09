import { ensureElement } from "@atlas/shared";
import { bpmnT } from "../i18n";

export interface Statusbar {
  setStatus: (message: string, state?: string) => void;
  setSelection: (msg: string) => void;
  setError: (msg: string) => void;
  setSuccess: (msg: string) => void;
  setWarning: (msg: string) => void;
  reset: (status?: string, selection?: string) => void;
}

export function createStatusbar({
  statusElement,
  selectionElement,
}: {
  statusElement: HTMLElement;
  selectionElement: HTMLElement;
}): Statusbar {
  const statusEl = ensureElement(statusElement, bpmnT("statusbar.statusEl"));
  const selectionEl = ensureElement(
    selectionElement,
    bpmnT("statusbar.selectionEl"),
  );

  function setStatus(message: string, state: string = "") {
    statusEl.textContent = message;
    statusEl.className = `statusbar__status ${state ? `is-${state}` : ""}`;
  }

  return {
    setStatus,
    setSelection: (msg: string) => {
      selectionEl.textContent = msg;
    },
    setError: (msg: string) => setStatus(msg, "error"),
    setSuccess: (msg: string) => setStatus(msg, "success"),
    setWarning: (msg: string) => setStatus(msg, "warning"),
    reset: (
      status = bpmnT("statusbar.ready"),
      selection = bpmnT("statusbar.noSelection"),
    ) => {
      setStatus(status);
      selectionEl.textContent = selection;
    },
  };
}
