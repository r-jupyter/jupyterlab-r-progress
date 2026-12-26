# AGENTS.md

Instructions for coding agents and contributors.

## What this is

The JupyterLab extension `@r-jupyter/jupyterlab-progress` (Python package
`jupyterlab_r_progress`): kernels report progress, shown as a thin bar on the
cell that runs, over the comm protocol of [PROTOCOL.md](PROTOCOL.md). The R
package [jupyter.progress](https://github.com/r-jupyter/jupyter.progress), a
progressr handler, is its first user. Created from the JupyterLab extension
template (`.copier-answers.yml`), by way of jupyterlab-r-statusbar.

- `PROTOCOL.md`: the protocol, independent of any language.
- `schema/plugin.json`: the setting `display`, where kernels should show
  progress. The extension doesn't read it: it shares it with kernels
  (`"r-jupyter.settings": true`, and `src/settings.ts`), and what shows
  progress there reads it, as jupyter.progress does.
- `src/protocol.ts`: the comm target and the parsing of its messages.
- `src/tracker.ts`: progress by request, as PROTOCOL.md's lifecycle says, and
  the tooltip's text. No JupyterLab in it.
- `src/cell.ts`: the bar, drawn on a cell's editor.
- `src/capabilities.ts`: tells kernels that the frontend shows progress,
  by the frontend capabilities protocol. The same file in all of r-jupyter's
  extensions.
- `src/settings.ts`: the settings protocol, documented in the R package
  jupyter's `PROTOCOL.md`, as a plugin of its own. It covers the settings of
  every extension whose schema shares them.
- `src/index.ts`: the plugin; registers the comm target on the kernels of
  notebooks and consoles, finds the cell of a request from its future, and
  ends progress with the request, the cell or the kernel.

## Build and check

With [pixi](https://pixi.sh): `pixi run build`, `pixi run test` (Jest),
`pixi run lint`, and `pixi run ui-test` (Playwright, `ui-tests/`), which runs
with the Python kernel, or another with `PROGRESS_KERNEL` (see
`CONTRIBUTING.md`). Releases: `RELEASE.md`.

## Invariants

- `PROTOCOL.md` is the contract with kernels, released separately. A change
  that an older side would misunderstand gets a new version
  (`PROTOCOL_VERSIONS` in `src/protocol.ts`), and PROTOCOL.md changes first.
- The extension and the protocol know nothing of R: no check of the kernel's
  language, and no R-specific representation. The Playwright tests run with
  the Python kernel, and must pass with any kernel that speaks the protocol.
- Progress is transient: nothing in the notebook's model (no output, no
  metadata), nothing that moves the layout, and nothing that outlives the
  request.
- A cell is found from the request's message id, never from the selection or
  the current notebook. Progress of requests this page didn't send is left
  alone: the extension never closes their comms.
- The comm target callback must not throw: JupyterLab would close the comm.
