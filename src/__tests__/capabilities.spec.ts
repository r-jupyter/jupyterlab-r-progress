import type { IAnnounceComm, IAnnounceKernel } from '../capabilities';
import { COMM_TARGET, KernelAnnouncer } from '../capabilities';

/** A kernel that records the comms opened to it. */
class FakeKernel implements IAnnounceKernel {
  status = 'idle';
  connectionStatus = 'connecting';
  comms: FakeComm[] = [];

  createComm(target: string): IAnnounceComm {
    const comm = new FakeComm(target);
    this.comms.push(comm);
    return comm;
  }

  /** The kernel closes the last comm, as one without the target does. */
  refuse(): void {
    const comm = this.comms[this.comms.length - 1];
    comm.isDisposed = true;
    comm.onClose?.({});
  }
}

class FakeComm implements IAnnounceComm {
  constructor(readonly target: string) {}
  sent: Array<[string, Record<string, unknown>]> = [];
  isDisposed = false;
  onClose: ((msg: unknown) => void) | undefined = undefined;

  open(data: Record<string, unknown>) {
    this.sent.push(['open', data]);
  }
  send(data: Record<string, unknown>) {
    this.sent.push(['send', data]);
  }
  close() {
    this.sent.push(['close', {}]);
    this.isDisposed = true;
  }
}

describe('KernelAnnouncer', () => {
  const capabilities = { 'r-jupyter.example': { protocols: [1] } };

  it('announces as soon as the kernel is connected, before it is idle', () => {
    const kernel = new FakeKernel();
    kernel.status = 'unknown';
    const announcer = new KernelAnnouncer(kernel, capabilities);
    expect(kernel.comms).toHaveLength(0);
    announcer.onConnectionStatus('connected');
    announcer.onStatus('idle');
    expect(kernel.comms).toHaveLength(1);

    // JupyterLab connects again after a restart.
    kernel.comms[0].isDisposed = true;
    announcer.onStatus('restarting');
    announcer.onConnectionStatus('connecting');
    expect(kernel.comms).toHaveLength(1);
    announcer.onConnectionStatus('connected');
    announcer.onStatus('idle');
    expect(kernel.comms).toHaveLength(2);
  });

  it('keeps its announcement when only the connection was lost', () => {
    const kernel = new FakeKernel();
    kernel.connectionStatus = 'connected';
    const announcer = new KernelAnnouncer(kernel, capabilities);
    announcer.onStatus('unknown');
    announcer.onConnectionStatus('connecting');
    announcer.onConnectionStatus('connected');
    expect(kernel.comms).toHaveLength(1);
  });

  it('does not ask a kernel that refused when it connects again', () => {
    const kernel = new FakeKernel();
    const announcer = new KernelAnnouncer(kernel, capabilities);
    kernel.refuse();
    announcer.onConnectionStatus('connected');
    expect(kernel.comms).toHaveLength(1);
  });

  it('announces once the kernel is idle', () => {
    const kernel = new FakeKernel();
    kernel.status = 'starting';
    const announcer = new KernelAnnouncer(kernel, capabilities);
    expect(kernel.comms).toHaveLength(0);

    announcer.onStatus('idle');
    announcer.onStatus('busy');
    announcer.onStatus('idle');
    expect(kernel.comms).toHaveLength(1);
    expect(kernel.comms[0].target).toBe(COMM_TARGET);
    expect(kernel.comms[0].sent).toEqual([
      [
        'open',
        {
          version: 1,
          capabilities: {
            [COMM_TARGET]: { protocols: [1] },
            'r-jupyter.example': { protocols: [1] }
          }
        }
      ]
    ]);
    expect(announcer.announced).toBe(true);
  });

  it('sends what changes, in full, and after a restart too', () => {
    const kernel = new FakeKernel();
    const announcer = new KernelAnnouncer(kernel, capabilities);
    const changed = { ...capabilities, other: { protocols: [2], more: 'x' } };
    announcer.update(changed);
    const announced = { [COMM_TARGET]: { protocols: [1] }, ...changed };
    expect(kernel.comms[0].sent[1]).toEqual([
      'send',
      { method: 'update', capabilities: announced }
    ]);

    announcer.onStatus('restarting');
    announcer.update(changed);
    expect(kernel.comms[0].sent).toHaveLength(2);
    announcer.onStatus('idle');
    expect(kernel.comms[1].sent).toEqual([
      ['open', { version: 1, capabilities: announced }]
    ]);
  });

  it('announces again after a restart', () => {
    const kernel = new FakeKernel();
    const announcer = new KernelAnnouncer(kernel, capabilities);
    kernel.comms[0].isDisposed = true;

    announcer.onStatus('restarting');
    expect(announcer.announced).toBe(false);
    announcer.onStatus('starting');
    announcer.onStatus('idle');
    expect(kernel.comms).toHaveLength(2);
  });

  it("doesn't ask a kernel that refused again, until it restarts", () => {
    const kernel = new FakeKernel();
    const announcer = new KernelAnnouncer(kernel, capabilities);
    kernel.refuse();
    expect(announcer.refused).toBe(true);

    announcer.onStatus('busy');
    announcer.onStatus('idle');
    expect(kernel.comms).toHaveLength(1);

    announcer.onStatus('autorestarting');
    announcer.onStatus('idle');
    expect(kernel.comms).toHaveLength(2);
  });

  it('withdraws by closing the comm', () => {
    const kernel = new FakeKernel();
    const announcer = new KernelAnnouncer(kernel, capabilities);
    announcer.withdraw();
    announcer.withdraw();

    expect(kernel.comms[0].sent.map(([type]) => type)).toEqual([
      'open',
      'close'
    ]);
    expect(announcer.announced).toBe(false);
    expect(announcer.refused).toBe(false);
  });

  it('gives up on kernels without comms', () => {
    const kernel = new FakeKernel();
    kernel.createComm = () => {
      throw new Error('no comms');
    };
    const announcer = new KernelAnnouncer(kernel, capabilities);
    expect(announcer.refused).toBe(true);
  });
});
