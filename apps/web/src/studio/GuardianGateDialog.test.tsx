import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type GuardianGateState,
  LOCKED_GUARDIAN_GATE,
  requestGuardianAction,
} from "../local/guardian";
import { GuardianGateDialog, type GuardianGateDialogProps } from "./GuardianGateDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mountedRoots: Array<{ readonly root: Root; readonly container: HTMLDivElement }> = [];

afterEach(async () => {
  for (const { root, container } of mountedRoots.splice(0)) {
    await act(async () => root.unmount());
    container.remove();
  }
});

describe("GuardianGateDialog", () => {
  it("stays hidden while the gate is locked", async () => {
    const { container } = await renderDialog({
      gate: LOCKED_GUARDIAN_GATE,
      onAuthorize: vi.fn(),
      onCancel: vi.fn(),
    });

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("blocks a wrong answer and exposes an accessible error", async () => {
    const onAuthorize = vi.fn<(next: GuardianGateState) => void>();
    const { container } = await renderDialog({
      gate: requestGuardianAction("export", "export-1"),
      onAuthorize,
      onCancel: vi.fn(),
      actionLabels: { export: "Saving a movie" },
    });

    expect(container.querySelector('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true");
    expect(container.textContent).toContain("Saving a movie");
    await enterAnswerAndSubmit(container, "11");

    expect(onAuthorize).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("doesn't match yet");
    expect(container.querySelector("input")?.getAttribute("aria-invalid")).toBe("true");
  });

  it("returns one-shot authorization state for the correct answer", async () => {
    vi.spyOn(Date, "now").mockReturnValue(123_000);
    const onAuthorize = vi.fn<(next: GuardianGateState) => void>();
    const { container } = await renderDialog({
      gate: requestGuardianAction("share", "share-1"),
      onAuthorize,
      onCancel: vi.fn(),
    });

    await enterAnswerAndSubmit(container, " 12 ");

    expect(onAuthorize).toHaveBeenCalledOnce();
    expect(onAuthorize).toHaveBeenCalledWith({
      status: "authorized",
      action: "share",
      requestId: "share-1",
      expiresAt: 183_000,
    });
  });

  it("cancels without authorizing", async () => {
    const onAuthorize = vi.fn<(next: GuardianGateState) => void>();
    const onCancel = vi.fn();
    const { container } = await renderDialog({
      gate: requestGuardianAction("delete-recording", "delete-recording-1"),
      onAuthorize,
      onCancel,
    });

    await act(async () => {
      getButton(container, "Cancel").click();
    });

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onAuthorize).not.toHaveBeenCalled();
  });
});

async function renderDialog(props: GuardianGateDialogProps): Promise<{
  readonly root: Root;
  readonly container: HTMLDivElement;
}> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mountedRoots.push({ root, container });
  await act(async () => root.render(<GuardianGateDialog {...props} />));
  return { root, container };
}

async function enterAnswerAndSubmit(container: HTMLDivElement, answer: string): Promise<void> {
  const input = container.querySelector("input");
  const form = container.querySelector("form");
  if (!(input instanceof HTMLInputElement) || !(form instanceof HTMLFormElement)) {
    throw new Error("Expected the guardian answer form to render.");
  }

  await act(async () => {
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (valueSetter === undefined) {
      throw new Error("HTMLInputElement value setter is unavailable.");
    }
    valueSetter.call(input, answer);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function getButton(container: HTMLDivElement, label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Expected a ${label} button.`);
  }
  return button;
}
