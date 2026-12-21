# The cell progress protocol

How code running in a Jupyter kernel reports the progress of what it is
doing, so that the frontend shows it on the cell that runs the code. This
document is the contract between kernels and the frontends that implement it,
starting with this JupyterLab extension. They are released separately.

The protocol knows no language: it is made of
[comm](https://jupyter-client.readthedocs.io/en/latest/messaging.html#custom-messages)
messages with JSON data. The R package
[jupyter.progress](https://github.com/r-jupyter/jupyter.progress) speaks it,
as a handler of [progressr](https://progressr.futureverse.org), and so does a
Python notebook with a few lines over `comm` (see the tests in `ui-tests/`).
It says what the progress is, not how to show it.

## Transport

A progress is a comm to the target `r-jupyter.progress`, opened by the
kernel. There is one comm for each progress, and opening it starts the
progress. The name says who defines the protocol, not which kernels may speak
it.

- **The progress belongs to the request that runs it.** The kernel sends the
  comm's messages while it handles an execute request, as their parent. The
  frontend shows the progress on what sent that request, such as a notebook
  cell. The kernel doesn't say which cell: it doesn't know, and doesn't need
  to.
- **The kernel never waits for the frontend.** Code never blocks on a
  progress, and doesn't need to know whether a frontend shows it.
- **No cell output.** Comm messages are not outputs, so a progress leaves
  nothing in the notebook: no output, no metadata.

## Versions

The kernel opens the comm with the version of the protocol it speaks, in
`version`. A frontend that doesn't know that version doesn't show the
progress, and closes the comm with
`{"reason": "unsupported-version", "versions": [...]}`, the versions it
speaks. A frontend closes the comm of an invalid progress with
`{"reason": "invalid"}`.

Fields a side doesn't know are ignored, so adding an optional field doesn't
need a new version. A change that an older side would misunderstand does.

## Version 1

### Starting a progress

The kernel opens the comm with:

```json
{
  "version": 1,
  "total": 100,
  "value": 0,
  "message": "Reading data.csv"
}
```

| Field     | Type           | Meaning                                                                                                     |
| --------- | -------------- | ----------------------------------------------------------------------------------------------------------- |
| `version` | integer        | The protocol version, `1`.                                                                                  |
| `total`   | number or null | Optional: the number of steps when done, positive. Absent, `null` or `0`: the progress is indeterminate.    |
| `value`   | number         | Optional: the number of steps done, from `0` to `total`. `0` when absent.                                   |
| `message` | string         | Optional: what is being done, in plain text. Frontends may show it on demand, such as in a tooltip, or not. |

An indeterminate progress says that something is going on, not how much is
left. It may still count the steps done, in `value`.

### Updating a progress

The kernel sends a message on the progress's comm:

```json
{ "method": "update", "value": 42, "message": "Reading data.csv" }
```

`value`, `total` and `message` are optional: the fields present replace the
progress's. A frontend shows the latest values it received. The kernel
decides how often to send them: frontends show each update, and kernels
should not send more than about ten a second.

### Ending a progress

```json
{ "method": "end", "status": "done" }
```

`status` is `"done"` when the work completed, and `"aborted"` when it stopped
before, as when it was interrupted or failed. `"done"` when absent.

The kernel then closes the comm. A frontend ends the progress when it
receives `end`, or when the comm closes, whichever comes first: a comm closed
without `end` is aborted. The kernel sends both because a comm can be closed
by a frontend without the extension (below), after which a close from the
kernel may reach no one.

## Lifecycle

A progress is transient: it lives at most as long as the request that started
it.

- **Several progresses** may run in one request, one after the other or one
  inside another. A frontend that shows only one shows the one that started
  first among those still running: the outer one, which says how much of the
  whole is left.
- **The request ends.** When the kernel replies to the request, whether it
  succeeded, failed or was interrupted, the frontend ends every progress of
  the request that is still running, as aborted unless the kernel ended it.
  It closes the comms of its own requests that are still open, with
  `{"reason": "request-ended"}`: the kernel left them open, as when code
  failed before it could end its progress. Progress therefore never outlives
  the code that reported it, even if the kernel never says it ended.
- **Restart and shutdown.** A frontend ends a kernel's progresses when the
  kernel restarts, dies or shuts down.
- **Requests from elsewhere.** A frontend shows only the progresses of the
  requests it sent. Those of another frontend connected to the same kernel,
  or of a request sent before a page was reloaded, are ignored: the frontend
  doesn't close their comms, which other frontends may be showing.
- **Closing a comm** ends the progress, whoever closes it. A frontend without
  the extension closes the comm at once: the kernel ignores that, and the
  code runs on.
- **Discovery.** A frontend with
  [jupyterlab-frontend-capabilities](https://github.com/r-jupyter/jupyterlab-frontend-capabilities)
  tells the kernel that it speaks this protocol, under the name of its comm
  target, `r-jupyter.progress`, with the versions it speaks. Kernels don't
  have to check: a progress no frontend shows costs a few messages.

## Planned

Not part of version 1 yet, and subject to change: a label, separate from the
message; units, and the rate or the time left; progress of code run outside an
execute request.
