/**
 * Lightweight session-scoped background poller backing the below-editor
 * mini-ranch dock bar. Uses monotonic poll sequence IDs and aborts superseded
 * requests so cluster switches never race or drop updates.
 */

import { POLL_INTERVAL_MS } from "./constants.js";
import type { RanchService } from "./ranch-service.js";
import type { RanchSnapshot } from "./types.js";

export interface DockSnapshotState {
  readonly active: boolean;
  readonly clusterId?: string;
  readonly snapshot: RanchSnapshot | null;
  readonly lastError?: string;
  readonly updatedAt: number;
}

export class RanchPoller {
  private readonly service: RanchService;
  private readonly intervalMs: number;
  private readonly now: () => number;

  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private abort: AbortController | null = null;
  private pollSeq = 0;
  private inFlight = false;
  private state: DockSnapshotState = { active: false, snapshot: null, updatedAt: 0 };

  constructor(params: {
    readonly service: RanchService;
    readonly intervalMs?: number;
    readonly now?: () => number;
  }) {
    this.service = params.service;
    this.intervalMs = params.intervalMs ?? POLL_INTERVAL_MS;
    this.now = params.now ?? Date.now;
  }

  getState(): DockSnapshotState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber errors.
      }
    }
  }

  /** Update cached snapshot directly (e.g., after `/rancher` panel fetches fresh data). */
  pushSnapshot(snapshot: RanchSnapshot, activate = false): void {
    const nextActive = activate || this.state.active;
    this.pollSeq += 1;
    this.abort?.abort();
    this.abort = null;
    this.inFlight = false;
    this.state = {
      active: nextActive,
      clusterId: snapshot.cluster.id,
      snapshot,
      updatedAt: this.now(),
    };
    if (nextActive && !this.timer) {
      this.ensureTimer();
    }
    this.emit();
  }

  start(clusterId?: string): void {
    const nextClusterId = clusterId ?? this.state.clusterId;
    const clusterChanged = nextClusterId !== this.state.clusterId;
    this.state = {
      active: true,
      clusterId: nextClusterId,
      snapshot: clusterChanged ? null : this.state.snapshot,
      lastError: undefined,
      updatedAt: this.now(),
    };
    this.ensureTimer();
    this.emit();
    void this.pollOnce(true);
  }

  stop(): void {
    this.pollSeq += 1;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.abort) {
      this.abort.abort();
      this.abort = null;
    }
    this.inFlight = false;
    this.state = { active: false, snapshot: null, updatedAt: this.now() };
    this.emit();
  }

  shutdown(): void {
    this.stop();
    this.listeners.clear();
  }

  private ensureTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.pollOnce(false);
    }, this.intervalMs);
    this.timer.unref?.();
  }

  async pollOnce(force = false): Promise<void> {
    if (!this.state.active) return;
    if (this.inFlight && !force) return;

    this.pollSeq += 1;
    const seq = this.pollSeq;
    const targetClusterId = this.state.clusterId;
    this.abort?.abort();
    const ctrl = new AbortController();
    this.abort = ctrl;
    this.inFlight = true;

    try {
      const snap = await this.service.getSnapshot(targetClusterId, {
        force,
        signal: ctrl.signal,
      });
      if (seq !== this.pollSeq || ctrl.signal.aborted || !this.state.active) return;
      this.state = {
        active: true,
        clusterId: snap.cluster.id,
        snapshot: snap,
        updatedAt: this.now(),
      };
      this.emit();
    } catch (err) {
      if (seq !== this.pollSeq || ctrl.signal.aborted || !this.state.active) return;
      this.state = {
        ...this.state,
        lastError: err instanceof Error ? err.message : String(err),
        updatedAt: this.now(),
      };
      this.emit();
    } finally {
      if (seq === this.pollSeq) {
        this.inFlight = false;
      }
    }
  }
}
