import { Platform } from "react-native";
import * as FileSystem from "expo-file-system";
import {
  createIncidentAPI,
  CreateIncidentPayload,
  IncidentResponse,
  resolveIncidentAPI,
} from "./api";

export type OutboxStatus = "NOT_SENT" | "PENDING" | "SENT_ACCEPTED" | "FAILED";
export type OutboxItemKind = "create_incident" | "resolve_incident";

export interface OutboxItem {
  id: string;
  kind?: OutboxItemKind;
  payload?: CreateIncidentPayload;
  resolve_incident_id?: string;
  client_event_id?: string;
  queued_at: string;
  retry_count: number;
  status: OutboxStatus;
  last_error?: string;
  last_attempt_at?: string;
  next_retry_at?: string;
}

type OutboxListener = (items: OutboxItem[]) => void;

const STORAGE_KEY = "SHEILD_OFFLINE_OUTBOX_V1";

const getDocDir = (): string => {
  try {
    return (FileSystem as any).documentDirectory || (FileSystem as any).cacheDirectory || "";
  } catch (e) {
    return "";
  }
};

async function readStorage(): Promise<OutboxItem[]> {
  try {
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.localStorage) {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      }
    } else {
      const docDir = getDocDir();
      if (docDir) {
        const filePath = `${docDir}sheild_offline_outbox_v1.json`;
        const getInfo = (FileSystem as any).getInfoAsync;
        const readStr = (FileSystem as any).readAsStringAsync;
        if (getInfo && readStr) {
          const info = await getInfo(filePath);
          if (info && info.exists) {
            const raw = await readStr(filePath);
            if (raw) return JSON.parse(raw);
          }
        }
      }
    }
  } catch (err) {
    console.warn("[OfflineOutbox] Failed reading storage, defaulting to empty queue:", err);
  }
  return [];
}

async function writeStorage(queue: OutboxItem[]): Promise<void> {
  try {
    const json = JSON.stringify(queue);
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, json);
      }
    } else {
      const docDir = getDocDir();
      if (docDir) {
        const filePath = `${docDir}sheild_offline_outbox_v1.json`;
        const writeStr = (FileSystem as any).writeAsStringAsync;
        if (writeStr) {
          await writeStr(filePath, json);
        }
      }
    }
  } catch (err) {
    console.warn("[OfflineOutbox] Failed writing storage:", err);
  }
}

class OfflineOutbox {
  private queue: OutboxItem[] = [];
  private isLoaded: boolean = false;
  private isSyncing: boolean = false;
  private discardedIds: Set<string> = new Set();
  private listeners: Set<OutboxListener> = new Set();

  constructor() {
    void this.init();
  }

  private notify() {
    const snap = this.queue.filter((i) => i.status !== "SENT_ACCEPTED");
    this.listeners.forEach((cb) => cb([...snap]));
  }

  public subscribe(listener: OutboxListener): () => void {
    this.listeners.add(listener);
    void this.getPending().then((items) => listener([...items]));
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async init(): Promise<OutboxItem[]> {
    if (this.isLoaded) return this.queue;
    this.queue = await readStorage();
    this.isLoaded = true;
    return this.queue;
  }

  public async enqueue(payload: CreateIncidentPayload): Promise<OutboxItem> {
    await this.init();

    // Preserve client_event_id idempotency
    const existing = this.queue.find((i) => i.id === payload.client_event_id);
    if (existing) {
      return existing;
    }

    this.discardedIds.delete(payload.client_event_id);

    const item: OutboxItem = {
      id: payload.client_event_id,
      kind: "create_incident",
      payload,
      client_event_id: payload.client_event_id,
      queued_at: new Date().toISOString(),
      retry_count: 0,
      status: "NOT_SENT",
      next_retry_at: new Date().toISOString(),
    };

    this.queue.push(item);
    await writeStorage(this.queue);
    this.notify();
    return item;
  }

  public async enqueueResolve(incidentId: string, clientEventId?: string): Promise<OutboxItem> {
    await this.init();

    const resolveKey = `resolve:${incidentId}`;
    const existing = this.queue.find((i) => i.id === resolveKey);
    if (existing) {
      return existing;
    }

    const item: OutboxItem = {
      id: resolveKey,
      kind: "resolve_incident",
      resolve_incident_id: incidentId,
      client_event_id: clientEventId,
      queued_at: new Date().toISOString(),
      retry_count: 0,
      status: "NOT_SENT",
      next_retry_at: new Date().toISOString(),
    };

    this.queue.push(item);
    await writeStorage(this.queue);
    this.notify();
    return item;
  }

  public async getPending(): Promise<OutboxItem[]> {
    await this.init();
    return this.queue.filter(i => i.status !== "SENT_ACCEPTED");
  }

  public async getAll(): Promise<OutboxItem[]> {
    await this.init();
    return this.queue;
  }

  public async clear(): Promise<void> {
    this.queue = [];
    await writeStorage(this.queue);
    this.notify();
  }

  public async discard(clientEventId: string): Promise<void> {
    await this.init();
    if (this.isSyncing) {
      this.discardedIds.add(clientEventId);
    }
    const next = this.queue.filter(
      (i) => !(i.id === clientEventId && i.kind !== "resolve_incident")
    );
    if (next.length !== this.queue.length) {
      this.queue = next;
      await writeStorage(this.queue);
      this.notify();
    }
  }

  public async sync(): Promise<{
    synced: IncidentResponse[];
    resolvedIds: string[];
    failedCount: number;
  }> {
    await this.init();

    if (this.isSyncing) {
      return {
        synced: [],
        resolvedIds: [],
        failedCount: this.queue.filter((i) => i.status !== "SENT_ACCEPTED").length,
      };
    }

    this.isSyncing = true;
    const synced: IncidentResponse[] = [];
    const resolvedIds: string[] = [];
    const deferredResolves: Array<{ incidentId: string; clientEventId?: string }> = [];

    for (const item of this.queue) {
      if (item.status === "SENT_ACCEPTED") {
        continue;
      }

      item.status = "PENDING";
      item.last_attempt_at = new Date().toISOString();
      item.retry_count += 1;
      await writeStorage(this.queue);

      try {
        if (item.kind === "resolve_incident" && item.resolve_incident_id) {
          const ok = await resolveIncidentAPI(item.resolve_incident_id);
          if (ok) {
            item.status = "SENT_ACCEPTED";
            item.next_retry_at = undefined;
            item.last_error = undefined;
            resolvedIds.push(item.resolve_incident_id);
          } else {
            const delayMs = Math.min(30000, 2000 * Math.pow(2, Math.min(item.retry_count, 4)));
            item.status = "FAILED";
            item.last_error = "Server unavailable or resolve failed";
            item.next_retry_at = new Date(Date.now() + delayMs).toISOString();
          }
          continue;
        }

        if (!item.payload) {
          item.status = "SENT_ACCEPTED";
          continue;
        }

        const res = await createIncidentAPI(item.payload);
        if (res) {
          if (this.discardedIds.has(item.id)) {
            this.discardedIds.delete(item.id);
            const resolvedOk = await resolveIncidentAPI(res.id);
            item.status = "SENT_ACCEPTED";
            item.next_retry_at = undefined;
            item.last_error = undefined;
            if (resolvedOk) {
              resolvedIds.push(res.id);
            } else {
              deferredResolves.push({ incidentId: res.id, clientEventId: item.id });
            }
          } else {
            item.status = "SENT_ACCEPTED";
            item.next_retry_at = undefined;
            item.last_error = undefined;
            synced.push(res);
          }
        } else if (this.discardedIds.has(item.id)) {
          this.discardedIds.delete(item.id);
          item.status = "SENT_ACCEPTED";
        } else {
          const delayMs = Math.min(30000, 2000 * Math.pow(2, Math.min(item.retry_count, 4)));
          item.status = "FAILED";
          item.last_error = "Server unavailable or network request failed";
          item.next_retry_at = new Date(Date.now() + delayMs).toISOString();
        }
      } catch (err: any) {
        if (this.discardedIds.has(item.id)) {
          this.discardedIds.delete(item.id);
          item.status = "SENT_ACCEPTED";
        } else {
          const delayMs = Math.min(30000, 2000 * Math.pow(2, Math.min(item.retry_count, 4)));
          item.status = "FAILED";
          item.last_error = err?.message || "Network execution exception";
          item.next_retry_at = new Date(Date.now() + delayMs).toISOString();
        }
      }
    }

    // Prune successfully sent items from persistent queue to keep it clean
    this.queue = this.queue.filter((i) => i.status !== "SENT_ACCEPTED");
    for (const pendingResolve of deferredResolves) {
      const resolveKey = `resolve:${pendingResolve.incidentId}`;
      if (!this.queue.some((i) => i.id === resolveKey)) {
        this.queue.push({
          id: resolveKey,
          kind: "resolve_incident",
          resolve_incident_id: pendingResolve.incidentId,
          client_event_id: pendingResolve.clientEventId,
          queued_at: new Date().toISOString(),
          retry_count: 0,
          status: "NOT_SENT",
          next_retry_at: new Date().toISOString(),
        });
      }
    }
    await writeStorage(this.queue);
    this.isSyncing = false;
    this.notify();

    return { synced, resolvedIds, failedCount: this.queue.length };
  }
}

export const offlineOutbox = new OfflineOutbox();
