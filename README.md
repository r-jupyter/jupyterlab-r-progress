# jupyterlab-r-progress

A JupyterLab extension to show the progress of R code running in the
[xeus-r](https://github.com/jupyter-xeus/xeus-r) kernel, where it makes sense:
on the cell that runs, and in the status bar.

> [!NOTE]
> This repository holds the anticipated design. There is no code yet.

## Why

R packages report progress with text bars, mostly through
[cli](https://cli.r-lib.org) (readr, vroom and much of the tidyverse),
progressr or progress. A notebook isn't a terminal:

- cli doesn't consider a kernel's output a dynamic terminal, so it prints
  a new line now and then instead of redrawing the bar.
- When bars do redraw, JupyterLab leaves remnants of them when they are
  cleared, because it counts escape sequences as text
  ([jupyterlab/jupyterlab#20863](https://github.com/jupyterlab/jupyterlab/issues/20863)).
- A text bar is saved with the notebook's outputs, so it is still there,
  stale, when the notebook is opened again.

The history is in
[jupyter-xeus/xeus-r#98](https://github.com/jupyter-xeus/xeus-r/issues/98).

## Anticipated design

### Where progress is shown

| Place | Shows |
| --- | --- |
| On the cell, near its running indicator | The default: progress belongs to what the user waits for |
| Status bar | A summary when the cell is out of view or in another tab, such as `Reading data.csv 45%`, to jump to the cell |
| Notebook tab and notifications | A long task that finishes |
| A panel of tasks (later) | Several bars at once, from parallel or nested work, with a button to interrupt the kernel |

Progress is never a cell output: nothing is saved in the notebook.

### How it gets there

R sends progress over a comm, `r-jupyter.progress`, with
[hera](https://github.com/r-jupyter/hera). Comms are a capability of xeus-r
from 0.12.0. The kernel needs nothing more.

Comm messages carry, as their parent, the execute request of the cell that
sent them. So the extension knows which cell a bar belongs to, and
finishes the bar when the cell completes, fails or is interrupted, even if
R never says so.

On the R side, a package, perhaps `jupyter.progress`, reports progress
through the comm:

- progressr accepts custom handlers, and cli can forward its bars to
  progressr (`cli.progress_handlers = "progressr"`);
- cli's own handlers are a fixed list today. A public way to register one
  would be worth asking r-lib for.

Updates are throttled, as cli already does for its text bars.

### Open questions

- **Discovery.** R must know that the extension is there, and fall back to
  text bars otherwise: without the extension, in other frontends, and when
  nothing displays the notebook, as with papermill or nbconvert. A handshake
  could work: the extension opens a comm to R when the kernel starts, with
  the versions of the protocol it supports, as
  [jupyterlab-r-htmlwidget](https://github.com/r-jupyter/jupyterlab-r-htmlwidget)
  versions its protocol. R's comm target must then exist from startup,
  before any progress package is loaded, which may call for a small hook in
  hera.
- **The protocol.** The messages and their versions: a bar's start, updates
  and end, its label, total and units, and nesting.
- **Other kernels.** Nothing in the design is specific to R. Python has
  `tqdm.notebook`, built on ipywidgets.

## Naming

As other r-jupyter extensions: the repository and PyPI package
`jupyterlab-r-progress`, the npm package `@r-jupyter/jupyterlab-progress`,
and an R package with a dotted name.

## License

BSD 3-Clause, see [LICENSE](LICENSE).
