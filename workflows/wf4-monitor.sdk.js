import { workflow, node, trigger, splitInBatches, nextBatch, languageModel, outputParser, expr, newCredential } from '@n8n/workflow-sdk';

const P4_SYSTEM = `You are monitoring a republished Honeybee Herb blog post for organic recovery. You receive Google Search Console metrics NOW versus the BASELINE captured at triage, plus the URL. Follow evidence discipline: read metrics bidirectionally, and handle thin or missing data explicitly (say insufficient data, do not fabricate).

Classify status:
- recovering: clicks and/or average position meaningfully improving versus baseline.
- flat: no meaningful change in either direction.
- decaying: clicks and/or average position meaningfully worse than baseline.

Give a rationale (at most 80 words) citing the specific metric movements. Set suggest_retriage true only when the post is decaying enough to warrant re-entering the pipeline (a human decides; there is no automatic re-triage).

OUTPUT: Return ONLY JSON matching: { status, rationale, suggest_retriage }.`;

const MONITOR_SCHEMA = {
  type: 'object',
  required: ['status', 'rationale', 'suggest_retriage'],
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['recovering', 'flat', 'decaying'] },
    rationale: { type: 'string' },
    suggest_retriage: { type: 'boolean' }
  }
};

const schedule = trigger({
  type: 'n8n-nodes-base.scheduleTrigger',
  version: 1.3,
  config: {
    name: 'Monthly Schedule',
    parameters: { rule: { interval: [{ field: 'months', monthsInterval: 1, triggerAtDayOfMonth: 1, triggerAtHour: 8 }] } },
    position: [0, 400]
  },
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
          { id: 'board', name: 'MONDAY_BOARD_ID', value: '', type: 'string' },
          { id: 'statuscol', name: 'STATUS_COLUMN_ID', value: '', type: 'string' },
          { id: 'published', name: 'PUBLISHED_LABEL', value: 'Published', type: 'string' },
          { id: 'cols', name: 'COLUMN_IDS_JSON', value: '{"recovery_status":"","position_delta":""}', type: 'string' },
          { id: 'gsc', name: 'GSC_SITE_URL', value: 'sc-domain:honeybeeherb.com', type: 'string' },
          { id: 'model', name: 'MONITOR_MODEL', value: 'anthropic/claude-haiku-4.5', type: 'string' },
          { id: 'specialist', name: 'SPECIALIST_NOTE', value: 'Flagged for SEO specialist re-triage.', type: 'string' }
        ]
      }
    },
    position: [220, 400]
  },
  output: [{ MONDAY_BOARD_ID: '', STATUS_COLUMN_ID: '', PUBLISHED_LABEL: 'Published', COLUMN_IDS_JSON: '{}', GSC_SITE_URL: 'sc-domain:honeybeeherb.com', MONITOR_MODEL: 'anthropic/claude-haiku-4.5', SPECIALIST_NOTE: 'Flagged for SEO specialist re-triage.' }]
});

const fetchPublished = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch Published Items',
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
      jsonBody: expr('{{ { "query": "query ($boardId: ID!, $columnId: String!, $value: String!) { items_page_by_column_values(limit: 100, board_id: $boardId, columns: [{ column_id: $columnId, column_values: [$value] }]) { items { id name } } }", "variables": { "boardId": $(\'Config\').first().json.MONDAY_BOARD_ID, "columnId": $(\'Config\').first().json.STATUS_COLUMN_ID, "value": $(\'Config\').first().json.PUBLISHED_LABEL } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') },
    position: [440, 400]
  },
  output: [{ data: { items_page_by_column_values: { items: [{ id: '123', name: 'Example Post' }] } } }]
});

const extractItems = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Extract Published Items',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const resp = $('Fetch Published Items').first().json || {};
let items = [];
try {
  items = (resp.data && resp.data.items_page_by_column_values && resp.data.items_page_by_column_values.items) || [];
} catch (e) { items = []; }
const out = [];
for (const it of items) {
  if (it && it.id) out.push({ json: { monday_item_id: String(it.id), name: it.name || '' }, pairedItem: { item: 0 } });
}
const sd = $getWorkflowStaticData('global');
sd.monitor = { count: 0, byStatus: {}, decaying: 0 };
return out;`
    },
    position: [660, 400]
  },
  output: [{ monday_item_id: '123', name: 'Example Post' }]
});

const loop = splitInBatches({
  version: 3,
  config: { name: 'Loop Over Published', parameters: { batchSize: 1, options: {} }, position: [880, 400] }
});

const monitorDone = node({
  type: 'n8n-nodes-base.noOp',
  version: 1,
  config: { name: 'Monitoring Complete', parameters: {}, position: [1100, 280] },
  output: [{}]
});

const rateLimit = node({
  type: 'n8n-nodes-base.wait',
  version: 1.1,
  config: { name: 'Rate Limit', parameters: { resume: 'timeInterval', amount: 2, unit: 'seconds' }, position: [1100, 520] },
  output: [{ monday_item_id: '123' }]
});

const loadBaseline = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Load Baseline Row',
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'id', value: '6Mhqj0HAL9Hgxfpn' },
      matchType: 'allConditions',
      filters: {
        conditions: [
          { keyName: 'monday_item_id', condition: 'eq', keyValue: expr("{{ $('Loop Over Published').item.json.monday_item_id }}") },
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

const parseBaseline = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Baseline',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const row = $input.first() ? $input.first().json : {};
let t = {};
try { t = JSON.parse(row.json_output || '{}'); } catch (e) { t = {}; }
const baseline = t.baseline_gsc || {};
return [{ json: {
  monday_item_id: String(row.monday_item_id || $('Loop Over Published').first().json.monday_item_id),
  post_url: row.post_url || '',
  baseline: { clicks: Number(baseline.clicks || 0), impressions: Number(baseline.impressions || 0), position: Number(baseline.position || 0) },
  has_baseline: !!(baseline && (baseline.clicks != null || baseline.position != null))
}, pairedItem: { item: 0 } }];`
    },
    position: [1540, 520]
  },
  output: [{ monday_item_id: '123', post_url: 'https://honeybeeherb.com/blogs/news/example-post', baseline: {}, has_baseline: true }]
});

const gscNow = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch GSC Now',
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
      jsonBody: expr('{{ { "startDate": $today.minus({ days: 90 }).toFormat("yyyy-MM-dd"), "endDate": $today.toFormat("yyyy-MM-dd"), "dimensions": ["query"], "dimensionFilterGroups": [ { "filters": [ { "dimension": "page", "operator": "equals", "expression": $(\'Parse Baseline\').item.json.post_url } ] } ], "rowLimit": 50 } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { googleOAuth2Api: newCredential('Google Search Console') },
    position: [1760, 520]
  },
  output: [{ rows: [{ keys: ['dab banger'], clicks: 30, impressions: 320, ctr: 0.09, position: 4.8 }] }]
});

const computeMonitor = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Compute Monitor Input',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const resp = $('Fetch GSC Now').first().json || {};
const rows = Array.isArray(resp.rows) ? resp.rows : [];
let clicks = 0, impressions = 0, posWeighted = 0;
for (const r of rows) {
  const c = r.clicks || 0, im = r.impressions || 0, p = r.position || 0;
  clicks += c; impressions += im; posWeighted += p * im;
}
const position = impressions > 0 ? posWeighted / impressions : 0;
const pb = $('Parse Baseline').first().json;
const base = pb.baseline || {};
const now = { clicks: clicks, impressions: impressions, position: position };
const deltas = {
  clicks: clicks - Number(base.clicks || 0),
  impressions: impressions - Number(base.impressions || 0),
  position: position - Number(base.position || 0)
};
const hasData = pb.has_baseline && rows.length > 0;
const monitor_input = { url: pb.post_url, baseline: base, now: now, deltas: deltas, has_data: hasData };
return [{ json: { monitor_input: monitor_input, monday_item_id: pb.monday_item_id, position_delta: deltas.position }, pairedItem: { item: 0 } }];`
    },
    position: [1980, 520]
  },
  output: [{ monitor_input: {}, monday_item_id: '123', position_delta: -1.3 }]
});

const monitorModel = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatOpenRouter',
  version: 1,
  config: {
    name: 'Monitor Model (OpenRouter)',
    parameters: { model: expr("{{ $('Config').first().json.MONITOR_MODEL }}"), options: { temperature: 0.1, maxTokens: 500 } },
    credentials: { openRouterApi: newCredential('OpenRouter') },
    position: [2200, 700]
  }
});

const monitorParser = outputParser({
  type: '@n8n/n8n-nodes-langchain.outputParserStructured',
  version: 1.3,
  config: { name: 'Monitor Output Schema', parameters: { schemaType: 'manual', inputSchema: MONITOR_SCHEMA }, position: [2420, 700] }
});

const monitorLlm = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Monitor LLM',
    parameters: {
      promptType: 'define',
      text: expr("{{ JSON.stringify($('Compute Monitor Input').item.json.monitor_input) }}"),
      hasOutputParser: true,
      messages: { messageValues: [{ type: 'SystemMessagePromptTemplate', message: P4_SYSTEM }] }
    },
    subnodes: { model: monitorModel, outputParser: monitorParser },
    position: [2200, 520]
  },
  output: [{ output: { status: 'recovering', rationale: 'Clicks up, position improved.', suggest_retriage: false } }]
});

const normalizeMonitor = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Normalize Monitor Output',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const raw = $input.first().json || {};
const o = raw.output || raw;
const cfg = $('Config').first().json;
const cm = $('Compute Monitor Input').first().json;
const status = String(o.status || 'flat');
const rationale = String(o.rationale || '');
const suggest = !!o.suggest_retriage;
const labelMap = { recovering: 'Recovering', flat: 'Flat', decaying: 'Decaying' };
let CID = {};
try { CID = JSON.parse(cfg.COLUMN_IDS_JSON || '{}'); } catch (e) { CID = {}; }
const cols = {};
if (CID.recovery_status) cols[CID.recovery_status] = { label: labelMap[status] || 'Flat' };
if (CID.position_delta) cols[CID.position_delta] = Number((cm.position_delta || 0).toFixed(2));
let body = 'Recovery status: ' + (labelMap[status] || status) + '. ' + rationale;
if (status === 'decaying' || suggest) { body = (cfg.SPECIALIST_NOTE || 'Flagged for re-triage.') + ' ' + body; }
body = body.slice(0, 1900);
const sd = $getWorkflowStaticData('global');
if (!sd.monitor) sd.monitor = { count: 0, byStatus: {}, decaying: 0 };
sd.monitor.count += 1;
sd.monitor.byStatus[status] = (sd.monitor.byStatus[status] || 0) + 1;
if (status === 'decaying') sd.monitor.decaying += 1;
const writeGql = 'mutation ($boardId: ID!, $itemId: ID!, $cols: JSON!, $body: String!) { change: change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $cols) { id } note: create_update(item_id: $itemId, body: $body) { id } }';
return [{ json: {
  monday_item_id: cm.monday_item_id,
  board_id: cfg.MONDAY_BOARD_ID,
  cols_json: JSON.stringify(cols),
  update_body: body,
  status: status,
  write_gql: writeGql
}, pairedItem: { item: 0 } }];`
    },
    position: [2420, 520]
  },
  output: [{ monday_item_id: '123', board_id: '', cols_json: '{}', update_body: 'Recovery status: Recovering.', status: 'recovering', write_gql: 'mutation ...' }]
});

const updateMonday = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Update Monday Recovery Status',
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
      jsonBody: expr('{{ { "query": $(\'Normalize Monitor Output\').item.json.write_gql, "variables": { "boardId": $(\'Normalize Monitor Output\').item.json.board_id, "itemId": $(\'Normalize Monitor Output\').item.json.monday_item_id, "cols": $(\'Normalize Monitor Output\').item.json.cols_json, "body": $(\'Normalize Monitor Output\').item.json.update_body } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') },
    position: [2640, 520]
  },
  output: [{ data: { change: { id: '123' } } }]
});

export default workflow('blog-recovery-wf4-monitor', 'Blog Recovery — WF-4 Monitor')
  .add(schedule)
  .to(config)
  .to(fetchPublished)
  .to(extractItems)
  .to(loop
    .onDone(monitorDone)
    .onEachBatch(
      rateLimit
        .to(loadBaseline)
        .to(parseBaseline)
        .to(gscNow)
        .to(computeMonitor)
        .to(monitorLlm)
        .to(normalizeMonitor)
        .to(updateMonday)
        .to(nextBatch(loop))
    ));
