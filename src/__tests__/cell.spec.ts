import type { Cell } from '@jupyterlab/cells';

import { BAR_CLASS, CellProgressView, HOST_CLASS } from '../cell';
import type { IShownProgress } from '../tracker';

/** Just enough of a cell: an editor, in an input area. */
function fakeCell(inputHidden = false): { cell: Cell; editor: HTMLElement } {
  const node = document.createElement('div');
  const wrapper = document.createElement('div');
  wrapper.className = 'jp-Cell-inputWrapper';
  const editor = document.createElement('div');
  wrapper.appendChild(editor);
  node.appendChild(wrapper);
  const cell = {
    node,
    inputHidden,
    inputArea: { editorWidget: { node: editor } }
  } as unknown as Cell;
  return { cell, editor };
}

const shown = (p: Partial<IShownProgress>): IShownProgress => ({
  total: 10,
  value: 0,
  message: '',
  started: 0,
  running: 1,
  ...p
});

describe('CellProgressView', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('draws a bar on the editor of the cell, and nothing else', () => {
    const { cell, editor } = fakeCell();
    const view = new CellProgressView(() => 2000);
    view.show(cell, shown({ value: 5, message: 'Reading' }));

    const bar = editor.querySelector<HTMLElement>(`.${BAR_CLASS}`)!;
    expect(editor.classList).toContain(HOST_CLASS);
    expect(bar.getAttribute('role')).toBe('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('5');
    expect(bar.getAttribute('aria-valuemax')).toBe('10');
    expect(bar.getAttribute('aria-label')).toBe('Reading');
    expect(bar.title).toBe('Reading\n5 of 10 (50%)\nElapsed: 2s');
    expect(
      bar.querySelector<HTMLElement>(`.${BAR_CLASS}-fill`)!.style.transform
    ).toBe('scaleX(0.5)');
    // One bar, however many updates.
    view.show(cell, shown({ value: 6 }));
    expect(editor.querySelectorAll(`.${BAR_CLASS}`)).toHaveLength(1);
  });

  it('draws an indeterminate bar', () => {
    const { cell, editor } = fakeCell();
    const view = new CellProgressView();
    view.show(cell, shown({ total: null }));
    const bar = editor.querySelector<HTMLElement>(`.${BAR_CLASS}`)!;
    expect(bar.classList).toContain('jp-mod-indeterminate');
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
  });

  it('removes the bar, and leaves the cell as it was', () => {
    const { cell, editor } = fakeCell();
    const view = new CellProgressView();
    view.show(cell, shown({ value: 3 }));
    view.hide(cell, 'done');
    const bar = editor.querySelector<HTMLElement>(`.${BAR_CLASS}`)!;
    expect(bar.classList).toContain('jp-mod-leaving');
    expect(
      bar.querySelector<HTMLElement>(`.${BAR_CLASS}-fill`)!.style.transform
    ).toBe('scaleX(1)');
    expect(view.has(cell)).toBe(false);
    jest.runAllTimers();
    expect(editor.children).toHaveLength(0);
    expect(editor.classList).not.toContain(HOST_CLASS);
  });

  it('starts a new bar when the cell runs again while the old one leaves', () => {
    const { cell, editor } = fakeCell();
    const view = new CellProgressView();
    view.show(cell, shown({}));
    view.hide(cell, 'aborted');
    view.show(cell, shown({ value: 1 }));
    jest.runAllTimers();
    expect(editor.querySelectorAll(`.${BAR_CLASS}`)).toHaveLength(1);
    expect(editor.classList).toContain(HOST_CLASS);
  });

  it('draws on the input area when the input is collapsed', () => {
    const { cell, editor } = fakeCell(true);
    const view = new CellProgressView();
    view.show(cell, shown({}));
    expect(editor.children).toHaveLength(0);
    expect(
      cell.node.querySelector(`.jp-Cell-inputWrapper > .${BAR_CLASS}`)
    ).not.toBeNull();
  });
});
