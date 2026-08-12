import { type FormEvent, useEffect, useId, useRef, useState } from "react";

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
  const answerId = useId();
  const errorId = useId();
  const answerInputRef = useRef<HTMLInputElement>(null);
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    answerInputRef.current?.focus();
  }, []);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (answer.trim() !== "12") {
      setError("That answer doesn't match yet. Ask a grown-up to try again.");
      return;
    }

    setError(null);
    onAuthorize(authorizeGuardianAction(gate, Date.now()));
  };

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
        <h2 id={titleId}>Grown-up check</h2>
        <p id={descriptionId}>
          {actionLabel} needs a grown-up. This check only unlocks the requested action; it does not
          perform it.
        </p>

        <form onSubmit={submit} noValidate>
          <label htmlFor={answerId}>What is 7 + 5?</label>
          <input
            ref={answerInputRef}
            id={answerId}
            name="guardian-answer"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            value={answer}
            aria-invalid={error !== null}
            aria-describedby={error === null ? descriptionId : `${descriptionId} ${errorId}`}
            onChange={(event) => {
              setAnswer(event.currentTarget.value);
              if (error !== null) {
                setError(null);
              }
            }}
          />
          {error === null ? null : (
            <p id={errorId} role="alert">
              {error}
            </p>
          )}

          <div className="guardian-gate-actions">
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit">Continue as grown-up</button>
          </div>
        </form>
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
