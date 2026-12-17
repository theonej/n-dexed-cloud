// A stand-in for "n-dexed serve": the same endpoints, response shapes, auth
// (bearer key and/or client certificates) and usage reporting, with a
// configurable delay so tests can hold requests open. It records how many
// generations ran at once, which must never exceed one.

import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import type { TLSSocket } from 'node:tls';

export interface FakeNodeOptions {
  model: string;
  apiKey?: string;
  /** Time before the first token. */
  delayMs: number;
  /** Time between streamed tokens. */
  tokenDelayMs: number;
  tokens: string[];
  promptTokens: number;
  /** Answer generation requests with 503 server_busy, as n-dexed does when its queue is full. */
  busy: boolean;
  /** Read "file" content parts, as n-dexed does since it learned to; when false, refuse them as older versions do. */
  readsFiles: boolean;
  /** Read PDFs among them, as n-dexed does since it learned to; when false, refuse them as older versions do. */
  readsPdfs: boolean;
  /** Read spreadsheets among them, as n-dexed does since it learned to; when false, take them for zip files as older versions do. */
  readsSpreadsheets: boolean;
  /**
   * How it takes output_file format "auto": as n-dexed does since it learned
   * to, sending a PDF when the last message asks for one ("auto"); refusing it
   * as the versions that make files only in the format asked do ("formats");
   * or ignoring the field, as older versions do ("ignores").
   */
  documents: 'auto' | 'formats' | 'ignores';
  /** Web pages the model read, sent in a streamed answer's own chunk after the first piece of text, as n-dexed sends them. */
  sources?: { title?: string; url: string }[];
  /**
   * What the model learns from a chat request with memory.learn, as n-dexed
   * sends it: in message.memory.learned, or in a stream chunk of its own
   * before the last.
   */
  learned: string[];
  /** Serve HTTPS with this certificate; with ca, also require client certificates signed by it. */
  tls?: { key: string; cert: string; ca?: string };
}

export interface SeenRequest {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown> | undefined;
}

export class FakeNode {
  readonly requests: SeenRequest[] = [];
  active = 0;
  maxActive = 0;
  completed = 0;
  aborted = 0;
  url = '';
  opts: FakeNodeOptions;
  private server!: http.Server;

  private constructor(opts: Partial<FakeNodeOptions>) {
    this.opts = {
      model: 'qwen2.5-0.5b',
      delayMs: 0,
      tokenDelayMs: 0,
      tokens: ['Hello', ',', ' world', '!'],
      promptTokens: 11,
      busy: false,
      readsFiles: true,
      readsPdfs: true,
      readsSpreadsheets: true,
      documents: 'auto',
      learned: [],
      ...opts,
    };
  }

  static async start(opts: Partial<FakeNodeOptions> = {}): Promise<FakeNode> {
    const node = new FakeNode(opts);
    const handler = (req: http.IncomingMessage, res: http.ServerResponse) => void node.handle(req, res);
    node.server = node.opts.tls
      ? https.createServer(
          {
            key: node.opts.tls.key,
            cert: node.opts.tls.cert,
            ...(node.opts.tls.ca ? { ca: node.opts.tls.ca, requestCert: true, rejectUnauthorized: true } : {}),
          },
          handler,
        )
      : http.createServer(handler);
    await new Promise<void>((resolve) => node.server.listen(0, '127.0.0.1', resolve));
    const port = (node.server.address() as AddressInfo).port;
    node.url = `${node.opts.tls ? 'https' : 'http'}://${node.opts.tls ? 'localhost' : '127.0.0.1'}:${port}`;
    return node;
  }

  async close() {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Stops listening, like a crashed n-dexed. */
  async stop() {
    await this.close();
  }

  /** Listens again on the same port. */
  async restart() {
    const port = Number(new URL(this.url).port);
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const path = (req.url ?? '/').split('?')[0]!;
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body: Record<string, unknown> | undefined;
    if (chunks.length) body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    this.requests.push({ method: req.method ?? 'GET', path, headers: req.headers, body });

    if (this.opts.tls?.ca && !(req.socket as TLSSocket).authorized) return json(res, 401, err('client certificate required'));
    if (this.opts.apiKey && path !== '/health' && req.headers.authorization !== `Bearer ${this.opts.apiKey}`) {
      return json(res, 401, err('missing or wrong API key', 'authentication_error', 'invalid_api_key'));
    }
    if (req.method === 'GET' && path === '/health') return json(res, 200, { status: 'ok' });
    if (req.method === 'GET' && path === '/v1/models') {
      return json(res, 200, { object: 'list', data: [{ id: this.opts.model, object: 'model', created: 0, owned_by: 'n-dexed' }] });
    }
    if (req.method === 'POST' && (path === '/v1/chat/completions' || path === '/v1/completions')) {
      if (this.opts.busy) return json(res, 503, err('too many requests are waiting for the model', 'server_error', 'server_busy'));
      if (path === '/v1/chat/completions' && !Array.isArray(body?.messages)) return json(res, 400, err('messages is required'));
      if (!this.opts.readsFiles && path === '/v1/chat/completions') {
        const i = (body!.messages as { content?: unknown }[]).findIndex((m) => Array.isArray(m.content) && m.content.some((p) => p?.type !== 'text'));
        if (i >= 0) return json(res, 400, err(`messages[${i}]: content of type "file" is not supported; this model reads text only`));
      }
      if (!this.opts.readsPdfs && path === '/v1/chat/completions') {
        for (const [i, m] of (body!.messages as { content?: unknown }[]).entries()) {
          if (!Array.isArray(m.content)) continue;
          for (const [j, p] of m.content.entries()) {
            const data = String(p?.file?.file_data ?? '');
            if (Buffer.from(data.slice(data.indexOf(',') + 1), 'base64').subarray(0, 5).toString() === '%PDF-') {
              return json(res, 400, err(`messages[${i}]: content[${j}]: file "${p.file.filename}" is a PDF; only text files can be read for now`));
            }
          }
        }
      }
      if (!this.opts.readsSpreadsheets && path === '/v1/chat/completions') {
        for (const [i, m] of (body!.messages as { content?: unknown }[]).entries()) {
          if (!Array.isArray(m.content)) continue;
          for (const [j, p] of m.content.entries()) {
            const data = String(p?.file?.file_data ?? '');
            if (Buffer.from(data.slice(data.indexOf(',') + 1), 'base64').subarray(0, 4).toString('latin1') === 'PK\x03\x04') {
              return json(
                res,
                400,
                err(`messages[${i}]: content[${j}]: file "${p.file.filename}" is a zip file, as Word, Excel and PowerPoint files are; only text files and PDFs can be read for now`),
              );
            }
          }
        }
      }
      const auto = (body?.output_file as { format?: string } | undefined)?.format === 'auto';
      if (auto && this.opts.documents === 'formats') {
        return json(res, 400, err('output_file.format "auto" is not one of docx, pdf, csv, tsv or text'));
      }
      return this.generate(path === '/v1/chat/completions', body ?? {}, res, auto && this.opts.documents === 'auto');
    }
    return json(res, 404, err('not found'));
  }

  private async generate(chat: boolean, body: Record<string, unknown>, res: http.ServerResponse, documents = false) {
    this.active++;
    this.maxActive = Math.max(this.maxActive, this.active);
    let gone = false;
    res.on('close', () => {
      if (!res.writableFinished) gone = true;
    });
    try {
      await delay(this.opts.delayMs);
      if (gone) return void this.aborted++;
      const tokens = this.opts.tokens;
      const usage = { prompt_tokens: this.opts.promptTokens, completion_tokens: tokens.length, total_tokens: this.opts.promptTokens + tokens.length };
      const head = { id: 'cmpl-test', created: 1, model: this.opts.model };
      const learn = chat && (body.memory as { learn?: unknown } | undefined)?.learn === true;
      const memory = learn ? { memory: { learned: this.opts.learned } } : {};
      if (body.stream !== true) {
        const text = tokens.join('');
        const choice = chat
          ? { index: 0, message: { role: 'assistant', content: text, ...memory }, finish_reason: 'stop' }
          : { index: 0, text, logprobs: null, finish_reason: 'stop' };
        json(res, 200, { ...head, object: chat ? 'chat.completion' : 'text_completion', choices: [choice], usage });
        this.completed++;
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const object = chat ? 'chat.completion.chunk' : 'text_completion';
      const send = (v: unknown) => res.write(`data: ${JSON.stringify(v)}\n\n`);
      if (chat) send({ ...head, object, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] });
      // A PDF, when the last message asks for one. As n-dexed does, the tokens
      // are the file's text, which is not sent: chunks say how far it has got.
      // Then come the file, in a chunk of its own, and a sentence about it.
      const last = (body.messages as { role?: string; content?: unknown }[] | undefined)?.findLast((m) => m.role === 'user');
      const pdfAsked = documents && typeof last?.content === 'string' && /\bpdf\b/i.test(last.content);
      const piece = (t: string) =>
        send({
          ...head,
          object,
          choices: [chat ? { index: 0, delta: { content: t }, finish_reason: null } : { index: 0, text: t, logprobs: null, finish_reason: null }],
        });
      const progress = (n: number) =>
        send({ ...head, object, choices: [{ index: 0, delta: { file_progress: { format: 'pdf', tokens: n } }, finish_reason: null }] });
      if (pdfAsked) progress(0);
      for (const [i, t] of tokens.entries()) {
        if (gone) return void this.aborted++;
        if (pdfAsked) progress(i + 1);
        else piece(t);
        if (i === 0 && chat && this.opts.sources) {
          send({ ...head, object, choices: [{ index: 0, delta: { sources: this.opts.sources }, finish_reason: null }] });
        }
        await delay(this.opts.tokenDelayMs);
      }
      if (gone) return void this.aborted++;
      if (pdfAsked) {
        const pdf = Buffer.from('%PDF-1.4 hello');
        const file = { filename: 'Hello.pdf', mime_type: 'application/pdf', bytes: pdf.length, file_data: pdf.toString('base64'), text: tokens.join('') };
        send({ ...head, object, choices: [{ index: 0, delta: { file }, finish_reason: null }] });
        piece('Here is the PDF document "Hello.pdf".');
      }
      if (learn) send({ ...head, object, choices: [{ index: 0, delta: memory, finish_reason: null }] });
      send({ ...head, object, choices: [chat ? { index: 0, delta: {}, finish_reason: 'stop' } : { index: 0, text: '', logprobs: null, finish_reason: 'stop' }] });
      const so = body.stream_options as { include_usage?: boolean } | undefined;
      if (so?.include_usage) send({ ...head, object, choices: [], usage });
      res.end('data: [DONE]\n\n');
      this.completed++;
    } finally {
      this.active--;
    }
  }
}

function json(res: http.ServerResponse, status: number, v: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(v) + '\n');
}

function err(message: string, type = 'invalid_request_error', code: string | null = null) {
  return { error: { message, type, code } };
}

const delay = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
