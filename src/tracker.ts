import type { EndStatus, IProgress, IProgressUpdate } from './protocol';

/** The progress a request shows. */
export interface IShownProgress extends IProgress {
  /** When the progress started, in milliseconds since the epoch. */
  started: number;
  /** How many progresses of the request are running, this one included. */
  running: number;
}

/**
 * Shows the progress of requests, wherever they belong, such as on a
 * notebook cell. `H` is what the view needs to find where: the tracker only
 * hands it back.
 */
export interface IProgressView<H> {
  /** Shows the progress of a request, or shows its new values. */
  show(host: H, progress: IShownProgress): void;
  /** No progress of the request runs any more. */
  hide(host: H, status: EndStatus): void;
}

interface IRunning extends IProgress {
  started: number;
}

interface IRequest<H> {
  kernel: string;
  host: H;
  /** The progresses still running, by comm id, in the order they started. */
  running: Map<string, IRunning>;
}

/**
 * The progresses of the requests a page sent, as PROTOCOL.md describes their
 * lifecycle. A request shows the progress that started first among those
 * still running. Requests are identified by the id of their message, unique
 * across kernels.
 */
export class ProgressTracker<H> {
  constructor(
    private readonly view: IProgressView<H>,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Starts a progress, on its own comm, for a request that `host` locates. A
   * request that already has progresses keeps the host it had. `comm`
   * identifies the progress among all kernels' progresses.
   */
  start(
    kernel: string,
    request: string,
    host: H,
    comm: string,
    progress: IProgress
  ): void {
    let entry = this.requests.get(request);
    if (!entry) {
      entry = { kernel, host, running: new Map() };
      this.requests.set(request, entry);
    }
    this.comms.set(comm, request);
    entry.running.set(comm, { ...progress, started: this.now() });
    this.refresh(entry, 'done');
  }

  /** Updates the progress of a comm, if it is still running. */
  update(comm: string, update: IProgressUpdate): void {
    const entry = this.entryOf(comm);
    const progress = entry?.running.get(comm);
    if (!entry || !progress) {
      return;
    }
    if (update.total !== undefined) {
      progress.total = update.total;
    }
    if (update.value !== undefined) {
      progress.value = update.value;
    }
    if (update.message !== undefined) {
      progress.message = update.message;
    }
    if (progress.total !== null && progress.value > progress.total) {
      progress.value = progress.total;
    }
    this.refresh(entry, 'done');
  }

  /** Ends the progress of a comm. Ending it again does nothing. */
  end(comm: string, status: EndStatus): void {
    const request = this.comms.get(comm);
    const entry = this.entryOf(comm);
    this.comms.delete(comm);
    if (!entry || !request || !entry.running.delete(comm)) {
      return;
    }
    this.refresh(entry, status);
    if (entry.running.size === 0) {
      this.requests.delete(request);
    }
  }

  /**
   * The request ended: the progresses it didn't end are aborted
   * (PROTOCOL.md, "Lifecycle").
   */
  endRequest(request: string): void {
    const entry = this.requests.get(request);
    if (!entry) {
      return;
    }
    for (const comm of entry.running.keys()) {
      this.comms.delete(comm);
    }
    entry.running.clear();
    this.requests.delete(request);
    this.view.hide(entry.host, 'aborted');
  }

  /** The kernel restarted, died or shut down. */
  endKernel(kernel: string): void {
    for (const [request, entry] of [...this.requests]) {
      if (entry.kernel === kernel) {
        this.endRequest(request);
      }
    }
  }

  /** Where a request with progresses running shows them. */
  hostOf(request: string): H | undefined {
    return this.requests.get(request)?.host;
  }

  /** The kernels with progresses running. */
  kernels(): string[] {
    return [...new Set([...this.requests.values()].map(entry => entry.kernel))];
  }

  private entryOf(comm: string): IRequest<H> | undefined {
    const request = this.comms.get(comm);
    return request === undefined ? undefined : this.requests.get(request);
  }

  /** Shows the first progress still running, or hides the request's. */
  private refresh(entry: IRequest<H>, status: EndStatus): void {
    const first = entry.running.values().next();
    if (first.done) {
      this.view.hide(entry.host, status);
      return;
    }
    this.view.show(entry.host, { ...first.value, running: entry.running.size });
  }

  private readonly requests = new Map<string, IRequest<H>>();
  private readonly comms = new Map<string, string>();
}

/** A duration, in words short enough for a tooltip. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(Math.round(ms / 1000), 0);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  }
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** The fraction done, from 0 to 1, or null when indeterminate. */
export function fraction(progress: IProgress): number | null {
  if (progress.total === null) {
    return null;
  }
  return Math.min(Math.max(progress.value / progress.total, 0), 1);
}

/** What a tooltip says of a progress, one fact a line. */
export function describe(progress: IShownProgress, now: number): string {
  const lines: string[] = [];
  if (progress.message) {
    lines.push(progress.message);
  }
  const done = fraction(progress);
  if (done !== null) {
    lines.push(
      `${progress.value} of ${progress.total} (${Math.floor(done * 100)}%)`
    );
  } else if (progress.value > 0) {
    lines.push(`${progress.value} done`);
  }
  lines.push(`Elapsed: ${formatDuration(now - progress.started)}`);
  if (progress.running > 1) {
    lines.push(`${progress.running - 1} more running inside`);
  }
  return lines.join('\n');
}
