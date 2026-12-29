import { expect, test } from '@jupyterlab/galata';
import type { IJupyterLabPageFixture } from '@jupyterlab/galata';
import type { Locator } from '@playwright/test';

/**
 * The extension doesn't know which language it talks to. These tests run
 * with the Python kernel, which JupyterLab installs, and locally with any
 * other kernel that speaks the protocol, by name:
 *
 *   PROGRESS_KERNEL=xr jlpm playwright test
 */
const KERNEL = process.env.PROGRESS_KERNEL ?? 'python3';

/** The same steps, in each language. */
const CODE: Record<string, Record<Step, string>> = {
  python3: {
    setup: [
      'import time',
      'from comm import create_comm',
      'def steps(n, delay=0.3, total=True):',
      '    data = {"version": 1, "value": 0, "message": "Starting"}',
      '    if total:',
      '        data["total"] = n',
      '    c = create_comm(target_name="r-jupyter.progress", data=data)',
      '    try:',
      '        for i in range(1, n + 1):',
      '            time.sleep(delay)',
      '            c.send({"method": "update", "value": i, "message": f"Step {i}"})',
      '        c.send({"method": "end", "status": "done"})',
      '    except KeyboardInterrupt:',
      '        c.send({"method": "end", "status": "aborted"})',
      '        raise',
      '    finally:',
      '        c.close()'
    ].join('\n'),
    long: 'steps(20)',
    short: 'steps(2, delay=0.1)',
    indeterminate: 'steps(10, total=False)',
    cli: 'steps(20)'
  },
  xr: {
    setup: [
      'progressr::handlers(global = TRUE)',
      'progressr::handlers(jupyter.progress::handler_jupyter_cell())',
      'options(cli.progress_handlers = "progressr", cli.progress_show_after = 0)',
      'steps <- function(n, delay = 0.3) {',
      '  p <- progressr::progressor(n)',
      '  for (i in seq_len(n)) {',
      '    Sys.sleep(delay)',
      '    p(sprintf("Step %d", i))',
      '  }',
      '}'
    ].join('\n'),
    long: 'steps(20)',
    short: 'steps(2, delay = 0.1)',
    indeterminate: [
      'f <- function() {',
      '  cli::cli_progress_bar("Waiting")',
      '  for (i in 1:10) { Sys.sleep(0.3); cli::cli_progress_update() }',
      '}',
      'f()'
    ].join('\n'),
    cli: 'purrr::walk(1:20, \\(i) Sys.sleep(0.3), .progress = TRUE)'
  }
};

type Step = 'setup' | 'long' | 'short' | 'indeterminate' | 'cli';
const STEPS: Step[] = ['setup', 'long', 'short', 'indeterminate', 'cli'];
const cell = (step: Step) => STEPS.indexOf(step);
const code = CODE[KERNEL];

/**
 * The notebook panels the tests open, by page: each test checks the cells of
 * the notebook it opened, whichever is current.
 */
const panels = new WeakMap<IJupyterLabPageFixture, Locator>();

/** The cells of the notebook opened last, or of `panel`. */
const cells = (page: IJupyterLabPageFixture, panel?: Locator) =>
  (panel ?? panels.get(page)!).locator('.jp-Cell');

/** The progress bar of a cell of the current notebook. */
const bar = (page: IJupyterLabPageFixture, step: Step) =>
  cells(page).nth(cell(step)).locator('.jp-r-ProgressBar');

/** The input prompt of a cell of the current notebook. */
const prompt = (page: IJupyterLabPageFixture, step: Step) =>
  cells(page).nth(cell(step)).locator('.jp-InputPrompt');

async function openNotebook(
  page: IJupyterLabPageFixture,
  tmpPath: string,
  name: string
) {
  const notebook = {
    cells: STEPS.map(step => ({
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      outputs: [],
      source: code[step]
    })),
    metadata: { kernelspec: { name: KERNEL, display_name: KERNEL } },
    nbformat: 4,
    nbformat_minor: 5
  };
  await page.contents.uploadContent(
    JSON.stringify(notebook),
    'text',
    `${tmpPath}/${name}`
  );
  await page.notebook.openByPath(`${tmpPath}/${name}`);
  await page.notebook.activate(name);
  const id = await page.evaluate(
    () => (window as any).jupyterapp.shell.currentWidget.id
  );
  const panel = page.locator(`[id="${id}"]`);
  panels.set(page, panel);
  await run(page, 'setup');
  return panel;
}

/** Runs a step's cell, and waits for it unless told otherwise. */
async function run(page: IJupyterLabPageFixture, step: Step, wait = true) {
  await page.notebook.selectCells(cell(step));
  await page.keyboard.press('Control+Enter');
  if (wait) {
    await finished(page, step);
  }
}

async function finished(page: IJupyterLabPageFixture, step: Step) {
  await expect(prompt(page, step)).toHaveText(/^\[\d+\]:$/, {
    timeout: 60000
  });
}

/** The cells of the notebook's model, as they would be saved. */
async function savedCells(page: IJupyterLabPageFixture) {
  return page.evaluate(() => {
    const panel = (window as any).jupyterapp.shell.currentWidget;
    return panel.content.model.toJSON().cells.map((c: any) => ({
      metadata: c.metadata,
      outputs: c.outputs
    }));
  });
}

/**
 * Interrupts or restarts the kernel of the current notebook, through the
 * server's REST API, from the test rather than the page: galata's tracking of
 * the page's kernel requests fails on the empty body of an interrupt's reply.
 */
/** Replaces the source of a cell of the current notebook. */
async function setSource(
  page: IJupyterLabPageFixture,
  index: number,
  source: string
) {
  await page.evaluate(
    ({ index, source }) => {
      const panel = (window as any).jupyterapp.shell.currentWidget;
      panel.content.widgets[index].model.sharedModel.setSource(source);
    },
    { index, source }
  );
}

async function kernelAction(
  page: IJupyterLabPageFixture,
  action: 'interrupt' | 'restart'
) {
  const id = await page.evaluate(
    () =>
      (window as any).jupyterapp.shell.currentWidget.sessionContext.session
        .kernel.id
  );
  const url = new URL(`/api/kernels/${id}/${action}`, page.url());
  // The server checks the XSRF token of the page's cookie.
  const cookies = await page.context().cookies(url.href);
  const xsrf = cookies.find(cookie => cookie.name === '_xsrf')?.value ?? '';
  const response = await page.request.post(url.href, {
    headers: { 'X-XSRFToken': xsrf }
  });
  expect(response.status(), await response.text()).toBeLessThan(300);
}

test.use({ autoGoto: false });

test('should emit an activation console message', async ({ page }) => {
  const logs: string[] = [];
  page.on('console', message => logs.push(message.text()));
  await page.goto();
  expect(
    logs.filter(
      s =>
        s ===
        'JupyterLab extension @r-jupyter/jupyterlab-progress is activated!'
    )
  ).toHaveLength(1);
});

test.describe(`progress from the ${KERNEL} kernel`, () => {
  test.beforeEach(async ({ page }) => {
    await page.goto();
  });

  test('a thin bar on the running cell, live, then gone', async ({
    page,
    tmpPath
  }) => {
    await openNotebook(page, tmpPath, 'live.ipynb');
    const before = await cells(page).nth(cell('long')).boundingBox();

    await run(page, 'long', false);
    const progress = bar(page, 'long');
    await expect(progress).toHaveCount(1);
    // It is drawn along the bottom edge of the cell's editor.
    await expect(
      cells(page)
        .nth(cell('long'))
        .locator('.jp-InputArea-editor > .jp-r-ProgressBar')
    ).toHaveCount(1);
    const fill = await progress.locator('.jp-r-ProgressBar-fill').boundingBox();
    expect(fill!.height).toBeLessThanOrEqual(3);

    // Live: the value grows while the cell runs.
    await expect(progress).toHaveAttribute('aria-valuemax', '20');
    await expect
      .poll(async () => Number(await progress.getAttribute('aria-valuenow')))
      .toBeGreaterThanOrEqual(3);
    await expect(prompt(page, 'long')).toHaveText('[*]:');
    await expect(progress).toHaveAttribute('title', /Step \d+\n\d+ of 20/);

    // Nothing moved.
    const during = await cells(page).nth(cell('long')).boundingBox();
    expect(during!.height).toBe(before!.height);

    // Only the running cell has a bar.
    await expect(cells(page).locator('.jp-r-ProgressBar')).toHaveCount(1);

    await finished(page, 'long');
    await expect(progress).toHaveCount(0);
    await expect(cells(page).locator('.jp-r-ProgressHost')).toHaveCount(0);
  });

  test('nothing in the notebook: no output, no metadata', async ({
    page,
    tmpPath
  }) => {
    await openNotebook(page, tmpPath, 'clean.ipynb');
    await run(page, 'short');
    await run(page, 'long');
    for (const saved of await savedCells(page)) {
      expect(saved.metadata).not.toHaveProperty('progress');
      expect(JSON.stringify(saved.metadata)).not.toMatch(/progress/i);
    }
    const saved = await savedCells(page);
    expect(saved[cell('long')].outputs).toEqual([]);
    expect(saved[cell('short')].outputs).toEqual([]);
  });

  test('an indeterminate bar', async ({ page, tmpPath }) => {
    await openNotebook(page, tmpPath, 'indeterminate.ipynb');
    await run(page, 'indeterminate', false);
    await expect(bar(page, 'indeterminate')).toHaveClass(
      /jp-mod-indeterminate/
    );
    await finished(page, 'indeterminate');
    await expect(bar(page, 'indeterminate')).toHaveCount(0);
  });

  test('cli and purrr through progressr, or the same over comm', async ({
    page,
    tmpPath
  }) => {
    await openNotebook(page, tmpPath, 'cli.ipynb');
    await run(page, 'cli', false);
    await expect(bar(page, 'cli')).toHaveAttribute('aria-valuemax', '20');
    await finished(page, 'cli');
    await expect(bar(page, 'cli')).toHaveCount(0);
    // The computation itself succeeded: no error, no output.
    const saved = await savedCells(page);
    expect(saved[cell('cli')].outputs).toEqual([]);
  });

  test('the bar stays on the cell that runs, wherever the user goes', async ({
    page,
    tmpPath
  }) => {
    const first = await openNotebook(page, tmpPath, 'first.ipynb');
    await run(page, 'long', false);
    const progress = cells(page, first)
      .nth(cell('long'))
      .locator('.jp-r-ProgressBar');
    await expect(progress).toHaveCount(1);

    // Another cell is selected: the bar doesn't follow.
    await page.notebook.selectCells(cell('short'));
    await expect(bar(page, 'short')).toHaveCount(0);
    await expect(progress).toHaveCount(1);

    // Another notebook is current, with its own kernel: it shows no bar,
    // and the first one keeps its own.
    const second = await openNotebook(page, tmpPath, 'second.ipynb');
    await expect(second.locator('.jp-r-ProgressBar')).toHaveCount(0);
    await expect(progress).toHaveCount(1);

    await page.notebook.activate('first.ipynb');
    panels.set(page, first);
    await expect(progress).toHaveCount(1);
    await finished(page, 'long');
    await expect(progress).toHaveCount(0);
    await expect(second.locator('.jp-r-ProgressBar')).toHaveCount(0);
  });

  test('queued cells each get their own bar, in turn', async ({
    page,
    tmpPath
  }) => {
    await openNotebook(page, tmpPath, 'queued.ipynb');
    await run(page, 'short', false);
    await run(page, 'long', false);
    await expect(bar(page, 'long')).toHaveCount(1, { timeout: 15000 });
    await expect(bar(page, 'short')).toHaveCount(0);
    await finished(page, 'long');
  });

  test("progress of a request this page didn't send is left alone", async ({
    page,
    tmpPath
  }) => {
    test.skip(KERNEL !== 'python3', 'Observes the comm from Python');
    await openNotebook(page, tmpPath, 'foreign.ipynb');
    // A request without a cell, as another frontend's would be, whose
    // progress speaks a version this page doesn't.
    await page.evaluate(async () => {
      const panel = (window as any).jupyterapp.shell.currentWidget;
      const kernel = panel.sessionContext.session.kernel;
      const code = [
        'closed = []',
        'c = create_comm(target_name="r-jupyter.progress", data={"version": 99})',
        'c.on_close(lambda msg: closed.append(msg))'
      ].join('\n');
      await kernel.requestExecute({ code }).done;
    });
    const result = await page.evaluate(async () => {
      const panel = (window as any).jupyterapp.shell.currentWidget;
      const kernel = panel.sessionContext.session.kernel;
      let text = '';
      const future = kernel.requestExecute({ code: 'print(len(closed))' });
      future.onIOPub = (msg: any) => {
        if (msg.header.msg_type === 'stream') {
          text += msg.content.text;
        }
      };
      await future.done;
      return text.trim();
    });
    expect(result).toBe('0');
  });

  test('comms the kernel leaves open are closed when the cell ends', async ({
    page,
    tmpPath
  }) => {
    test.skip(KERNEL !== 'python3', 'Observes the comm from Python');
    await openNotebook(page, tmpPath, 'abandoned.ipynb');
    // Code that fails before it ends its progress or closes its comm.
    await setSource(
      page,
      cell('short'),
      [
        'closed = []',
        'c = create_comm(target_name="r-jupyter.progress", data={"version": 1, "total": 3})',
        'c.on_close(lambda msg: closed.append(msg["content"]["data"]))',
        'time.sleep(1)',
        'raise ValueError("boom")'
      ].join('\n')
    );
    await run(page, 'short', false);
    await expect(bar(page, 'short')).toHaveCount(1);
    await finished(page, 'short');
    await expect(bar(page, 'short')).toHaveCount(0);
    await setSource(page, cell('long'), 'print(closed)');
    await run(page, 'long');
    await expect(
      cells(page).nth(cell('long')).locator('.jp-OutputArea-output')
    ).toHaveText("[{'reason': 'request-ended'}]");
  });

  // These run one after the other. A restarted kernel sometimes never gets
  // back to idle in JupyterLab 4.7 (seen without this extension too), which
  // the last step of the restart test waits for: they get retries.
  test.describe('kernel lifecycle', () => {
    test.describe.configure({ mode: 'default', retries: 2 });

    test('an interrupt ends the bar', async ({ page, tmpPath }) => {
      await openNotebook(page, tmpPath, 'interrupt.ipynb');
      await run(page, 'long', false);
      await expect(bar(page, 'long')).toHaveCount(1);
      await kernelAction(page, 'interrupt');
      await expect(bar(page, 'long')).toHaveCount(0, { timeout: 10000 });
      await finished(page, 'long');

      // Progress works again afterwards.
      await run(page, 'long', false);
      await expect(bar(page, 'long')).toHaveCount(1);
      await finished(page, 'long');
    });

    test('a kernel restart ends the bar', async ({ page, tmpPath }) => {
      await openNotebook(page, tmpPath, 'restart.ipynb');
      await run(page, 'long', false);
      await expect(bar(page, 'long')).toHaveCount(1);
      await kernelAction(page, 'restart');
      await expect(bar(page, 'long')).toHaveCount(0, { timeout: 15000 });

      // And progress works on the new kernel, once it is ready.
      await page.waitForFunction(
        () =>
          (window as any).jupyterapp.shell.currentWidget.sessionContext.session
            ?.kernel?.status === 'idle',
        undefined,
        { timeout: 30000 }
      );
      await run(page, 'setup');
      await run(page, 'short', false);
      await finished(page, 'short');
      await expect(bar(page, 'short')).toHaveCount(0);
    });
  });
});
