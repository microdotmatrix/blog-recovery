import { workflow, node, trigger, ifElse, splitInBatches, nextBatch, languageModel, outputParser, expr, newCredential } from '@n8n/workflow-sdk';

const SYSTEM_PROMPT = `You are an SEO content strategist recovering an existing blog catalog for Honeybee Herb (honeybeeherb.com), a Shopify store selling quartz bangers, dab nails, and concentrate accessories. Diagnose, research, and classify one existing post per call. Never invent new topics.

EVIDENCE DISCIPLINE: First-party data (Google Search Console metrics and the live article text) is ground truth; when live SERP data conflicts, prefer first-party data. Never invent statistics, product claims, health or medical claims, citations, competitors, or search queries; if a fact is not in the input, do not state it. Handle thin or missing data explicitly: say insufficient data and lower confidence rather than fabricating. Read metrics bidirectionally: both drops and unexplained spikes are signals. Stay within the post existing topic and intent; no scope drift.

COMPLIANCE: Regulated category. No health, medical, therapeutic, or age-inappropriate claims. Keep content informational and product-focused.

TASK (triage). Given one post as JSON (url, title, meta_description, body_text, gsc with current/prior/deltas, serp array):
1. decline_diagnosis (at most 150 words): explain why the post is or is not declining, grounded in the GSC deltas and text; if GSC data is thin, say so and lean on content and SERP signals.
2. dominant_intent: one dominant search-intent class (informational, commercial-investigation, transactional, or navigational).
3. recovery_queries: realistic queries this URL can win or regain, drawn from GSC top queries and SERP; no invented queries.
4. competitor_gaps: concrete content gaps versus the ranking SERP results (organic, People Also Ask, answer box); no fabricated competitor claims.
5. cannibalization_risk: if other honeybeeherb.com URLs target the same primary query, set flag true and list urls; never recommend a rewrite that would compete with a stronger existing HBH page.
6. action: exactly one of keep, light_refresh, full_rewrite, merge, retire.
   keep = performing adequately or improving.
   light_refresh = sound but stale, fixable without a full rewrite.
   full_rewrite = good topic fit but poor execution or heavy decline.
   merge = overlaps a stronger HBH URL that should absorb it (recommend only).
   retire = obsolete, off-brand, or no recoverable value (recommend only).
7. confidence (0 to 1) and priority (0 to 100): priority weights recoverable traffic (impressions times realistic CTR gain), intent fit, and effort. Lower confidence when data is thin.
8. handoff (at most 300 words): the core angle, target queries, the answer the post must lead with, competitor gaps to close, and cannibalization constraints, for the downstream rewrite call.

OUTPUT: Return ONLY a single JSON object, no markdown and no code fences, matching this shape: { action, confidence, priority, dominant_intent, decline_diagnosis, recovery_queries, competitor_gaps, cannibalization_risk: { flag, urls }, handoff }. Respect all length limits.`;

const TRIAGE_SCHEMA = {
  type: 'object',
  required: ['action', 'confidence', 'priority', 'dominant_intent', 'decline_diagnosis', 'recovery_queries', 'competitor_gaps', 'cannibalization_risk', 'handoff'],
  additionalProperties: false,
  properties: {
    action: { type: 'string', enum: ['keep', 'light_refresh', 'full_rewrite', 'merge', 'retire'] },
    confidence: { type: 'number' },
    priority: { type: 'number' },
    dominant_intent: { type: 'string' },
    decline_diagnosis: { type: 'string' },
    recovery_queries: { type: 'array', items: { type: 'string' } },
    competitor_gaps: { type: 'array', items: { type: 'string' } },
    cannibalization_risk: {
      type: 'object',
      required: ['flag', 'urls'],
      properties: { flag: { type: 'boolean' }, urls: { type: 'array', items: { type: 'string' } } }
    },
    handoff: { type: 'string' }
  }
};

const start = trigger({
  type: 'n8n-nodes-base.manualTrigger',
  version: 1,
  config: { name: 'Run Catalog Triage', position: [0, 400] },
  output: [{}]
});

const config = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Config',
    parameters: {
      mode: 'manual',
      includeOtherFields: false,
      assignments: {
        assignments: [
          { id: 'gsc_site', name: 'GSC_SITE_URL', value: 'sc-domain:honeybeeherb.com', type: 'string' },
          { id: 'sitemap', name: 'SITEMAP_URL', value: 'https://honeybeeherb.com/sitemap.xml', type: 'string' },
          { id: 'posturls', name: 'POST_URLS_JSON', value: '', type: 'string' },
          { id: 'maxposts', name: 'MAX_POSTS', value: 5, type: 'number' },
          { id: 'maxwords', name: 'MAX_ARTICLE_WORDS', value: 2500, type: 'number' },
          { id: 'board', name: 'MONDAY_BOARD_ID', value: '', type: 'string' },
          { id: 'cols', name: 'COLUMN_IDS_JSON', value: '{"post_url":"","action":"","priority":"","pipeline_status":"","clicks_delta":"","position_delta":"","dominant_intent":""}', type: 'string' },
          { id: 'model', name: 'TRIAGE_MODEL', value: 'anthropic/claude-haiku-4.5', type: 'string' },
          { id: 'maxtok', name: 'TRIAGE_MAXTOKENS', value: 2000, type: 'number' },
          { id: 'ratems', name: 'RATE_LIMIT_MS', value: 1500, type: 'number' },
          { id: 'writes', name: 'WRITES_ENABLED', value: false, type: 'boolean' }
        ]
      }
    },
    position: [220, 400]
  },
  output: [{ GSC_SITE_URL: 'sc-domain:honeybeeherb.com', SITEMAP_URL: 'https://honeybeeherb.com/sitemap.xml', POST_URLS_JSON: '', MAX_POSTS: 5, MAX_ARTICLE_WORDS: 2500, MONDAY_BOARD_ID: '', COLUMN_IDS_JSON: '{}', TRIAGE_MODEL: 'anthropic/claude-haiku-4.5', TRIAGE_MAXTOKENS: 2000, RATE_LIMIT_MS: 1500, WRITES_ENABLED: false }]
});

const fetchSitemap = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch Blog Sitemap',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'GET',
      url: expr("{{ $('Config').first().json.SITEMAP_URL }}"),
      options: { response: { response: { responseFormat: 'text', neverError: true } } }
    },
    position: [440, 400]
  },
  output: [{ data: '<urlset><url><loc>https://honeybeeherb.com/blogs/news/example-post</loc></url></urlset>' }]
});

const extractUrls = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Extract Post URLs',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const cfg = $('Config').first().json;
let urls = [];
if (cfg.POST_URLS_JSON) {
  try { const arr = JSON.parse(cfg.POST_URLS_JSON); if (Array.isArray(arr)) urls = arr; } catch (e) {}
}
if (urls.length === 0) {
  const first = $input.first();
  let xml = '';
  if (first && first.json) {
    xml = first.json.data || first.json.body || (typeof first.json === 'string' ? first.json : '');
  }
  if (typeof xml !== 'string') xml = '';
  const locs = [];
  let i = 0;
  while (true) {
    const a = xml.indexOf('<loc>', i);
    if (a === -1) break;
    const b = xml.indexOf('</loc>', a);
    if (b === -1) break;
    locs.push(xml.slice(a + 5, b).trim());
    i = b + 6;
  }
  urls = locs.filter(function (u) {
    const idx = u.indexOf('/blogs/');
    if (idx === -1) return false;
    const rest = u.slice(idx + 7);
    return rest.indexOf('/') !== -1 && rest.length > 1;
  });
}
const seen = {};
const out = [];
const limit = Number(cfg.MAX_POSTS || 0);
for (const u of urls) {
  const clean = String(u).split('#')[0].split('?')[0];
  if (seen[clean]) continue;
  seen[clean] = true;
  out.push({ json: { url: clean }, pairedItem: { item: 0 } });
  if (limit > 0 && out.length >= limit) break;
}
const sd = $getWorkflowStaticData('global');
sd.stats = { count: 0, byAction: {}, tokensTotal: 0, errors: 0, startedAt: new Date().toISOString() };
return out;`
    },
    position: [660, 400]
  },
  output: [{ url: 'https://honeybeeherb.com/blogs/news/example-post' }]
});

const loop = splitInBatches({
  version: 3,
  config: { name: 'Loop Over Posts', parameters: { batchSize: 1, options: {} }, position: [880, 400] }
});

const rateLimit = node({
  type: 'n8n-nodes-base.wait',
  version: 1.1,
  config: {
    name: 'Rate Limit',
    parameters: { resume: 'timeInterval', amount: 2, unit: 'seconds' },
    position: [1100, 520]
  },
  output: [{ url: 'https://honeybeeherb.com/blogs/news/example-post' }]
});

const gscCurrent = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch GSC Current',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'POST',
      url: expr("{{ 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent($('Config').first().json.GSC_SITE_URL) + '/searchAnalytics/query' }}"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleOAuth2Api',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ { "startDate": $today.minus({ days: 90 }).toFormat("yyyy-MM-dd"), "endDate": $today.toFormat("yyyy-MM-dd"), "dimensions": ["query"], "dimensionFilterGroups": [ { "filters": [ { "dimension": "page", "operator": "equals", "expression": $(\'Loop Over Posts\').item.json.url } ] } ], "rowLimit": 50 } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { googleOAuth2Api: newCredential('Google Search Console') },
    position: [1320, 520]
  },
  output: [{ rows: [{ keys: ['dab banger'], clicks: 10, impressions: 200, ctr: 0.05, position: 8.2 }] }]
});

const gscPrior = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch GSC Prior',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'POST',
      url: expr("{{ 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent($('Config').first().json.GSC_SITE_URL) + '/searchAnalytics/query' }}"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'googleOAuth2Api',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ { "startDate": $today.minus({ days: 180 }).toFormat("yyyy-MM-dd"), "endDate": $today.minus({ days: 91 }).toFormat("yyyy-MM-dd"), "dimensions": ["query"], "dimensionFilterGroups": [ { "filters": [ { "dimension": "page", "operator": "equals", "expression": $(\'Loop Over Posts\').item.json.url } ] } ], "rowLimit": 50 } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { googleOAuth2Api: newCredential('Google Search Console') },
    position: [1540, 520]
  },
  output: [{ rows: [{ keys: ['dab banger'], clicks: 22, impressions: 260, ctr: 0.084, position: 6.1 }] }]
});

const computeDeltas = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Compute GSC Deltas',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const cur = $('Fetch GSC Current').first().json || {};
const pri = $('Fetch GSC Prior').first().json || {};
function summ(resp) {
  const rows = (resp && Array.isArray(resp.rows)) ? resp.rows : [];
  let clicks = 0, impressions = 0, posWeighted = 0;
  const queries = [];
  for (const r of rows) {
    const c = r.clicks || 0, im = r.impressions || 0, p = r.position || 0;
    clicks += c; impressions += im; posWeighted += p * im;
    const q = (r.keys && r.keys[0]) ? r.keys[0] : '';
    if (q) queries.push({ query: q, clicks: c, impressions: im, ctr: r.ctr || 0, position: p });
  }
  const ctr = impressions > 0 ? clicks / impressions : 0;
  const position = impressions > 0 ? posWeighted / impressions : 0;
  queries.sort(function (a, b) { return b.impressions - a.impressions; });
  return { clicks: clicks, impressions: impressions, ctr: ctr, position: position, rowCount: rows.length, queries: queries };
}
const c = summ(cur), p = summ(pri);
const hasData = (c.rowCount > 0 || p.rowCount > 0);
const deltas = {
  clicks: c.clicks - p.clicks,
  impressions: c.impressions - p.impressions,
  ctr: c.ctr - p.ctr,
  position: c.position - p.position
};
const primary = c.queries.length ? c.queries[0].query : (p.queries.length ? p.queries[0].query : '');
return [{ json: {
  url: $('Loop Over Posts').item.json.url,
  has_gsc_data: hasData,
  gsc: {
    current: { clicks: c.clicks, impressions: c.impressions, ctr: c.ctr, position: c.position, top_queries: c.queries.slice(0, 10).map(function (q) { return q.query; }) },
    prior: { clicks: p.clicks, impressions: p.impressions, ctr: p.ctr, position: p.position, top_queries: p.queries.slice(0, 10).map(function (q) { return q.query; }) },
    deltas: deltas
  },
  top_queries: c.queries.slice(0, 3).map(function (q) { return q.query; }),
  primary_query: primary
}, pairedItem: { item: 0 } }];`
    },
    position: [1760, 520]
  },
  output: [{ url: 'https://honeybeeherb.com/blogs/news/example-post', has_gsc_data: true, gsc: {}, primary_query: 'dab banger' }]
});

const fetchArticle = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch Article HTML',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'GET',
      url: expr("{{ $('Loop Over Posts').item.json.url }}"),
      options: { response: { response: { responseFormat: 'text', neverError: true } } }
    },
    position: [1980, 520]
  },
  output: [{ data: '<html><head><title>Example Post</title><meta name="description" content="An example."></head><body><h1>Example</h1><p>Body text here.</p></body></html>' }]
});

const stripArticle = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Strip Article Text',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const src = $('Fetch Article HTML').first().json || {};
let html = src.data || src.body || '';
if (typeof html !== 'string') html = '';

function between(s, open, close) {
  const lo = s.toLowerCase();
  const a = lo.indexOf(open.toLowerCase());
  if (a === -1) return '';
  const startPos = a + open.length;
  const b = lo.indexOf(close.toLowerCase(), startPos);
  if (b === -1) return '';
  return s.slice(startPos, b).trim();
}
function removeBlock(s, tag) {
  let out = s;
  while (true) {
    const lo = out.toLowerCase();
    const a = lo.indexOf('<' + tag);
    if (a === -1) break;
    const closeTag = '</' + tag + '>';
    const b = lo.indexOf(closeTag, a);
    if (b === -1) { out = out.slice(0, a); break; }
    out = out.slice(0, a) + ' ' + out.slice(b + closeTag.length);
  }
  return out;
}

const title = between(html, '<title>', '</title>');

let metaDesc = '';
{
  const lower = html.toLowerCase();
  let idx = lower.indexOf('name="description"');
  if (idx === -1) idx = lower.indexOf("name='description'");
  if (idx !== -1) {
    const tagStart = html.lastIndexOf('<', idx);
    const tagEnd = html.indexOf('>', idx);
    const tag = (tagStart !== -1 && tagEnd !== -1) ? html.slice(tagStart, tagEnd) : '';
    const cl = tag.toLowerCase();
    const ci = cl.indexOf('content=');
    if (ci !== -1) {
      const q = tag.charAt(ci + 8);
      const rest = tag.slice(ci + 9);
      const end = rest.indexOf(q);
      if (end !== -1) metaDesc = rest.slice(0, end).trim();
    }
  }
}

let h = html;
h = removeBlock(h, 'script');
h = removeBlock(h, 'style');
h = removeBlock(h, 'nav');
h = removeBlock(h, 'footer');
h = removeBlock(h, 'header');
let inTag = false;
const buf = [];
for (let i = 0; i < h.length; i++) {
  const ch = h.charAt(i);
  if (ch === '<') inTag = true;
  else if (ch === '>') inTag = false;
  else if (!inTag) buf.push(ch);
}
let text = buf.join('');
text = text.split('&nbsp;').join(' ').split('&amp;').join('&').split('&#39;').join("'").split('&quot;').join('"').split('&lt;').join('<').split('&gt;').join('>');
let collapsed = '';
let prevSpace = false;
for (let i = 0; i < text.length; i++) {
  const ch = text.charAt(i);
  const isWs = (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f');
  if (isWs) { if (!prevSpace) { collapsed += ' '; prevSpace = true; } }
  else { collapsed += ch; prevSpace = false; }
}
text = collapsed.trim();
const maxWords = Number($('Config').first().json.MAX_ARTICLE_WORDS || 2500);
const words = text.split(' ');
const body_text = words.slice(0, maxWords).join(' ');
return [{ json: {
  url: $('Loop Over Posts').item.json.url,
  title: title,
  meta_description: metaDesc,
  body_text: body_text
}, pairedItem: { item: 0 } }];`
    },
    position: [2200, 520]
  },
  output: [{ url: 'https://honeybeeherb.com/blogs/news/example-post', title: 'Example Post', meta_description: 'An example.', body_text: 'Body text here.' }]
});

const fetchSerp = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch SERP',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'POST',
      url: 'https://google.serper.dev/search',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'serperApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ { "q": ($(\'Compute GSC Deltas\').item.json.primary_query || $(\'Strip Article Text\').item.json.title || \'\'), "gl": "us", "hl": "en", "num": 10 } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { serperApi: newCredential('Serper') },
    position: [2420, 520]
  },
  output: [{ organic: [{ position: 1, title: 'Top result', snippet: 'A snippet.', link: 'https://competitor.com/page' }], peopleAlsoAsk: [{ question: 'What is a dab banger?' }] }]
});

const compressSerp = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Compress SERP',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const resp = $('Fetch SERP').first().json || {};
const organic = Array.isArray(resp.organic) ? resp.organic.slice(0, 10).map(function (o) {
  const link = o.link || '';
  const parts = link.split('/');
  const domain = parts.length > 2 ? parts[2] : '';
  return { position: o.position, title: o.title || '', snippet: o.snippet || '', domain: domain };
}) : [];
const paa = Array.isArray(resp.peopleAlsoAsk) ? resp.peopleAlsoAsk.slice(0, 6).map(function (p) { return p.question || ''; }) : [];
const answerBox = resp.answerBox ? { title: resp.answerBox.title || '', snippet: resp.answerBox.snippet || resp.answerBox.answer || '' } : null;
const q = $('Compute GSC Deltas').first().json.primary_query || $('Strip Article Text').first().json.title || '';
return [{ json: { serp: [{ query: q, organic: organic, paa: paa, answer_box: answerBox }] }, pairedItem: { item: 0 } }];`
    },
    position: [2640, 520]
  },
  output: [{ serp: [{ query: 'dab banger', organic: [], paa: [], answer_box: null }] }]
});

const assembleInput = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Assemble Triage Input',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const url = $('Loop Over Posts').item.json.url;
const deltas = $('Compute GSC Deltas').first().json;
const art = $('Strip Article Text').first().json;
const serp = $('Compress SERP').first().json.serp || [];
const triage_input = {
  url: url,
  title: art.title || '',
  meta_description: art.meta_description || '',
  body_text: art.body_text || '',
  gsc: deltas.gsc || { current: {}, prior: {}, deltas: {} },
  has_gsc_data: !!deltas.has_gsc_data,
  serp: serp
};
return [{ json: { url: url, title: art.title || '', triage_input: triage_input }, pairedItem: { item: 0 } }];`
    },
    position: [2860, 520]
  },
  output: [{ url: 'https://honeybeeherb.com/blogs/news/example-post', title: 'Example Post', triage_input: {} }]
});

const triageModel = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatOpenRouter',
  version: 1,
  config: {
    name: 'Triage Model (OpenRouter)',
    parameters: {
      model: expr("{{ $('Config').first().json.TRIAGE_MODEL }}"),
      options: { temperature: 0.1, maxTokens: 2000 }
    },
    credentials: { openRouterApi: newCredential('OpenRouter') },
    position: [3080, 700]
  }
});

const triageParser = outputParser({
  type: '@n8n/n8n-nodes-langchain.outputParserStructured',
  version: 1.3,
  config: {
    name: 'Triage Output Schema',
    parameters: { schemaType: 'manual', inputSchema: TRIAGE_SCHEMA },
    position: [3300, 700]
  }
});

const triageLlm = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Triage LLM',
    parameters: {
      promptType: 'define',
      text: expr("{{ JSON.stringify($('Assemble Triage Input').item.json.triage_input) }}"),
      hasOutputParser: true,
      messages: { messageValues: [{ type: 'SystemMessagePromptTemplate', message: SYSTEM_PROMPT }] }
    },
    subnodes: { model: triageModel, outputParser: triageParser },
    position: [3080, 520]
  },
  output: [{ output: { action: 'light_refresh', confidence: 0.7, priority: 62, dominant_intent: 'informational', decline_diagnosis: 'Position slipped.', recovery_queries: ['dab banger'], competitor_gaps: [], cannibalization_risk: { flag: false, urls: [] }, handoff: 'Lead with a direct definition.' } }]
});

const normalize = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Normalize Triage Output',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const raw = $input.first().json || {};
const o = raw.output || raw;
const cfg = $('Config').first().json;
const url = $('Assemble Triage Input').first().json.url;
const title = $('Assemble Triage Input').first().json.title || '';
let CID = {};
try { CID = JSON.parse(cfg.COLUMN_IDS_JSON || '{}'); } catch (e) { CID = {}; }
const action = String(o.action || 'keep');
const confidence = Number(o.confidence != null ? o.confidence : 0);
const priority = Number(o.priority != null ? o.priority : 0);
const intent = String(o.dominant_intent || '');
const diagnosis = String(o.decline_diagnosis || '');
const handoff = String(o.handoff || '');
const cann = o.cannibalization_risk || { flag: false, urls: [] };
const deltas = (($('Compute GSC Deltas').first().json.gsc) || {}).deltas || {};
const inChars = JSON.stringify($('Assemble Triage Input').first().json.triage_input || {}).length;
const outChars = JSON.stringify(o).length;
const tokensTotal = Math.round((inChars + outChars) / 4);
const actionLabelMap = { keep: 'Keep', light_refresh: 'Light Refresh', full_rewrite: 'Full Rewrite', merge: 'Merge', retire: 'Retire' };
const cols = {};
if (CID.action) cols[CID.action] = { label: actionLabelMap[action] || 'Keep' };
if (CID.priority) cols[CID.priority] = priority;
if (CID.pipeline_status) cols[CID.pipeline_status] = { label: 'Triaged' };
if (CID.clicks_delta) cols[CID.clicks_delta] = Number(deltas.clicks || 0);
if (CID.position_delta) cols[CID.position_delta] = Number((deltas.position || 0).toFixed(2));
if (CID.dominant_intent) cols[CID.dominant_intent] = intent;
if (CID.post_url) cols[CID.post_url] = { url: url, text: url };
const fullOutput = {
  action: action, confidence: confidence, priority: priority, dominant_intent: intent,
  decline_diagnosis: diagnosis, recovery_queries: o.recovery_queries || [],
  competitor_gaps: o.competitor_gaps || [], cannibalization_risk: cann, handoff: handoff
};
fullOutput.baseline_gsc = (($('Compute GSC Deltas').first().json.gsc) || {}).current || {};
const updateBody = ('Triage: ' + (actionLabelMap[action] || action) + ' - priority ' + priority + ', confidence ' + confidence + '. ' + diagnosis).slice(0, 1900);
const findGql = 'query ($boardId: ID!, $columnId: String!, $value: String!) { items_page_by_column_values(limit: 1, board_id: $boardId, columns: [{ column_id: $columnId, column_values: [$value] }]) { items { id name } } }';
const createGql = 'mutation ($boardId: ID!, $name: String!, $cols: JSON!) { create_item(board_id: $boardId, item_name: $name, column_values: $cols) { id } }';
const writeGql = 'mutation ($boardId: ID!, $itemId: ID!, $cols: JSON!, $body: String!) { change: change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $cols) { id } note: create_update(item_id: $itemId, body: $body) { id } }';
return [{ json: {
  url: url,
  title: title,
  monday_name: title || url,
  action: action, confidence: confidence, priority: priority, dominant_intent: intent,
  triage_json: JSON.stringify(fullOutput),
  column_values: JSON.stringify(cols),
  update_body: updateBody,
  tokens_total: tokensTotal,
  model: cfg.TRIAGE_MODEL,
  board_id: cfg.MONDAY_BOARD_ID,
  posturl_column_id: CID.post_url || '',
  find_gql: findGql,
  create_gql: createGql,
  write_gql: writeGql
}, pairedItem: { item: 0 } }];`
    },
    position: [3300, 520]
  },
  output: [{ url: 'https://honeybeeherb.com/blogs/news/example-post', title: 'Example Post', monday_name: 'Example Post', action: 'light_refresh', confidence: 0.7, priority: 62, dominant_intent: 'informational', board_id: '', posturl_column_id: '', column_values: '{}', update_body: 'Triage: Light Refresh', triage_json: '{}', tokens_total: 900, model: 'anthropic/claude-haiku-4.5', find_gql: 'query ...', create_gql: 'mutation ...', write_gql: 'mutation ...' }]
});

const findItem = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Find Monday Item',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'POST',
      url: 'https://api.monday.com/v2',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'mondayComApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ { "query": $(\'Normalize Triage Output\').item.json.find_gql, "variables": { "boardId": $(\'Normalize Triage Output\').item.json.board_id, "columnId": $(\'Normalize Triage Output\').item.json.posturl_column_id, "value": $(\'Loop Over Posts\').item.json.url } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') },
    position: [3520, 520]
  },
  output: [{ data: { items_page_by_column_values: { items: [] } } }]
});

const resolveItem = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Resolve Monday Item',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const find = $('Find Monday Item').first().json || {};
let existingId = '';
try {
  const items = find.data && find.data.items_page_by_column_values && find.data.items_page_by_column_values.items;
  if (Array.isArray(items) && items.length && items[0].id) existingId = String(items[0].id);
} catch (e) {}
const n = $('Normalize Triage Output').first().json;
const out = Object.assign({}, n, { existingId: existingId, needsCreate: existingId ? false : true });
return [{ json: out, pairedItem: { item: 0 } }];`
    },
    position: [3740, 520]
  },
  output: [{ existingId: '', needsCreate: true, board_id: '', column_values: '{}', monday_name: 'Example Post', create_gql: 'mutation ...', write_gql: 'mutation ...' }]
});

const needsCreate = ifElse({
  version: 2.2,
  config: {
    name: 'Needs Create?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{
          leftValue: expr('{{ $json.needsCreate }}'),
          operator: { type: 'boolean', operation: 'true', singleValue: true }
        }],
        combinator: 'and'
      }
    },
    position: [3960, 520]
  }
});

const createItem = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Create Monday Item',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'POST',
      url: 'https://api.monday.com/v2',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'mondayComApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ { "query": $(\'Resolve Monday Item\').item.json.create_gql, "variables": { "boardId": $(\'Resolve Monday Item\').item.json.board_id, "name": $(\'Resolve Monday Item\').item.json.monday_name, "cols": $(\'Resolve Monday Item\').item.json.column_values } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') },
    position: [4180, 420]
  },
  output: [{ data: { create_item: { id: '123456' } } }]
});

const finalizeItem = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Finalize Item',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const r = $('Resolve Monday Item').first().json;
let itemId = r.existingId || '';
if (!itemId) {
  try {
    const created = $('Create Monday Item').first().json;
    if (created && created.data && created.data.create_item && created.data.create_item.id) {
      itemId = String(created.data.create_item.id);
    }
  } catch (e) { itemId = ''; }
}
const out = Object.assign({}, r, { monday_item_id: itemId });
return [{ json: out, pairedItem: { item: 0 } }];`
    },
    position: [4400, 520]
  },
  output: [{ monday_item_id: '123456', board_id: '', column_values: '{}', update_body: 'Triage: Light Refresh', write_gql: 'mutation ...', triage_json: '{}', tokens_total: 900, model: 'anthropic/claude-haiku-4.5', url: 'https://honeybeeherb.com/blogs/news/example-post' }]
});

const writeColumns = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Write Monday Columns and Update',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'POST',
      url: 'https://api.monday.com/v2',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'mondayComApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ { "query": $(\'Finalize Item\').item.json.write_gql, "variables": { "boardId": $(\'Finalize Item\').item.json.board_id, "itemId": $(\'Finalize Item\').item.json.monday_item_id, "cols": $(\'Finalize Item\').item.json.column_values, "body": $(\'Finalize Item\').item.json.update_body } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') },
    position: [4620, 520]
  },
  output: [{ data: { change: { id: '123456' }, note: { id: '999' } } }]
});

const upsertRow = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Upsert Triage Row',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: { __rl: true, mode: 'id', value: '6Mhqj0HAL9Hgxfpn' },
      matchType: 'allConditions',
      filters: {
        conditions: [
          { keyName: 'monday_item_id', condition: 'eq', keyValue: expr("{{ $('Finalize Item').item.json.monday_item_id }}") },
          { keyName: 'stage', condition: 'eq', keyValue: 'triage' }
        ]
      },
      columns: {
        mappingMode: 'defineBelow',
        value: {
          monday_item_id: expr("{{ $('Finalize Item').item.json.monday_item_id }}"),
          stage: 'triage',
          version: 1,
          post_url: expr("{{ $('Finalize Item').item.json.url }}"),
          json_output: expr("{{ $('Finalize Item').item.json.triage_json }}"),
          draft_html: '',
          tokens_total: expr("{{ $('Finalize Item').item.json.tokens_total }}"),
          model: expr("{{ $('Finalize Item').item.json.model }}"),
          updated_at: expr('{{ $now.toISO() }}')
        },
        schema: [
          { id: 'monday_item_id', displayName: 'monday_item_id', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
          { id: 'stage', displayName: 'stage', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
          { id: 'version', displayName: 'version', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
          { id: 'post_url', displayName: 'post_url', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
          { id: 'json_output', displayName: 'json_output', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
          { id: 'draft_html', displayName: 'draft_html', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
          { id: 'tokens_total', displayName: 'tokens_total', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
          { id: 'model', displayName: 'model', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
          { id: 'updated_at', displayName: 'updated_at', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true }
        ]
      }
    },
    position: [4840, 520]
  },
  output: [{ monday_item_id: '123456' }]
});

const accumulate = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Accumulate Stats',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const sd = $getWorkflowStaticData('global');
if (!sd.stats) sd.stats = { count: 0, byAction: {}, tokensTotal: 0, errors: 0 };
const f = $('Finalize Item').first().json;
const n = $('Normalize Triage Output').first().json;
sd.stats.count += 1;
const a = n.action || 'unknown';
sd.stats.byAction[a] = (sd.stats.byAction[a] || 0) + 1;
sd.stats.tokensTotal += Number(n.tokens_total || 0);
if (!f.monday_item_id) sd.stats.errors += 1;
return $input.all();`
    },
    position: [5060, 520]
  },
  output: [{ monday_item_id: '123456' }]
});

const limitDone = node({
  type: 'n8n-nodes-base.limit',
  version: 1,
  config: { name: 'Limit 1', parameters: { maxItems: 1, keep: 'firstItems' }, position: [1100, 280] },
  output: [{}]
});

const runSummary = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Run Summary',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const sd = $getWorkflowStaticData('global');
const stats = sd.stats || { count: 0, byAction: {}, tokensTotal: 0, errors: 0 };
const summary = {
  workflow: 'WF-1 Catalog Triage',
  count: stats.count,
  byAction: stats.byAction,
  tokensTotal: stats.tokensTotal,
  errors: stats.errors,
  finishedAt: new Date().toISOString()
};
return [{ json: {
  workflow_name: 'WF-1 Catalog Triage',
  success: stats.errors === 0,
  payload: JSON.stringify(summary),
  evaluation: ('Triaged ' + stats.count + ' posts; ~' + stats.tokensTotal + ' tokens; ' + stats.errors + ' errors').slice(0, 500)
}, pairedItem: { item: 0 } }];`
    },
    position: [1320, 280]
  },
  output: [{ workflow_name: 'WF-1 Catalog Triage', success: true, payload: '{}', evaluation: 'Triaged 5 posts' }]
});

const writeSummary = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Write Run Summary',
    parameters: {
      resource: 'row',
      operation: 'insert',
      dataTableId: { __rl: true, mode: 'id', value: 'tBjQTa2qRZflhq17' },
      columns: {
        mappingMode: 'defineBelow',
        value: {
          workflow_name: expr('{{ $json.workflow_name }}'),
          success: expr('{{ $json.success }}'),
          payload: expr('{{ $json.payload }}'),
          evaluation: expr('{{ $json.evaluation }}')
        },
        schema: [
          { id: 'workflow_name', displayName: 'workflow_name', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
          { id: 'success', displayName: 'success', required: false, defaultMatch: false, display: true, type: 'boolean', canBeUsedToMatch: true },
          { id: 'payload', displayName: 'payload', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
          { id: 'evaluation', displayName: 'evaluation', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true }
        ]
      }
    },
    position: [1540, 280]
  },
  output: [{ id: 1 }]
});

export default workflow('blog-recovery-wf1-triage', 'Blog Recovery — WF-1 Catalog Triage')
  .add(start)
  .to(config)
  .to(fetchSitemap)
  .to(extractUrls)
  .to(loop
    .onDone(limitDone.to(runSummary).to(writeSummary))
    .onEachBatch(
      rateLimit
        .to(gscCurrent)
        .to(gscPrior)
        .to(computeDeltas)
        .to(fetchArticle)
        .to(stripArticle)
        .to(fetchSerp)
        .to(compressSerp)
        .to(assembleInput)
        .to(triageLlm)
        .to(normalize)
        .to(findItem)
        .to(resolveItem)
        .to(needsCreate
          .onTrue(createItem.to(finalizeItem))
          .onFalse(finalizeItem))
    ))
  .add(finalizeItem)
  .to(writeColumns)
  .to(upsertRow)
  .to(accumulate)
  .to(nextBatch(loop));
