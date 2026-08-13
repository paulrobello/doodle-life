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

  it("confirms without an arithmetic or adult challenge", async () => {
    vi.spyOn(Date, "now").mockReturnValue(123_000);
    const onAuthorize = vi.fn<(next: GuardianGateState) => void>();
    const { container } = await renderDialog({
      gate: requestGuardianAction("delete-project", "delete-project-1"),
      onAuthorize,
      onCancel: vi.fn(),
      actionLabels: { "delete-project": "Deleting this saved project" },
    });

    expect(container.querySelector('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true");
    expect(container.textContent).toContain("Deleting this saved project");
    expect(container.textContent).not.toMatch(/grown-up|7 \+ 5/u);
    expect(container.querySelector("input")).toBeNull();
    await act(async () => getButton(container, "Continue").click());

    expect(onAuthorize).toHaveBeenCalledOnce();
    expect(onAuthorize).toHaveBeenCalledWith({
      status: "authorized",
      action: "delete-project",
      requestId: "delete-project-1",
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

function getButton(container: HTMLDivElement, label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Expected a ${label} button.`);
  }
  return button;
}
