/**
 * The cell progress protocol, documented in PROTOCOL.md. Kernels and this
 * extension are released separately: a change that an older side would
 * misunderstand gets a new version.
 */

/** The comm target a kernel opens a comm to, one for each progress. */
export const COMM_TARGET = 'r-jupyter.progress';

/** The versions of the protocol this extension speaks. */
export const PROTOCOL_VERSIONS = [1];

/** A progress: `total` is null when it is indeterminate. */
export interface IProgress {
  total: number | null;
  value: number;
  message: string;
}

/** The fields an update changes; absent fields are unchanged. */
export type IProgressUpdate = Partial<IProgress>;

/** How a progress ended. */
export type EndStatus = 'done' | 'aborted';

/** What to do with the data of a comm_open. */
export type ParseResult =
  | { ok: true; progress: IProgress }
  | { ok: false; reason: 'unsupported-version' | 'invalid' };

/** A message the kernel sends on a progress's comm. */
export type CommMessage =
  | { method: 'update'; update: IProgressUpdate }
  | { method: 'end'; status: EndStatus };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Reads `total`, `value` and `message` from the data of a comm message, into
 * the fields present and valid. A total that is null, zero or negative makes
 * the progress indeterminate. A value is never negative.
 */
function parseFields(data: Record<string, unknown>): IProgressUpdate {
  const fields: IProgressUpdate = {};
  if ('total' in data) {
    if (data.total === null) {
      fields.total = null;
    } else if (isNumber(data.total)) {
      fields.total = data.total > 0 ? data.total : null;
    }
  }
  if (isNumber(data.value)) {
    fields.value = Math.max(data.value, 0);
  }
  if (typeof data.message === 'string') {
    fields.message = data.message;
  }
  return fields;
}

/**
 * Reads the data the kernel opens the comm with. Fields this extension
 * doesn't know are ignored, and so are known fields of the wrong type.
 */
export function parseOpen(data: unknown): ParseResult {
  if (!isRecord(data)) {
    return { ok: false, reason: 'invalid' };
  }
  const { version } = data;
  if (typeof version !== 'number' || !PROTOCOL_VERSIONS.includes(version)) {
    return { ok: false, reason: 'unsupported-version' };
  }
  const fields = parseFields(data);
  return {
    ok: true,
    progress: {
      total: fields.total ?? null,
      value: fields.value ?? 0,
      message: fields.message ?? ''
    }
  };
}

/**
 * Reads a message the kernel sends on a progress's comm, or returns null for
 * a message this extension doesn't know, which it ignores.
 */
export function parseMessage(data: unknown): CommMessage | null {
  if (!isRecord(data)) {
    return null;
  }
  if (data.method === 'end') {
    return {
      method: 'end',
      status: data.status === 'aborted' ? 'aborted' : 'done'
    };
  }
  if (data.method === 'update') {
    return { method: 'update', update: parseFields(data) };
  }
  return null;
}
