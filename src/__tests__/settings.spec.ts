import type { ISettingRegistry } from '@jupyterlab/settingregistry';
import { SettingRegistry } from '@jupyterlab/settingregistry';
import { StateDB } from '@jupyterlab/statedb';

import type { ICapability } from '../capabilities';
import { SETTINGS_TARGET, SharedSettings } from '../settings';

const SHARED = 'acme:progress';
const PRIVATE = 'acme:assistant';

/** The settings on a server: each plugin's schema, and the user's JSON. */
class Server extends StateDB {
  readonly schemas: Record<string, any> = {
    [SHARED]: {
      type: 'object',
      [SETTINGS_TARGET]: true,
      additionalProperties: false,
      properties: {
        display: {
          type: 'string',
          enum: ['cell', 'statusbar'],
          default: 'cell'
        },
        side: { oneOf: [{ const: 'left' }, { const: 'right' }] },
        delay: { type: 'number', default: 1 }
      }
    },
    [PRIVATE]: {
      type: 'object',
      properties: { key: { type: 'string', default: 'secret' } }
    }
  };
  readonly raw: Record<string, string> = {};
  saves = 0;

  plugin(id: string): ISettingRegistry.IPlugin {
    return {
      id,
      data: { composite: {}, user: {} },
      raw: this.raw[id] ?? '{}',
      schema: this.schemas[id],
      version: '1'
    };
  }
  async fetch(id: string): Promise<any> {
    return id in this.schemas ? this.plugin(id) : undefined;
  }
  async save(id: string, raw: any): Promise<any> {
    this.saves++;
    this.raw[id] = raw;
  }
}

/** A page: a setting registry on the server, and what it announces. */
async function openPage(server: Server) {
  const registry = new SettingRegistry({
    connector: server as any,
    plugins: Object.keys(server.schemas).map(id => server.plugin(id))
  });
  const announced: ICapability[] = [];
  const announcements: any[] = [];
  const settings = new SharedSettings(registry, capability => {
    announced.push(capability);
    announcements.push(capability.settings);
  });
  await settings.start();
  return { registry, settings, announcements, announced };
}

describe('SharedSettings', () => {
  let server: Server;
  let page: Awaited<ReturnType<typeof openPage>>;

  const set = (key: string, value: unknown, plugin = SHARED) =>
    page.settings.request({ version: 1, method: 'set', plugin, key, value });

  beforeEach(async () => {
    server = new Server();
    page = await openPage(server);
  });

  it('announces the defaults of the plugins that share their settings', () => {
    expect(page.announced).toEqual([
      {
        protocols: [1],
        settings: { [SHARED]: { display: 'cell', delay: 1 } }
      }
    ]);
  });

  it("announces the user's changes, once each", async () => {
    await page.registry.set(SHARED, 'display', 'statusbar');
    await page.registry.set(SHARED, 'display', 'statusbar');
    await page.registry.set(PRIVATE, 'key', 'other');
    expect(page.announcements).toEqual([
      { [SHARED]: { display: 'cell', delay: 1 } },
      { [SHARED]: { display: 'statusbar', delay: 1 } }
    ]);
  });

  it('sets and resets a setting, saved as the user', async () => {
    expect(await set('display', 'statusbar')).toEqual({ status: 'ok' });
    expect(server.raw[SHARED]).toContain('statusbar');
    expect(page.announcements).toHaveLength(2);

    const reply = await page.settings.request({
      version: 1,
      method: 'reset',
      plugin: SHARED,
      key: 'display'
    });
    expect(reply).toEqual({ status: 'ok' });
    expect(server.raw[SHARED]).not.toContain('statusbar');
    expect(page.announcements[2]).toEqual({
      [SHARED]: { display: 'cell', delay: 1 }
    });
  });

  it('refuses what the schema does, and works after it', async () => {
    expect(await set('display', 'moon')).toMatchObject({
      status: 'error',
      message: '"display" of acme:progress must be one of "cell", "statusbar".'
    });
    expect(await set('side', 'top')).toMatchObject({
      message: '"side" of acme:progress must be one of "left", "right".'
    });
    expect(await set('delay', 'long')).toMatchObject({
      message: '"delay" of acme:progress must be number.'
    });
    expect(await set('nope', 1)).toMatchObject({
      status: 'error',
      message: 'acme:progress has no setting "nope".'
    });
    expect(server.saves).toBe(0);
    expect(await set('delay', 3)).toEqual({ status: 'ok' });
  });

  it("refuses the settings that aren't shared", async () => {
    for (const plugin of [PRIVATE, 'acme:unknown']) {
      expect(await set('key', 'stolen', plugin)).toMatchObject({
        status: 'error',
        message: expect.stringContaining("doesn't share")
      });
    }
    expect(server.saves).toBe(0);
  });

  it('refuses requests it cannot read', async () => {
    expect(await page.settings.request({ version: 2 })).toEqual({
      status: 'error',
      reason: 'unsupported-version',
      versions: [1]
    });
    for (const data of [
      { version: 1 },
      { version: 1, method: 'set', plugin: SHARED, key: 'display' },
      { version: 1, method: 'drop', plugin: SHARED, key: 'display' }
    ]) {
      expect(await page.settings.request(data)).toMatchObject({
        status: 'error'
      });
    }
    expect(await page.settings.request(null)).toMatchObject({
      status: 'error'
    });
  });

  it('does requests in order', async () => {
    await Promise.all([
      set('display', 'statusbar'),
      set('delay', 2),
      set('delay', 3)
    ]);
    expect(page.settings.settings).toEqual({
      [SHARED]: { display: 'statusbar', delay: 3 }
    });
  });

  it('keeps what another page changed', async () => {
    const other = await openPage(server);
    await other.registry.set(SHARED, 'delay', 5);
    await set('display', 'statusbar');
    expect(page.settings.settings).toEqual({
      [SHARED]: { display: 'statusbar', delay: 5 }
    });
  });

  it('withdraws the settings', async () => {
    page.settings.dispose();
    expect(page.capabilities.capabilities).toEqual({});
    await page.registry.set(SHARED, 'delay', 5);
    expect(page.capabilities.capabilities).toEqual({});
  });
});
