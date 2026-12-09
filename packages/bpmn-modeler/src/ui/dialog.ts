/**
 * @file dialog.ts
 * @description Non-blocking, accessible native <dialog> confirmation and prompt helpers built without innerHTML.
 * @module @atlas/bpmn-modeler/ui/dialog
 */

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

export interface PromptDialogOptions {
  title: string;
  message: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

function createBaseDialog(
  titleText: string,
  messageText: string,
): {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  actions: HTMLDivElement;
} {
  const dialog = document.createElement("dialog");
  dialog.className = "atlas-modal-dialog";
  dialog.setAttribute("aria-modal", "true");
  dialog.style.cssText = [
    "padding: 1.25rem",
    "border-radius: 0.75rem",
    "border: 1px solid var(--border, #334155)",
    "background: var(--surface, #0f172a)",
    "color: var(--text, #f8fafc)",
    "max-width: 420px",
    "width: 90vw",
    "box-shadow: 0 20px 40px rgba(0, 0, 0, 0.45)",
    "margin: auto",
  ].join("; ");

  const titleId = `dialog-title-${Math.random().toString(36).slice(2, 9)}`;
  dialog.setAttribute("aria-labelledby", titleId);

  const form = document.createElement("form");
  form.method = "dialog";
  form.style.cssText = "display: flex; flex-direction: column; gap: 0.75rem;";

  const heading = document.createElement("h3");
  heading.id = titleId;
  heading.textContent = titleText;
  heading.style.cssText = "margin: 0; font-size: 1rem; font-weight: 600;";

  const body = document.createElement("p");
  body.textContent = messageText;
  body.style.cssText =
    "margin: 0; font-size: 0.875rem; line-height: 1.45; color: var(--text-muted, #cbd5e1);";

  const actions = document.createElement("div");
  actions.style.cssText =
    "display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.5rem;";

  form.append(heading, body, actions);
  dialog.appendChild(form);
  return { dialog, form, actions };
}

function openDialogElement(dialog: HTMLDialogElement) {
  document.body.appendChild(dialog);
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

export function showConfirmDialog(
  options: ConfirmDialogOptions,
): Promise<boolean> {
  return new Promise((resolve) => {
    const { dialog, form, actions } = createBaseDialog(
      options.title,
      options.message,
    );
    let settled = false;

    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      if (typeof dialog.close === "function" && dialog.open) {
        dialog.close();
      }
      dialog.remove();
      resolve(result);
    };

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-secondary btn-sm";
    cancelBtn.textContent = options.cancelLabel || "Cancel";
    cancelBtn.addEventListener("click", () => finish(false));

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "submit";
    confirmBtn.className = options.destructive
      ? "btn btn-danger btn-sm"
      : "btn btn-primary btn-sm";
    confirmBtn.textContent = options.confirmLabel || "Confirm";

    actions.append(cancelBtn, confirmBtn);

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      finish(true);
    });
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(false);
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) finish(false);
    });

    openDialogElement(dialog);
    confirmBtn.focus();
  });
}

export function showPromptDialog(
  options: PromptDialogOptions,
): Promise<string | null> {
  return new Promise((resolve) => {
    const { dialog, form, actions } = createBaseDialog(
      options.title,
      options.message,
    );
    let settled = false;

    const input = document.createElement("input");
    input.type = "text";
    input.className = "form-control";
    input.placeholder = options.placeholder || "";
    input.value = options.defaultValue || "";
    input.setAttribute("aria-label", options.title);
    input.style.cssText =
      "padding: 0.5rem 0.65rem; border-radius: 0.375rem; border: 1px solid var(--border, #475569); background: var(--bg, #020617); color: inherit; font-size: 0.875rem;";

    form.insertBefore(input, actions);

    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      if (typeof dialog.close === "function" && dialog.open) {
        dialog.close();
      }
      dialog.remove();
      resolve(result);
    };

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-secondary btn-sm";
    cancelBtn.textContent = options.cancelLabel || "Cancel";
    cancelBtn.addEventListener("click", () => finish(null));

    const confirmBtn = document.createElement("button");
    confirmBtn.type = "submit";
    confirmBtn.className = "btn btn-primary btn-sm";
    confirmBtn.textContent = options.confirmLabel || "OK";

    actions.append(cancelBtn, confirmBtn);

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      finish(input.value);
    });
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(null);
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) finish(null);
    });

    openDialogElement(dialog);
    input.focus();
    input.select();
  });
}
