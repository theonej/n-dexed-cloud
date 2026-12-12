import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { describe, expect, it } from 'vitest';
import { SseUsageTap } from '../src/proxy/sse.js';

async function run(input: string | Buffer, dropUsage: boolean, pieceSize = 0) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  const pieces: Buffer[] = [];
  if (pieceSize > 0) for (let i = 0; i < buf.length; i += pieceSize) pieces.push(buf.subarray(i, i + pieceSize));
  else pieces.push(buf);
  const tap = new SseUsageTap(dropUsage);
  const out: Buffer[] = [];
  await pipeline(Readable.from(pieces), tap, async function* (src) {
    for await (const c of src) out.push(Buffer.from(c));
  });
  return { tap, text: Buffer.concat(out).toString('utf8') };
}

const ev = (v: unknown) => `data: ${JSON.stringify(v)}\n\n`;
const usage = { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 };
const stream =
  ev({ choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] }) +
  ev({ choices: [{ index: 0, delta: { content: 'Héllo 👋' } }] }) +
  ev({ choices: [{ index: 0, delta: { content: ' there' } }] }) +
  ev({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) +
  ev({ choices: [], usage }) +
  'data: [DONE]\n\n';

describe('SseUsageTap', () => {
  it('captures usage and keeps the usage chunk when the client asked for it', async () => {
    const { tap, text } = await run(stream, false);
    expect(tap.usage).toEqual({ promptTokens: 12, completionTokens: 3 });
    expect(text).toBe(stream);
    expect(tap.outputEvents).toBe(2);
  });

  it('drops the usage chunk when the client did not ask for it', async () => {
    const { tap, text } = await run(stream, true);
    expect(tap.usage).toEqual({ promptTokens: 12, completionTokens: 3 });
    expect(text).not.toContain('"usage"');
    expect(text).toContain('Héllo 👋');
    expect(text.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it('handles events and multi-byte characters split across chunks', async () => {
    for (const size of [1, 2, 3, 7, 64]) {
      const { tap, text } = await run(stream, true, size);
      expect(tap.usage?.completionTokens).toBe(3);
      expect(text).toContain('Héllo 👋');
      expect(text).not.toContain('"usage"');
    }
  });

  it('accepts CRLF line endings', async () => {
    const crlf = stream.replaceAll('\n', '\r\n');
    const { tap, text } = await run(crlf, true);
    expect(tap.usage?.promptTokens).toBe(12);
    expect(text).toContain('[DONE]');
  });

  it('notices error events and passes unknown data through', async () => {
    const input = 'data: not json\n\n' + ev({ error: { message: 'generation failed' } }) + ': comment\n\n';
    const { tap, text } = await run(input, true);
    expect(tap.sawError).toBe(true);
    expect(tap.usage).toBeUndefined();
    expect(text).toBe(input);
  });

  it('flushes a final event without a trailing blank line', async () => {
    const { text } = await run('data: [DONE]', true);
    expect(text).toBe('data: [DONE]');
  });
});
