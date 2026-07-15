import { workflow, node, trigger, ifElse, expr, newCredential } from '@n8n/workflow-sdk';

const webhookNode = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Publish Webhook',
    parameters: { httpMethod: 'POST', path: 'blog-recovery-publish', responseMode: 'responseNode', options: {} },
    position: [0, 400]
  },
  output: [{ body: { event: { pulseId: 123, columnId: 'status', value: { label: { text: 'Approved to Publish' } } } } }]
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
          { id: 'approve', name: 'APPROVE_LABEL', value: 'Approved to Publish', type: 'string' },
          { id: 'published', name: 'PUBLISHED_LABEL', value: 'Published', type: 'string' },
          { id: 'cols', name: 'COLUMN_IDS_JSON', value: '{"pipeline_status":"","published_at":"","published_url":""}', type: 'string' },
          { id: 'store', name: 'SHOPIFY_STORE_DOMAIN', value: 'honeybeeherb.myshopify.com', type: 'string' },
          { id: 'apiver', name: 'SHOPIFY_API_VERSION', value: '2025-10', type: 'string' },
          { id: 'origin', name: 'SITE_ORIGIN', value: 'https://honeybeeherb.com', type: 'string' },
          { id: 'writes', name: 'WRITES_ENABLED', value: false, type: 'boolean' }
        ]
      }
    },
    position: [660, 520]
  },
  output: [{ MONDAY_BOARD_ID: '', STATUS_COLUMN_ID: '', APPROVE_LABEL: 'Approved to Publish', PUBLISHED_LABEL: 'Published', COLUMN_IDS_JSON: '{}', SHOPIFY_STORE_DOMAIN: 'honeybeeherb.myshopify.com', SHOPIFY_API_VERSION: '2025-10', SITE_ORIGIN: 'https://honeybeeherb.com', WRITES_ENABLED: false }]
});

const isApproved = ifElse({
  version: 2.2,
  config: {
    name: 'Approved to Publish?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [
          { leftValue: expr("{{ $('Publish Webhook').item.json.body.event.value.label.text }}"), operator: { type: 'string', operation: 'equals' }, rightValue: expr("{{ $('Config').first().json.APPROVE_LABEL }}") },
          { leftValue: expr("{{ $('Publish Webhook').item.json.body.event.columnId }}"), operator: { type: 'string', operation: 'equals' }, rightValue: expr("{{ $('Config').first().json.STATUS_COLUMN_ID }}") }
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
  config: { name: 'Ignore (Not Approved)', parameters: {}, position: [1100, 720] },
  output: [{}]
});

const loadDraft = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Load Draft Row',
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'id', value: '6Mhqj0HAL9Hgxfpn' },
      matchType: 'allConditions',
      filters: {
        conditions: [
          { keyName: 'monday_item_id', condition: 'eq', keyValue: expr("{{ $('Publish Webhook').item.json.body.event.pulseId }}") },
          { keyName: 'stage', condition: 'eq', keyValue: 'draft' }
        ]
      },
      returnAll: false,
      limit: 1
    },
    position: [1100, 520]
  },
  output: [{ monday_item_id: '123', post_url: 'https://honeybeeherb.com/blogs/news/example-post', json_output: '{}' }]
});

const parseDraft = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse Draft',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const row = $input.first() ? $input.first().json : {};
let d = {};
try { d = JSON.parse(row.json_output || '{}'); } catch (e) { d = {}; }
const postUrl = row.post_url || '';
let blogHandle = '';
let articleHandle = '';
const idx = postUrl.indexOf('/blogs/');
if (idx !== -1) {
  const rest = postUrl.slice(idx + 7).split('#')[0].split('?')[0];
  const parts = rest.split('/').filter(function (p) { return p.length > 0; });
  blogHandle = parts[0] || '';
  articleHandle = parts[1] || '';
}
return [{ json: {
  monday_item_id: String(row.monday_item_id || $('Publish Webhook').first().json.body.event.pulseId || ''),
  post_url: postUrl,
  blog_handle: blogHandle,
  article_handle: articleHandle,
  title: d.title || '',
  meta_description: d.meta_description || '',
  faq: Array.isArray(d.faq) ? d.faq : [],
  article_html: d.article_html || '',
  verdict: d.verdict || ''
}, pairedItem: { item: 0 } }];`
    },
    position: [1320, 520]
  },
  output: [{ monday_item_id: '123', post_url: 'https://honeybeeherb.com/blogs/news/example-post', blog_handle: 'news', article_handle: 'example-post', title: 'Title', meta_description: 'Meta', faq: [], article_html: '<h2>Answer</h2>', verdict: 'pass' }]
});

const fetchBlogs = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch Shopify Blogs',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'GET',
      url: expr("{{ 'https://' + $('Config').first().json.SHOPIFY_STORE_DOMAIN + '/admin/api/' + $('Config').first().json.SHOPIFY_API_VERSION + '/blogs.json' }}"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'shopifyAccessTokenApi',
      options: { response: { response: { neverError: true } } }
    },
    credentials: { shopifyAccessTokenApi: newCredential('Shopify (HBH)') },
    position: [1540, 520]
  },
  output: [{ blogs: [{ id: 111, handle: 'news' }] }]
});

const findArticle = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Find Shopify Article',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'GET',
      url: expr("{{ 'https://' + $('Config').first().json.SHOPIFY_STORE_DOMAIN + '/admin/api/' + $('Config').first().json.SHOPIFY_API_VERSION + '/blogs/' + ($('Fetch Shopify Blogs').item.json.blogs || []).filter(b => b.handle === $('Parse Draft').item.json.blog_handle).map(b => b.id)[0] + '/articles.json?handle=' + $('Parse Draft').item.json.article_handle + '&limit=1' }}"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'shopifyAccessTokenApi',
      options: { response: { response: { neverError: true } } }
    },
    credentials: { shopifyAccessTokenApi: newCredential('Shopify (HBH)') },
    position: [1760, 520]
  },
  output: [{ articles: [{ id: 222, handle: 'example-post', title: 'Example Post', body_html: '<p>Old body.</p>' }] }]
});

const backupRow = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Backup Current Article',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: { __rl: true, mode: 'id', value: '6Mhqj0HAL9Hgxfpn' },
      matchType: 'allConditions',
      filters: {
        conditions: [
          { keyName: 'monday_item_id', condition: 'eq', keyValue: expr("{{ $('Parse Draft').item.json.monday_item_id }}") },
          { keyName: 'stage', condition: 'eq', keyValue: 'backup' }
        ]
      },
      columns: {
        mappingMode: 'defineBelow',
        value: {
          monday_item_id: expr("{{ $('Parse Draft').item.json.monday_item_id }}"),
          stage: 'backup',
          version: 1,
          post_url: expr("{{ $('Parse Draft').item.json.post_url }}"),
          json_output: expr("{{ JSON.stringify({ blog_id: (($('Fetch Shopify Blogs').item.json.blogs || []).filter(b => b.handle === $('Parse Draft').item.json.blog_handle).map(b => b.id)[0] || ''), article: (($('Find Shopify Article').item.json.articles || [])[0] || {}) }) }}"),
          draft_html: expr("{{ (($('Find Shopify Article').item.json.articles || [])[0] || {}).body_html || '' }}"),
          tokens_total: 0,
          model: 'backup',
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
    position: [1980, 520]
  },
  output: [{ monday_item_id: '123' }]
});

const assemblePayload = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Assemble Publish Payload',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const d = $('Parse Draft').first().json;
const cfg = $('Config').first().json;
const blogs = ($('Fetch Shopify Blogs').first().json.blogs) || [];
const blog = blogs.filter(function (b) { return b.handle === d.blog_handle; })[0] || {};
const blogId = blog.id || '';
const articles = ($('Find Shopify Article').first().json.articles) || [];
const article = articles[0] || {};
const articleId = article.id || '';
const title = String(d.title || article.title || '');
const meta = String(d.meta_description || '');
const faq = Array.isArray(d.faq) ? d.faq : [];
let bodyHtml = String(d.article_html || '');
if (faq.length) {
  let faqHtml = '<h2>Frequently Asked Questions</h2>';
  for (const f of faq) { faqHtml += '<h3>' + String(f.q || '') + '</h3><p>' + String(f.a || '') + '</p>'; }
  bodyHtml += faqHtml;
}
const graph = [{ '@context': 'https://schema.org', '@type': 'Article', headline: title, description: meta, mainEntityOfPage: d.post_url }];
if (faq.length) {
  graph.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(function (f) { return { '@type': 'Question', name: String(f.q || ''), acceptedAnswer: { '@type': 'Answer', text: String(f.a || '') } }; }) });
}
const jsonLd = JSON.stringify(graph);
const ogTags = {
  'og:title': title,
  'og:description': meta,
  'og:url': d.post_url,
  'og:type': 'article',
  'twitter:card': 'summary_large_image',
  'twitter:title': title,
  'twitter:description': meta
};
const metafields = [
  { namespace: 'global', key: 'title_tag', value: title, type: 'single_line_text_field' },
  { namespace: 'global', key: 'description_tag', value: meta, type: 'single_line_text_field' },
  { namespace: 'custom', key: 'structured_data', value: jsonLd, type: 'multi_line_text_field' },
  { namespace: 'custom', key: 'social_meta', value: JSON.stringify(ogTags), type: 'multi_line_text_field' }
];
const articlePayload = { id: articleId, title: title, body_html: bodyHtml };
if (articleId) { articlePayload.metafields = metafields; }
function simpleHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) % 2147483647; }
  return String(h) + '-' + s.length;
}
return [{ json: {
  monday_item_id: d.monday_item_id,
  post_url: d.post_url,
  blog_id: blogId,
  article_id: articleId,
  put_url: 'https://' + cfg.SHOPIFY_STORE_DOMAIN + '/admin/api/' + cfg.SHOPIFY_API_VERSION + '/blogs/' + blogId + '/articles/' + articleId + '.json',
  get_url: 'https://' + cfg.SHOPIFY_STORE_DOMAIN + '/admin/api/' + cfg.SHOPIFY_API_VERSION + '/blogs/' + blogId + '/articles/' + articleId + '.json',
  article_payload: { article: articlePayload },
  body_hash: simpleHash(bodyHtml),
  json_ld: jsonLd,
  og_tags: ogTags,
  writes_enabled: !!cfg.WRITES_ENABLED,
  can_publish: !!(blogId && articleId)
}, pairedItem: { item: 0 } }];`
    },
    position: [2200, 520]
  },
  output: [{ monday_item_id: '123', article_id: 222, put_url: 'https://honeybeeherb.myshopify.com/admin/api/2025-10/blogs/111/articles/222.json', body_hash: 'abc-123', writes_enabled: false, can_publish: true }]
});

const canPublish = ifElse({
  version: 2.2,
  config: {
    name: 'Writes Enabled and Resolvable?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [
          { leftValue: expr('{{ $json.writes_enabled }}'), operator: { type: 'boolean', operation: 'true', singleValue: true } },
          { leftValue: expr('{{ $json.can_publish }}'), operator: { type: 'boolean', operation: 'true', singleValue: true } }
        ],
        combinator: 'and'
      }
    },
    position: [2420, 520]
  }
});

const putArticle = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Update Shopify Article',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'PUT',
      url: expr("{{ $('Assemble Publish Payload').item.json.put_url }}"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'shopifyAccessTokenApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr("{{ $('Assemble Publish Payload').item.json.article_payload }}"),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { shopifyAccessTokenApi: newCredential('Shopify (HBH)') },
    position: [2640, 420]
  },
  output: [{ article: { id: 222, body_html: '<h2>Answer</h2>' } }]
});

const verifyArticle = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Verify Published Article',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 5000,
    parameters: {
      method: 'GET',
      url: expr("{{ $('Assemble Publish Payload').item.json.get_url }}"),
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'shopifyAccessTokenApi',
      options: { response: { response: { neverError: true } } }
    },
    credentials: { shopifyAccessTokenApi: newCredential('Shopify (HBH)') },
    position: [2860, 420]
  },
  output: [{ article: { id: 222, body_html: '<h2>Answer</h2>' } }]
});

const markPublished = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Published Update',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const cfg = $('Config').first().json;
const ap = $('Assemble Publish Payload').first().json;
const back = $('Verify Published Article').first().json || {};
const live = (back.article && back.article.body_html) ? String(back.article.body_html) : '';
function simpleHash(s) { let h = 0; for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) % 2147483647; } return String(h) + '-' + s.length; }
const liveHash = simpleHash(live);
const match = liveHash === ap.body_hash;
let CID = {};
try { CID = JSON.parse(cfg.COLUMN_IDS_JSON || '{}'); } catch (e) { CID = {}; }
const cols = {};
if (CID.pipeline_status) cols[CID.pipeline_status] = { label: cfg.PUBLISHED_LABEL || 'Published' };
if (CID.published_at) cols[CID.published_at] = { date: $now.toFormat('yyyy-MM-dd') };
if (CID.published_url) cols[CID.published_url] = { url: ap.post_url, text: ap.post_url };
const body = ('Published to Shopify. Body diff match: ' + match + '. Live URL: ' + ap.post_url + '. Schema recommendation (JSON-LD) stored in article metafield custom.structured_data.').slice(0, 1900);
const writeGql = 'mutation ($boardId: ID!, $itemId: ID!, $cols: JSON!, $body: String!) { change: change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $cols) { id } note: create_update(item_id: $itemId, body: $body) { id } }';
return [{ json: {
  monday_item_id: ap.monday_item_id,
  board_id: cfg.MONDAY_BOARD_ID,
  cols_json: JSON.stringify(cols),
  update_body: body,
  diff_match: match,
  write_gql: writeGql
}, pairedItem: { item: 0 } }];`
    },
    position: [3080, 420]
  },
  output: [{ monday_item_id: '123', board_id: '', cols_json: '{}', update_body: 'Published.', diff_match: true, write_gql: 'mutation ...' }]
});

const postPublished = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Set Monday Published',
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
      jsonBody: expr('{{ { "query": $(\'Build Published Update\').item.json.write_gql, "variables": { "boardId": $(\'Build Published Update\').item.json.board_id, "itemId": $(\'Build Published Update\').item.json.monday_item_id, "cols": $(\'Build Published Update\').item.json.cols_json, "body": $(\'Build Published Update\').item.json.update_body } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') },
    position: [3300, 420]
  },
  output: [{ data: { change: { id: '123' } } }]
});

const dryRunNote = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Monday Dry-Run Note',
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
      jsonBody: expr('{{ { "query": "mutation ($itemId: ID!, $body: String!) { create_update(item_id: $itemId, body: $body) { id } }", "variables": { "itemId": $(\'Assemble Publish Payload\').item.json.monday_item_id, "body": ("PUBLISH SKIPPED. writes_enabled=" + $(\'Assemble Publish Payload\').item.json.writes_enabled + ", can_publish=" + $(\'Assemble Publish Payload\').item.json.can_publish + " (blog_id=" + $(\'Assemble Publish Payload\').item.json.blog_id + ", article_id=" + $(\'Assemble Publish Payload\').item.json.article_id + "). Backup stored; no live write performed.") } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') },
    position: [2640, 700]
  },
  output: [{ data: { create_update: { id: '999' } } }]
});

export default workflow('blog-recovery-wf3-publish', 'Blog Recovery — WF-3 Publish')
  .add(webhookNode)
  .to(isChallenge
    .onTrue(respondChallenge)
    .onFalse(respondAck
      .to(config)
      .to(isApproved
        .onTrue(loadDraft
          .to(parseDraft)
          .to(fetchBlogs)
          .to(findArticle)
          .to(backupRow)
          .to(assemblePayload)
          .to(canPublish
            .onTrue(putArticle.to(verifyArticle).to(markPublished).to(postPublished))
            .onFalse(dryRunNote)))
        .onFalse(ignore))));
