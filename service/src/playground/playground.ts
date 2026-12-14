// The playground (/playground): someone signed in to the account pages sends
// a chat to one of their own machines and watches it answer.
//
// These requests are counted and recorded like any other: a request record
// with the machine's token counts, and the hourly, daily, account and
// lifetime totals. But nobody is billed for using their own machine, so each
// one is marked non-billable (source "playground", billable false). The
// rollups count its tokens in their nonBillable counters as well, and
// earnings, which count billable tokens only, leave it out. A usage report
// for one (POST /v1/requests/:id/usage) keeps it non-billable.
//
// It takes a session token only, never an API key, so programs cannot send
// their traffic here to avoid being billed. A person can send
// PLAYGROUND_REQUESTS_PER_MINUTE requests a minute, of a fixed shape, each
// capped at PLAYGROUND_MAX_TOKENS tokens. A message can carry text files,
// PDFs and spreadsheets as OpenAI-style "file" content parts, which the
// machine reads into the prompt; their tokens count like any other prompt
// tokens. When the last
// message asks for a document ("make it a Word document"), the answer comes
// as a file to download, with a few sentences about it: the request asks the
// machine for output_file format "auto", unless it says documents: false.
//
// The request goes to the machine the person picked, paused or not, once it
// is free: the lease keeps it from running alongside another request. It is
// not retried on another machine, and a failure is shown to the person
// without being held against the machine's health.

import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RateLimiter } from '../auth/rateLimit.js';
import type { MachineRepo } from '../db/machines.js';
import { badGateway, notFound, parse, unavailable } from '../errors.js';
import { type ProxyDeps, forwardOnce } from '../proxy/proxy.js';
import { type Lease, machineOffline } from '../proxy/scheduler.js';

/** Requests one account can send from the playground in a minute. */
export const PLAYGROUND_REQUESTS_PER_MINUTE = 20;
/** Most tokens one answer may have, and how many it gets when the request does not say. */
export const PLAYGROUND_MAX_TOKENS = 4096;
export const PLAYGROUND_DEFAULT_MAX_TOKENS = 1024;
/** Longest message, in characters, and most messages in a conversation. */
export const PLAYGROUND_MAX_MESSAGE_LENGTH = 32_000;
export const PLAYGROUND_MAX_MESSAGES = 64;
/**
 * Files: the largest text file, the largest PDF or spreadsheet, most in one
 * message, and most in all of a request. The page sends a conversation's
 * files again with every message, so the last limit covers the whole
 * conversation. Even the largest text file is far more text than a model's
 * context window holds. A PDF is mostly fonts, pictures and compression, and
 * an .xls workbook several times the size of its text, so either may take
 * all a request holds. With the text, a request stays within the 8 MiB that
 * this service and machines before n-dexed's PDF reading accept.
 */
export const PLAYGROUND_MAX_FILE_BYTES = 1 << 20;
export const PLAYGROUND_MAX_DOCUMENT_BYTES = 4 << 20;
export const PLAYGROUND_MAX_FILES_PER_MESSAGE = 10;
export const PLAYGROUND_MAX_FILE_BYTES_PER_REQUEST = 4 << 20;

const MB = (bytes: number) => `${bytes / (1 << 20)} MB`;

/**
 * The size of a file sent as file_data, as a machine reads it: base64, plain
 * or as a data URL ending in ;base64. Undefined when it is not that.
 */
export function fileBytes(data: string): number | undefined {
  let payload = data;
  if (data.startsWith('data:')) {
    const comma = data.indexOf(',');
    if (comma < 0 || !data.slice(0, comma).endsWith(';base64')) return undefined;
    payload = data.slice(comma + 1);
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) return undefined;
  const digits = payload.replace(/=+$/, '').length;
  if (digits % 4 === 1) return undefined;
  return Math.floor((digits * 3) / 4);
}

const ZIP = Buffer.from('PK\x03\x04', 'latin1'); // .xlsx and .ods
const COMPOUND = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); // .xls

/**
 * Whether file_data holds a PDF or a spreadsheet, as machines tell them: a
 * PDF's header, "%PDF-", is in its first kilobyte; a spreadsheet starts as a
 * zip file (.xlsx, .ods) or a compound file (.xls) does. Machines read the
 * rest to tell a spreadsheet from a Word document, and refuse the others.
 */
export function isDocument(data: string): boolean {
  const payload = data.startsWith('data:') ? data.slice(data.indexOf(',') + 1) : data;
  // 1368 base64 digits are 1026 bytes; whole groups of 4, so they decode as they are.
  const head = Buffer.from(payload.slice(0, 1368), 'base64');
  return head.subarray(0, 1024).includes('%PDF-') || head.subarray(0, 4).equals(ZIP) || head.subarray(0, 8).equals(COMPOUND);
}

const fileLimit = (data: string) => (isDocument(data) ? PLAYGROUND_MAX_DOCUMENT_BYTES : PLAYGROUND_MAX_FILE_BYTES);

const TextPart = z.strictObject({ type: z.literal('text'), text: z.string().max(PLAYGROUND_MAX_MESSAGE_LENGTH) });

const FilePart = z
  .strictObject({
    type: z.literal('file'),
    file: z.strictObject({
      filename: z.string().min(1).max(255).describe('Shown to the model with the file.'),
      file_data: z
        .string()
        .refine((d) => fileBytes(d) !== undefined, 'must be base64: a data URL ending in ;base64, or plain base64')
        .refine(
          (d) => (fileBytes(d) ?? 0) <= fileLimit(d),
          `is larger than ${MB(PLAYGROUND_MAX_FILE_BYTES)}, or ${MB(PLAYGROUND_MAX_DOCUMENT_BYTES)} for a PDF or spreadsheet`,
        )
        .describe("The file's contents, base64-encoded: plain, or as a data URL such as `data:text/plain;base64,…` or `data:application/pdf;base64,…`."),
    }),
  })
  .describe(
    `A text file, such as code, Markdown, CSV, JSON or a log, in UTF-8 or UTF-16 with a byte-order mark, up to ${MB(PLAYGROUND_MAX_FILE_BYTES)}; ` +
      `or a PDF or spreadsheet, up to ${MB(PLAYGROUND_MAX_DOCUMENT_BYTES)}. The machine reads a PDF for the text on its pages, ` +
      'and a spreadsheet (Excel .xlsx, .xlsm or .xls, or OpenDocument .ods) for its sheets, as CSV. ' +
      'The machine refuses other files. A machine whose n-dexed is too old to read files, PDFs or spreadsheets answers 400.',
  );

const Message = z
  .strictObject({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.union([
      z.string().max(PLAYGROUND_MAX_MESSAGE_LENGTH),
      z.array(z.discriminatedUnion('type', [TextPart, FilePart])).min(1).max(PLAYGROUND_MAX_FILES_PER_MESSAGE + 1),
    ]),
  })
  .superRefine((m, ctx) => {
    if (typeof m.content === 'string') return;
    const files = m.content.filter((p) => p.type === 'file').length;
    if (files > PLAYGROUND_MAX_FILES_PER_MESSAGE) {
      ctx.addIssue({ code: 'custom', path: ['content'], message: `has more than ${PLAYGROUND_MAX_FILES_PER_MESSAGE} files` });
    }
    const text = m.content.reduce((n, p) => n + (p.type === 'text' ? p.text.length : 0), 0);
    if (text > PLAYGROUND_MAX_MESSAGE_LENGTH) {
      ctx.addIssue({ code: 'custom', path: ['content'], message: `has more than ${PLAYGROUND_MAX_MESSAGE_LENGTH} characters of text` });
    }
  });

export const PlaygroundInput = z.strictObject({
  machine: z.string().min(1).max(64).describe('The id of one of your machines. It must be online; it may be paused.'),
  messages: z
    .array(Message)
    .min(1)
    .max(PLAYGROUND_MAX_MESSAGES)
    .superRefine((messages, ctx) => {
      let bytes = 0;
      for (const m of messages) {
        if (typeof m.content === 'string') continue;
        for (const p of m.content) if (p.type === 'file') bytes += fileBytes(p.file.file_data) ?? 0;
      }
      if (bytes > PLAYGROUND_MAX_FILE_BYTES_PER_REQUEST) {
        ctx.addIssue({ code: 'custom', message: `hold more than ${MB(PLAYGROUND_MAX_FILE_BYTES_PER_REQUEST)} of files` });
      }
    })
    .describe(
      'The conversation so far, oldest first, ending with the message to answer. Content is text, or an array of parts: ' +
        `text, and text files, PDFs and spreadsheets (up to ${PLAYGROUND_MAX_FILES_PER_MESSAGE} a message and ${MB(PLAYGROUND_MAX_FILE_BYTES_PER_REQUEST)} in all).`,
    ),
  max_tokens: z
    .int()
    .min(1)
    .max(PLAYGROUND_MAX_TOKENS)
    .optional()
    .describe(`Most tokens in the answer. Defaults to ${PLAYGROUND_DEFAULT_MAX_TOKENS}.`),
  temperature: z.number().min(0).max(2).optional().describe("Sampling temperature. Defaults to the machine's own setting."),
  documents: z
    .boolean()
    .optional()
    .describe(
      'Whether the answer may come as a file to download, a Word document, PDF or spreadsheet, when the last message asks for one, ' +
        'as in "make it a PDF". As with `output_file` on `/v1/chat/completions`, `delta.file_progress` chunks say how far the machine has got with the file, ' +
        'which then comes in a `delta.file` chunk, and the answer\'s text is a few sentences about it. ' +
        'Defaults to true. A machine whose n-dexed makes files but is too old to tell when one is asked for answers 400, naming `output_file`: ' +
        'send false to it. Older machines ignore it.',
    ),
});
export type PlaygroundInput = z.infer<typeof PlaygroundInput>;

export interface PlaygroundDeps extends ProxyDeps {
  machines: Pick<MachineRepo, 'getOwned'>;
  limit: RateLimiter;
}

/** POST /v1/playground/chat/completions: streams the machine's answer back as server-sent events. */
export async function playgroundChat(deps: PlaygroundDeps, req: FastifyRequest, reply: FastifyReply) {
  const accountId = req.principal!.accountId;
  deps.limit.hit(accountId);
  const input = parse(PlaygroundInput, req.body);
  const machine = await deps.machines.getOwned(accountId, input.machine);
  if (!machine) throw notFound('no machine with this id in your account');
  if (machine.status !== 'online') throw machineOffline(machine);

  // If the page stops the request, stop waiting and stop the machine generating.
  const client = new AbortController();
  reply.raw.on('close', () => {
    if (!reply.raw.writableFinished) client.abort(new Error('client closed the connection'));
  });

  const started = Date.now();
  let lease: Lease;
  try {
    lease = await deps.scheduler.acquireMachine(accountId, machine.machineId, {
      deadline: started + deps.config.queueTimeoutMs,
      signal: client.signal,
    });
  } catch (err) {
    if (client.signal.aborted) return reply.hijack(); // nobody to answer
    throw err;
  }
  const payload = {
    ...(lease.machine.models[0] ? { model: lease.machine.models[0] } : {}),
    messages: input.messages,
    max_tokens: input.max_tokens ?? PLAYGROUND_DEFAULT_MAX_TOKENS,
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    ...(input.documents !== false ? { output_file: { format: 'auto' } } : {}),
  };
  try {
    const attempt = await forwardOnce(deps, lease, req, reply, { payload, source: 'playground', clientSignal: client.signal, started });
    if (attempt.done) return reply;
    if (attempt.busy) throw unavailable(`${machine.name} is busy with requests from elsewhere; try again shortly`, 'machine_busy', 5);
    throw badGateway(`could not reach ${attempt.error}`, attempt.noConnection ? 'machine_unreachable' : 'machine_failed');
  } finally {
    await lease.release(); // forwardOnce has released it already, except after an unexpected error
  }
}
