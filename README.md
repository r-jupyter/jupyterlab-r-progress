# jupyterlab-r-progress

[![Github Actions Status](https://github.com/r-jupyter/jupyterlab-r-progress/workflows/Build/badge.svg)](https://github.com/r-jupyter/jupyterlab-r-progress/actions/workflows/build.yml)

> [!NOTE]
> Not released yet: the first release, 0.1.0, is in preparation.

A JupyterLab extension that shows the progress of code running in a kernel as
a thin bar along the bottom edge of the cell that runs it, like a browser's
loading indicator.

![A cell running purrr::walk(1:100, ..., .progress = TRUE), with a thin bar along the bottom of its editor, two thirds of the way](docs/cell-light.png)

- **Nothing in the notebook.** The bar is not an output: no output, no
  metadata, nothing saved, and no stale bar when the notebook opens again.
- **Nothing moves.** The bar is drawn over the edge of the editor.
- **On the right cell.** Progress belongs to the request that runs it: the
  bar stays on its cell whichever cell is selected, and whichever notebook is
  current.
- **Transient.** The bar goes when the cell ends, whether it completes, fails
  or is interrupted, and when the kernel restarts.
- **Determinate or not**, with the theme's colours, and the message, the
  steps done and the time elapsed in a tooltip.

From R, with the [xeus-r](https://github.com/jupyter-xeus/xeus-r) kernel and
[jupyter.progress](https://github.com/r-jupyter/jupyter.progress), a
[progressr](https://progressr.futureverse.org) handler, existing code shows its
progress without knowing about Jupyter, including cli's bars:

```r
progressr::handlers(global = TRUE)
progressr::handlers(jupyter.progress::handler_jupyter_cell())
options(cli.progress_handlers = "progressr")

purrr::walk(1:100, \(i) Sys.sleep(0.1), .progress = TRUE)
```

[examples/progress.ipynb](examples/progress.ipynb) is a tour from R: progress on
the cell, in a notification, in the status bar, and in a way of your own.

## Where progress shows

A setting, under Progress in JupyterLab's Settings Editor, chooses where: on the
cell, in a notification or in the status bar. Kernels that follow it, such as R
with jupyter.progress and
[jupyter](https://github.com/r-jupyter/jupyter), show the next progress there,
also in notebooks that are already running. Notifications and the status bar
need
[jupyterlab-r-notifications](https://github.com/r-jupyter/jupyterlab-r-notifications)
and [jupyterlab-r-statusbar](https://github.com/r-jupyter/jupyterlab-r-statusbar):
without them, progress shows on the cell.

## Any kernel

The extension knows nothing of R. Kernels report progress over comms, as
described in [PROTOCOL.md](PROTOCOL.md): JSON messages, one comm for each
progress, opened while the cell runs. The frontend knows the cell from the
request the messages answer. A few lines of Python over `comm` speak it too:

```python
from comm import create_comm

progress = create_comm(target_name="r-jupyter.progress",
                       data={"version": 1, "total": 10})
for i in range(1, 11):
    ...
    progress.send({"method": "update", "value": i})
progress.send({"method": "end"})
progress.close()
```

## Requirements

- JupyterLab >= 4.0.0
- A kernel that speaks the protocol: xeus-r 1.0.0 or later with the R package
  jupyter.progress, or any kernel with comms.

## Install

Once it is released, it will be on conda-forge, and bring the xeus-r kernel with
it. With [Pixi](https://pixi.sh), in a project that uses conda-forge:

```sh
pixi add jupyterlab jupyterlab-r-progress
```

or with conda or mamba:

```sh
conda install -c conda-forge jupyterlab jupyterlab-r-progress
```

From R, progress comes from the R package
[jupyter.progress](https://github.com/r-jupyter/jupyter.progress), which is
installed separately. To install the extension from source, see the
[Contributing Guide](CONTRIBUTING.md).

## Why

R packages report progress with text bars, mostly through
[cli](https://cli.r-lib.org) (readr, vroom and much of the tidyverse),
progressr or progress. A notebook isn't a terminal: cli doesn't consider a
kernel's output a dynamic terminal, so it prints a new line now and then;
bars that redraw leave remnants in JupyterLab
([jupyterlab/jupyterlab#20863](https://github.com/jupyterlab/jupyterlab/issues/20863));
and text bars are saved with the outputs, stale. The history is in
[jupyter-xeus/xeus-r#98](https://github.com/jupyter-xeus/xeus-r/issues/98).

From R, jupyter.progress also shows progress in the status bar, with
[jupyter.statusbar](https://github.com/r-jupyter/jupyter.statusbar), and in
notifications, with
[jupyter.notifications](https://github.com/r-jupyter/jupyter.notifications).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

BSD 3-Clause, see [LICENSE](LICENSE).
