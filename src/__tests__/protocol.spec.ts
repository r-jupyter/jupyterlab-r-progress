import { parseMessage, parseOpen, PROTOCOL_VERSIONS } from '../protocol';

describe('parseOpen', () => {
  it('reads a determinate progress', () => {
    expect(
      parseOpen({ version: 1, total: 10, value: 2, message: 'Reading' })
    ).toEqual({
      ok: true,
      progress: { total: 10, value: 2, message: 'Reading' }
    });
  });

  it('fills in the optional fields', () => {
    expect(parseOpen({ version: 1 })).toEqual({
      ok: true,
      progress: { total: null, value: 0, message: '' }
    });
  });

  it('makes a null, zero or negative total indeterminate', () => {
    for (const total of [null, 0, -3]) {
      const result = parseOpen({ version: 1, total });
      expect(result.ok && result.progress.total).toBeNull();
    }
  });

  it('ignores fields of the wrong type, and unknown ones', () => {
    expect(
      parseOpen({ version: 1, total: '10', value: NaN, message: 3, x: 1 })
    ).toEqual({
      ok: true,
      progress: { total: null, value: 0, message: '' }
    });
  });

  it('never gives a negative value', () => {
    const result = parseOpen({ version: 1, total: 10, value: -1 });
    expect(result.ok && result.progress.value).toBe(0);
  });

  it('refuses versions it does not speak', () => {
    expect(PROTOCOL_VERSIONS).toEqual([1]);
    expect(parseOpen({ version: 2 })).toEqual({
      ok: false,
      reason: 'unsupported-version'
    });
    expect(parseOpen({ total: 3 })).toEqual({
      ok: false,
      reason: 'unsupported-version'
    });
  });

  it('refuses data that is not an object', () => {
    for (const data of [null, 'x', [1], 3]) {
      expect(parseOpen(data)).toEqual({ ok: false, reason: 'invalid' });
    }
  });
});

describe('parseMessage', () => {
  it('reads the fields an update changes', () => {
    expect(parseMessage({ method: 'update', value: 3 })).toEqual({
      method: 'update',
      update: { value: 3 }
    });
    expect(
      parseMessage({ method: 'update', total: null, message: 'm' })
    ).toEqual({ method: 'update', update: { total: null, message: 'm' } });
  });

  it('reads how a progress ended, done by default', () => {
    expect(parseMessage({ method: 'end' })).toEqual({
      method: 'end',
      status: 'done'
    });
    expect(parseMessage({ method: 'end', status: 'aborted' })).toEqual({
      method: 'end',
      status: 'aborted'
    });
    expect(parseMessage({ method: 'end', status: 'other' })).toEqual({
      method: 'end',
      status: 'done'
    });
  });

  it('ignores messages it does not know', () => {
    expect(parseMessage({ method: 'remove' })).toBeNull();
    expect(parseMessage(null)).toBeNull();
    expect(parseMessage('end')).toBeNull();
  });
});
