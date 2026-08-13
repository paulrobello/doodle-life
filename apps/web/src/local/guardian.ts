import type { LocalStorageBackend } from "./persistence";
import type { VoiceCaptureStatus } from "./voice";

export type GuardianAction = "export" | "share" | "delete-project" | "delete-recording";

export type GuardianGateState =
  | { readonly status: "locked" }
  | {
      readonly status: "awaiting-confirmation";
      readonly action: GuardianAction;
      readonly requestId: string;
    }
  | {
      readonly status: "authorized";
      readonly action: GuardianAction;
      readonly requestId: string;
      readonly expiresAt: number;
    };

export const LOCKED_GUARDIAN_GATE: GuardianGateState = Object.freeze({ status: "locked" });

export function requestGuardianAction(
  action: GuardianAction,
  requestId: string,
): GuardianGateState {
  if (requestId.trim().length === 0) {
    throw new Error("Guardian request id must not be empty");
  }
  return { status: "awaiting-confirmation", action, requestId };
}

export function authorizeGuardianAction(
  state: GuardianGateState,
  now: number,
  authorizationDurationMs = 60_000,
): GuardianGateState {
  if (state.status !== "awaiting-confirmation") {
    throw new Error("Guardian authorization requires a pending confirmation");
  }
  if (!Number.isFinite(authorizationDurationMs) || authorizationDurationMs <= 0) {
    throw new Error("Guardian authorization duration must be positive");
  }
  return { ...state, status: "authorized", expiresAt: now + authorizationDurationMs };
}

export interface GuardianAuthorizationResult {
  readonly allowed: boolean;
  readonly state: GuardianGateState;
}

export function consumeGuardianAuthorization(
  state: GuardianGateState,
  action: GuardianAction,
  now: number,
): GuardianAuthorizationResult {
  const allowed =
    state.status === "authorized" && state.action === action && now <= state.expiresAt;
  return { allowed, state: LOCKED_GUARDIAN_GATE };
}

export function cancelGuardianAction(): GuardianGateState {
  return LOCKED_GUARDIAN_GATE;
}

export interface LocalPrivacyDiagnosticInput {
  readonly sourceHash?: string;
  readonly storageBackend: LocalStorageBackend;
  readonly voicePresent: boolean;
  readonly microphoneStatus: VoiceCaptureStatus;
  readonly exportFormat?: "image/png" | "video/webm";
}

export interface LocalPrivacyDiagnostics {
  readonly policyVersion: 1;
  readonly localOnly: true;
  readonly network: {
    readonly requests: 0;
    readonly destinations: readonly [];
  };
  readonly artwork: {
    readonly sourceHash?: string;
    readonly immutableSource: true;
    readonly visiblePixelContract: "originalTexture × visualMask";
    readonly storage: "browser-memory" | "indexeddb";
  };
  readonly voice: {
    readonly present: boolean;
    readonly microphoneStatus: VoiceCaptureStatus;
    readonly amplitudeAnalysis: "browser-local";
    readonly trainingUse: false;
  };
  readonly export: {
    readonly format?: "image/png" | "video/webm";
    readonly destination: "local-download";
    readonly guardianGateRequired: false;
  };
  readonly cloudProcessing: false;
  readonly cloudSaving: false;
  readonly publicSharing: false;
  readonly researchContribution: false;
}

export function createLocalPrivacyDiagnostics(
  input: LocalPrivacyDiagnosticInput,
): LocalPrivacyDiagnostics {
  return {
    policyVersion: 1,
    localOnly: true,
    network: { requests: 0, destinations: [] },
    artwork: {
      sourceHash: input.sourceHash,
      immutableSource: true,
      visiblePixelContract: "originalTexture × visualMask",
      storage: input.storageBackend === "indexeddb" ? "indexeddb" : "browser-memory",
    },
    voice: {
      present: input.voicePresent,
      microphoneStatus: input.microphoneStatus,
      amplitudeAnalysis: "browser-local",
      trainingUse: false,
    },
    export: {
      format: input.exportFormat,
      destination: "local-download",
      guardianGateRequired: false,
    },
    cloudProcessing: false,
    cloudSaving: false,
    publicSharing: false,
    researchContribution: false,
  };
}
