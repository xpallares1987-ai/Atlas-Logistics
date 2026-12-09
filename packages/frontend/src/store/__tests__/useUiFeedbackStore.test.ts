/**
 * @file useUiFeedbackStore.test.ts
 * @description Unit tests verifying non-blocking toast notifications and queued confirmation dialog resolution.
 * @module Frontend/Store/Tests
 */

import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../useAppStore";
import {
  notify,
  requestConfirm,
  useUiFeedbackStore,
} from "../useUiFeedbackStore";

describe("useUiFeedbackStore", () => {
  beforeEach(() => {
    useUiFeedbackStore.setState({
      toasts: [],
      activeConfirm: null,
      confirmQueue: [],
    });
    useAppStore.setState({ notifications: [] });
  });

  it("enqueues toasts, caps visible stack at 5, and mirrors entries into useAppStore notifications", () => {
    for (let i = 1; i <= 6; i++) {
      notify.info(`Message ${i}`);
    }

    const toasts = useUiFeedbackStore.getState().toasts;
    expect(toasts).toHaveLength(5);
    expect(toasts[0]?.message).toBe("Message 2");
    expect(toasts[4]?.message).toBe("Message 6");

    const notifications = useAppStore.getState().notifications;
    expect(notifications).toHaveLength(6);
    expect(notifications[0]?.message).toBe("Message 6");
  });

  it("dismisses individual toasts by id", () => {
    const id = notify.error("Upload failed", "Vault");
    expect(useUiFeedbackStore.getState().toasts).toHaveLength(1);

    useUiFeedbackStore.getState().dismissToast(id);
    expect(useUiFeedbackStore.getState().toasts).toHaveLength(0);
  });

  it("queues concurrent confirmation dialogs sequentially and resolves each promise", async () => {
    const firstPromise = requestConfirm({
      title: "Delete First",
      message: "Confirm first action?",
      tone: "danger",
    });
    const secondPromise = requestConfirm({
      title: "Delete Second",
      message: "Confirm second action?",
    });

    expect(useUiFeedbackStore.getState().activeConfirm?.title).toBe(
      "Delete First",
    );
    expect(useUiFeedbackStore.getState().confirmQueue).toHaveLength(1);

    useUiFeedbackStore.getState().resolveConfirm(true);
    await expect(firstPromise).resolves.toBe(true);

    expect(useUiFeedbackStore.getState().activeConfirm?.title).toBe(
      "Delete Second",
    );
    useUiFeedbackStore.getState().resolveConfirm(false);
    await expect(secondPromise).resolves.toBe(false);
    expect(useUiFeedbackStore.getState().activeConfirm).toBeNull();
  });
});
