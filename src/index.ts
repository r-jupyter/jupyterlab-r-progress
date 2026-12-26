import type {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { Notification } from '@jupyterlab/apputils';
import type { ISessionContext } from '@jupyterlab/apputils';
import type { Cell, CodeCell } from '@jupyterlab/cells';
import { IConsoleTracker } from '@jupyterlab/console';
import { INotebookTracker } from '@jupyterlab/notebook';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import type { Kernel, KernelMessage } from '@jupyterlab/services';

type ExecuteFuture = Kernel.IShellFuture<
  KernelMessage.IExecuteRequestMsg,
  KernelMessage.IExecuteReplyMsg
>;

import { CapabilityAnnouncer } from './capabilities';
import { CellProgressView } from './cell';
import {
  COMM_TARGET,
  PROTOCOL_VERSIONS,
  parseMessage,
  parseOpen
} from './protocol';
import { SETTINGS_TARGET, SharedSettings } from './settings';
import { ProgressTracker } from './tracker';

/**
 * Kernel statuses after which the progresses of the kernel's previous process
 * are over (PROTOCOL.md, "Lifecycle").
 */
const ENDED: Kernel.Status[] = ['restarting', 'autorestarting', 'dead'];

/** Where the cells that may have sent a request are. */
interface ICells {
  notebooks: INotebookTracker | null;
  consoles: IConsoleTracker | null;
}

/** The future of the request a cell runs, if it runs one. */
function futureOf(cell: Cell): ExecuteFuture | undefined {
  return cell.model.type === 'code'
    ? ((cell as CodeCell).outputArea?.future ?? undefined)
    : undefined;
}

/**
 * The cell of this page that sent a request to a kernel, if one did: the
 * request's message id is unique, and a cell keeps the future of the request
 * it runs until it runs another. Whichever notebook or console is current
 * doesn't matter.
 */
function findCell(
  cells: ICells,
  kernelId: string,
  request: string
): { cell: Cell; future: ExecuteFuture } | null {
  const candidates: Cell[] = [];
  cells.notebooks?.forEach(panel => {
    if (panel.sessionContext.session?.kernel?.id === kernelId) {
      candidates.push(...panel.content.widgets);
    }
  });
  cells.consoles?.forEach(panel => {
    if (panel.sessionContext.session?.kernel?.id === kernelId) {
      candidates.push(...panel.console.cells);
      if (panel.console.promptCell) {
        candidates.push(panel.console.promptCell);
      }
    }
  });
  for (const cell of candidates) {
    const future = futureOf(cell);
    if (future && !future.isDisposed && future.msg.header.msg_id === request) {
      return { cell, future };
    }
  }
  return null;
}

/**
 * Registers the comm target on a kernel connection, and ends the kernel's
 * progresses when it restarts. JupyterLab keeps the targets of a connection
 * across restarts, so once is enough.
 */
function registerTarget(
  kernel: Kernel.IKernelConnection,
  tracker: ProgressTracker<Cell>,
  cells: ICells
): void {
  kernel.statusChanged.connect((_, status) => {
    if (ENDED.includes(status)) {
      tracker.endKernel(kernel.id);
    }
  });
  kernel.disposed.connect(() => {
    tracker.endKernel(kernel.id);
  });
  // The requests whose end, or whose cell's, this page watches, with the
  // comms of their progresses that are still open.
  const watched = new Map<string, Set<Kernel.IComm>>();
  kernel.registerCommTarget(COMM_TARGET, (comm, msg) => {
    // The request the progress belongs to. Progress of a request this page
    // didn't send is another frontend's: left alone, comm included, before
    // looking at it, since that frontend may speak versions this one doesn't.
    const request = (msg.parent_header as { msg_id?: string }).msg_id;
    if (!request) {
      return;
    }
    const found = tracker.hostOf(request)
      ? null
      : findCell(cells, kernel.id, request);
    const cell = tracker.hostOf(request) ?? found?.cell;
    if (!cell) {
      return;
    }
    const result = parseOpen(msg.content.data);
    if (!result.ok) {
      console.warn(
        `${COMM_TARGET}: ignored progress on comm ${comm.commId}: ${result.reason}`
      );
      comm.close(
        result.reason === 'unsupported-version'
          ? { reason: result.reason, versions: PROTOCOL_VERSIONS }
          : { reason: result.reason }
      );
      return;
    }
    if (found && !watched.has(request)) {
      // Progress never outlives the request, nor its cell. The comms the
      // kernel left open are closed: their progress is over (PROTOCOL.md,
      // "Lifecycle").
      watched.set(request, new Set());
      const end = () => {
        const open = watched.get(request) ?? new Set<Kernel.IComm>();
        watched.delete(request);
        found.cell.disposed.disconnect(end);
        tracker.endRequest(request);
        for (const comm of open) {
          if (!comm.isDisposed) {
            comm.close({ reason: 'request-ended' });
          }
        }
      };
      found.future.done.then(end, end);
      found.cell.disposed.connect(end);
    }
    // Comm ids are unique to a kernel, not across kernels.
    const id = `${kernel.id}/${comm.commId}`;
    tracker.start(kernel.id, request, cell, id, result.progress);
    watched.get(request)?.add(comm);
    comm.onMsg = msg => {
      const message = parseMessage(msg.content.data);
      if (message?.method === 'update') {
        tracker.update(id, message.update);
      } else if (message?.method === 'end') {
        tracker.end(id, message.status);
      }
    };
    comm.onClose = () => {
      watched.get(request)?.delete(comm);
      tracker.end(id, 'aborted');
    };
  });
}

/**
 * Registers the comm target on each kernel the session connects to.
 */
function watch(
  sessionContext: ISessionContext,
  tracker: ProgressTracker<Cell>,
  cells: ICells,
  registered: WeakSet<Kernel.IKernelConnection>
): void {
  const connect = () => {
    const kernel = sessionContext.session?.kernel;
    // In a page, one connection per kernel handles comms: progress of cells
    // of other notebooks and consoles on the kernel arrives through it too.
    if (kernel && kernel.handleComms && !registered.has(kernel)) {
      registered.add(kernel);
      registerTarget(kernel, tracker, cells);
    }
  };
  sessionContext.kernelChanged.connect(connect);
  sessionContext.disposed.connect(() => {
    sessionContext.kernelChanged.disconnect(connect);
  });
  connect();
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: '@r-jupyter/jupyterlab-progress:plugin',
  description:
    'Shows the progress kernels report as a thin bar on the cell that runs',
  autoStart: true,
  optional: [INotebookTracker, IConsoleTracker],
  activate: (
    app: JupyterFrontEnd,
    notebooks: INotebookTracker | null,
    consoles: IConsoleTracker | null
  ) => {
    const cells: ICells = { notebooks, consoles };
    const tracker = new ProgressTracker<Cell>(new CellProgressView());
    const registered = new WeakSet<Kernel.IKernelConnection>();

    // Kernels can tell that this frontend shows progress.
    const announcer = new CapabilityAnnouncer({
      [COMM_TARGET]: { protocols: PROTOCOL_VERSIONS }
    });

    // A kernel shut down, from this page or elsewhere, ends its progress.
    app.serviceManager.kernels.runningChanged.connect((_, running) => {
      const alive = new Set(running.map(model => model.id));
      for (const kernelId of tracker.kernels()) {
        if (!alive.has(kernelId)) {
          tracker.endKernel(kernelId);
        }
      }
    });

    // The comm target first: the kernel may open a comm as soon as it hears.
    const follow = (sessionContext: ISessionContext) => {
      watch(sessionContext, tracker, cells, registered);
      announcer.watch(sessionContext);
    };
    for (const tracked of [notebooks, consoles]) {
      tracked?.forEach(panel => follow(panel.sessionContext));
      tracked?.widgetAdded.connect((_, panel) => follow(panel.sessionContext));
    }

    console.log(
      'JupyterLab extension @r-jupyter/jupyterlab-progress is activated!'
    );
  }
};

/**
 * Registers the comm target of the settings requests on each kernel a session
 * connects to. JupyterLab keeps the targets of a connection across restarts.
 */
function serveSettings(
  sessionContext: ISessionContext,
  settings: SharedSettings,
  served: WeakSet<Kernel.IKernelConnection>
): void {
  const connect = () => {
    const kernel = sessionContext.session?.kernel;
    // In a page, one connection per kernel handles comms.
    if (!kernel || !kernel.handleComms || served.has(kernel)) {
      return;
    }
    served.add(kernel);
    kernel.registerCommTarget(SETTINGS_TARGET, (comm, msg) => {
      // Not awaited: the kernel's other messages don't wait for the server
      // to save a setting.
      void settings.request(msg.content.data).then(reply => {
        if (reply.status === 'error') {
          const message =
            'message' in reply
              ? reply.message
              : 'The request is in a version this frontend does not speak.';
          // The kernel hears of it after the cell that asked has ended, when
          // it has no output to say it in.
          Notification.error(
            `A kernel could not change a setting. ${message}`,
            // Shown until it is dismissed, not only kept in the list.
            { autoClose: false }
          );
        }
        if (!comm.isDisposed) {
          comm.close(reply as never);
        }
      });
    });
  };
  sessionContext.kernelChanged.connect(connect);
  sessionContext.disposed.connect(() => {
    sessionContext.kernelChanged.disconnect(connect);
  });
  connect();
}

/**
 * Shares settings with kernels, such as where progress shows. Apart from the
 * progress, so that it can be disabled without it.
 */
const settingsPlugin: JupyterFrontEndPlugin<void> = {
  id: '@r-jupyter/jupyterlab-progress:settings',
  description:
    'Shares with kernels the settings of the extensions that say so in their schema',
  autoStart: true,
  requires: [ISettingRegistry],
  optional: [INotebookTracker, IConsoleTracker],
  activate: (
    app: JupyterFrontEnd,
    registry: ISettingRegistry,
    notebooks: INotebookTracker | null,
    consoles: IConsoleTracker | null
  ) => {
    // On an announcement of its own, which changes with the settings.
    const announcer = new CapabilityAnnouncer({});
    const settings = new SharedSettings(registry, capability =>
      announcer.set(SETTINGS_TARGET, capability)
    );
    void settings.start();

    const served = new WeakSet<Kernel.IKernelConnection>();
    const follow = (sessionContext: ISessionContext) => {
      serveSettings(sessionContext, settings, served);
      announcer.watch(sessionContext);
    };
    for (const tracked of [notebooks, consoles]) {
      tracked?.forEach(panel => follow(panel.sessionContext));
      tracked?.widgetAdded.connect((_, panel) => follow(panel.sessionContext));
    }
  }
};

export default [plugin, settingsPlugin];
