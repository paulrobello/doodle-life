import { useEffect, useId, useRef } from "react";

import {
  authorizeGuardianAction,
  type GuardianAction,
  type GuardianGateState,
} from "../local/guardian";

export type GuardianActionLabels = Readonly<Partial<Record<GuardianAction, string>>>;

export const DEFAULT_GUARDIAN_ACTION_LABELS: Readonly<Record<GuardianAction, string>> =
  Object.freeze({
    export: "Exporting this project",
    share: "Sharing this project",
    "delete-project": "Deleting this project",
    "delete-recording": "Deleting this recording",
  });

export interface GuardianGateDialogProps {
  readonly gate: GuardianGateState;
  readonly onAuthorize: (next: GuardianGateState) => void;
  readonly onCancel: () => void;
  readonly actionLabels?: GuardianActionLabels;
}

export function GuardianGateDialog({
  gate,
  onAuthorize,
  onCancel,
  actionLabels,
}: GuardianGateDialogProps) {
  if (gate.status !== "awaiting-confirmation") {
    return null;
  }

  return (
    <PendingGuardianGateDialog
      key={gate.requestId}
      gate={gate}
      onAuthorize={onAuthorize}
      onCancel={onCancel}
      actionLabel={actionLabelFor(gate.action, actionLabels)}
    />
  );
}

interface PendingGuardianGateDialogProps {
  readonly gate: Extract<GuardianGateState, { readonly status: "awaiting-confirmation" }>;
  readonly onAuthorize: (next: GuardianGateState) => void;
  readonly onCancel: () => void;
  readonly actionLabel: string;
}

function PendingGuardianGateDialog({
  gate,
  onAuthorize,
  onCancel,
  actionLabel,
}: PendingGuardianGateDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const continueButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    continueButtonRef.current?.focus();
  }, []);

  return (
    <div
      className="guardian-gate-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onCancel();
        }
      }}
    >
      <section className="guardian-gate-dialog">
        <h2 id={titleId}>Confirm action</h2>
        <p id={descriptionId}>
          {actionLabel} changes data stored in this browser. Continue only if that is what you
          intended.
        </p>

        <div className="guardian-gate-actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button
            ref={continueButtonRef}
            type="button"
            onClick={() => onAuthorize(authorizeGuardianAction(gate, Date.now()))}
          >
            Continue
          </button>
        </div>
      </section>
    </div>
  );
}

function actionLabelFor(action: GuardianAction, labels?: GuardianActionLabels): string {
  const customLabel = labels?.[action]?.trim();
  return customLabel === undefined || customLabel.length === 0
    ? DEFAULT_GUARDIAN_ACTION_LABELS[action]
    : customLabel;
}
