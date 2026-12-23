import { describe, expect, it } from 'vitest';
import { MAX_CHANNELS, Transport } from './transport';

describe('channel handlers', () => {
  it('are bounded, oldest first', () => {
    const t = new Transport('ws://127.0.0.1:9', 'http://127.0.0.1:9');
    for (let id = 1; id <= MAX_CHANNELS + 50; id++) t.registerChannel(id, () => {});
    const ids = [...(t as unknown as { channels: Map<number, unknown> }).channels.keys()];
    expect(ids).toHaveLength(MAX_CHANNELS);
    expect(ids[0]).toBe(51);
    t.close();
  });
});
