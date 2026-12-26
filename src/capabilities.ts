import type { ISessionContext } from '@jupyterlab/apputils';
import type { Kernel } from '@jupyterlab/services';

/**
 * Tells kernels which protocols this extension speaks, so that code in the
 * kernel knows what a frontend will show before it sends it. This is the
 * frontend's side of the frontend capabilities protocol:
 * https://github.com/r-jupyter/hera/blob/main/PROTOCOL.md
 *
 * Each extension announces what it speaks itself, on a comm of its own: the
 * kernel puts together what the connections say. Nothing here is specific to
 * one extension: this file and its tests are the same in all of r-jupyter's.
 */

/** What an extension supports, by the name of the protocol. */
export type Capabilities = Record<string, ICapability>;

/** The versions of a protocol, and whatever else it announces, as JSON. */
export interface ICapability {
  protocols: number[];
  [field: string]: unknown;
}

/** The comm target the kernel registers, and the version spoken here. */
export const COMM_TARGET = 'r-jupyter.frontend-capabilities';
export const PROTOCOL_VERSION = 1;

/** What the announcer needs of a comm: JupyterLab's, or a fake in tests. */
export interface IAnnounceComm {
  open(data: Record<string, unknown>): unknown;
  send(data: Record<string, unknown>): unknown;
  close(): unknown;
  onClose: ((msg: unknown) => void) | undefined;
  readonly isDisposed: boolean;
}

/** What the announcer needs of a kernel connection. */
export interface IAnnounceKernel {
  readonly status: string;
  readonly connectionStatus: string;
  createComm(target: string): IAnnounceComm;
}

/** Statuses after which the kernel's process, and its comms, are gone. */
const ENDED = ['restarting', 'autorestarting', 'dead'];

/**
 * Announces capabilities to one kernel connection, over one comm.
 *
 * The comm is opened as soon as the kernel is connected, after it starts and
 * after each restart: JupyterLab sends messages in order, so the kernel has the
 * announcement before the cells of a notebook that is restarted and run at
 * once. When the kernel restarts by itself the connection stays, and the comm
 * is opened once the kernel is idle. A kernel that closes it, because it has
 * no such target (as ipykernel) or doesn't speak the version, isn't asked
 * again until it restarts: there is no loop of refusals.
 *
 * In a page, JupyterLab lets one connection per kernel handle comms: a
 * console opened on a notebook's kernel can't open one, and needn't, since
 * the page has already announced to that kernel.
 */
export class KernelAnnouncer {
  constructor(
    private readonly _kernel: IAnnounceKernel,
    private _capabilities: Capabilities
  ) {
    this.onStatus(_kernel.status);
    this.onConnectionStatus(_kernel.connectionStatus);
  }

  /** Whether the announcement is open on the kernel. */
  get announced(): boolean {
    return this._comm !== null && !this._comm.isDisposed;
  }

  /** Whether the kernel's current process refused the announcement. */
  get refused(): boolean {
    return this._refused;
  }

  /** Follows the kernel's status. */
  onStatus(status: string): void {
    if (ENDED.includes(status)) {
      this._comm = null;
      this._refused = false;
    } else if (status === 'idle') {
      this._announce();
    }
  }

  /** Follows the status of the connection to the kernel. */
  onConnectionStatus(status: string): void {
    if (status === 'connected' && this._kernel.status !== 'dead') {
      this._announce();
    }
  }

  /** Announces other capabilities from now on, in full. */
  update(capabilities: Capabilities): void {
    this._capabilities = capabilities;
    if (this.announced) {
      this._comm!.send({
        method: 'update',
        capabilities: this._announcement()
      });
    }
  }

  /** Withdraws the announcement, as when the connection goes away. */
  withdraw(): void {
    const comm = this._comm;
    this._comm = null;
    if (comm !== null && !comm.isDisposed) {
      comm.onClose = undefined;
      comm.close();
    }
  }

  private _announce(): void {
    if (!this.announced && !this._refused) {
      this._open();
    }
  }

  private _announcement(): Capabilities {
    return {
      // Says that this frontend tells what it supports.
      [COMM_TARGET]: { protocols: [PROTOCOL_VERSION] },
      ...this._capabilities
    };
  }

  private _open(): void {
    let comm: IAnnounceComm;
    try {
      comm = this._kernel.createComm(COMM_TARGET);
    } catch {
      // A kernel without comms, or a connection that doesn't handle them.
      this._refused = true;
      return;
    }
    comm.onClose = () => {
      if (this._comm === comm) {
        this._comm = null;
        this._refused = true;
      }
    };
    this._comm = comm;
    comm.open({
      version: PROTOCOL_VERSION,
      capabilities: this._announcement()
    });
  }

  private _comm: IAnnounceComm | null = null;
  private _refused = false;
}

/** A kernel connection, as the announcer uses it. */
function announceKernel(kernel: Kernel.IKernelConnection): IAnnounceKernel {
  return {
    get status() {
      return kernel.status;
    },
    get connectionStatus() {
      return kernel.connectionStatus;
    },
    createComm: target => {
      const comm = kernel.createComm(target);
      let handler: ((msg: unknown) => void) | undefined;
      comm.onClose = msg => handler?.(msg);
      return {
        open: data => comm.open(data as never),
        send: data => comm.send(data as never),
        close: () => comm.close(),
        get onClose() {
          return handler;
        },
        set onClose(value) {
          handler = value;
        },
        get isDisposed() {
          return comm.isDisposed;
        }
      };
    }
  };
}

/**
 * Announces capabilities to the kernels that sessions connect to: when they
 * connect, and after each restart. Closing the notebook or console, or
 * changing its kernel, withdraws the announcement, and so does the page when
 * it goes away: the kernel can't tell a closed page from its websocket.
 */
export class CapabilityAnnouncer {
  constructor(private _capabilities: Capabilities) {
    // A page restored from the browser's cache announces again once its
    // kernels are idle.
    window.addEventListener('pagehide', () => {
      for (const announcer of this._announcers) {
        announcer.withdraw();
      }
    });
  }

  /** Announces a capability, or another version of it, to every kernel. */
  set(name: string, capability: ICapability): void {
    this._capabilities = { ...this._capabilities, [name]: capability };
    for (const announcer of this._announcers) {
      announcer.update(this._capabilities);
    }
  }

  /**
   * Follows the kernels of a session. The kernel may open comms as soon as
   * it hears: register their targets first.
   */
  watch(sessionContext: ISessionContext): void {
    let release = () => {};
    let kernel: Kernel.IKernelConnection | null = null;

    const connect = () => {
      const next = sessionContext.session?.kernel ?? null;
      if (next === kernel) {
        return;
      }
      release();
      if (next !== null) {
        kernel = next;
        release = this._follow(next, () => {
          kernel = null;
          release = () => {};
        });
      }
    };

    sessionContext.kernelChanged.connect(connect);
    sessionContext.disposed.connect(() => {
      sessionContext.kernelChanged.disconnect(connect);
      release();
    });
    connect();
  }

  /** Announces to a kernel connection. Returns a function that stops. */
  private _follow(
    kernel: Kernel.IKernelConnection,
    released: () => void
  ): () => void {
    const announcer = new KernelAnnouncer(
      announceKernel(kernel),
      this._capabilities
    );
    this._announcers.add(announcer);
    const onStatus = (_: Kernel.IKernelConnection, status: Kernel.Status) =>
      announcer.onStatus(status);
    const onConnectionStatus = (
      _: Kernel.IKernelConnection,
      status: Kernel.ConnectionStatus
    ) => announcer.onConnectionStatus(status);
    const release = () => {
      kernel.statusChanged.disconnect(onStatus);
      kernel.connectionStatusChanged.disconnect(onConnectionStatus);
      kernel.disposed.disconnect(release);
      announcer.withdraw();
      this._announcers.delete(announcer);
      released();
    };
    kernel.statusChanged.connect(onStatus);
    kernel.connectionStatusChanged.connect(onConnectionStatus);
    kernel.disposed.connect(release);
    return release;
  }

  private readonly _announcers = new Set<KernelAnnouncer>();
}
