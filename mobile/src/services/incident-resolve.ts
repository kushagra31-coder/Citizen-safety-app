import { InteractionManager } from "react-native";

export interface OptimisticResolveTarget {
  id: string;
  clientEventId: string;
  status: string;
  isDemoSession: boolean;
}

export interface OptimisticResolveCallbacks {
  applyOptimisticUi: () => void;
  stopSirenImmediate: () => void;
  resolveBackend: (incidentId: string) => Promise<boolean>;
  discardLocalDraft: (clientEventId: string) => Promise<void>;
  enqueueResolveRetry?: (incidentId: string, clientEventId?: string) => Promise<void>;
  onBackgroundComplete: (result: { backendSynced: boolean; note: string | null }) => void;
  scheduleAfterInteractions?: (fn: () => void) => void;
}

/**
 * Resolves an active SOS incident optimistically so the UI and siren respond immediately (<50ms),
 * deferring slow backend / storage / cleanup work behind InteractionManager.runAfterInteractions.
 */
export function executeOptimisticIncidentResolve(
  target: OptimisticResolveTarget,
  callbacks: OptimisticResolveCallbacks
): Promise<{ backendSynced: boolean; note: string | null }> {
  // 1. Synchronous immediate feedback: stop siren and switch UI to idle cleanly
  callbacks.stopSirenImmediate();
  callbacks.applyOptimisticUi();

  const schedule =
    callbacks.scheduleAfterInteractions ??
    ((fn: () => void) => {
      if (InteractionManager && typeof InteractionManager.runAfterInteractions === "function") {
        InteractionManager.runAfterInteractions(() => {
          setTimeout(fn, 0);
        });
      } else {
        setTimeout(fn, 0);
      }
    });

  // 2. Defer network resolve and outbox disk writes until animations/interactions settle
  return new Promise((resolve) => {
    schedule(() => {
      void (async () => {
        try {
          if (target.status === "draft_local") {
            await callbacks.discardLocalDraft(target.clientEventId);
            const result = {
              backendSynced: true,
              note: "Marked safe — local draft cleared.",
            };
            callbacks.onBackgroundComplete(result);
            resolve(result);
            return;
          }

          if (target.isDemoSession) {
            const result = {
              backendSynced: true,
              note: "Marked safe (local demo session).",
            };
            callbacks.onBackgroundComplete(result);
            resolve(result);
            return;
          }

          const ok = await callbacks.resolveBackend(target.id);
          if (!ok && callbacks.enqueueResolveRetry) {
            await callbacks.enqueueResolveRetry(target.id, target.clientEventId).catch(() => {});
          }
          const result = ok
            ? {
                backendSynced: true,
                note: "Marked safe — incident resolved on server.",
              }
            : {
                backendSynced: false,
                note: callbacks.enqueueResolveRetry
                  ? "Marked safe on this device — server resolve queued for retry."
                  : "Marked safe on this device — server resolve could not be confirmed (check Incident Log).",
              };
          callbacks.onBackgroundComplete(result);
          resolve(result);
        } catch {
          if (target.status !== "draft_local" && !target.isDemoSession && callbacks.enqueueResolveRetry) {
            await callbacks.enqueueResolveRetry(target.id, target.clientEventId).catch(() => {});
          }
          const result = {
            backendSynced: false,
            note: callbacks.enqueueResolveRetry && target.status !== "draft_local" && !target.isDemoSession
              ? "Marked safe on this device — server resolve queued for retry."
              : "Marked safe on this device — background sync failed (check Incident Log).",
          };
          callbacks.onBackgroundComplete(result);
          resolve(result);
        }
      })();
    });
  });
}
