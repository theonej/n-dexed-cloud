// Registering and changing machines: validating endpoints and credentials,
// encrypting secrets, and checking the machine right away so the caller
// learns at once whether it is reachable.

import { X509Certificate, createPrivateKey, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { SecretCipher } from '../crypto/cipher.js';
import {
  type Machine,
  type MachineAuth,
  type MachineNetwork,
  type MachineRepo,
  type MachineSecret,
  type PublishedModel,
  isLeased,
} from '../db/machines.js';
import type { MachineView } from '../docs/schemas.js';
import { badRequest, conflict, notFound } from '../errors.js';
import type { HealthChecker } from '../health/checker.js';
import { type UpstreamClient, machineEncryptionContext } from '../upstream/client.js';
import { parseEndpoint } from '../upstream/netguard.js';
import { newId, nowIso } from '../util.js';

const pem = z.string().trim().min(1).max(32_000);
const caCert = pem
  .optional()
  .describe(
    "PEM certificate of the authority that signed the machine's server certificate: `ca.crt` from `n-dexed install`. " +
      'Omit it if the machine has a certificate from a public authority.',
  );

export const MtlsAuthInput = z.object({
  type: z.literal('mtls'),
  caCert,
  clientCert: pem.describe(
    'PEM client certificate the control plane presents, made on the machine with `n-dexed keys add n-dexed-cloud`.',
  ),
  clientKey: pem.describe('PEM private key of `clientCert`, unencrypted. Stored encrypted with KMS and never returned.'),
});

export const BearerAuthInput = z.object({
  type: z.literal('bearer'),
  apiKey: z
    .string()
    .trim()
    .min(16)
    .max(512)
    .optional()
    .describe("The machine's `NDEXED_API_KEY`. Omit it to have one generated and returned once, as `machineApiKey`."),
  caCert,
});

export const AuthInput = z.discriminatedUnion('type', [MtlsAuthInput, BearerAuthInput]);
export type AuthInput = z.infer<typeof AuthInput>;

/** Longest machine name. Also used by the machines page (web/account/), which checks it before sending. */
export const MACHINE_NAME_MAX_LENGTH = 100;

const name = z.string().trim().min(1).max(MACHINE_NAME_MAX_LENGTH);
const endpoint = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .describe(
    "Origin of the machine's n-dexed server, `https://host:port`, with no path. " +
      'It must resolve to a public address that the control plane can reach.',
  );

// What `n-dexed install` learned about the machine's network, so the
// machines page can say how to set up port forwarding when the control plane
// cannot connect. Everything here is the machine's own account, unverified,
// and only ever shown back to the machine's owner.
const ip = z.union([z.ipv4(), z.ipv6()]);
const port = z.number().int().min(1).max(65535);
const line = z.string().trim().min(1).max(1000);

export const NETWORK_SITUATIONS = ['behind_router', 'public_address', 'double_nat', 'carrier_nat', 'vpn'] as const;

export const RouterInput = z.object({
  name: z.string().trim().min(1).max(200).optional().describe('Make and model, or make, as far as it was recognised.'),
  vendor: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .optional()
    .describe("n-dexed's id for the make, such as `netgear`."),
  address: ip.describe("The router's address on the network it serves."),
  adminUrl: z
    .url({ protocol: /^https?$/ })
    .max(200)
    .optional()
    .describe("The router's settings page."),
  internetAddress: ip.optional().describe("The router's internet-side address, as it reports it."),
  methods: z
    .array(z.string().trim().min(1).max(20))
    .max(4)
    .optional()
    .describe('Ways it forwards ports on request: `UPnP`, `NAT-PMP`, `PCP`.'),
  forwarding: z
    .enum(['automatic', 'manual', 'unsupported'])
    .describe(
      'automatic: n-dexed asked the router to forward the port, and keeps the forwarding while it runs. ' +
        'manual: it has to be set up by hand. unsupported: this router cannot forward ports.',
    ),
  forwardTo: z
    .object({ address: ip, port })
    .describe('Where the router has to send connections: this machine, or for the second of two routers, the first one.'),
  externalPort: port.describe('The port connections arrive on, from the internet side.'),
  steps: z.array(line).max(12).optional().describe('How to set up the forwarding by hand on this make of router.'),
  note: line.optional(),
});

export const NetworkInput = z
  .object({
    situation: z
      .enum(NETWORK_SITUATIONS)
      .describe(
        'behind_router: one router stands between the machine and the internet. public_address: the machine has a ' +
          'public address itself. double_nat: two routers, both of which have to forward the port. carrier_nat: the ' +
          'internet provider shares one public address among customers, so forwarding cannot work. vpn: the machine ' +
          'reaches the internet through a VPN.',
      ),
    localAddress: ip.describe("The machine's address on its network."),
    port: port.describe("The port n-dexed serves on, on the machine."),
    externalPort: port.describe('The port the internet connects to.'),
    publicAddress: ip.optional().describe("The network's internet address, as an outside service saw it."),
    routers: z.array(RouterInput).max(2).describe('The routers on the way to the internet that were found, nearest first.'),
    explanation: z.array(line).max(8).optional().describe('What stands in the way besides port forwarding, in paragraphs.'),
  })
  .describe(
    'What `n-dexed install` found about the network, for help with port forwarding on the machines page. ' +
      'It is shown only to the account.',
  );
export type NetworkInput = z.infer<typeof NetworkInput>;

// Request bodies, also used by the API documentation (docs/openapi.ts).
export const RegisterInput = z.object({
  name: name.describe('A label for the machine.'),
  endpoint,
  auth: AuthInput,
  enabled: z.boolean().default(true).describe('Whether the machine receives requests.'),
  network: NetworkInput.optional(),
});

export const UpdateInput = z
  .object({
    name: name.optional(),
    endpoint: endpoint.optional(),
    auth: AuthInput.optional(),
    enabled: z.boolean().optional().describe('`false` takes the machine out of rotation; requests in progress finish.'),
    serveNetwork: z
      .boolean()
      .optional()
      .describe(
        "`true`: while idle, the machine also serves other accounts' requests over the network, which they pay for. " +
          'It serves them only models it has published a parameter count for. Off unless turned on.',
      ),
    network: NetworkInput.nullable()
      .optional()
      .describe('Replaces the network details, and checks the machine again. `null` removes them.'),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'nothing to change' });

/** Most models one machine may publish. n-dexed serves one at a time. */
export const MAX_PUBLISHED_MODELS = 16;

export const PublishedModelInput = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .describe("The model's id, as the machine's `GET /v1/models` reports it and as clients send it in `model`."),
  parameters: z
    .number()
    .int()
    .min(1)
    .max(1e14)
    .optional()
    .describe('Parameter count, from the model file: every element of every tensor.'),
  contextLength: z.number().int().min(1).max(1e8).optional().describe('Longest context the model was trained for, in tokens.'),
  quantization: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .optional()
    .describe('The type most weights are stored in, such as `Q4_K_M`, `Q8_0` or `F16`.'),
});

export const PublishModelsInput = z.object({
  models: z
    .array(PublishedModelInput)
    .max(MAX_PUBLISHED_MODELS)
    .superRefine((models, ctx) => {
      const seen = new Set<string>();
      models.forEach((m, i) => {
        if (seen.has(m.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `"${m.id}" is listed twice` });
        seen.add(m.id);
      });
    })
    .describe('Every model the machine runs now. Replaces the list published before; send `[]` when it runs none.'),
});

export class MachineService {
  constructor(
    private readonly repo: MachineRepo,
    private readonly cipher: SecretCipher,
    private readonly upstream: UpstreamClient,
    private readonly health: HealthChecker,
    private readonly config: Config,
  ) {}

  async register(accountId: string, input: z.infer<typeof RegisterInput>) {
    const existing = await this.repo.listForAccount(accountId);
    if (existing.length >= this.config.maxMachinesPerAccount) {
      throw conflict(`an account can register at most ${this.config.maxMachinesPerAccount} machines`, 'machine_limit');
    }
    const endpoint = this.endpoint(input.endpoint);
    const machineId = newId('mach');
    const creds = checkCredentials(input.auth);
    const now = nowIso();
    const machine: Machine = {
      machineId,
      accountId,
      name: input.name,
      endpoint,
      auth: creds.auth,
      encryptedSecret: await this.cipher.encrypt(JSON.stringify(creds.secret), machineEncryptionContext({ machineId, accountId })),
      credentialVersion: 1,
      status: 'pending',
      enabled: input.enabled,
      models: [],
      consecutiveFailures: 0,
      totalRequests: 0,
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      totalTokens: 0,
      totalNonBillableRequests: 0,
      totalNonBillableTokens: 0,
      ...(input.network ? { network: storedNetwork(input.network, now) } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.create(machine);
    const checked = (await this.health.check(machine)) ?? machine;
    return { machine: checked, generatedApiKey: creds.generatedApiKey };
  }

  async update(accountId: string, machineId: string, input: z.infer<typeof UpdateInput>) {
    const current = await this.repo.getOwned(accountId, machineId);
    if (!current) throw notFound('machine not found');

    const set: Partial<Machine> = {};
    const remove: string[] = [];
    let generatedApiKey: string | undefined;
    if (input.name !== undefined) set.name = input.name;
    if (input.serveNetwork !== undefined) set.serveNetwork = input.serveNetwork;
    if (input.network) set.network = storedNetwork(input.network, nowIso());
    else if (input.network === null) remove.push('network');
    if (input.endpoint !== undefined) set.endpoint = this.endpoint(input.endpoint);
    if (input.auth) {
      const creds = checkCredentials(input.auth);
      set.auth = creds.auth;
      set.encryptedSecret = await this.cipher.encrypt(JSON.stringify(creds.secret), machineEncryptionContext(current));
      generatedApiKey = creds.generatedApiKey;
    }
    const reconnect = (set.endpoint !== undefined && set.endpoint !== current.endpoint) || input.auth !== undefined;
    if (reconnect) {
      // Out of rotation until a check with the new settings passes.
      set.credentialVersion = current.credentialVersion + 1;
      set.status = 'pending';
      set.models = [];
      set.consecutiveFailures = 0;
    }

    let updated: Machine | null;
    if (input.enabled !== undefined && input.enabled !== current.enabled) {
      updated = await this.repo.setEnabled(accountId, machineId, input.enabled, set, remove);
    } else if (Object.keys(set).length || remove.length) {
      updated = await this.repo.update(accountId, machineId, { set, remove });
    } else {
      updated = current;
    }
    if (!updated) throw notFound('machine not found');
    if (reconnect) this.upstream.forget(machineId);
    // New network details usually mean the installer just ran again, maybe
    // having set up port forwarding: check now, so the page is current.
    if (reconnect || input.network) updated = (await this.health.check(updated)) ?? updated;
    return { machine: updated, generatedApiKey };
  }

  async remove(accountId: string, machineId: string) {
    if (!(await this.repo.softDelete(accountId, machineId))) throw notFound('machine not found');
    this.upstream.forget(machineId);
  }

  async checkNow(accountId: string, machineId: string) {
    const m = await this.repo.getOwned(accountId, machineId);
    if (!m) throw notFound('machine not found');
    return (await this.health.check(m)) ?? m;
  }

  /**
   * Stores the models a machine says it runs, then checks the machine at
   * once. Routing follows the check, never the published list, so a machine
   * that names a model it does not serve gets no requests for it; the check
   * also means a machine that switched models gets the new model's requests
   * now rather than at its next scheduled check.
   */
  async publishModels(accountId: string, machineId: string, input: z.infer<typeof PublishModelsInput>) {
    const publishedModels: PublishedModel[] = input.models.map((m) => ({
      id: m.id,
      ...(m.parameters !== undefined ? { parameters: m.parameters } : {}),
      ...(m.contextLength !== undefined ? { contextLength: m.contextLength } : {}),
      ...(m.quantization !== undefined ? { quantization: m.quantization } : {}),
    }));
    const updated = await this.repo.update(accountId, machineId, { set: { publishedModels, modelsPublishedAt: nowIso() } });
    if (!updated) throw notFound('machine not found');
    return (await this.health.check(updated)) ?? updated;
  }

  private endpoint(raw: string) {
    return parseEndpoint(raw, {
      allowPlaintext: this.config.allowPlaintextUpstreams,
      allowPrivate: this.config.allowPrivateUpstreams,
    });
  }
}

/** Validates certificates and keys and splits them into public and secret parts. */
export function checkCredentials(input: AuthInput): { auth: MachineAuth; secret: MachineSecret; generatedApiKey?: string } {
  const auth: MachineAuth = { type: input.type };
  if (input.caCert) {
    parseCert(input.caCert, 'auth.caCert');
    auth.caCert = input.caCert;
  }
  if (input.type === 'mtls') {
    const cert = parseCert(input.clientCert, 'auth.clientCert');
    let key;
    try {
      key = createPrivateKey(input.clientKey);
    } catch {
      throw badRequest('auth.clientKey: not a PEM private key (an encrypted key is not supported)');
    }
    if (!cert.checkPrivateKey(key)) throw badRequest('auth.clientKey: does not belong to auth.clientCert');
    auth.clientCert = input.clientCert;
    return { auth, secret: { clientKey: input.clientKey } };
  }
  if (input.apiKey) return { auth, secret: { apiKey: input.apiKey } };
  const generated = randomBytes(32).toString('base64url');
  return { auth, secret: { apiKey: generated }, generatedApiKey: generated };
}

function parseCert(text: string, field: string): X509Certificate {
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(text);
  } catch {
    throw badRequest(`${field}: not a PEM certificate`);
  }
  if (Date.parse(cert.validTo) < Date.now()) throw badRequest(`${field}: the certificate expired on ${cert.validTo}`);
  return cert;
}

function storedNetwork(input: NetworkInput, reportedAt: string): MachineNetwork {
  return { ...input, reportedAt };
}

function certInfo(text: string | undefined) {
  if (!text) return null;
  try {
    const c = new X509Certificate(text);
    return { subject: c.subject, fingerprint256: c.fingerprint256, validTo: new Date(c.validTo).toISOString() };
  } catch {
    return null;
  }
}

function networkView(n: MachineNetwork): NonNullable<MachineView['network']> {
  return {
    situation: n.situation,
    localAddress: n.localAddress,
    port: n.port,
    externalPort: n.externalPort,
    publicAddress: n.publicAddress ?? null,
    routers: n.routers.map((r) => ({
      name: r.name ?? null,
      vendor: r.vendor ?? null,
      address: r.address,
      adminUrl: r.adminUrl ?? null,
      internetAddress: r.internetAddress ?? null,
      methods: r.methods ?? [],
      forwarding: r.forwarding,
      forwardTo: { address: r.forwardTo.address, port: r.forwardTo.port },
      externalPort: r.externalPort,
      steps: r.steps ?? [],
      note: r.note ?? null,
    })),
    explanation: n.explanation ?? [],
    reportedAt: n.reportedAt,
  };
}

/** The public view of a machine. Never includes secrets. */
export function machineView(m: Machine): MachineView {
  return {
    id: m.machineId,
    object: 'machine',
    name: m.name,
    endpoint: m.endpoint,
    enabled: m.enabled,
    serveNetwork: m.serveNetwork === true,
    status: m.status,
    busy: isLeased(m),
    models: m.models,
    published: m.modelsPublishedAt
      ? {
          publishedAt: m.modelsPublishedAt,
          models: (m.publishedModels ?? []).map((p) => ({
            id: p.id,
            parameters: p.parameters ?? null,
            contextLength: p.contextLength ?? null,
            quantization: p.quantization ?? null,
            confirmed: m.models.includes(p.id),
          })),
        }
      : null,
    auth: { type: m.auth.type, caCert: certInfo(m.auth.caCert), clientCert: certInfo(m.auth.clientCert) },
    health: {
      lastCheckedAt: m.lastCheckedAt ?? null,
      lastOnlineAt: m.lastOnlineAt ?? null,
      lastError: m.lastError ?? null,
      couldNotConnect: m.lastError !== undefined && m.lastErrorNoConnection === true,
      consecutiveFailures: m.consecutiveFailures,
    },
    network: m.network ? networkView(m.network) : null,
    usage: {
      requests: m.totalRequests,
      promptTokens: m.totalPromptTokens,
      completionTokens: m.totalCompletionTokens,
      totalTokens: m.totalTokens,
      nonBillableRequests: m.totalNonBillableRequests,
      nonBillableTokens: m.totalNonBillableTokens,
      lastUsedAt: m.lastUsedAt ?? null,
    },
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    ...(m.deletedAt ? { deletedAt: m.deletedAt } : {}),
  };
}

