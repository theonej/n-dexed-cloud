# n-dexed cloud

The control plane for [n-dexed](../n-dexed): people run language models on their own machines with `n-dexed serve`, register those machines here, and send OpenAI-compatible requests to one URL. Each request goes to one of the account's machines that is online, serves the requested model and is not busy with another request. Token usage is recorded per machine.

| Directory | Contents |
| --- | --- |
| [`service/`](service/) | The API: TypeScript, Fastify, DynamoDB. Runs in a container. |
| [`infra/`](infra/) | AWS CDK app: DynamoDB table, KMS key and secret (data stack); VPC, ALB and Fargate service (service stack). |

## How it works

```
 OpenAI client ──HTTPS──▶ ALB ──▶ Fargate tasks ──HTTPS / mTLS, via NAT──▶ user machines running n-dexed serve
                                      │
                                      ├── DynamoDB: accounts, keys, machines, leases, usage
                                      └── KMS: encrypts machine credentials
```

**Routing.** An `n-dexed serve` process has one model and one KV cache, so it generates for one request at a time. The control plane therefore gives each request a *lease* on one machine: a conditional write in DynamoDB (`status = online AND enabled AND no unexpired lease`). Only one caller can win it, however many Fargate tasks are running. The lease is renewed every third of `LEASE_TTL_MS` while the request runs and released when it ends. If a task dies, its leases expire and other tasks reuse the machines.

When all suitable machines are busy, a request waits for up to `QUEUE_TIMEOUT_MS` (30 s), then fails with `503 machines_busy` and `Retry-After`. Among idle machines, the one idle longest is chosen.

**Failover.** Suppose a machine cannot be reached, refuses the credentials, or is busy with requests from outside the control plane (n-dexed's own queue is full). Nothing has reached the client yet, so the request moves to another machine, up to `MAX_UPSTREAM_ATTEMPTS`. An unreachable machine is taken out of rotation at once.

**Health.** Every task runs a health-check loop. A machine whose check is due is claimed with a conditional write, so each check runs once. The check is `GET /v1/models`, which also discovers the model the machine serves. Two failed checks take a machine offline. Offline machines are checked less often, backing off to every 5 minutes, or at once with `POST /v1/machines/:id/check`.

**Published models.** A machine can also say which models it runs, with `PUT /v1/machines/:id/models` and an API key of its account, adding details the check cannot see: parameter count, context length and quantization. The list is stored as `published` on the machine and replaced on each call. It is never used for routing, since a machine could claim any model. Requests follow `models`, what the check finds. Publishing runs a check at once, so a machine that switched models gets requests for the new one straight away, and each published model is marked `confirmed` when the check found it.

**Port forwarding help.** When a check or a request cannot connect to a machine at all (refused, unreachable, or no answer in time), `health.couldNotConnect` is `true`. For a machine on a home network, that usually means no port forwarding leads to it. A name that does not resolve, a TLS failure or an HTTP error do not count. `n-dexed install` sends what it found about the network when it registers the machine, as `network`: the situation (one router, two routers, carrier-grade NAT, a VPN, or a public address), the machine's address and port, and for each router its make, address, settings page, whether n-dexed set up the forwarding itself, and the steps to do it by hand on that make. It is stored as the machine reported it, unverified, and returned only to its account. The `/machines` page uses it to say how to set up forwarding on those routers, or what stands in the way instead. `PATCH` with `network` replaces it and checks the machine at once; `network: null` removes it.

**Usage.** n-dexed reports `usage` in its responses. For streams, the control plane always sets `stream_options.include_usage`, reads the figures from the final chunk, and removes that chunk if the client did not ask for it. Each request is stored as:

- a request record (kept 90 days);
- hourly (360 days) and daily (kept) rollups for the machine;
- a daily rollup for the account;
- lifetime totals on the machine.

A request that is not billable (from the playground) is also counted in the rollups' and the machine's non-billable counters; see **Playground** below. Rollups use atomic `ADD`, so concurrent writers from any number of tasks add up correctly. If a client disconnects mid-stream, n-dexed sends no usage. Completion tokens are then estimated from the number of streamed chunks, and the record has `usageReported: false`.

**Reported usage.** The real counts can be sent later with `POST /v1/requests/:id/usage`, using the id from the response's `x-request-id` header. The machine gets the same id in an `x-request-id` request header, so software beside it can report too. One transaction replaces the record's counts and corrects the hourly, daily and lifetime totals by the difference. The transaction only succeeds if the record has not changed since it was read, so concurrent or repeated reports never count twice. Counts that the machine sent in its response cannot be replaced. Records are found by id through a small lookup item (`REQUEST#<id>`), which expires with the record and is deleted with the account.

**Playground.** The `/playground` page sends a conversation to a machine its owner picks, with `POST /v1/playground/chat/completions`, and streams the answer back ([service/src/playground/playground.ts](service/src/playground/playground.ts)). Its requests go through the same proxy code as any other and are counted the same way: a request record with the machine's token counts, the hourly, daily, account and lifetime totals, and the `x-request-id` the machine can report usage under. But they run on the account's own machine, so nobody is billed for them and they earn nothing. Each record has `source: "playground"` and `billable: false`. The rollups count the request in `nonBillableRequests`, `nonBillablePromptTokens`, `nonBillableCompletionTokens` and `nonBillableTokens` as well, and the machine in `totalNonBillableRequests` and `totalNonBillableTokens`. Billable figures are the totals less these. A usage report for a playground request moves its non-billable counters with it. Rollups and records from before these fields existed read as fully billable. Earnings don't depend on these counters: only requests served for other accounts earn (see **Earnings and payouts**). The endpoint takes a session token, never an API key, so programs can't send their traffic through it to avoid being billed. It accepts a fixed body (`machine`, `messages`, `max_tokens`, `temperature`), caps answers at 4,096 tokens (1,024 by default), and takes 20 requests a minute per account. A message's content can be a list of parts: text, and text files as OpenAI-style `file` parts with base64 `file_data`, which the machine reads into the prompt. A request holds at most 10 files a message, 1 MB each and 4 MB in all; the page sends a conversation's files again with every message, so the last limit covers the whole conversation. The machine decides what counts as text (UTF-8, or UTF-16 with a byte-order mark) and refuses the rest; the page applies the same check before sending, and explains the refusal from a machine whose n-dexed is too old to read files. A paused machine can be tried; an offline one can't. Failures are shown on the page, aren't retried on another machine, and don't change the machine's health.

**Memory.** The models remember what people tell them in the account's API chats ([service/src/proxy/memory.ts](service/src/proxy/memory.ts), [service/src/db/memories.ts](service/src/db/memories.ts)):

- **Facts in.** A `POST /v1/chat/completions` request gets the facts learned in the account's earlier chats in `memory: {facts, learn: true}`. n-dexed puts the facts in the system prompt.
- **Facts out.** After the reply, n-dexed asks the model which new lasting facts the last user message stated about its sender, such as a name, a job or how they like answers. They come back in `message.memory.learned`, or for a stream in a `delta.memory` chunk before the last. The proxy keeps them as `ACCOUNT#<id>` / `MEMORY#<scope>#<id>` items.
- **Users.** An app that names its users in the OpenAI `user` field (at most 256 bytes) gets a memory for each one. The scope is `U` and part of the user's SHA-256; requests without a user share the account's (`-`).
- **Limits.** A user has at most 100 facts, and the oldest go first. A fact is at most 300 bytes, and the same fact is kept once.
- **Turning it off.** A request with `"memory": false` gets no facts and adds none. One that sends its own `memory` object keeps its own memory, and the proxy keeps nothing from it. The account can turn memory off with `PATCH /v1/account {"memory": false}`. It is on by default.
- **Where the facts go.** They go to the machine that answers, which may be another account's on the network. The model's question counts as usage, and is billed on the network.
- **What stays out.** The log says how many facts were kept, never which. The `/chat` page gets memory, since it sends its requests through the same endpoint, but text completions and the playground don't. Machines with an older n-dexed ignore the field. Deleting the account deletes the facts.

**The network.** A machine serves only its own account unless its owner turns on `serveNetwork`: the Serve the network switch on `/machines`, or `PATCH /v1/machines/:id`. It is off by default. A request goes to the caller's own machines first, as before, and costs nothing there. When none of them can take it (the account has none, none serves the model, or none is online) and the request names a `model`, it goes to the network instead: a machine of another account that serves the network, is enabled and online, and serves that model ([service/src/network/](service/src/network/)). `model` takes an exact id, or a size (`small`, `medium`, `large` or `frontier`, the tiers of `/pricing`), which any model of that size answers; the proxy then rewrites the body's `model` to the id it chose. A model's size comes from the parameter count its machine published with `PUT /v1/machines/:id/models`. Only confirmed models with a published size can be priced, so no other model is offered to the network. Each task keeps the list of network machines for 3 seconds. The lease is the same conditional write with `serveNetwork = true` added, so a machine taken off the network gets no new network requests from that moment. Retries stay on the side the first lease chose. Network responses carry `x-ndexed-network: true`, `x-ndexed-model` and `x-ndexed-tier`, but no machine id. The caller's request records leave out the machine, and the owner's leave out the caller.

A network request costs its prompt and completion tokens at its tier's prices, rounded to a whole millionth of a dollar. It is charged only if it completed, or if the client left a stream after the answer began; when the machine sent no counts, the prompt is estimated at one token per 4 bytes of the request. The cost is taken from the account's balance with an atomic `ADD` when the request is recorded, and added to `costMicros`, `networkRequests` and `networkTokens` in the account's daily rollup. With no credit, a request that would go to the network fails with `402 insufficient_credit`. The balance is checked before a request, not reserved, so concurrent requests can take it a little below zero. Usage reports for network requests are refused with `409 network_request`, because the counts set the price. Requests a machine serves for other accounts count in its usage, and its owner earns 95% of what they cost (see **Earnings and payouts**).

**Billing.** Credit is prepaid in US dollars, $5 to $1,000 at a time, in whole dollars ([service/src/billing/](service/src/billing/)). `POST /v1/billing/checkout` stores a pending payment (`ACCOUNT#<id>` / `PAYMENT#<id>`) and creates a checkout with the provider: a Stripe Checkout Session for cards (and whatever other methods the Stripe Dashboard turns on), or a BTCPay Server invoice for Bitcoin. The page sends the payer to the checkout, which sends them back to `/billing?payment=<id>`. Credit is added only when the provider confirms the payment. That happens by webhook, or when the payment is looked at: `GET /v1/billing/payments/:id` asks the provider about a payment still waiting, at most every 5 seconds. Stripe's webhook is checked against `STRIPE_WEBHOOK_SECRET`. BTCPay's `BTCPay-Sig` is checked against `BTCPAY_WEBHOOK_SECRET`, and the invoice is then read again from the store. `checkout.session.completed` and `checkout.session.async_payment_succeeded` credit a payment only once its `payment_status` is `paid`; `checkout.session.async_payment_failed` and `checkout.session.expired` close it. One transaction marks the payment paid, only if it was not already, and adds the credit. So a webhook and a look at the page, or a webhook sent twice, add credit once. The amount and currency the provider reports must match the payment. Stripe is called through its REST API with API version `2026-09-30.endive`, an idempotency key per payment, and no `payment_method_types`, so the Dashboard decides which methods to offer. Deleting an account deletes its payments, and any credit left is lost. Refunds and disputes aren't handled yet: a refund made in Stripe doesn't take credit back.

**Earnings and payouts.** A machine's owner earns `OWNER_SHARE_PERCENT` (95%) of what other accounts paid for the requests it served, and n-dexed keeps `NETWORK_FEE_PERCENT` (5%), both in [rates.ts](service/src/pricing/rates.ts) ([service/src/earnings/](service/src/earnings/)). Each machine's day earns its share of that day's `costMicros`, rounded down to a millionth of a dollar. Requests from the owner's own account, the playground's among them, cost nothing and earn nothing. Earnings are worked out when asked for, from the machines' daily rollups, which are kept forever; deleted machines count in the days they served.

Payouts are off unless `PAYOUTS_ENABLED=true`, and need Stripe ([service/src/payouts/](service/src/payouts/)). They go through Stripe Connect: each owner gets an Accounts v2 recipient account with the `stripe_transfers` capability and an Express dashboard, set up on Stripe's hosted pages. The Connect calls use API version `2026-11-18.endive`. `POST /v1/payouts/onboarding` makes the Stripe account the first time (one per account, by idempotency key and a conditional write of `stripeAccountId`, which also lists the account under GSI1 `PAYEES`), and returns an onboarding link. Stripe sends the owner back to `/earnings?payouts=return`, or to `?payouts=refresh` when the link has expired, where the page asks for a new one. `POST /v1/payouts/dashboard` links to the owner's Stripe dashboard. Whether an account can be paid is asked of Stripe when the owner looks (each task reuses the answer for 30 seconds) and again before each payout. Nothing listens for Connect webhooks.

An owner is owed their share of every day that ended at least `PAYOUT_HOLD_DAYS` days before the payout day, less payouts paid or still being made. Failed payouts don't count, so their amount is owed again. On `PAYOUT_DAY` of each month (UTC), every task checks about every 10 minutes for the month's run (`PAYOUTS` / `RUN#YYYY-MM`), and the one that claims it, for 30 minutes at a time, pays each payee whose Stripe account can receive transfers and who is owed at least `PAYOUT_MINIMUM_USD`, rounded down to the cent. Each payout (`ACCOUNT#<id>` / `PAYOUT#po_YYYYMM`) is stored as pending with a conditional write before its transfer is made, so an account is paid at most once a month. The transfer (`POST /v1/transfers`) has the transfer group `ndexed_<account>_<payout>` and an idempotency key for each try. When a try's outcome is unknown, the run looks for the transfer by its group before trying again. A refusal from Stripe (a `4xx` other than `409` and `429`, such as `balance_insufficient`) marks the payout failed, and its amount is paid with a later one. When Stripe can't be reached, the payout stays pending and the run starts again once its claim lapses. Transfers come out of the platform's Stripe balance, which card payments fund and Bitcoin payments don't. `GET /v1/payouts` shows the setup, the schedule, what is earned, held, available and paid out, and every payout. Deleting an account deletes its payouts.

**Security.**
- Passwords are hashed with scrypt. Sessions are HS256 JWTs and are revoked by a password change.
- Email addresses are verified with an emailed link before the account can create API keys or register machines. Links carry a random 256-bit token after `#`, so it never reaches a server or proxy log. Only its SHA-256 hash is stored, with the purpose it was sent for, and it is deleted when used (a conditional delete, so it works once even across tasks). By default verification links last 48 hours and reset links 1 hour.
- A password-reset request always answers `202`, and the account is looked up after the answer is sent, so neither the answer nor its timing reveals whether an address has an account. A reset link stops working if the password or the address changes first.
- A new email address takes effect only when a link sent to it is opened. The old address is then told about the change, and the account is told whenever its password changes.
- API keys are random 256-bit values, stored only as SHA-256 hashes. An API key can call inference, machines and usage, but cannot change account settings or other keys.
- Machine credentials (a bearer key or an mTLS private key) are encrypted with KMS, bound to their machine by the encryption context, and never returned by the API.
- Machine endpoints are checked after DNS resolution on every connection. Link-local and metadata addresses (169.254.0.0/16, fd00:ec2::/64) are always refused. Private and loopback addresses are refused unless `ALLOW_PRIVATE_UPSTREAMS` is set. This stops a "machine" from pointing the service at the task metadata endpoint or at internal hosts.

## Connecting a machine

The control plane connects *to* the machine, so the machine must be reachable from the internet on its n-dexed port. Requests come from the NAT gateway addresses in the `EgressIps` stack output, so the port can be opened to those addresses only.

**With client certificates (recommended; what `n-dexed install` sets up):**

```sh
# On the machine. -hosts adds the public name to the server certificate.
n-dexed install -hosts gpu.example.com
n-dexed keys add n-dexed-cloud        # writes ~/.n-dexed/keys/clients/n-dexed-cloud/{ca.crt,client.crt,client.key}
```

```sh
D=~/.n-dexed/keys/clients/n-dexed-cloud
jq -n --arg ca "$(cat $D/ca.crt)" --arg cert "$(cat $D/client.crt)" --arg key "$(cat $D/client.key)" \
  '{name: "studio", endpoint: "https://gpu.example.com:9001",
    auth: {type: "mtls", caCert: $ca, clientCert: $cert, clientKey: $key}}' |
curl -s $API/v1/machines -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d @-
```

To cut the control plane off, run `n-dexed keys revoke n-dexed-cloud` on the machine.

**With a bearer key:** register with `"auth": {"type": "bearer", "caCert": "<ca.crt>"}`. The response has a generated `machineApiKey`, shown only once. Start `n-dexed serve` with `NDEXED_API_KEY` set to it, and with `-tls-cert`/`-tls-key`, so that the key is not sent in plaintext. You can also pass your own `apiKey`. Leave out `caCert` if the machine has a certificate from a public authority.

The response shows right away whether the check passed (`status: "online"`, with `models`). If it failed, `health.lastError` says why: for example "connection refused", "the machine's certificate does not cover this host name", or "the machine rejected the credentials".

## API

The full reference is served by the API itself: a single page at **`/docs`**, rendered from the OpenAPI document, where you can also try requests, and the document itself at `/docs/json` and `/docs/yaml`. Neither needs credentials. The document is built from the zod schemas the handlers validate with ([service/src/docs/](service/src/docs/)), and it quotes the deployment's own limits and timeouts. [test/docs.test.ts](service/test/docs.test.ts) fails if a route is undocumented or a response does not match its schema.

**`/`** is the public website for machine owners ([service/src/web/site/](service/src/web/site/)): what enrolling a machine involves, how tokens are metered, and the controls an owner keeps. A browser, whose `Accept` header prefers `text/html`, gets the website; everything else gets the JSON service info, as before. The site has no script: its animations are CSS, and they stop when the system asks for reduced motion. The home page shows token counts only, no earnings. Its FAQ gives the payout day, minimum and hold from the payout settings, or, while payouts are off, says their terms will be published before they begin.

**`/pricing`** is what requests cost, per million tokens, in four tiers by the size of the model that serves them ([service/src/pricing/rates.ts](service/src/pricing/rates.ts)). Each tier is 10% below Anthropic's standard API price for a Claude model of its class, and the page shows that price beside it:

| Tier | Model size | Input / output, per 1M tokens | Set against (Anthropic's price) |
|---|---|---|---|
| Small | up to 8B parameters | $0.09 / $0.45 | Claude Haiku 5.5 ($0.10 / $0.50, for prompts up to 100,000 tokens) |
| Medium | over 8B, up to 40B | $1.80 / $9.00 | Claude Sonnet 5.5 ($2.00 / $10.00) |
| Large | over 40B, up to 200B | $3.60 / $18.00 | Claude Opus 5.5 ($4.00 / $20.00) |
| Frontier | over 200B | $7.20 / $36.00 | Claude Fable 5.2 ($8.00 / $40.00) |

Anthropic's prices were taken from its pricing page on December 12, 2026; `rates.ts` holds them, the discount and the date the page quotes, and the tests check every tier is exactly 90% of its benchmark. Prices are kept in millionths of a dollar so they stay exact. Requests that go to another account's machine are billed at these prices, from prepaid credit: see **The network** and **Billing** above.

**`/models`** shows what the whole network is running, to anyone, without a sign-in ([service/src/network/models.ts](service/src/network/models.ts), [service/src/web/models/](service/src/web/models/)). For each model that machines published with `PUT /v1/machines/:id/models`, it shows how many servers run it and its token capacity. A server counts for a model only while it is enabled and online and its last health check found that model on it, so a model a server only claims to run is left out. Capacity is generation speed. A server's speed is its completion tokens over the past 7 days divided by the time it spent on requests; a server serves one request at a time, so the speeds of a model's servers add up. The daily figure is that speed kept up for 24 hours. The time includes reading prompts, so the figures run a little under pure generation speed. A server that generated fewer than 1,000 tokens in the week is not measured yet, and the page says how many of a model's servers its figure comes from. The page names no machines or accounts. Each task works the figures out at most once every `NETWORK_STATS_CACHE_SECONDS`: it reads every enabled machine, then the last 7 daily totals of each one running a model. If that fails, the last figures are served, or a `503` page if there are none yet.

**`/private-ai`** is the page for companies ([service/src/web/private-ai/](service/src/web/private-ai/)): private AI that runs inside a company, on the computers its employees already use. The company runs the n-dexed router on its own server or cloud account, so prompts, answers and files travel only between its apps, its router and its employees' machines, and the router reports only how many machines are enrolled, for billing. Pricing starts at $100 per machine per month (`PRICE_PER_MACHINE`), with no charge per token. Every "Talk to us" leads to the form at the end of the page, whose script sends it to `POST /v1/contact` (below). This service doesn't run that plan yet: here the router is n-dexed's own cloud, which relays each request to a machine of the caller's account and stores only its token counts. What the page says about the server on each computer (the sandbox on macOS and Linux, mutual TLS, one request at a time while idle) is what the server does today; Windows has no sandbox yet, and both pages say so. The header links to it as Private AI, and the pricing page mentions it.

**The contact form** on `/private-ai` sends `POST /v1/contact` ([service/src/routes/contact.ts](service/src/routes/contact.ts)): a name, work email and company, and optionally how many computers and a message. Each message is emailed through SES to `SALES_EMAIL_TO` (sales@n-dexed.com unless set), with Reply-To set to the sender, so answering the email answers them. The message is not stored: the record of emails sent notes only that one went to the sales address, and when. The request waits for SES: if it can't take the email, the answer is `503` and the form asks the sender to try again, so no message is lost without them knowing. One IP address can send 10 an hour on each task. Single-line fields refuse control characters, so nothing typed can add a line to the subject.

**Messages to the administrators.** A signed-in account writes to the people who run the service on **`/messages`** ([service/src/routes/conversations.ts](service/src/routes/conversations.ts)): a subject and a message start a conversation, and the account can write back in it. Each message is stored ([service/src/db/conversations.ts](service/src/db/conversations.ts)) and emailed to `MESSAGES_EMAIL_TO`, or, without it, to each address in `ADMIN_EMAILS`, with the text and a link to the conversation on **`/inbox`**, where an administrator answers. Replying to that email doesn't reach the account; the email says so. An answer is stored too, and the account's address is emailed a link to the conversation (`/messages?id=…`), never the answer itself: the account reads it signed in, and a link opened while signed out goes to the login page and back. Sending needs a verified address, and one account can send 20 messages an hour, new conversations and follow-ups together. A conversation holds up to 200 messages. Emails go out in the background, so a message is kept even when SES refuses it; the Emails page shows whether each went. Conversations stay until their account is deleted, which deletes them.

**The welcome email.** Each account gets “Welcome to n-dexed cloud” once, as soon as its address is confirmed: by the sign-up link, by the link that confirms a new address (if it was never welcomed), or by a password-reset link, which proves the address too ([service/src/email/welcome.ts](service/src/email/welcome.ts)). It shows the account's address and links to the FAQ on the home page (`/#faq`) and to `/messages`, asking them to write with any question. An administrator can also send it from the Emails page to every confirmed account that hasn't had it: those confirmed before it was sent automatically, and any whose email failed. The account is marked just before its email goes out, so a confirmation and a send at once, or two sends, even on two tasks, never send it twice, and an email SES refuses unmarks it, so the next send tries again. It goes out in the background, at most 5 a second, and stops when the task shuts down; what is left waits for the next send. "Email it to me" sends one to your own address first, to see it in a real mail client, without counting it as your welcome.

**Unsubscribing.** The welcome email is the one email an account can do without, so whoever gets it can stop it with one click ([service/src/email/unsubscribe.ts](service/src/email/unsubscribe.ts)). Its `List-Unsubscribe` and `List-Unsubscribe-Post` headers (RFC 8058) let mail programs such as Gmail and Apple Mail show their own Unsubscribe button, which posts to `POST /v1/email/unsubscribe?token=…`. The link at its foot opens `/unsubscribe`, which unsubscribes as it opens and offers to subscribe again. Fetching the link, as mail scanners do, unsubscribes nobody, since the page's script sends the request. The token names the account and is signed with `JWT_SECRET`, so it needs no record and never expires; changing the secret retires the links already sent. An account that unsubscribed is not sent the welcome email, and the Emails page counts it. Emails about the account (confirming its address, password resets, answers to its messages) have no such link and still go out.

Locally, `npm run dev` shows it without sending anything (see [Local development](#local-development)).

**Form tokens and the trap for bots.** Sign-up, asking for a password reset and the contact form send email to whatever address they are given, so bots post them straight to the API, as fast as they can ([service/src/auth/forms.ts](service/src/auth/forms.ts)). Each of those requests needs a `formToken`, which the page gets from `GET /v1/forms/token` when it opens: the server refuses a request without one (`invalid_form_token`), or sent less than `FORM_WAIT_SECONDS` after the token was issued (`form_too_soon`), about the least a person takes to fill in the form. The page waits out what is left of that time itself, so a quick person sees "Sending…" a moment longer and is never refused. A token is its issue time and an HMAC of it (keyed from `JWT_SECRET`), so the server stores nothing; it works for `FORM_TOKEN_TTL_SECONDS`, for as many forms as the rate limits allow, and the page gets a new one when its own is about to run out. The forms also hide a field that people never see, labelled to be left empty, which bots that fill in every field fill in. The page sends it as `trap`, and then the contact form and the reset answer as if all went well and send nothing; a sign-up is refused as an old token is. Each refusal is logged as `form refused`, with the form and the reason. There is no captcha.

**`/terms`** is the terms of service ([service/src/web/terms/page.ts](service/src/web/terms/page.ts)). It covers accounts, prices, acceptable use, the software, suspension, disclaimers and liability, and has a section for machine owners: models they may serve, keeping requests private, and reporting tokens honestly. Its fee section says that n-dexed keeps 5% of every amount paid for a request on the network, and the owner of the machine that served it gets 95%. That percentage is `NETWORK_FEE_PERCENT` in [rates.ts](service/src/pricing/rates.ts), which the page and the home page's FAQ both read. Its payouts paragraph comes from the payout settings: while they are off, it says payouts will be described before they begin; when they are on, it gives the schedule (Stripe, accounts in the United States only, the day, the hold and the minimum, in whole cents, with failed payouts paid later). The terms name no company, governing law or contact address yet. The page's date is `TERMS_UPDATED`, or `PAYOUT_TERMS_UPDATED` while payouts are on: change it with the text.

People use the account pages ([service/src/web/account/](service/src/web/account/)), which call the same API:

- **`/signup`**: an email address, a password (at least 10 characters) and its confirmation. Each problem is shown beside its field. A line above the button says that creating an account accepts the terms of service.
- **`/login`**, with a link to **`/reset-password`**, which emails a link back to the same page to choose a new password.
- **`/account`**: verify the address (with a button to send the link again), get n-dexed for the platform the browser runs on (or another one picked from a list): on macOS and Linux a command to paste in a terminal, on Windows the installer to download, create the first API key (shown once), and the next steps. It notices when the link was opened in another tab.
- **`/chat`**: for members who use the network, with or without machines of their own. Pick a model: the network's, and those the account's own online machines serve (its size, prices per million tokens and how many machines on the network serve it are shown under it), and chat with it. As on `/playground`, text files, PDFs and spreadsheets can be attached with a button, dropped on the conversation or pasted, and go with the message, again with every later one; a message that asks for a Word document, PDF or spreadsheet gets one to download; and the web pages a machine read for an answer are listed under it as its sources. Answers stream in as plain text, with the tokens in and out, the time taken and what the answer cost, read from its request record, under each. Stop ends one early. The page calls `POST /v1/chat/completions` with the session, as a program would with an API key, with `output_file: {format: "auto"}`, so answers from the network are paid from credit, and an owner's own machine answers first, at no charge, when it serves the model. The credit is shown at the top; without any, the page says to add some on `/billing`, and sends only to the account's own machines.
- **`/machines`**: the account's machines, each with whether it is online, paused or serving a request, its address, models, last check, requests and tokens served, and how the control plane connects to it. When the control plane could not connect to a machine, its card says how to set up port forwarding on the machine's routers, from what `n-dexed install` reported, or what stands in the way instead. Each one can be checked at once, paused or resumed, renamed or removed (after a confirmation). Its Serve the network switch opens it to other accounts' requests, and says whether it can take them now: paused, or with no model of a published size, it can't. The page looks again every 30 seconds while it is in view. Machines are added by the installer, or with `POST /v1/machines`.
- **`/api-keys`**: the account's API keys, by name and the start of the key, with when each was created and last used. A new key is shown once; revoking one asks first. An unverified account can see its keys but not create any. A Memory card has the switch that turns memory on and off, and lists what the models remember by user, to forget one fact or, after asking, everything.
- **`/playground`**: pick an online machine (paused ones included), optionally set a system prompt, max tokens and temperature, and chat with it. Text files (code, notes, CSV, JSON and so on) can be attached with a button, dropped on the conversation or pasted, and go with the message; PDFs, images, Word files and files over 1 MB are refused with the reason. Answers stream in as plain text, with the tokens in and out, the time taken and tokens per second under each, and Stop ends one early. The requests show in the machine's usage as non-billable, and earn nothing. Each online machine's card on `/machines` links here with that machine picked, and shows how many of its tokens were not billable.
- **`/earnings`**: what the account's machines earned serving other members, month by month: this month so far, last month and the past 12 months, a chart of the 12 months, and each machine's requests, tokens, what members paid and what it earned in the month chosen. A Payouts card shows where the payout setup stands, what is available, held and paid out, the next payout day and the payouts made, with buttons to set up payouts on Stripe (once the address is verified) and to open the Stripe dashboard. While payouts are off, it says so.
- **`/billing`**: the credit balance, what went to the network in the past 30 days, and adding credit: a suggested amount or another, then Pay by card or Pay with Bitcoin, whichever the server has set up. Below are the payments and their status, spending by day, and the prices by size, with a warning that network machines see the prompts sent to them. Back from a checkout, the page asks after the payment every 3 seconds for 2 minutes, and says when the credit arrives. Only a verified address can add credit.
- **`/admin`**: for the administrators of the service, the accounts whose verified address is in `ADMIN_EMAILS`: every machine enrolled in the network, from every account. Tiles count the machines, the accounts they belong to, and how many are online, offline, not checked yet, paused and serving the network. A table lists each machine with its owner, status, models, requests, tokens and when it was added, newest first; it can be searched (name, owner, model, address or id), filtered by status, removed machines included, and sorted by its columns. The page only reads: owners change their own machines. It loads the list when opened and on Refresh. The Admin tab opens a menu of the administrators' pages (All machines, which is this page, Users, Inbox, Emails and Customers), so more of them never widen the bar. The tab appears only once an administrator has logged in or opened `/account` in that browser tab; anyone else who opens one of these pages is told it is for administrators, and the API refuses them.
- **`/users`**: for the administrators too, under the Admin tab: every account that has signed up, newest first. Tiles count the accounts and how many are verified, new in the last 7 and 30 days, with machines (and with one online now) and with credit (and its total). A table lists each account's address, name, any address it is changing to, and id; whether its address is verified, it is an administrator, and it has started setting up payouts; its machines (removed ones not counted) and how many are online; its credit; and when it signed up. It can be searched (address, name or id), filtered by those states, and sorted by address, machines, credit or sign-up date. It never shows password hashes or Stripe account ids, and loads the list when opened and on Refresh. Anyone else is told it is for administrators, and the API refuses them.
- **`/messages`**: write to the administrators, and read their answers. A form takes a subject and a message; below it, the account's conversations, latest first, each marked waiting for an answer, answered, or new answer (not opened yet). Opening one shows its messages, oldest first, with a box to write back, and marks its answers read; the address keeps the conversation (`?id=…`), so the browser's Back returns to the list and the emailed links open it. An account whose address isn't verified yet is asked to verify it before it can write.
- **`/inbox`**: for the administrators, in the Admin menu: every account's conversations, latest message first. Tiles count those waiting for an answer (the account wrote last), the conversations and the accounts they come from, and when the latest message came. The table lists each conversation's subject, account, status (waiting, or answered and whether the account has read it), messages and latest message; it can be searched (subject, address or id) and filtered by status. Opening one shows its messages, with who wrote each, and a box to answer, which emails the account a link to it. It loads the list when opened and on Refresh.
- **`/emails`**: for the administrators too, in the Admin menu: whether new accounts confirmed their address, every email the service sent, for the last 7, 30 or 90 days, and the welcome email: how many confirmed accounts had it, a button that sends it to the others once it is confirmed in a dialog, and one that emails it to you. Tiles count the sign-ups, the share that confirmed, the emails sent (and how many failed) and the verification emails (and to how many accounts). The sign-ups table lists each new account with whether its address is confirmed, how many verification emails it was sent (when the last went, and any that failed) and when it signed up. The emails table lists each email's address and account, its kind (verify an address, confirm a new address, password reset, password changed, address changed, sales inquiry, daily report, message from an account, answer to an account, welcome), whether SES accepted it or the error it gave, and when. Both can be searched and filtered. Sent means SES accepted the email; whether it arrived is not recorded.

These signed-in pages share a bar across the top with links between them.
- **`/verify-email`**: where the emailed link leads.
- **`/downloads`**, styled like the website: the latest n-dexed for each platform (the install command for macOS and Linux, a Download button for Windows), how to run its installer, and every earlier version with its `SHA256SUMS`. Signed-out visitors are asked to sign up or log in first.

**Downloads** come from the S3 bucket that n-dexed's `scripts/publish.sh` uploads to (`BINARIES_BUCKET`), laid out as `<version>/n-dexed-<version>-<os>-<arch>.<ext>` (a `.zip` for macOS and a `.tar.gz` for Linux, each unpacking to a folder of that name with the program `n-dexed` in it, and the `.exe` for Windows; versions published before the archives hold the bare programs, `n-dexed-<version>-<os>-<arch>[.exe]`), `<version>/SHA256SUMS`, `<version>/build.json` and `latest.json`. The bucket stays private. A version is listed once its `build.json` is there, which the script uploads last; the latest is the one `latest.json` names, or else the highest complete version. The listing is cached for a minute per task, and if S3 fails the last listing is served. A download is a presigned link that works for `DOWNLOAD_LINK_TTL_SECONDS`, so only signed-in people (a session or an API key) can fetch the binaries.

**The install script** for macOS and Linux, `/install.sh` (`service/src/web/downloads/install.sh`), is what the command on `/account` and `/downloads` runs: `curl -fsSL https://<site>/install.sh | sh -s -- <code>`. It downloads the latest version for the computer it runs on through `GET /v1/downloads/file`, checks its SHA-256, unpacks it, and puts the program in `~/.local/bin` (or where `n-dexed install` put it before, or `N_DEXED_BIN_DIR`). Then it adds that folder to `PATH` in the startup file of the user's shell (zsh, bash or fish), as `n-dexed install` does, unless `N_DEXED_NO_MODIFY_PATH=1`. The code at the end of the command comes from `POST /v1/downloads/code` and works for `DOWNLOAD_CODE_TTL_SECONDS`, so the command needs no session token or API key. A code is its expiry time and an HMAC of it (keyed from `JWT_SECRET`): the server stores nothing. The server fills in its own address (`API_URL`, or `PUBLIC_URL`) when it serves the script, and the build copies the script next to its module in `dist/`.

The session is kept for the browser tab, so the docs page's Try it works too. The website, the pages and the docs share a strict content security policy: no inline code, requests only to the same origin, no framing ([service/src/routes/pages.ts](service/src/routes/pages.ts)).

Emails are sent with Amazon SES from `EMAIL_FROM`, and their links point to `PUBLIC_URL` ([service/src/email/](service/src/email/)). Each is plain text and HTML, the HTML styled like the website: its mark and name, a white card under a bar of its gradient, and a dark button. Mail programs ignore stylesheets and SVG, so the styles are inline, the layout is tables, and the mark is drawn with a table cell. Each one sent, or refused, is recorded for the Emails page ([service/src/db/emails.ts](service/src/db/emails.ts)): its kind, address, account and whether SES accepted it, never the message, whose links sign people in. A record lasts 90 days, and deleting an account deletes its records.

**Private AI customers** are companies that run the n-dexed router (`n-dexed router`, in the n-dexed repository) on their own network, as `/private-ai` describes ([service/src/db/customers.ts](service/src/db/customers.ts)). The administrators, the accounts whose verified address is in `ADMIN_EMAILS`, add them on **`/customers`**, which makes each one a license key (`ndr_…`, shown once, stored as its SHA-256). The company enters the key in its router's settings. With it, the router reports how many machines are enrolled, hourly and a few seconds after machines join or leave (`POST /v1/router/report`, nothing else about the network), and downloads n-dexed for its machines. A customer can run several routers; its machine count is the sum of the latest reports of those that reported in the last 24 hours, and each UTC day keeps its peak, for billing. On `/customers` an administrator sees every customer's machines, routers and last report, and each customer's routers and daily peaks for the last 30 days. They can suspend a customer (its key is refused until it is resumed), replace its key (the old one stops working at once), or delete it. It is in the Admin tab's menu, which shows only for administrators.

**The daily report** emails the addresses in `REPORT_EMAIL_TO` the previous UTC day's page views and sign-ups, once a day after `REPORT_HOUR_UTC`: the day's totals, the day before, the last 7 days, and views by page. A page view is a page of the site or the account pages opened in a browser, counted by route (`/pricing`, not `/pricing?ref=x`); known bots and programs are counted apart, and nothing about the visitor is kept. Each task adds its views to the day's totals about once a minute, and counts a sign-up when it happens ([service/src/stats/](service/src/stats/)). Every task checks for a report that is due every few minutes; the one that claims the day sends it, so it goes out once however many tasks run, and a send that fails is tried again 30 minutes later. Counting starts at the first deploy that has it, and no report covers a day before that.

Send a session token, an API key or (for routers) a license key as `Authorization: Bearer <token>`. Errors use OpenAI's shape: `{"error": {"message", "type", "code"}}`.

| Endpoint | Auth | |
| --- | --- | --- |
| `GET /v1/forms/token` | none | `{token, waitSeconds, expiresInSeconds}`: the `formToken` that sign-up, a password reset and the contact form need, sent at least `waitSeconds` later. |
| `POST /v1/auth/signup` | none | `{email, password, name?, formToken}` → `{account, session: {token, expiresAt}}`. Passwords need at least 10 characters. Emails a verification link. |
| `POST /v1/auth/login` | none | `{email, password}` → `{account, session}`. Rate limited per IP and per email. |
| `POST /v1/auth/verify-email` | none | `{token}` from the emailed link → `{account}`. Verifies the address, or completes an email change. |
| `POST /v1/auth/password-reset` | none | `{email, formToken}` → `202`, whether or not an account uses it. Emails a reset link. |
| `POST /v1/auth/password-reset/confirm` | none | `{token, password}` → `{account, session}`. Ends every other session. |
| `POST /v1/email/unsubscribe` | none | `?token=` from the `List-Unsubscribe` header (with the form body `List-Unsubscribe=One-Click`), or `{token}` from the `/unsubscribe` page → `{email, subscribed: false}`. Stops the emails the account can do without, such as the welcome email. |
| `POST /v1/email/resubscribe` | none | `{token}` → `{email, subscribed: true}`. Undoes unsubscribing. |
| `POST /v1/contact` | none | `{name, email, company, machines?, message?, formToken}` → `{status: "sent"}` once the message is emailed to the sales team, with replies going to `email`. `503` if it could not be sent. |
| `GET /v1/account` | session | The account, with `emailVerified`, `pendingEmail`, `admin` and `memory`. |
| `PATCH /v1/account` | session | `{name?, email?, currentPassword?, memory?}`. A new email needs `currentPassword` and takes effect when its link is opened. `memory: false` turns memory off. |
| `POST /v1/account/verification-email` | session | Sends the link again, to the new address if a change is pending. `409` if there is nothing to verify. |
| `POST /v1/account/password` | session | `{currentPassword, newPassword}`. Ends other sessions; returns a new token. |
| `DELETE /v1/account` | session | `{password}`. Deletes the account, keys, machines, usage and payments. Credit left on it is lost. |
| `POST /v1/account/api-keys` | session | `{name}` → `{apiKey, key}`. The key is shown only once. Needs a verified address. |
| `GET /v1/account/api-keys`, `DELETE /v1/account/api-keys/:id` | session | List keys, or revoke one. |
| `POST /v1/machines` | either | Register: `{name, endpoint, auth, enabled?, network?}`. The machine is checked right away. Needs a verified address. |
| `GET /v1/machines`, `GET /v1/machines/:id` | either | Status, models, `busy`, health, lifetime usage. |
| `PATCH /v1/machines/:id` | either | `{name?, endpoint?, auth?, enabled?, serveNetwork?, network?}`. `serveNetwork` opens the machine to other accounts' requests. A new endpoint, new credentials or new network details trigger a check; `network: null` removes them. |
| `DELETE /v1/machines/:id` | either | Removes the machine and erases its credentials. Its usage history stays. |
| `POST /v1/machines/:id/check` | either | Health check now. |
| `PUT /v1/machines/:id/models` | either | The machine publishes the models it runs: `{models: [{id, parameters?, contextLength?, quantization?}]}`, up to 16, replacing the last list. Checks the machine at once; returns it with each published model `confirmed` or not. |
| `GET /v1/machines/:id/usage?granularity=day\|hour&from=YYYY-MM-DD&to=YYYY-MM-DD` | either | Rollups and totals. Defaults: last 30 days, or last 2 days by hour. |
| `GET /v1/machines/:id/requests?limit=&cursor=` | either | Request records, newest first. |
| `GET /v1/requests/:id` | either | One request record, by the id in the `x-request-id` response header. |
| `POST /v1/requests/:id/usage` | either | `{promptTokens, completionTokens}`: report what a request used when the machine did not say. Replaces estimates and earlier reports, and corrects all totals. `409` if the machine reported different counts. |
| `GET /v1/usage?from=&to=` | either | Account totals by day, plus each machine's share of the range. |
| `GET /v1/earnings?from=YYYY-MM&to=YYYY-MM` | either | What each machine earned per calendar month (UTC): the requests and tokens it served for other accounts, what they paid (`charged`) and the owner's 95% (`earnings`). The account's own requests, the playground's among them, are left out. Amounts are exact decimal strings in dollars. Defaults: the last 12 months; at most 24. Deleted machines appear in the months they served requests. |
| `GET /v1/payouts` | either | Whether payouts are on; the payout setup as Stripe reports it (`not_started`, `needs_information`, `pending`, `active`, `restricted`, or `unknown` when Stripe can't be reached); the schedule; what is earned, held, available, in progress and paid out; and every payout, newest first. |
| `POST /v1/payouts/onboarding` | session | `{url, expiresAt}`: a link to Stripe's pages to set up or finish payouts. Makes the Stripe account the first time. Needs a verified address. `503 payouts_unavailable` if payouts are off or Stripe can't be reached. 30 an hour per account, per task, with the dashboard link. |
| `POST /v1/payouts/dashboard` | session | `{url, expiresAt}`: a link to the owner's Stripe dashboard. `409 payouts_not_set_up` before onboarding has started. |
| `POST /v1/chat/completions`, `POST /v1/completions` | either | Proxied to one of the account's machines serving `model`, or when none can take it, to a machine on the network, paid from credit. `model` is a model id, a size (`small`, `medium`, `large`, `frontier`), or `"auto"` or nothing for any of the account's machines. The response has `x-ndexed-machine-id`, or from the network `x-ndexed-network`, `x-ndexed-model` and `x-ndexed-tier`. `402` without credit for the network. |
| `GET /v1/memories?user=&all=true` | either | What the models remember: the facts about one `user`, about requests without a user, or with `all=true` every fact, oldest first, with `enabled`. |
| `DELETE /v1/memories/:id`, `DELETE /v1/memories?user=&all=true` | either | Forget one fact, or a user's, or every fact. |
| `GET /v1/models` | either | Models served by the account's online machines, and by the network, with each one's `tier` and `networkMachines`. |
| `GET /v1/billing` | either | The balance (`balance` in dollars, `balanceMicros`), which payment methods are set up, and the amounts a checkout takes. |
| `POST /v1/billing/checkout` | session | `{method: "card" \| "bitcoin", amount}`, in whole dollars → `201 {payment, url}`; send the payer to `url`. Needs a verified address. `503 payments_unavailable` if the method isn't set up or the provider fails. 20 an hour per account, per task. |
| `GET /v1/billing/payments?limit=&cursor=`, `GET /v1/billing/payments/:id` | either | Payments, newest first, or one, checked with its provider first while it waits. |
| `POST /v1/billing/webhooks/stripe`, `POST /v1/billing/webhooks/btcpay` | signature | Payment events from Stripe and from BTCPay Server. |
| `GET /v1/admin/machines?includeRemoved=true\|false` | session, administrators only | Every machine of every account, newest first, each with its `owner` (`id`, `email`, `name`); removed ones only with `includeRemoved=true`. Anyone but an administrator gets `403 admin_only`, and an API key never works. |
| `POST /v1/playground/chat/completions` | session | For `/playground`: `{machine, messages, max_tokens?, temperature?}`, with text files as `file` content parts, streamed back from that machine (paused or not) as server-sent events. Recorded as usage with `billable: false`; left out of earnings. 20 a minute. |
| `POST /v1/router/report` | license key | `{router_id, machines}` from an n-dexed router → `{routerId, machines, customerMachines}`. `403` if the customer is suspended; `409` past 100 routers per key. |
| `GET /v1/admin/users` | session, administrators only | Every account, newest first: `email`, `name`, `emailVerifiedAt`, `pendingEmail`, `admin`, `balanceMicros`, `payoutAccount` (payouts setup started), `machines` and `onlineMachines` (removed machines not counted) and `createdAt`. Never a password hash or Stripe account id. Anyone but an administrator gets `403 admin_only`, and an API key never works. |
| `GET\|POST /v1/conversations` | session | The account's conversations with the administrators, latest message first, each with `unread` (an answer not opened yet); or start one, `{subject, message}` → `201 {conversation, messages}`, emailed to the administrators. Starting one needs a verified address (`403 email_not_verified`); 20 messages an hour per account. |
| `GET /v1/conversations/:id`, `POST /v1/conversations/:id/messages` | session | A conversation of the account's with its messages, oldest first (getting it marks its answers read); or write back, `{message}` → `201 {conversation, message}`. Another account's conversation is `404`; one that holds 200 messages is `409 conversation_full`. |
| `GET /v1/admin/conversations`, `GET /v1/admin/conversations/:id` | session, administrators only | Every account's conversations, latest message first, at most 1,000 (`truncated` says when there were more), each with its `account` and `readByUserAt`; or one, with its messages and, for each answer, the `author`'s address. Reading them marks nothing read. |
| `POST /v1/admin/conversations/:id/messages` | session, administrators only | Answer: `{message}` → `201 {conversation, message}`. The account's address is emailed a link to the conversation, not the answer. |
| `GET /v1/admin/welcome-email` | session, administrators only | The welcome email's `subject`, and how many accounts are `confirmed`, how many of them were `welcomed`, how many are `waiting` and how many `unsubscribed`, and whether the answering task is `sending` it now. Reads every account. |
| `POST /v1/admin/welcome-email/test` | session, administrators only | Sends the welcome email to your own address (`503 email_unavailable` if SES refuses it). It doesn't count as your welcome. |
| `POST /v1/admin/welcome-email/send` | session, administrators only | Starts sending the welcome email to every confirmed account that hasn't had it (accounts get it when they confirm their address, so: those confirmed before that, and failures), in the background, and answers `202` at once with the counts and how many it `queued` (0 when none waits, or when this task is sending it already). No account gets it twice. |
| `GET /v1/admin/emails?days=1..90` | session, administrators only | The emails sent in the last `days` days (30 unless given), newest first, at most 5,000 (`truncated` says when there were more): each one's `kind`, `to`, `accountId` (`null` for sales inquiries and daily reports; for a message from an account, the account that wrote), `status` (`sent`: SES accepted it; `failed`) with SES's `error` name, and `sentAt`. Never the message. Anyone but an administrator gets `403 admin_only`, and an API key never works. |
| `GET\|POST /v1/admin/customers` | session, administrators only | List customers with their machines and the totals; or add one, `{name, contactEmail?, notes?}` → `{customer, licenseKey}`. The key is shown only once. |
| `GET\|PATCH\|DELETE /v1/admin/customers/:id` | session, administrators only | A customer with its routers and the last 30 days' peaks; change `{name?, contactEmail?, notes?, status?: "active"\|"suspended"}`; or delete it with its key and history. |
| `POST /v1/admin/customers/:id/license` | session, administrators only | A new license key, shown once. The old one stops working at once. |
| `GET /v1/downloads` | either | Every published version of n-dexed, newest first, with each file's platform, size and (for the latest) SHA-256, and which version is latest. `503` if the server has no binaries bucket. |
| `GET /v1/downloads/link?platform=darwin-arm64[&version=]` or `?path=` | either | A short-lived download link for one binary (the latest version unless `version` is given), or for any listed file by its `path`. `404` if there is no such release or file. |
| `POST /v1/downloads/code` | either | `{code, expiresAt, command}`: a download code, and the command that runs the install script with it. |
| `GET /v1/downloads/file?platform=linux-amd64[&version=][&code=]` or `?path=` | either, or `code` | A `302` to the file's download link, with its name, version and SHA-256 in `x-n-dexed-file`, `x-n-dexed-version` and `x-n-dexed-sha256`. A download code works in place of credentials. |
| `GET /` | none | The website for a browser; otherwise the service's name and its main links, as JSON. |
| `GET /healthz` | none | Load balancer check. Does not touch DynamoDB. |
| `GET /docs`, `GET /docs/json`, `GET /docs/yaml` | none | API reference page and the OpenAPI 3.1 document. |
| `GET /signup`, `/login`, `/account`, `/chat`, `/machines`, `/playground`, `/api-keys`, `/earnings`, `/billing`, `/messages`, `/admin`, `/users`, `/inbox`, `/emails`, `/customers`, `/verify-email`, `/reset-password` | none | Account pages. |
| `GET /downloads` | none | Download page. The downloads themselves need a sign-in. |
| `GET /install.sh` | none | The install script for macOS and Linux, as plain text. Downloading with it needs a download code. |
| `GET /pricing` | none | Pricing page. |
| `GET /private-ai` | none | The page for companies: private AI on their own computers, from $100 per machine per month. |
| `GET /models` | none | The models running on the network, with each one's servers and token capacity. |
| `GET /terms` | none | Terms of service. |

OpenAI SDKs work unchanged:

```python
from openai import OpenAI
client = OpenAI(base_url="https://api.example.com/v1", api_key="ndx_...")
client.chat.completions.create(model="llama3.2-1b", messages=[{"role": "user", "content": "Hi"}], stream=True)
```

## Local development

Requires Node 24 or newer. No AWS account is needed: `npm run dev` runs an in-process DynamoDB ([dynalite](https://github.com/architect/dynalite)), which keeps data only while it runs.

```sh
cd service
npm install
npm test                 # 350 tests: unit, HTTP API, proxying, multi-task leasing, mTLS, docs, account pages, website, downloads, the install script (run with sh, dash and bash), earnings, pricing, published models, models page, terms of service, email links, usage reports, daily report, the network, billing (against fake Stripe and BTCPay servers), payouts (against a fake Stripe Connect)
npm run dev              # http://127.0.0.1:8080 (website at /, docs at /docs, sign-up at /signup), accepts local http:// machines
```

`npm run dev` sends no email: it prints each message, links included, to the terminal, so a verification or reset link can be opened from there. It also keeps the last 200 at **http://127.0.0.1:8080/dev/emails**, where each opens as its recipient would see it, in HTML or plain text ([service/scripts/devEmails.ts](service/scripts/devEmails.ts)). **http://127.0.0.1:8080/dev/emails/welcome?to=you@example.com** shows the welcome email for any address without sending it. These pages exist only in `npm run dev`.

Downloads are off in `npm run dev` unless `BINARIES_BUCKET` is set. With it, the dev server lists and signs links to the real bucket using your own AWS credentials, which need `s3:ListBucket` and `s3:GetObject` on it: `BINARIES_BUCKET=n-dexed-binaries AWS_REGION=us-east-1 npm run dev`. The tests use an in-memory bucket.

The tests run the real app over HTTP against dynalite, with fake n-dexed servers that reproduce its endpoints, usage reporting, bearer and mTLS auth, and its `503 server_busy`. The mTLS tests create certificates with `openssl`. dynalite does not implement `TransactWriteItems`, which sign-up and email changes use, so [test/support/dynamo.ts](service/test/support/dynamo.ts) emulates it for tests and `npm run dev`. Production uses DynamoDB's real transactions.

## Deploying to AWS

Requires Docker (or a compatible builder) on the machine that deploys, to build the arm64 image, plus AWS credentials.

```sh
cd infra
npm install
npx cdk bootstrap                                   # once per account and region
npx cdk diff
npx cdk deploy --all \
  -c domainName=api.example.com \
  -c 'emailFrom=n-dexed cloud <no-reply@example.com>'
```

The sender's domain must be verified in SES. While the SES account is in the sandbox, it can only send to verified addresses, so request production access before real people sign up.

| Context (`-c`) | Default | |
| --- | --- | --- |
| `emailFrom` | required | Sender of verification and password-reset emails: `Name <address>` or an address, on a domain verified in SES. The task may send from this address only. |
| `domainName` | none | The API's DNS name, such as `api.example.com`, in a Route 53 hosted zone of the account. The stack creates its certificate (validated through DNS) and an alias record pointing at the ALB. Synth warns without it or `certificateArn`. |
| `hostedZoneName` | `domainName` without its first label | The hosted zone of `domainName`. |
| `siteDomainName` | none | The website's DNS name, such as `example.com`, in the same hosted zone. The same service answers it: the stack adds a certificate for it and `www.<it>` to the load balancer, beside the API's, points both names at the load balancer and redirects `www` to the name itself. Both records must not exist yet, or the deploy fails. Links in emails then point to the website, and its code sample still shows the API's name. |
| `publicUrl` | `https://<siteDomainName>`, `https://<domainName>`, else the ALB's DNS name | The address people use. Links in emails point to it. |
| `sesRegion` | the stack's region | Region of the SES identity. |
| `sesConfigurationSet` | none | SES configuration set to send with, for bounce and complaint events. |
| `reportEmailTo` | none | Addresses, separated by commas, that get the daily report of page views and sign-ups. Without it, no report is sent. |
| `reportHourUtc` | 13 | The hour (UTC, 0–23) after which the previous day's report is sent. |
| `adminEmails` | none | Addresses, separated by commas, of the accounts that administer the service: signed in with one, once it is verified, `/admin` lists every machine, `/users` every account, `/inbox` the messages accounts send them, `/emails` the emails sent and the welcome email, and `/customers` manages private AI customers. Without it, nobody can open them. |
| `salesEmailTo` | sales@n-dexed.com | The one address that messages from the contact form on `/private-ai` go to (`SALES_EMAIL_TO`). |
| `messagesEmailTo` | the `adminEmails` | Addresses, separated by commas, that are emailed the messages accounts send the administrators from `/messages` (`MESSAGES_EMAIL_TO`). |
| `certificateArn` | none | An existing ACM certificate for HTTPS, instead of the one `domainName` creates. Without either, the API is plain HTTP (testing only). |
| `binariesBucket` | `n-dexed-binaries` | The S3 bucket of n-dexed binaries offered for download. The task may only list it and read from it. `none` turns downloads off. |
| `binariesRegion` | the stack's region | Region of that bucket. |
| `paymentsSecretName` | none | Name of a Secrets Manager secret holding the payment secrets as JSON (see **Setting up payments**). The stack reads it; create it yourself. Without it, payments are off. |
| `btcpayUrl`, `btcpayStoreId` | none | The BTCPay Server's address and the store's id, for Bitcoin payments. |
| `payoutsEnabled` | false | `true` to pay machine owners their earnings through Stripe Connect (see **Setting up payouts**). Needs `paymentsSecretName`, with the Stripe key in the secret. |
| `payoutDay` | 1 | The day of the month (UTC, 1–28) payouts are made. |
| `payoutMinimumUsd` | 25 | The smallest payout, in whole dollars; less waits for a later month. |
| `payoutHoldDays` | 30 | Days a day's earnings wait before they can be paid out (0–365). |
| `natGateways` | 1 | NAT gateways, which are also the fixed egress IPs. Use 2 to survive an AZ outage. |
| `minTasks` / `maxTasks` | 2 / 10 | Fargate task count. Scales on CPU at 60%. |
| `stackPrefix` | `NdexedCloud` | Stack name prefix. |

Two stacks are deployed:

- **`NdexedCloudData`** has termination protection. It holds the DynamoDB table (on-demand, point-in-time recovery, deletion protection, TTL), the KMS key, and the session signing secret. All three are retained if the stack is deleted.
- **`NdexedCloudService`** holds the VPC and the NAT gateway with a fixed Elastic IP. The DynamoDB gateway endpoint keeps table traffic off the NAT. It also has an internet-facing ALB with a 900 s idle timeout, and the Fargate service: Graviton, 0.5 vCPU / 1 GB, a circuit breaker with rollback, and a 300 s deregistration delay plus a 120 s stop timeout so streams in progress can finish during deploys.

Outputs: `ApiUrl` (the API's address; without `domainName`, the ALB's, to point a DNS name at) and `EgressIps`.

### Deploying from GitHub Actions

Two workflows are in [.github/workflows/](.github/workflows/):

- **`checks.yml`** runs on pull requests to `main`, and before every deploy. It typechecks, tests and builds the service, then typechecks and synthesizes the CDK app.
- **`deploy.yml`** runs on every push to `main`, and can also be started by hand. After the checks pass, it runs `cdk deploy --all`. That builds the arm64 image, pushes it to ECR, and updates both stacks; ECS then replaces the tasks. Deploys run one at a time, in order, and a running deploy is never cancelled. The job summary shows the API URL and the egress IPs.

The workflow stores no AWS keys. Its deploy job swaps a GitHub OIDC token for an IAM role. That role can only assume the roles `cdk bootstrap` created, and it trusts only jobs from this repository that run in the `production` environment. One-time setup:

1. With your own AWS credentials, bootstrap CDK, then create the role:

   ```sh
   cd infra
   npx cdk bootstrap                                   # if not done already
   npm run github-role -- -c githubRepo=theonej/n-dexed-cloud
   ```

   An account can hold GitHub's OIDC provider only once. If yours already has it, add `-c githubOidcProviderArn=arn:aws:iam::ACCOUNT:oidc-provider/token.actions.githubusercontent.com`. The command prints `DeployRoleArn`.

   The role trusts the name that GitHub's OIDC tokens give the repository. Repositories with immutable subjects are named with the owner's and repository's IDs too, as in `repo:theonej@5897043/n-dexed-cloud@1494451350`. The command asks GitHub for that name with the `gh` CLI. If `gh` is not logged in, it assumes `repo:OWNER/NAME` and warns; then pass the name yourself: `-c githubSubjectPrefix=$(gh api repos/OWNER/NAME/actions/oidc/customization/sub --jq .sub_claim_prefix)`. A role with the wrong name fails the deploy with `Not authorized to perform sts:AssumeRoleWithWebIdentity`.
2. In GitHub, go to **Settings → Environments** and create **`production`**. Under **Deployment branches and tags**, choose **Selected branches and tags** and add `main`. Without that rule, a workflow on any branch could use the environment, and with it the AWS role. To approve each deploy by hand, also add **Required reviewers**.
3. Add these variables to the environment (they are not secrets):

| Variable | | |
| --- | --- | --- |
| `AWS_DEPLOY_ROLE_ARN` | required | The `DeployRoleArn` output. |
| `AWS_REGION` | required | Region to deploy to, the one bootstrapped. |
| `EMAIL_FROM` | required | As the `emailFrom` context. |
| `DOMAIN_NAME` | recommended | As `domainName`: HTTPS and the DNS record. The deploy warns without it (or `CERTIFICATE_ARN`). |
| `SITE_DOMAIN_NAME`, `HOSTED_ZONE_NAME`, `CERTIFICATE_ARN`, `PUBLIC_URL`, `SES_REGION`, `SES_CONFIGURATION_SET`, `REPORT_EMAIL_TO`, `REPORT_HOUR_UTC`, `BINARIES_BUCKET`, `BINARIES_REGION`, `PAYMENTS_SECRET_NAME`, `BTCPAY_URL`, `BTCPAY_STORE_ID`, `PAYOUTS_ENABLED`, `PAYOUT_DAY`, `PAYOUT_MINIMUM_USD`, `PAYOUT_HOLD_DAYS`, `NAT_GATEWAYS`, `MIN_TASKS`, `MAX_TASKS`, `STACK_PREFIX` | optional | As the context options above. |
| `ADMIN_EMAILS` (a secret, not a variable) | optional | As the `adminEmails` context. Set it as an environment secret of `production`: run logs show variables' values, and a public repository's logs are public, while secrets are masked. |
| `SALES_EMAIL_TO` (a secret, not a variable) | optional | As the `salesEmailTo` context, and kept out of the logs for the same reason. |
| `MESSAGES_EMAIL_TO` (a secret, not a variable) | optional | As the `messagesEmailTo` context, and kept out of the logs for the same reason. |
| `DEPLOY_RUNNER` (a repository variable) | `ubuntu-24.04-arm` | Runner for the deploy job. Set it under **Settings → Secrets and variables → Actions → Variables**, not on the environment: a variable set on the environment doesn't reach the job's choice of runner. The default builds the arm64 image natively. An x64 runner, such as `ubuntu-24.04`, builds it under emulation, which is slower and can crash with `qemu: uncaught target signal 4`. |

If a required variable is missing, the deploy stops with an error that names it. Actions are pinned to commit SHAs, with the version in a comment beside each.

### Setting up payments

Card and Bitcoin payments are each off until set up, and either works without the other. Try them first with a Stripe sandbox and a BTCPay store on testnet.

1. **Stripe.** Create a restricted key (`rk_…`) with write access to Checkout Sessions, and nothing else. Add a webhook endpoint at `<publicUrl>/v1/billing/webhooks/stripe` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` and `checkout.session.expired`, and copy its signing secret (`whsec_…`).
2. **BTCPay Server.** On the store, create an API key with `btcpay.store.cancreateinvoice` and `btcpay.store.canviewinvoices`. Add a webhook at `<publicUrl>/v1/billing/webhooks/btcpay` for the invoice events, and copy its secret.
3. Put the secrets in Secrets Manager, in the stack's region, with only the keys you use:

   ```sh
   aws secretsmanager create-secret --name ndexed/payments --secret-string \
     '{"STRIPE_SECRET_KEY":"rk_live_…","STRIPE_WEBHOOK_SECRET":"whsec_…","BTCPAY_API_KEY":"…","BTCPAY_WEBHOOK_SECRET":"…"}'
   ```

4. Deploy with `-c paymentsSecretName=ndexed/payments`, plus `-c btcpayUrl=https://btcpay.example.com -c btcpayStoreId=…` for Bitcoin. From GitHub Actions, set `PAYMENTS_SECRET_NAME`, `BTCPAY_URL` and `BTCPAY_STORE_ID` instead.

The task reads the secret when it starts, so after changing it, restart the tasks (or deploy). A setting that is malformed, or a provider with only some of its settings, stops the service from starting, with an error that names it.

### Setting up payouts

Payouts pay machine owners what they earned, through Stripe Connect, from the platform's Stripe balance. They are off until turned on, and need card payments set up first. Turning them on changes the terms of service and the home page's FAQ, so decide the date the terms show (`PAYOUT_TERMS_UPDATED` in [service/src/web/terms/page.ts](service/src/web/terms/page.ts)) and give members the notice the terms promise before the change. Try it all in a Stripe sandbox first: the Connect calls haven't been made against Stripe itself yet, only against the tests' fake.

1. In the Stripe Dashboard, turn on Connect and finish the platform profile, for a platform that pays recipients in the United States.
2. Give the restricted key in the payments secret what payouts use as well: writing and reading v2 accounts, writing account links, and writing and reading transfers.
3. Keep enough in the Stripe balance, in US dollars, for each month's payouts. Bitcoin payments don't add to it. A transfer the balance can't cover fails, and its amount is paid with a later payout.
4. Deploy with `-c payoutsEnabled=true`, and if the defaults don't suit, `-c payoutDay=15 -c payoutMinimumUsd=25 -c payoutHoldDays=30`. From GitHub Actions, set `PAYOUTS_ENABLED`, `PAYOUT_DAY`, `PAYOUT_MINIMUM_USD` and `PAYOUT_HOLD_DAYS` instead.

### Configuration

The service reads its configuration from the environment ([service/src/config.ts](service/src/config.ts)). The CDK app sets the first group.

| Variable | Default | |
| --- | --- | --- |
| `TABLE_NAME`, `SECRETS_KMS_KEY_ID`, `JWT_SECRET` | required | `JWT_SECRET` comes from Secrets Manager. |
| `EMAIL_FROM`, `PUBLIC_URL` | required | Sender of emails, and the address their links point to. |
| `API_URL` | `PUBLIC_URL` | The API's address, when people use another name: the website's code sample shows it. |
| `SES_REGION`, `SES_CONFIGURATION_SET` | `AWS_REGION`, none | |
| `REPORT_EMAIL_TO` | none | Addresses, separated by commas, that get the daily report. Without it, no report is sent. |
| `REPORT_HOUR_UTC` | 13 | The hour (UTC, 0–23) after which the previous day's report is sent. |
| `ADMIN_EMAILS` | none | Addresses, separated by commas, of the administrators. An account is one when its address is in the list (in any case) and verified; signing up with such an address without confirming it gives nothing. Without it, `/admin`, `/users`, `/inbox`, `/emails`, `/customers` and their endpoints refuse everyone. |
| `SALES_EMAIL_TO` | sales@n-dexed.com | Where messages from the contact form on `/private-ai` are sent. |
| `MESSAGES_EMAIL_TO` | the `ADMIN_EMAILS` | Addresses, separated by commas, that are emailed the messages accounts send the administrators from `/messages`. |
| `BINARIES_BUCKET`, `BINARIES_REGION` | none, `AWS_REGION` | The bucket of n-dexed binaries. Without it, downloads are off and their endpoints return `503`. |
| `DOWNLOAD_LINK_TTL_SECONDS` | 300 | How long a download link works. |
| `DOWNLOAD_CODE_TTL_SECONDS` | 3600 | How long the download code in the install command works. |
| `NETWORK_STATS_CACHE_SECONDS` | 60 | How long each task reuses the figures on `/models` before working them out again. |
| `TRUST_PROXY_HOPS` | 0 (1 on AWS) | Trusted `X-Forwarded-For` hops, for client IPs. |
| `QUEUE_TIMEOUT_MS` | 30000 | Longest wait for an idle machine. |
| `LEASE_TTL_MS` | 60000 | How long an abandoned lease blocks its machine. |
| `MAX_UPSTREAM_ATTEMPTS` | 3 | Machines tried per request. |
| `UPSTREAM_TIMEOUT_MS` | 600000 (870000 on AWS) | Longest proxied request. Must stay under the ALB idle timeout. |
| `UPSTREAM_CONNECT_TIMEOUT_MS` | 5000 | |
| `HEALTH_CHECK_INTERVAL_MS` | 30000 | |
| `USAGE_RECORD_TTL_DAYS` | 90 | Request records. Hourly rollups keep 4× as long. |
| `ALLOW_PRIVATE_UPSTREAMS`, `ALLOW_PLAINTEXT_UPSTREAMS` | false | Development only. |
| `SIGNUPS_PER_HOUR_PER_IP`, `LOGINS_PER_MINUTE_PER_IP` | 20, 30 | Per task. Opening emailed links has its own limit, at the login rate. |
| `PASSWORD_RESETS_PER_HOUR_PER_IP` | 20 | Per task. Also 3 an hour per address, and 5 verification emails an hour per account. |
| `FORM_WAIT_SECONDS`, `FORM_TOKEN_TTL_SECONDS` | 3, 7200 | How soon after getting a form token a sign-up, password reset or message to sales can be sent with it, and how long it works. |
| `REQUIRE_FORM_TOKENS` | true | `false` lets those forms through without a token, for local tools. The tests turn it off, but for [test/forms.test.ts](service/test/forms.test.ts). |
| `EMAIL_VERIFICATION_TTL_HOURS`, `PASSWORD_RESET_TTL_MINUTES` | 48, 60 | How long emailed links work. |
| `MAX_MACHINES_PER_ACCOUNT`, `MAX_API_KEYS_PER_ACCOUNT` | 100, 50 | |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | none | Card payments through Stripe Checkout: a restricted key (`rk_…`), and the webhook endpoint's signing secret (`whsec_…`). Both or neither; without them, card payments are off. |
| `STRIPE_API_URL` | `https://api.stripe.com` | For tests. |
| `BTCPAY_URL`, `BTCPAY_STORE_ID`, `BTCPAY_API_KEY`, `BTCPAY_WEBHOOK_SECRET` | none | Bitcoin payments through a BTCPay Server store: its address, the store's id, an API key that can create and view its invoices, and the store webhook's secret. All or none. |
| `PAYOUTS_ENABLED` | false | Pay machine owners their earnings through Stripe Connect. Needs `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. |
| `PAYOUT_DAY`, `PAYOUT_MINIMUM_USD`, `PAYOUT_HOLD_DAYS` | 1, 25, 30 | The day of the month (UTC, 1–28) payouts are made, the smallest payout in whole dollars, and how many days earnings wait before they can be paid out (up to 365). Only with `PAYOUTS_ENABLED=true`. |
| `PAYMENTS_SECRETS` | none | JSON holding any of `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `BTCPAY_API_KEY` and `BTCPAY_WEBHOOK_SECRET`, as ECS passes in a Secrets Manager secret. A variable of the same name wins. |

## Limits and next steps

- **Machines must be reachable from the internet.** Machines behind NAT without port forwarding cannot be used. The natural next step is an outbound tunnel: an agent beside `n-dexed serve` holds a WebSocket to the control plane, and requests travel over it. That needs routing between tasks, since the tunnel ends on one task.
- **Payouts are for the United States only, and nothing takes them back.** Owners' Stripe accounts are made in the US. A refund or chargeback doesn't reduce the owner's share, though the terms say it is reversed, and a payout once made stays made.
- **Deleting an account forfeits what it is owed.** It deletes the account's payouts with everything else, while the terms say earnings due stay owed when access ends. The Stripe account it made stays in Stripe.
- **Payouts are worked out from every day's totals.** The ledger reads all of an account's daily rollups each time it is asked for, which grows by one item per machine per day. A running total kept up to date would be cheaper for long-lived accounts.
- **Stripe is asked, not told.** Nothing listens for Connect webhooks: the setup is read from Stripe when an owner looks and before each payout. A transfer made by a run whose answer was lost is found by its transfer group, which Stripe's list may show a little late; the 30-minute claim makes paying twice unlikely, not impossible.
- **Acceptance of the terms is not recorded.** Signing up says it accepts them, but the account doesn't store which version was accepted, or when.
- **The network trusts its machines.** Token counts, which set what a network request costs, are reported by the machine that served it, and its owner can see the prompts. The billing page and the docs warn about the second; nothing checks the first yet.
- **Credit is checked, not reserved.** Concurrent network requests can take a balance a little below zero. A cap would need a reservation before each request.
- **No refunds, disputes, taxes or auto top-up.** A refund or chargeback in Stripe doesn't take credit back, Stripe Tax is not turned on, and credit goes up only when someone pays on the billing page.
- **Rate limits are per task.** For a global limit, add AWS WAF rate-based rules on the ALB.
- **Bounces and complaints are not handled.** SES reports them to a configuration set's event destination (`sesConfigurationSet`); nothing reads them yet. An address that bounces keeps getting the occasional email it asks for.
- **The emails page knows what SES accepted, not what arrived.** As bounces are not read, an address that bounces shows as sent. The record began when the page was added, so accounts that signed up before then show no verification emails, and it lists at most 5,000 emails at a time.
- **Logging out forgets the session in that browser tab only.** Sessions are signed tokens that expire on their own; changing the password ends all of them.
- **Long non-streaming requests.** A non-streaming request sends nothing until generation ends, so it must finish within the ALB idle timeout (900 s, configurable up to 4000 s). Streams have no such limit.
- **Waiting requests are not served in order.** They poll with backoff, plus an instant wake-up when a lease is released on the same task, so there is no strict first-in-first-out order across tasks.
- **The admin page reads the whole fleet.** `GET /v1/admin/machines` scans GSI1 (every machine and API key) and then reads each owner, on every load. That is fine for thousands of machines; past that it wants paging, or a summary kept up to date as machines change. The page only reads: an administrator cannot pause or remove someone else's machine yet.
- **The users page reads every account.** `GET /v1/admin/users` scans the whole table for account items (reading only the fields it shows) and every machine, on every load. That is fine for thousands of accounts; past that it wants an index of accounts, or paging. It only reads: an administrator cannot change, suspend or delete another account from it.
- **Very large fleets.** The health-check index (GSI2) uses one partition key. For tens of thousands of machines, shard it (`HEALTH#0`…`HEALTH#9`). At that size the `/models` page, which reads every enabled machine once a minute per task, should read totals kept up to date by the health checks instead.
- **Usage on disconnect.** When the client disconnects, prompt tokens are unknown until someone reports them with `POST /v1/requests/:id/usage`. n-dexed logs them, but does not report them itself yet; a small change there, or a sidecar reading its log, could call the endpoint with the `x-request-id` it receives.
