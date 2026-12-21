import type { EndStatus } from '../protocol';
import type { IProgressView, IShownProgress } from '../tracker';
import {
  describe as describeProgress,
  formatDuration,
  ProgressTracker
} from '../tracker';

type Event =
  | ['show', string, Omit<IShownProgress, 'started'>]
  | ['hide', string, EndStatus];

class FakeView implements IProgressView<string> {
  events: Event[] = [];
  show(host: string, progress: IShownProgress): void {
    const { started, ...rest } = progress;
    void started;
    this.events.push(['show', host, rest]);
  }
  hide(host: string, status: EndStatus): void {
    this.events.push(['hide', host, status]);
  }
}

const progress = (total: number | null, value = 0, message = '') => ({
  total,
  value,
  message
});

function setup() {
  const view = new FakeView();
  const tracker = new ProgressTracker<string>(view, () => 1000);
  return { view, tracker };
}

describe('ProgressTracker', () => {
  it('shows a progress from start to end', () => {
    const { view, tracker } = setup();
    tracker.start('k', 'r1', 'cell1', 'c1', progress(10));
    tracker.update('c1', { value: 4, message: 'Reading' });
    tracker.end('c1', 'done');
    expect(view.events).toEqual([
      ['show', 'cell1', { ...progress(10), running: 1 }],
      ['show', 'cell1', { ...progress(10, 4, 'Reading'), running: 1 }],
      ['hide', 'cell1', 'done']
    ]);
    expect(tracker.hostOf('r1')).toBeUndefined();
  });

  it('keeps the value within the total', () => {
    const { view, tracker } = setup();
    tracker.start('k', 'r1', 'cell1', 'c1', progress(10));
    tracker.update('c1', { value: 12 });
    expect(view.events[1][2]).toMatchObject({ value: 10 });
  });

  it('shows the progress that started first among those running', () => {
    const { view, tracker } = setup();
    tracker.start('k', 'r1', 'cell1', 'outer', progress(2));
    tracker.start('k', 'r1', 'ignored', 'inner', progress(100));
    tracker.update('inner', { value: 50 });
    tracker.end('inner', 'done');
    tracker.update('outer', { value: 1 });
    tracker.end('outer', 'done');
    expect(view.events).toEqual([
      ['show', 'cell1', { ...progress(2), running: 1 }],
      ['show', 'cell1', { ...progress(2), running: 2 }],
      ['show', 'cell1', { ...progress(2), running: 2 }],
      ['show', 'cell1', { ...progress(2), running: 1 }],
      ['show', 'cell1', { ...progress(2, 1), running: 1 }],
      ['hide', 'cell1', 'done']
    ]);
  });

  it('shows the next progress when the first one ends', () => {
    const { view, tracker } = setup();
    tracker.start('k', 'r1', 'cell1', 'a', progress(2));
    tracker.start('k', 'r1', 'cell1', 'b', progress(null));
    tracker.end('a', 'done');
    expect(view.events[view.events.length - 1]).toEqual([
      'show',
      'cell1',
      { ...progress(null), running: 1 }
    ]);
  });

  it('ignores messages on comms it does not know, or that ended', () => {
    const { view, tracker } = setup();
    tracker.update('nope', { value: 1 });
    tracker.end('nope', 'done');
    tracker.start('k', 'r1', 'cell1', 'c1', progress(3));
    tracker.end('c1', 'done');
    tracker.end('c1', 'aborted');
    tracker.update('c1', { value: 2 });
    expect(view.events).toHaveLength(2);
  });

  it('aborts what a request did not end, when it ends', () => {
    const { view, tracker } = setup();
    tracker.start('k', 'r1', 'cell1', 'c1', progress(3));
    tracker.start('k', 'r1', 'cell1', 'c2', progress(3));
    tracker.endRequest('r1');
    tracker.endRequest('r1');
    tracker.update('c1', { value: 2 });
    expect(view.events[view.events.length - 1]).toEqual([
      'hide',
      'cell1',
      'aborted'
    ]);
    expect(view.events).toHaveLength(3);
    expect(tracker.hostOf('r1')).toBeUndefined();
  });

  it('ends the progress of a kernel, and only of that kernel', () => {
    const { view, tracker } = setup();
    tracker.start('k1', 'r1', 'cell1', 'c1', progress(3));
    tracker.start('k2', 'r2', 'cell2', 'c2', progress(3));
    expect(tracker.kernels().sort()).toEqual(['k1', 'k2']);
    tracker.endKernel('k1');
    expect(view.events[view.events.length - 1]).toEqual([
      'hide',
      'cell1',
      'aborted'
    ]);
    expect(tracker.kernels()).toEqual(['k2']);
    expect(tracker.hostOf('r2')).toBe('cell2');
  });

  it('starts afresh when a cell runs again', () => {
    const { view, tracker } = setup();
    tracker.start('k', 'r1', 'cell1', 'c1', progress(3));
    tracker.endRequest('r1');
    tracker.start('k', 'r2', 'cell1', 'c2', progress(5));
    expect(view.events[view.events.length - 1]).toEqual([
      'show',
      'cell1',
      { ...progress(5), running: 1 }
    ]);
  });
});

describe('describe', () => {
  const shown = (p: Partial<IShownProgress>): IShownProgress => ({
    total: null,
    value: 0,
    message: '',
    started: 0,
    running: 1,
    ...p
  });

  it('says what is done, of how much, and for how long', () => {
    expect(
      describeProgress(
        shown({ total: 200, value: 50, message: 'Reading' }),
        3000
      )
    ).toBe('Reading\n50 of 200 (25%)\nElapsed: 3s');
  });

  it('counts the steps of an indeterminate progress', () => {
    expect(describeProgress(shown({ value: 7 }), 0)).toBe(
      '7 done\nElapsed: 0s'
    );
    expect(describeProgress(shown({}), 0)).toBe('Elapsed: 0s');
  });

  it('says how many more run inside', () => {
    expect(describeProgress(shown({ running: 3 }), 0)).toBe(
      'Elapsed: 0s\n2 more running inside'
    );
  });
});

describe('formatDuration', () => {
  it('is short', () => {
    expect(formatDuration(400)).toBe('0s');
    expect(formatDuration(59_000)).toBe('59s');
    expect(formatDuration(61_000)).toBe('1m 01s');
    expect(formatDuration(3_725_000)).toBe('1h 02m');
  });
});
