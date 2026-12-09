/**
 * @file dialog.test.ts
 * @description Unit tests for non-blocking accessible <dialog> helpers without requiring jsdom.
 * @module @atlas/bpmn-modeler/ui/dialog.test
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { showConfirmDialog, showPromptDialog } from "./dialog";

type Listener = (event: {
  target?: unknown;
  preventDefault: () => void;
}) => void;

class FakeElement {
  public tagName: string;
  public className = "";
  public id = "";
  public type = "";
  public method = "";
  public placeholder = "";
  public value = "";
  public textContent = "";
  public open = false;
  public focused = false;
  public selected = false;
  public attributes = new Map<string, string>();
  public children: FakeElement[] = [];
  public style = { cssText: "" };
  public listeners = new Map<string, Listener[]>();
  public parent: FakeElement | null = null;

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  setAttribute(name: string, val: string) {
    this.attributes.set(name, val);
    if (name === "open") this.open = true;
  }

  append(...nodes: FakeElement[]) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  appendChild(node: FakeElement) {
    this.append(node);
    return node;
  }

  insertBefore(newNode: FakeElement, refNode: FakeElement) {
    const idx = this.children.indexOf(refNode);
    newNode.parent = this;
    if (idx === -1) this.children.push(newNode);
    else this.children.splice(idx, 0, newNode);
    return newNode;
  }

  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }

  addEventListener(type: string, cb: Listener) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }

  dispatch(type: string, target: unknown = this) {
    for (const cb of this.listeners.get(type) ?? []) {
      cb({ target, preventDefault: () => {} });
    }
  }

  click() {
    this.dispatch("click", this);
  }

  focus() {
    this.focused = true;
  }

  select() {
    this.selected = true;
  }

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
  }

  findByTag(tag: string): FakeElement[] {
    const upper = tag.toUpperCase();
    const out: FakeElement[] = [];
    for (const child of this.children) {
      if (child.tagName === upper) out.push(child);
      out.push(...child.findByTag(tag));
    }
    return out;
  }
}

describe("BPMN accessible dialogs", () => {
  let fakeBody: FakeElement;

  beforeEach(() => {
    fakeBody = new FakeElement("body");
    vi.stubGlobal("document", {
      body: fakeBody,
      createElement: (tag: string) => new FakeElement(tag),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves showConfirmDialog true on submit and false on cancel", async () => {
    const acceptPromise = showConfirmDialog({
      title: "Restore",
      message: "Confirm restore?",
      confirmLabel: "Restore",
      destructive: true,
    });

    const dialog = fakeBody.findByTag("dialog")[0];
    expect(dialog).toBeDefined();
    expect(dialog.open).toBe(true);
    expect(dialog.attributes.get("aria-modal")).toBe("true");

    const form = dialog.findByTag("form")[0];
    form.dispatch("submit");
    expect(await acceptPromise).toBe(true);
    expect(fakeBody.children).toHaveLength(0);

    const cancelPromise = showConfirmDialog({
      title: "Delete",
      message: "Confirm delete?",
    });
    const cancelBtn = fakeBody
      .findByTag("button")
      .find((b) => b.type === "button")!;
    cancelBtn.click();
    expect(await cancelPromise).toBe(false);
    expect(fakeBody.children).toHaveLength(0);
  });

  it("resolves showPromptDialog with input text on submit and null on cancel/backdrop", async () => {
    const submitPromise = showPromptDialog({
      title: "Version Label",
      message: "Enter label:",
      defaultValue: "v1.0",
    });

    const dialog = fakeBody.findByTag("dialog")[0];
    const input = dialog.findByTag("input")[0];
    expect(input.focused).toBe(true);
    expect(input.selected).toBe(true);
    input.value = "Release Candidate";

    dialog.findByTag("form")[0].dispatch("submit");
    expect(await submitPromise).toBe("Release Candidate");

    const escapePromise = showPromptDialog({
      title: "Version Label",
      message: "Enter label:",
    });
    const d2 = fakeBody.findByTag("dialog")[0];
    d2.dispatch("cancel");
    expect(await escapePromise).toBeNull();
  });
});
