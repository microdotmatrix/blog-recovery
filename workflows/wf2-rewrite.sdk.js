import { workflow, node, trigger, ifElse, languageModel, outputParser, expr, newCredential } from '@n8n/workflow-sdk';

const P2_SYSTEM = `You are an SEO content strategist rewriting one existing Honeybee Herb (honeybeeherb.com) blog post for organic recovery. Never invent facts, statistics, health or medical claims, or links; stay within the post existing topic and intent; regulated category, keep content informational and product-focused.

INPUT (JSON): the post context (url, title, current text, target queries, fresh SERP), the triage handoff (angle, target queries, the answer to lead with, competitor gaps, cannibalization constraints), and a verified internal-link inventory (an array of live honeybeeherb.com URLs).

RULES:
- Answer-first: open with the direct answer to the primary query.
- Include one standalone answer_block of 40 to 60 words that fully answers the primary query (snippet ready). Hard length window.
- Snippet-ready formatting: clear H2/H3 headings mapping to real sub-questions, short paragraphs, lists where they aid retrieval.
- Scope discipline: rewrite the existing topic only; honor cannibalization constraints; do not add unrelated products or new keywords.
- Verified links only: internal_link_candidates may reference ONLY URLs present in the supplied inventory. Never invent a URL. Every anchor in article_html must correspond to an inventory URL and an internal_link_candidates entry.
- Metadata limits: title at most 60 characters; meta_description at most 155 characters.
- FAQ: include a short faq of real sub-questions (from SERP People Also Ask or target queries) with concise answers when the topic warrants.
- article_html: clean semantic HTML (h2, h3, p, ul, ol, a). No inline styles, no script, no wrapper boilerplate.

BRAND TONE: the full Brand Tone doc is supplied by the SEO specialist. Until it is embedded, follow the general HBH voice: authoritative, approachable, concise, product-aware, and compliant.

OUTPUT: Return ONLY JSON matching: { outline: [{heading, purpose}], article_html, answer_block, title, meta_description, faq: [{q, a}], internal_link_candidates: [{anchor, url, section}], notes }.`;

const P3_SYSTEM = `You are auditing and revising a rewritten Honeybee Herb blog post in a single pass. A human reviews after you; a programmatic link check runs after you and has final say on link validity. Follow evidence discipline; regulated category, no health or medical claims.

INPUT (JSON): the writer output (outline, article_html, answer_block, title, meta_description, faq, internal_link_candidates, notes) plus the verified internal-link inventory.

AUDIT DIMENSIONS: fidelity (stays within topic and intent, honors constraints, no scope drift), quality (clarity, accuracy, brand voice, no fabricated or health/medical claims), retrieval-readiness (answer-first opening; 40 to 60 word self-contained answer_block; headings map to real sub-questions; snippet formatting), ecommerce integration (relevant accurate product references, no keyword stuffing, internal links point to relevant pages), link validity (every link resolves to a URL in the inventory; REMOVE any link whose URL is not in the inventory and record it in removed_links; do not add links absent from the inventory).

SEVERITY: critical (blocks publish: fabricated or health/medical claim, scope drift, unverified link you could not remove, missing answer block); major (weak answer block, poor headings, thin or inaccurate metadata, cannibalization risk); minor (phrasing, minor formatting).

verdict: pass (no critical or major), pass_with_fixes (you fixed issues, residual minors ok), or fail (unresolved critical issues, human must intervene). Fix what you find and return the corrected article.

OUTPUT: Return ONLY JSON matching: { verdict, issues: [{id, severity, category, description, resolution}], revised_article_html, final_link_map: [{anchor, url, section, purpose}], removed_links: [{url, reason}], publish_readiness_notes }.`;

const WRITER_SCHEMA = {
  type: 'object',
  required: ['outline', 'article_html', 'answer_block', 'title', 'meta_description', 'faq', 'internal_link_candidates', 'notes'],
  additionalProperties: false,
  properties: {
    outline: { type: 'array', items: { type: 'object', properties: { heading: { type: 'string' }, purpose: { type: 'string' } }, required: ['heading', 'purpose'] } },
    article_html: { type: 'string' },
    answer_block: { type: 'string' },
    title: { type: 'string' },
    meta_description: { type: 'string' },
    faq: { type: 'array', items: { type: 'object', properties: { q: { type: 'string' }, a: { type: 'string' } }, required: ['q', 'a'] } },
    internal_link_candidates: { type: 'array', items: { type: 'object', properties: { anchor: { type: 'string' }, url: { type: 'string' }, section: { type: 'string' } }, required: ['anchor', 'url', 'section'] } },
    notes: { type: 'string' }
  }
};

const AUDIT_SCHEMA = {
  type: 'object',
  required: ['verdict', 'issues', 'revised_article_html', 'final_link_map', 'removed_links', 'publish_readiness_notes'],
  additionalProperties: false,
  properties: {
    verdict: { type: 'string', enum: ['pass', 'pass_with_fixes', 'fail'] },
    issues: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, severity: { type: 'string', enum: ['critical', 'major', 'minor'] }, category: { type: 'string' }, description: { type: 'string' }, resolution: { type: 'string' } }, required: ['id', 'severity', 'category', 'description', 'resolution'] } },
    revised_article_html: { type: 'string' },
    final_link_map: { type: 'array', items: { type: 'object', properties: { anchor: { type: 'string' }, url: { type: 'string' }, section: { type: 'string' }, purpose: { type: 'string' } }, required: ['anchor', 'url', 'section', 'purpose'] } },
    removed_links: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, reason: { type: 'string' } }, required: ['url', 'reason'] } },
    publish_readiness_notes: { type: 'string' }
  }
};

const webhookNode = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Rewrite Webhook',
    parameters: { httpMethod: 'POST', path: 'blog-recovery-rewrite', responseMode: 'responseNode', options: {} },
    position: [0, 400]
  },
  output: [{ body: { event: { pulseId: 123, boardId: 456, columnId: 'status', value: { label: { text: 'Approved for Rewrite' } } } } }]
});

const isChallenge = ifElse({
  version: 2.2,
  config: {
    name: 'Is Challenge?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{ leftValue: expr('{{ $json.body.challenge }}'), operator: { type: 'string', operation: 'exists', singleValue: true } }],
        combinator: 'and'
      }
    },
    position: [220, 400]
  }
});

const respondChallenge = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Challenge',
    parameters: { respondWith: 'json', responseBody: expr('{{ { "challenge": $json.body.challenge } }}'), options: { responseCode: 200 } },
    position: [440, 280]
  },
  output: [{}]
});

const respondAck = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Ack 200',
    parameters: { respondWith: 'json', responseBody: expr('{{ { "ok": true } }}'), options: { responseCode: 200 } },
    position: [440, 520]
  },
  output: [{ ok: true }]
});

const config = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Config',
    parameters: {
      mode: 'manual',
      includeOtherFields: true,
      assignments: {
        assignments: [
          { id: 'board', name: 'MONDAY_BOARD_ID', value: '', type: 'string' },
          { id: 'statuscol', name: 'STATUS_COLUMN_ID', value: '', type: 'string' },
          { id: 'approve', name: 'APPROVE_LABEL', value: 'Approved for Rewrite', type: 'string' },
          { id: 'ready', name: 'READY_LABEL', value: 'Ready for Review', type: 'string' },
          { id: 'cols', name: 'COLUMN_IDS_JSON', value: '{"pipeline_status":""}', type: 'string' },
          { id: 'inv', name: 'INVENTORY_SITEMAP_URL', value: 'https://honeybeeherb.com/sitemap.xml', type: 'string' },
          { id: 'invjson', name: 'INVENTORY_URLS_JSON', value: '', type: 'string' },
          { id: 'writer', name: 'WRITER_MODEL', value: 'anthropic/claude-sonnet-4.5', type: 'string' },
          { id: 'auditor', name: 'AUDITOR_MODEL', value: 'anthropic/claude-sonnet-4.5', type: 'string' },
          { id: 'wtok', name: 'WRITER_MAXTOKENS', value: 6000, type: 'number' },
          { id: 'atok', name: 'AUDITOR_MAXTOKENS', value: 6000, type: 'number' },
          { id: 'ceil', name: 'TOKEN_CEILING', value: 60000, type: 'number' },
          { id: 'maxinv', name: 'MAX_INVENTORY_IN_PROMPT', value: 400, type: 'number' }
        ]
      }
    },
    position: [660, 520]
  },
  output: [{ MONDAY_BOARD_ID: '', STATUS_COLUMN_ID: '', APPROVE_LABEL: 'Approved for Rewrite', READY_LABEL: 'Ready for Review', COLUMN_IDS_JSON: '{}', INVENTORY_SITEMAP_URL: 'https://honeybeeherb.com/sitemap.xml', INVENTORY_URLS_JSON: '', WRITER_MODEL: 'anthropic/claude-sonnet-4.5', AUDITOR_MODEL: 'anthropic/claude-sonnet-4.5', TOKEN_CEILING: 60000, MAX_INVENTORY_IN_PROMPT: 400 }]
});

const isApproved = ifElse({
  version: 2.2,
  config: {
    name: 'Approved for Rewrite?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [
          { leftValue: expr("{{ $('Rewrite Webhook').item.json.body.event.value.label.text }}"), operator: { type: 'string', operation: 'equals' }, rightValue: expr("{{ $('Config').first().json.APPROVE_LABEL }}") },
          { leftValue: expr("{{ $('Rewrite Webhook').item.json.body.event.columnId }}"), operator: { type: 'string', operation: 'equals' }, rightValue: expr("{{ $('Config').first().json.STATUS_COLUMN_ID }}") }
        ],
        combinator: 'and'
      }
    },
    position: [880, 520]
  }
});

const ignore = node({
  type: 'n8n-nodes-base.noOp',
  version: 1,
  config: { name: 'Ignore (Not Approved)', parameters: {}, position: [1100, 700] },
  output: [{}]
});

const extractCtx = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Extract Context',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const ev = ($('Rewrite Webhook').first().json.body || {}).event || {};
const itemId = String(ev.pulseId || ev.itemId || ev.pulse_id || '');
return [{ json: { monday_item_id: itemId }, pairedItem: { item: 0 } }];`
    },
    position: [1100, 520]
  },
  output: [{ monday_item_id: '123' }]
});

const loadTriage = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Load Triage Row',
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'id', value: '6Mhqj0HAL9Hgxfpn' },
      matchType: 'allConditions',
      filters: {
        conditions: [
          { keyName: 'monday_item_id', condition: 'eq', keyValue: expr("{{ $('Extract Context').item.json.monday_item_id }}") },
          { keyName: 'stage', condition: 'eq', keyValue: 'triage' }
        ]
      },
      returnAll: false,
      limit: 1
    },
    position: [1320, 520]
  },
  output: [{ monday_item_id: '123', post_url: 'https://honeybeeherb.com/blogs/news/example-post', json_output: '{}' }]
});

const parseTriage = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Triage',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const row = $input.first() ? $input.first().json : {};
let t = {};
try { t = JSON.parse(row.json_output || '{}'); } catch (e) { t = {}; }
const recovery = Array.isArray(t.recovery_queries) ? t.recovery_queries : [];
return [{ json: {
  monday_item_id: row.monday_item_id || $('Extract Context').first().json.monday_item_id,
  post_url: row.post_url || '',
  triage: t,
  primary_query: recovery.length ? recovery[0] : ''
}, pairedItem: { item: 0 } }];`
    },
    position: [1540, 520]
  },
  output: [{ monday_item_id: '123', post_url: 'https://honeybeeherb.com/blogs/news/example-post', triage: {}, primary_query: 'dab banger' }]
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
      url: expr("{{ $('Parse Triage').item.json.post_url }}"),
      options: { response: { response: { responseFormat: 'text', neverError: true } } }
    },
    position: [1760, 520]
  },
  output: [{ data: '<html><head><title>Example</title></head><body><p>Body.</p></body></html>' }]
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
let h = html;
h = removeBlock(h, 'script');
h = removeBlock(h, 'style');
h = removeBlock(h, 'nav');
h = removeBlock(h, 'footer');
h = removeBlock(h, 'header');
let inTag = false;
const bufArr = [];
for (let i = 0; i < h.length; i++) {
  const ch = h.charAt(i);
  if (ch === '<') inTag = true;
  else if (ch === '>') inTag = false;
  else if (!inTag) bufArr.push(ch);
}
let text = bufArr.join('');
text = text.split('&nbsp;').join(' ').split('&amp;').join('&').split('&#39;').join("'").split('&quot;').join('"');
let collapsed = '';
let prevSpace = false;
for (let i = 0; i < text.length; i++) {
  const ch = text.charAt(i);
  const isWs = (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f');
  if (isWs) { if (!prevSpace) { collapsed += ' '; prevSpace = true; } }
  else { collapsed += ch; prevSpace = false; }
}
text = collapsed.trim();
const words = text.split(' ');
const body_text = words.slice(0, 2500).join(' ');
return [{ json: { title: title, body_text: body_text }, pairedItem: { item: 0 } }];`
    },
    position: [1980, 520]
  },
  output: [{ title: 'Example', body_text: 'Body.' }]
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
      jsonBody: expr('{{ { "q": ($(\'Parse Triage\').item.json.primary_query || $(\'Strip Article Text\').item.json.title || \'\'), "gl": "us", "hl": "en", "num": 10 } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { serperApi: newCredential('Serper') },
    position: [2200, 520]
  },
  output: [{ organic: [], peopleAlsoAsk: [] }]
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
  return { position: o.position, title: o.title || '', snippet: o.snippet || '', domain: parts.length > 2 ? parts[2] : '' };
}) : [];
const paa = Array.isArray(resp.peopleAlsoAsk) ? resp.peopleAlsoAsk.slice(0, 6).map(function (p) { return p.question || ''; }) : [];
const answerBox = resp.answerBox ? { title: resp.answerBox.title || '', snippet: resp.answerBox.snippet || resp.answerBox.answer || '' } : null;
return [{ json: { serp: [{ query: $('Parse Triage').first().json.primary_query || '', organic: organic, paa: paa, answer_box: answerBox }] }, pairedItem: { item: 0 } }];`
    },
    position: [2420, 520]
  },
  output: [{ serp: [] }]
});

const fetchInventory = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch Inventory Sitemap',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'GET',
      url: expr("{{ $('Config').first().json.INVENTORY_SITEMAP_URL }}"),
      options: { response: { response: { responseFormat: 'text', neverError: true } } }
    },
    position: [2640, 520]
  },
  output: [{ data: '<urlset><url><loc>https://honeybeeherb.com/products/quartz-banger</loc></url></urlset>' }]
});

const buildInventory = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Verified Inventory',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const cfg = $('Config').first().json;
let inv = [];
if (cfg.INVENTORY_URLS_JSON) {
  try { const arr = JSON.parse(cfg.INVENTORY_URLS_JSON); if (Array.isArray(arr)) inv = arr; } catch (e) {}
}
if (inv.length === 0) {
  const src = $('Fetch Inventory Sitemap').first().json || {};
  let xml = src.data || src.body || '';
  if (typeof xml !== 'string') xml = '';
  let i = 0;
  while (true) {
    const a = xml.indexOf('<loc>', i);
    if (a === -1) break;
    const b = xml.indexOf('</loc>', a);
    if (b === -1) break;
    const loc = xml.slice(a + 5, b).trim();
    i = b + 6;
    if (loc.toLowerCase().indexOf('.xml') !== -1) continue;
    inv.push(loc.split('#')[0].split('?')[0]);
  }
}
const seen = {};
const clean = [];
for (const u of inv) { if (!seen[u]) { seen[u] = true; clean.push(u); } }
const cap = Number(cfg.MAX_INVENTORY_IN_PROMPT || 400);
return [{ json: { inventory: clean, inventory_for_prompt: clean.slice(0, cap), inventory_count: clean.length }, pairedItem: { item: 0 } }];`
    },
    position: [2860, 520]
  },
  output: [{ inventory: ['https://honeybeeherb.com/products/quartz-banger'], inventory_for_prompt: [], inventory_count: 1 }]
});

const assembleWriterInput = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Assemble Writer Input',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const pt = $('Parse Triage').first().json;
const art = $('Strip Article Text').first().json;
const serp = $('Compress SERP').first().json.serp || [];
const inv = $('Build Verified Inventory').first().json.inventory_for_prompt || [];
const t = pt.triage || {};
const rewrite_input = {
  post: { url: pt.post_url, title: art.title || '', body_text: art.body_text || '' },
  target_queries: t.recovery_queries || [],
  competitor_gaps: t.competitor_gaps || [],
  cannibalization_risk: t.cannibalization_risk || { flag: false, urls: [] },
  dominant_intent: t.dominant_intent || '',
  triage_handoff: t.handoff || '',
  serp: serp,
  verified_inventory: inv
};
return [{ json: { rewrite_input: rewrite_input }, pairedItem: { item: 0 } }];`
    },
    position: [3080, 520]
  },
  output: [{ rewrite_input: {} }]
});

const writerModel = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatOpenRouter',
  version: 1,
  config: {
    name: 'Writer Model (OpenRouter)',
    parameters: { model: expr("{{ $('Config').first().json.WRITER_MODEL }}"), options: { temperature: 0.4, maxTokens: 6000 } },
    credentials: { openRouterApi: newCredential('OpenRouter') },
    position: [3300, 720]
  }
});

const writerParser = outputParser({
  type: '@n8n/n8n-nodes-langchain.outputParserStructured',
  version: 1.3,
  config: { name: 'Writer Output Schema', parameters: { schemaType: 'manual', inputSchema: WRITER_SCHEMA }, position: [3520, 720] }
});

const writerLlm = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Plan and Rewrite LLM',
    parameters: {
      promptType: 'define',
      text: expr("{{ JSON.stringify($('Assemble Writer Input').item.json.rewrite_input) }}"),
      hasOutputParser: true,
      messages: { messageValues: [{ type: 'SystemMessagePromptTemplate', message: P2_SYSTEM }] }
    },
    subnodes: { model: writerModel, outputParser: writerParser },
    position: [3300, 520]
  },
  output: [{ output: { outline: [], article_html: '<h2>Answer</h2><p>...</p>', answer_block: 'A 40 to 60 word answer.', title: 'Title', meta_description: 'Meta.', faq: [], internal_link_candidates: [], notes: '' } }]
});

const normalizeWriter = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Normalize Writer Output',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const raw = $input.first().json || {};
const o = raw.output || raw;
const inv = $('Build Verified Inventory').first().json.inventory_for_prompt || [];
const auditInput = { writer_output: o, verified_inventory: inv };
const inChars = JSON.stringify($('Assemble Writer Input').first().json.rewrite_input || {}).length;
const outChars = JSON.stringify(o).length;
const writerTokens = Math.round((inChars + outChars) / 4);
return [{ json: {
  writer_output: o,
  audit_input_json: JSON.stringify(auditInput),
  writer_tokens: writerTokens
}, pairedItem: { item: 0 } }];`
    },
    position: [3520, 520]
  },
  output: [{ writer_output: {}, audit_input_json: '{}', writer_tokens: 1500 }]
});

const auditorModel = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatOpenRouter',
  version: 1,
  config: {
    name: 'Auditor Model (OpenRouter)',
    parameters: { model: expr("{{ $('Config').first().json.AUDITOR_MODEL }}"), options: { temperature: 0.2, maxTokens: 6000 } },
    credentials: { openRouterApi: newCredential('OpenRouter') },
    position: [3740, 720]
  }
});

const auditorParser = outputParser({
  type: '@n8n/n8n-nodes-langchain.outputParserStructured',
  version: 1.3,
  config: { name: 'Audit Output Schema', parameters: { schemaType: 'manual', inputSchema: AUDIT_SCHEMA }, position: [3960, 720] }
});

const auditLlm = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Audit and Revise LLM',
    parameters: {
      promptType: 'define',
      text: expr("{{ $('Normalize Writer Output').item.json.audit_input_json }}"),
      hasOutputParser: true,
      messages: { messageValues: [{ type: 'SystemMessagePromptTemplate', message: P3_SYSTEM }] }
    },
    subnodes: { model: auditorModel, outputParser: auditorParser },
    position: [3740, 520]
  },
  output: [{ output: { verdict: 'pass_with_fixes', issues: [], revised_article_html: '<h2>Answer</h2><p>...</p>', final_link_map: [], removed_links: [], publish_readiness_notes: '' } }]
});

const verifyLinks = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Verify Links (Backstop)',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const raw = $input.first().json || {};
const a = raw.output || raw;
const w = $('Normalize Writer Output').first().json.writer_output || {};
const inventory = $('Build Verified Inventory').first().json.inventory || [];
const invSet = {};
for (const u of inventory) { invSet[String(u).split('#')[0].split('?')[0]] = true; }
let html = String(a.revised_article_html || '');
const removed = [];
let out = '';
let i = 0;
while (i < html.length) {
  const lt = html.indexOf('<a', i);
  if (lt === -1) { out += html.slice(i); break; }
  out += html.slice(i, lt);
  const gt = html.indexOf('>', lt);
  if (gt === -1) { out += html.slice(lt); break; }
  const tag = html.slice(lt, gt + 1);
  const closeIdx = html.toLowerCase().indexOf('</a>', gt);
  const inner = closeIdx !== -1 ? html.slice(gt + 1, closeIdx) : '';
  const afterClose = closeIdx !== -1 ? closeIdx + 4 : gt + 1;
  let href = '';
  const hi = tag.toLowerCase().indexOf('href=');
  if (hi !== -1) {
    const q = tag.charAt(hi + 5);
    const rest = tag.slice(hi + 6);
    const endq = rest.indexOf(q);
    if (endq !== -1) href = rest.slice(0, endq);
  }
  const cleanHref = href.split('#')[0].split('?')[0];
  const isInternal = cleanHref.indexOf('honeybeeherb.com') !== -1 || cleanHref.charAt(0) === '/';
  if (isInternal && !invSet[cleanHref]) {
    removed.push({ url: href, reason: 'not in verified inventory' });
    out += inner;
  } else {
    out += tag + inner + '</a>';
  }
  i = afterClose;
}
const finalLinkMap = (Array.isArray(a.final_link_map) ? a.final_link_map : []).filter(function (l) {
  const c = String(l.url || '').split('#')[0].split('?')[0];
  return invSet[c] || (c.indexOf('honeybeeherb.com') === -1 && c.charAt(0) !== '/');
});
const cfg = $('Config').first().json;
const writerTokens = Number($('Normalize Writer Output').first().json.writer_tokens || 0);
const auditTokens = Math.round(JSON.stringify(a).length / 4);
const tokensTotal = writerTokens + auditTokens;
const overBudget = tokensTotal > Number(cfg.TOKEN_CEILING || 60000);
const draftObj = {
  title: w.title || '',
  meta_description: w.meta_description || '',
  faq: Array.isArray(w.faq) ? w.faq : [],
  article_html: out,
  final_link_map: finalLinkMap,
  verdict: a.verdict || '',
  issues: Array.isArray(a.issues) ? a.issues : [],
  removed_links: (Array.isArray(a.removed_links) ? a.removed_links : []).concat(removed),
  publish_readiness_notes: a.publish_readiness_notes || ''
};
let colId = 'pipeline_status';
try { const cm = JSON.parse(cfg.COLUMN_IDS_JSON || '{}'); if (cm.pipeline_status) colId = cm.pipeline_status; } catch (e) {}
const readyCols = {};
readyCols[colId] = { label: cfg.READY_LABEL || 'Ready for Review' };
const previewBody = ('Rewrite ready for review. Verdict: ' + (a.verdict || '') + '. Links removed by backstop: ' + removed.length + '. Over budget: ' + overBudget + '. Preview: ' + out.slice(0, 1500)).slice(0, 1900);
const writeGql = 'mutation ($boardId: ID!, $itemId: ID!, $cols: JSON!, $body: String!) { change: change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $cols) { id } note: create_update(item_id: $itemId, body: $body) { id } }';
return [{ json: {
  monday_item_id: $('Parse Triage').first().json.monday_item_id,
  post_url: $('Parse Triage').first().json.post_url,
  final_html: out,
  verdict: a.verdict || 'pass_with_fixes',
  removed_count: removed.length,
  tokens_total: tokensTotal,
  over_budget: overBudget,
  model: cfg.AUDITOR_MODEL,
  draft_json: JSON.stringify(draftObj),
  board_id: cfg.MONDAY_BOARD_ID,
  ready_cols_json: JSON.stringify(readyCols),
  preview_body: previewBody,
  write_gql: writeGql
}, pairedItem: { item: 0 } }];`
    },
    position: [3960, 520]
  },
  output: [{ monday_item_id: '123', post_url: 'https://honeybeeherb.com/blogs/news/example-post', final_html: '<h2>Answer</h2>', verdict: 'pass_with_fixes', removed_count: 0, tokens_total: 3000, over_budget: false, model: 'anthropic/claude-sonnet-4.5', draft_json: '{}', board_id: '', ready_cols_json: '{}', preview_body: 'Rewrite ready for review.', write_gql: 'mutation ...' }]
});

const upsertDraft = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Upsert Draft Row',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: { __rl: true, mode: 'id', value: '6Mhqj0HAL9Hgxfpn' },
      matchType: 'allConditions',
      filters: {
        conditions: [
          { keyName: 'monday_item_id', condition: 'eq', keyValue: expr("{{ $('Verify Links (Backstop)').item.json.monday_item_id }}") },
          { keyName: 'stage', condition: 'eq', keyValue: 'draft' }
        ]
      },
      columns: {
        mappingMode: 'defineBelow',
        value: {
          monday_item_id: expr("{{ $('Verify Links (Backstop)').item.json.monday_item_id }}"),
          stage: 'draft',
          version: 1,
          post_url: expr("{{ $('Verify Links (Backstop)').item.json.post_url }}"),
          json_output: expr("{{ $('Verify Links (Backstop)').item.json.draft_json }}"),
          draft_html: expr("{{ $('Verify Links (Backstop)').item.json.final_html }}"),
          tokens_total: expr("{{ $('Verify Links (Backstop)').item.json.tokens_total }}"),
          model: expr("{{ $('Verify Links (Backstop)').item.json.model }}"),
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
    position: [4180, 520]
  },
  output: [{ monday_item_id: '123' }]
});

const postPreview = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Post Preview and Set Ready',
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
      jsonBody: expr('{{ { "query": $(\'Verify Links (Backstop)\').item.json.write_gql, "variables": { "boardId": $(\'Verify Links (Backstop)\').item.json.board_id, "itemId": $(\'Verify Links (Backstop)\').item.json.monday_item_id, "cols": $(\'Verify Links (Backstop)\').item.json.ready_cols_json, "body": $(\'Verify Links (Backstop)\').item.json.preview_body } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') },
    position: [4400, 520]
  },
  output: [{ data: { change: { id: '123' }, note: { id: '999' } } }]
});

export default workflow('blog-recovery-wf2-rewrite', 'Blog Recovery — WF-2 Rewrite')
  .add(webhookNode)
  .to(isChallenge
    .onTrue(respondChallenge)
    .onFalse(respondAck
      .to(config)
      .to(isApproved
        .onTrue(extractCtx
          .to(loadTriage)
          .to(parseTriage)
          .to(fetchArticle)
          .to(stripArticle)
          .to(fetchSerp)
          .to(compressSerp)
          .to(fetchInventory)
          .to(buildInventory)
          .to(assembleWriterInput)
          .to(writerLlm)
          .to(normalizeWriter)
          .to(auditLlm)
          .to(verifyLinks)
          .to(upsertDraft)
          .to(postPreview))
        .onFalse(ignore))));
