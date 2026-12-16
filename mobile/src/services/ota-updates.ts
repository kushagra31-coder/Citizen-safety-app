import * as Updates from "expo-updates";
import { AppState, AppStateStatus, Platform } from "react-native";

const MIN_CHECK_INTERVAL_MS = 30_000;

export function canCheckOtaUpdates(): boolean {
  return !__DEV__ && Platform.OS !== "web" && Boolean(Updates.isEnabled);
}

/**
 * Checks Expo EAS Updates and immediately fetches + reloads if a newer bundle
 * was published from GitHub Actions. Fails silently when offline or in dev mode.
 */
export async function syncLatestOtaUpdate(): Promise<boolean> {
  if (!canCheckOtaUpdates()) return false;
  try {
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) return false;

    const fetched = await Updates.fetchUpdateAsync();
    if (fetched.isNew) {
      await Updates.reloadAsync();
      return true;
    }
  } catch {
    // Non-blocking: offline or transient network error must never disrupt safety UI.
  }
  return false;
}

/**
 * Checks on initial launch and whenever the app comes back to the foreground
 * (throttled to once every 30s).
 */
export function startAutoOtaUpdateSync(): () => void {
  if (!canCheckOtaUpdates()) return () => {};

  let lastCheckAt = Date.now();
  let inFlight = false;

  const runCheck = () => {
    if (inFlight) return;
    inFlight = true;
    void syncLatestOtaUpdate().finally(() => {
      inFlight = false;
      lastCheckAt = Date.now();
    });
  };

  runCheck();

  const subscription = AppState.addEventListener("change", (nextState: AppStateStatus) => {
    if (nextState === "active" && Date.now() - lastCheckAt >= MIN_CHECK_INTERVAL_MS) {
      runCheck();
    }
  });

  return () => {
    subscription.remove();
  };
}
