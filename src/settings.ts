import type { ISettingRegistry } from '@jupyterlab/settingregistry';
import type { PartialJSONObject, PartialJSONValue } from '@lumino/coreutils';
import { JSONExt } from '@lumino/coreutils';

import type { ICapability } from './capabilities';

/**
 * The settings protocol, documented in
 * https://github.com/r-jupyter/jupyter/blob/main/PROTOCOL.md: the name of the
 * capability that carries the settings, which is also the comm target of the
 * kernel's requests, and the field of a plugin's schema that shares them.
 */
export const SETTINGS_TARGET = 'r-jupyter.settings';
export const SETTINGS_PROTOCOL_VERSION = 1;

/** How the frontend answers a request, as the data that closes its comm. */
export type SettingsReply =
  | { status: 'ok' }
  | { status: 'error'; message: string }
  | { status: 'error'; reason: 'unsupported-version'; versions: number[] };

/** A request that can't be granted, with a message for the user. */
export class SettingsError extends Error {}

/** Whether a plugin's schema shares its settings with kernels. */
function isShared(
  plugin: ISettingRegistry.IPlugin | undefined
): plugin is ISettingRegistry.IPlugin {
  return plugin?.schema[SETTINGS_TARGET] === true;
}

/** The values a property accepts, when its schema lists them. */
function choices(property: PartialJSONObject): PartialJSONValue[] {
  if (Array.isArray(property.enum)) {
    return property.enum as PartialJSONValue[];
  }
  const options = (property.oneOf ?? []) as PartialJSONObject[];
  return options.every(option => 'const' in option)
    ? options.map(option => option.const as PartialJSONValue)
    : [];
}

/**
 * Shares settings with kernels: those of the plugins whose schema says so,
 * and no others. A kernel may run elsewhere, and other extensions' settings
 * may hold secrets.
 *
 * What kernels receive is the effective settings, the user's over the
 * defaults of the schema, with the announcement of the frontend's
 * capabilities. What they ask to change goes through the setting registry, as
 * the Settings Editor does, once validated.
 *
 * It covers every plugin that shares its settings, not only this extension's:
 * when several extensions have this code, whichever hears a request can
 * answer it, and kernels ignore an announcement that says the same.
 */
export class SharedSettings {
  constructor(
    private readonly _registry: ISettingRegistry,
    private readonly _announce: (capability: ICapability) => void
  ) {
    _registry.pluginChanged.connect(this.announce, this);
  }

  /** The effective settings of the plugins that share them, by plugin. */
  get settings(): Record<string, PartialJSONObject> {
    const result: Record<string, PartialJSONObject> = {};
    for (const id of Object.keys(this._registry.plugins).sort()) {
      const plugin = this._registry.plugins[id];
      if (isShared(plugin)) {
        result[id] = JSONExt.deepCopy(plugin.data.composite);
      }
    }
    return result;
  }

  /** Announces the settings once the registry has those of every extension. */
  async start(): Promise<void> {
    // The registry doesn't say when it is ready, but its methods wait for it.
    // This one then does nothing, as no plugin has an empty name.
    await this._registry.remove('', '');
    this.announce();
  }

  /** Announces the settings to every kernel, if they changed. */
  announce(): void {
    const settings = this.settings;
    if (
      this._announced !== null &&
      JSONExt.deepEqual(this._announced, settings)
    ) {
      return;
    }
    this._announced = settings;
    this._announce({ protocols: [SETTINGS_PROTOCOL_VERSION], settings });
  }

  /**
   * Does what a kernel asks, one request at a time, in order: each reads what
   * the one before it saved. The promise never rejects.
   */
  request(data: unknown): Promise<SettingsReply> {
    const reply = this._queue.then(() => this._reply(data));
    this._queue = reply;
    return reply;
  }

  private async _reply(data: unknown): Promise<SettingsReply> {
    const request = (data ?? {}) as Record<string, unknown>;
    if (request.version !== SETTINGS_PROTOCOL_VERSION) {
      return {
        status: 'error',
        reason: 'unsupported-version',
        versions: [SETTINGS_PROTOCOL_VERSION]
      };
    }
    try {
      await this._apply(request);
      return { status: 'ok' };
    } catch (reason) {
      return {
        status: 'error',
        message: reason instanceof Error ? reason.message : String(reason)
      };
    }
  }

  private async _apply(request: Record<string, unknown>): Promise<void> {
    const { method, plugin: id, key, value } = request;
    if (
      (method !== 'set' && method !== 'reset') ||
      typeof id !== 'string' ||
      typeof key !== 'string' ||
      (method === 'set' && value === undefined)
    ) {
      throw new SettingsError('The request is not valid.');
    }
    if (!isShared(this._registry.plugins[id])) {
      throw new SettingsError(`${id} doesn't share its settings with kernels.`);
    }
    // The registry saves all the settings of the plugin from what this page
    // has: another page may have changed them since.
    await this._registry.reload(id);
    const plugin = this._registry.plugins[id]!;
    if (!(key in (plugin.schema.properties ?? {}))) {
      throw new SettingsError(`${id} has no setting "${key}".`);
    }
    if (method === 'reset') {
      await this._registry.remove(id, key);
      return;
    }
    // Before setting it: the registry keeps a value that it then finds
    // invalid, and refuses everything after it.
    const errors = this._registry.validator.validateData(
      {
        ...plugin,
        raw: JSON.stringify({
          ...plugin.data.user,
          [key]: value as PartialJSONValue
        })
      },
      false
    );
    if (errors) {
      const accepted = choices(plugin.schema.properties![key]);
      const reason = accepted.length
        ? `must be one of ${accepted.map(x => JSON.stringify(x)).join(', ')}`
        : [...new Set(errors.map(error => error.message))].join(', ');
      throw new SettingsError(`"${key}" of ${id} ${reason}.`);
    }
    await this._registry.set(id, key, value as PartialJSONValue);
  }

  private _announced: Record<string, PartialJSONObject> | null = null;
  private _queue: Promise<unknown> = Promise.resolve();
}
