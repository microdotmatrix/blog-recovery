import { workflow, node, trigger, ifElse, expr, newCredential } from '@n8n/workflow-sdk';

const onError = trigger({
  type: 'n8n-nodes-base.errorTrigger',
  version: 1,
  config: { name: 'On Workflow Error', position: [240, 300] },
  output: [{
    execution: { id: '123', url: 'https://n8n.local/execution/123', error: { message: 'Example error' }, lastNodeExecuted: 'Fetch GSC Current' },
    workflow: { id: 'wf1', name: 'WF-1 Catalog Triage' }
  }]
});

const buildRecord = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Error Record',
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode: `const items = $input.all();
const src = items.length ? items[0].json : {};
const exec = src.execution || {};
const wf = src.workflow || {};
const err = exec.error || src.error || {};
const errMsg = (err && (err.message || err.description)) ? String(err.message || err.description) : 'Unknown error';
const lastNode = exec.lastNodeExecuted || src.lastNodeExecuted || '';
let itemId = '';
try {
  const s = JSON.stringify(src);
  const key = '"monday_item_id"';
  let idx = s.indexOf(key);
  if (idx !== -1) {
    idx += key.length;
    let out = '';
    let started = false;
    for (let i = idx; i < s.length && out.length < 24; i++) {
      const c = s[i];
      if (c >= '0' && c <= '9') { out += c; started = true; }
      else if (started) { break; }
    }
    itemId = out;
  }
} catch (e) {}
const payload = JSON.stringify({
  workflowId: wf.id || '',
  executionId: exec.id || '',
  executionUrl: exec.url || '',
  lastNode: lastNode,
  error: errMsg
}).slice(0, 8000);
const evaluation = ('[' + (wf.name || 'unknown') + '] ' + lastNode + ': ' + errMsg).slice(0, 500);
const gql = 'mutation ($itemId: ID!, $body: String!) { create_update (item_id: $itemId, body: $body) { id } }';
return [{ json: {
  workflow_name: wf.name || 'unknown',
  success: false,
  evaluation: evaluation,
  payload: payload,
  monday_item_id: itemId,
  gql: gql
} }];`
    },
    position: [460, 300]
  },
  output: [{ workflow_name: 'WF-1 Catalog Triage', success: false, evaluation: '[WF-1 Catalog Triage] Fetch GSC Current: Example error', payload: '{}', monday_item_id: '', gql: 'mutation ...' }]
});

const logToTable = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Log to Execution Log',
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
    position: [680, 300]
  },
  output: [{ id: 1, createdAt: '2026-07-12T00:00:00.000Z' }]
});

const hasMondayItem = ifElse({
  version: 2.2,
  config: {
    name: 'Has Monday Item?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{
          leftValue: expr("{{ $('Build Error Record').item.json.monday_item_id }}"),
          operator: { type: 'string', operation: 'notEmpty' },
          rightValue: ''
        }],
        combinator: 'and'
      }
    },
    position: [900, 300]
  }
});

const notifyMonday = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Post Error Comment to Monday',
    onError: 'continueRegularOutput',
    parameters: {
      method: 'POST',
      url: 'https://api.monday.com/v2',
      authentication: 'predefinedCredentialType',
      nodeCredentialType: 'mondayComApi',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ { "query": $(\'Build Error Record\').item.json.gql, "variables": { "itemId": $(\'Build Error Record\').item.json.monday_item_id, "body": $(\'Build Error Record\').item.json.evaluation } } }}'),
      options: { response: { response: { neverError: true } } }
    },
    credentials: { mondayComApi: newCredential('Monday.com') }
  },
  output: [{ data: { create_update: { id: '999' } } }]
});

const noItemContext = node({
  type: 'n8n-nodes-base.noOp',
  version: 1,
  config: { name: 'No Item Context', parameters: {}, position: [1120, 420] },
  output: [{}]
});

export default workflow('blog-recovery-error-handler', 'Blog Recovery — Error Handler')
  .add(onError)
  .to(buildRecord)
  .to(logToTable)
  .to(hasMondayItem
    .onTrue(notifyMonday)
    .onFalse(noItemContext));
