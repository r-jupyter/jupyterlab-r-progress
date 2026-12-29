# Changelog

<!-- <START NEW CHANGELOG ENTRY> -->

## 0.1.0

First release. It shows the progress of code from any kernel that speaks
version 1 of its [protocol](PROTOCOL.md): from R, with the package
jupyter.progress and xeus-r 1.0.0, or from Python, with a few lines over
`comm`.

- Progress shows as a thin bar along the bottom edge of the cell that runs the
  code, in notebooks and consoles. It is not an output: nothing is saved in the
  notebook.
- The bar is determinate or not, with the message, the steps done and the time
  elapsed in a tooltip.
- The bar goes when the cell ends, whether it completes, fails or is
  interrupted, and when the kernel restarts or shuts down.
- A setting, under Progress in the Settings Editor, chooses where progress
  shows: on the cell, in a notification or in the status bar. Kernels that
  follow it, such as R with jupyter.progress, show the next progress there.
  Notifications and the status bar need jupyterlab-r-notifications and
  jupyterlab-r-statusbar.

<!-- <END NEW CHANGELOG ENTRY> -->
