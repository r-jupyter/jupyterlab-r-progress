import type { Cell } from '@jupyterlab/cells';

import type { EndStatus } from './protocol';
import type { IProgressView, IShownProgress } from './tracker';
import { describe, fraction } from './tracker';

/** The class of the element a bar is drawn in: positions it. */
export const HOST_CLASS = 'jp-r-ProgressHost';

/** The class of a bar. */
export const BAR_CLASS = 'jp-r-ProgressBar';

/** How long a bar takes to go once its progress ended, in milliseconds. */
const LEAVE_MS = 400;

interface IBar {
  node: HTMLElement;
  fill: HTMLElement;
  progress: IShownProgress;
}

/**
 * The element of a cell a bar goes in: the bottom edge of the cell's editor,
 * or of its input area when the input is collapsed.
 */
function hostOf(cell: Cell): HTMLElement {
  const input = cell.inputArea;
  if (input && !cell.inputHidden) {
    return input.editorWidget.node;
  }
  return (
    cell.node.querySelector<HTMLElement>('.jp-Cell-inputWrapper') ?? cell.node
  );
}

/**
 * Progress as a thin bar along the bottom edge of the input of the cell that
 * runs. It is drawn over the cell, so that nothing moves; it is only in the
 * page, never in the notebook; and it goes when the progress ends.
 */
export class CellProgressView implements IProgressView<Cell> {
  constructor(private readonly now: () => number = Date.now) {}

  show(cell: Cell, progress: IShownProgress): void {
    let bar = this.bars.get(cell);
    if (!bar) {
      bar = this.create(cell, progress);
      this.bars.set(cell, bar);
    }
    bar.progress = progress;
    this.render(bar);
  }

  hide(cell: Cell, status: EndStatus): void {
    const bar = this.bars.get(cell);
    if (!bar) {
      return;
    }
    this.bars.delete(cell);
    const { node } = bar;
    if (status === 'done') {
      // Completed bars fill up before they go.
      node.classList.remove('jp-mod-indeterminate');
      bar.fill.style.transform = 'scaleX(1)';
    }
    node.classList.add('jp-mod-leaving');
    node.removeAttribute('title');
    window.setTimeout(() => this.detach(node), LEAVE_MS);
  }

  /** Whether a cell shows a bar. */
  has(cell: Cell): boolean {
    return this.bars.has(cell);
  }

  private create(cell: Cell, progress: IShownProgress): IBar {
    const host = hostOf(cell);
    const node = document.createElement('div');
    node.className = BAR_CLASS;
    node.setAttribute('role', 'progressbar');
    node.setAttribute('aria-valuemin', '0');
    const fill = document.createElement('div');
    fill.className = `${BAR_CLASS}-fill`;
    node.appendChild(fill);
    const bar: IBar = { node, fill, progress };
    // The elapsed time is up to date when the tooltip shows.
    node.addEventListener('mouseenter', () => {
      if (!node.classList.contains('jp-mod-leaving')) {
        node.title = describe(bar.progress, this.now());
      }
    });
    host.classList.add(HOST_CLASS);
    host.appendChild(node);
    return bar;
  }

  private render(bar: IBar): void {
    const { node, fill, progress } = bar;
    const done = fraction(progress);
    node.classList.toggle('jp-mod-indeterminate', done === null);
    if (done === null) {
      fill.style.transform = '';
      node.removeAttribute('aria-valuemax');
      node.removeAttribute('aria-valuenow');
    } else {
      fill.style.transform = `scaleX(${done})`;
      node.setAttribute('aria-valuemax', String(progress.total));
      node.setAttribute('aria-valuenow', String(progress.value));
    }
    node.setAttribute('aria-label', progress.message || 'Progress');
    node.title = describe(progress, this.now());
  }

  private detach(node: HTMLElement): void {
    const host = node.parentElement;
    node.remove();
    if (host && !host.querySelector(`:scope > .${BAR_CLASS}`)) {
      host.classList.remove(HOST_CLASS);
    }
  }

  private readonly bars = new Map<Cell, IBar>();
}
