// The models page at /models, in the website's style: the models running on
// the network now, how many servers run each, and their token capacity. It is
// rendered on the server from network/models.ts and has no script.

import { CAPACITY_WINDOW_DAYS, MIN_MEASURED_TOKENS, type ModelStats, type NetworkModelsSnapshot } from '../../network/models.js';
import { esc } from '../shared.js';
import { siteFooter, siteHead, siteHeader } from '../site/page.js';

export interface ModelsPageOptions {
  /** URLs of the website's stylesheet and this page's own. */
  siteCss: string;
  css: string;
  year: number;
  /** The figures, or null when they could not be taken. */
  snapshot: NetworkModelsSnapshot | null;
  /** How often the figures are taken again, in seconds. */
  refreshSeconds: number;
}

const DESCRIPTION =
  'The models running on the n-dexed network right now: how many servers run each one, and how many tokens a second they can generate together.';

const group = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });

/** 494032768 → "494M", 8030261248 → "8.03B", 70553706496 → "70.6B". */
export function parameterCount(n: number): string {
  for (const [size, unit] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']] as const) {
    if (n >= size) return `${Number((n / size).toPrecision(3))}${unit}`;
  }
  return group.format(n);
}

/** Tokens a second: one decimal below 10, whole numbers from there. */
export function tokenRate(perSecond: number): string {
  return perSecond < 10 ? perSecond.toFixed(1) : group.format(Math.round(perSecond));
}

/** Tokens a day at that rate, kept up for 24 hours: "3.66M". */
export function tokensPerDay(perSecond: number): string {
  return compact.format(Math.round(perSecond * 86_400));
}

const plural = (n: number, one: string, many = `${one}s`) => `${group.format(n)} ${n === 1 ? one : many}`;

/** "19:58 UTC, December 12, 2026". */
function takenAt(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const day = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return `${time} UTC, ${day}`;
}

function capacityCell(m: ModelStats): string {
  if (m.measured === 0) return '<td class="col-num"><span class="none">Not measured yet</span></td>';
  const coverage = m.measured === m.servers ? '' : ` · measured on ${m.measured} of ${plural(m.servers, 'server')}`;
  return `<td class="col-num"><strong>${tokenRate(m.tokensPerSecond)}</strong> tokens/s<span class="sub">about ${tokensPerDay(m.tokensPerSecond)} a day${coverage}</span></td>`;
}

function row(m: ModelStats): string {
  const meta = [m.parameters !== null ? `${parameterCount(m.parameters)} parameters` : '', m.quantizations.join(', ')].filter(Boolean);
  return `<tr>
<th scope="row"><span class="model-id">${esc(m.id)}</span>${meta.length ? `<span class="model-meta">${esc(meta.join(' · '))}</span>` : ''}<span class="model-servers">${plural(m.servers, 'server')}</span></th>
<td class="col-num servers">${group.format(m.servers)}</td>
${capacityCell(m)}
</tr>`;
}

function totals(s: NetworkModelsSnapshot): string {
  const capacity =
    s.measured === 0
      ? '<dd><span class="none">Not measured yet</span></dd>'
      : `<dd><strong>${tokenRate(s.tokensPerSecond)}</strong> <span>tokens/s</span></dd><dd class="sub">about ${tokensPerDay(s.tokensPerSecond)} a day${s.measured === s.servers ? '' : `, from ${s.measured} of ${plural(s.servers, 'server')}`}</dd>`;
  return `<dl class="net-totals">
<div><dt>Servers running models</dt><dd><strong>${group.format(s.servers)}</strong></dd></div>
<div><dt>Models</dt><dd><strong>${group.format(s.models.length)}</strong></dd></div>
<div><dt>Token capacity</dt>${capacity}</div>
</dl>`;
}

/** " The figures are taken again every minute.", or nothing when they are taken for every request. */
function refreshNote(seconds: number): string {
  if (seconds <= 0) return '';
  const every = seconds < 60 ? plural(seconds, 'second') : seconds < 120 ? 'minute' : plural(Math.round(seconds / 60), 'minute');
  return ` The figures are taken again every ${every}.`;
}

function figures(o: ModelsPageOptions): string {
  const s = o.snapshot;
  if (!s) {
    return `<div class="notice" role="status">
<h3>The figures can't be loaded right now</h3>
<p>Try again in a minute.</p>
</div>`;
  }
  const asOf = `<p class="as-of">As of <time datetime="${esc(s.takenAt)}">${esc(takenAt(s.takenAt))}</time>.${refreshNote(o.refreshSeconds)}</p>`;
  if (s.models.length === 0) {
    return `${totals(s)}
<div class="notice">
<h3>No models are running yet</h3>
<p>A server appears here once it publishes the models it runs and the network's check finds them on it.</p>
</div>
${asOf}`;
  }
  return `${totals(s)}
<div class="table-wrap">
<table class="models-table">
<caption class="sr">Servers and token capacity by model</caption>
<thead><tr><th scope="col">Model</th><th scope="col" class="col-num">Servers</th><th scope="col" class="col-num">Token capacity</th></tr></thead>
<tbody>
${s.models.map(row).join('\n')}
</tbody>
</table>
</div>
${asOf}`;
}

export function renderModelsPage(o: ModelsPageOptions): string {
  return `${siteHead({ title: 'Models · n-dexed', description: DESCRIPTION, css: [o.siteCss, o.css] })}
</head>
<body>
${siteHeader(false)}

<main id="main">
<section class="hero models-hero">
<div class="wrap narrow">
<p class="kicker">Models</p>
<h1>What the network is running</h1>
<p class="lede">The models running on machines across the n-dexed network right now, how many servers run each one, and how many tokens a second they can generate together.</p>
</div>
</section>

<section class="section models-now" aria-labelledby="now-title">
<div class="wrap">
<h2 class="sr" id="now-title">The network now</h2>
${figures(o)}
</div>
</section>

<section class="section alt" id="counting">
<div class="wrap">
<div class="section-head">
<p class="kicker">How it's counted</p>
<h2>Checked, then measured</h2>
</div>
<div class="facts-list">
<article>
<h3>Servers say what they run</h3>
<p>Each server publishes the models it runs. It counts for a model while it is online, and only if the network's own check of the server finds that model on it.</p>
</article>
<article>
<h3>Capacity is measured</h3>
<p>A server's speed is the tokens it generated over the past ${CAPACITY_WINDOW_DAYS} days, divided by the time it spent on requests. A server handles one request at a time, so the speeds of a model's servers add up to its capacity. A server that generated fewer than ${group.format(MIN_MEASURED_TOKENS)} tokens in that time is not measured yet.</p>
</article>
<article>
<h3>A day at full use</h3>
<p>The daily figure is that capacity kept up for 24 hours: what the servers could generate if they were busy all day. Each server counts once in the totals, however many models it runs.</p>
</article>
</div>
</div>
</section>

<section class="section models-end">
<div class="wrap narrow">
<h2>Run a model on the network</h2>
<p class="lede">Enroll a machine, and it serves requests for the models it runs while it would otherwise sit idle.</p>
<div class="cta">
<a class="btn btn-primary" href="/signup">Enroll a machine</a>
<a class="btn btn-ghost" href="/downloads">Download n-dexed</a>
</div>
</div>
</section>
</main>

${siteFooter(o.year)}
</body>
</html>
`;
}
