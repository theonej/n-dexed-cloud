// Watches an OpenAI-style server-sent event stream as it passes through, to
// pick up the usage figures, and what the model learned for memory
// (proxy/memory.ts). The proxy always asks the machine for the usage
// (stream_options.include_usage); if the client did not, the extra final
// chunk, which has an empty "choices" array, is dropped, as clients that
// did not ask may index choices[0].

import { StringDecoder } from 'node:string_decoder';
import { Transform, type TransformCallback } from 'node:stream';
import { learnedIn } from './memory.js';

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

const EVENT_END = /\r\n\r\n|\n\n|\r\r/;

export class SseUsageTap extends Transform {
  usage: TokenUsage | undefined;
  /** Events that carried output (non-empty choices). Approximates tokens when usage is missing. */
  outputEvents = 0;
  sawError = false;
  /** The facts in delta.memory.learned. */
  learned: string[] = [];
  private buf = '';
  private readonly decoder = new StringDecoder('utf8');

  constructor(private readonly dropUsageChunk: boolean) {
    super();
  }

  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.buf += this.decoder.write(chunk);
    let m: RegExpExecArray | null;
    while ((m = EVENT_END.exec(this.buf))) {
      const event = this.buf.slice(0, m.index);
      this.buf = this.buf.slice(m.index + m[0].length);
      this.handle(event, true);
    }
    cb();
  }

  override _flush(cb: TransformCallback): void {
    this.buf += this.decoder.end();
    if (this.buf) this.handle(this.buf, false);
    this.buf = '';
    cb();
  }

  private handle(event: string, terminated: boolean) {
    if (this.inspect(event)) this.push(terminated ? event + '\n\n' : event);
  }

  /** Records what the event says; returns false to drop it. */
  private inspect(event: string): boolean {
    const data = event
      .split(/\r\n|\n|\r/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data || data === '[DONE]' || data[0] !== '{') return true;
    let obj: { usage?: unknown; choices?: unknown; error?: unknown };
    try {
      obj = JSON.parse(data);
    } catch {
      return true;
    }
    if (obj.error) this.sawError = true;
    const usage = parseUsage(obj.usage);
    if (usage) this.usage = usage;
    if (Array.isArray(obj.choices)) {
      if (obj.choices.length > 0) {
        if (hasText(obj.choices[0])) this.outputEvents++;
        this.learned.push(...learnedIn(obj.choices, 'delta'));
      } else if (usage && this.dropUsageChunk) {
        return false;
      }
    }
    return true;
  }
}

function hasText(choice: unknown): boolean {
  if (!choice || typeof choice !== 'object') return false;
  const c = choice as { text?: unknown; delta?: { content?: unknown } };
  return (typeof c.text === 'string' && c.text !== '') || (typeof c.delta?.content === 'string' && c.delta.content !== '');
}

/** Reads an OpenAI "usage" object, or returns undefined. */
export function parseUsage(u: unknown): TokenUsage | undefined {
  if (!u || typeof u !== 'object') return undefined;
  const { prompt_tokens: p, completion_tokens: c } = u as Record<string, unknown>;
  if (typeof p !== 'number' || typeof c !== 'number' || p < 0 || c < 0) return undefined;
  return { promptTokens: Math.floor(p), completionTokens: Math.floor(c) };
}
