'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const missing = {
  code: 'PGRST205',
  message: "Could not find the table 'public.issue_history' in the schema cache"
};

function boot(opts) {
  opts = opts || {};
  const store = {};
  const localStorage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  };
  const calls = [];
  let upsertError = opts.upsertError || null;
  let deleteError = opts.deleteError || null;
  let updateError = opts.updateError || null;
  let selectResult = opts.selectResult || { data: [], error: null };
  let missingDeletedAt = !!opts.missingDeletedAt;
  let lastSelect = '';
  let session = opts.session === undefined ? { user: { id: 'team' } } : opts.session;
  let n = 0;
  const saved = [];
  const document = {
    getElementById: function (id) {
      if (!saved[id]) {
        saved[id] = {
          id: id,
          innerHTML: '',
          value: '',
          addEventListener: function () {},
          querySelector: function () { return null; }
        };
      }
      return saved[id];
    },
    createElement: function () { return {}; },
    head: { appendChild: function () {} }
  };
  const context = {
    document: document,
    localStorage: localStorage,
    crypto: {
      randomUUID: function () {
        n += 1;
        return '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
      }
    },
    console: console,
    Promise: Promise,
    Date: Date,
    JSON: JSON,
    Math: Math,
    String: String,
    parseInt: parseInt,
    Object: Object,
    Array: Array
  };
  context.window = context;
  context.window.supabase = {
    createClient: function () {
      return {
        auth: {
          getSession: function () { return Promise.resolve({ data: { session: session } }); },
          signInWithPassword: function () { return Promise.resolve({ error: null }); },
          signOut: function () { return Promise.resolve({}); }
        },
        from: function (table) {
          const api = {
            upsert: function (rows, options) {
              calls.push({ op: 'upsert', table: table, rows: JSON.parse(JSON.stringify(rows)), options: options });
              return Promise.resolve({ error: upsertError });
            },
            insert: function (rows) {
              calls.push({ op: 'insert', table: table, rows: rows });
              return Promise.resolve({ error: upsertError });
            },
            delete: function () {
              return {
                in: function (col, ids) {
                  calls.push({ op: 'delete', table: table, col: col, ids: ids.slice() });
                  return Promise.resolve({ error: deleteError });
                }
              };
            },
            update: function (patch) {
              return {
                eq: function (col, id) {
                  calls.push({ op: 'update', table: table, patch: patch, col: col, id: id });
                  if (missingDeletedAt) {
                    return Promise.resolve({ error: { code: '42703', message: 'column issue_history.deleted_at does not exist' } });
                  }
                  return Promise.resolve({ error: updateError });
                }
              };
            },
            select: function (cols) { lastSelect = String(cols || ''); return api; },
            order: function () { return api; },
            limit: function () {
              if (missingDeletedAt && lastSelect.indexOf('deleted_at') !== -1) {
                return Promise.resolve({ data: null, error: { code: '42703', message: 'column issue_history.deleted_at does not exist' } });
              }
              return Promise.resolve(selectResult);
            }
          };
          return api;
        }
      };
    }
  };
  context.window.document = document;
  context.window.localStorage = localStorage;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'issue-history.js'), 'utf8'), context);
  return {
    api: context.IssueHistory,
    calls: calls,
    store: store,
    html: function (id) { return document.getElementById(id || 'receiptIssueHistoryBody').innerHTML; },
    setUpsertError: function (err) { upsertError = err; },
    setSelect: function (res) { selectResult = res; },
    setSession: function (value) { session = value; },
    setMissingDeletedAt: function (value) { missingDeletedAt = !!value; }
  };
}

function receiptEntry(name) {
  return {
    kind: 'receipt',
    action: 'print',
    center: 'incheon',
    org_id: 'incheon',
    title: '8-session pass (80 min)',
    recipient: name,
    issue_date: '2026-11-18',
    doc_no: 'RMI-20261118',
    amount: '340,000',
    snapshot: {
      orgId: 'incheon',
      clientName: name,
      svcName: '8-session pass (80 min)',
      amount: '340,000',
      rrn: 'should-not-store',
      docAccount: 'should-not-store'
    }
  };
}

function outboxOf(h) {
  return JSON.parse(h.store.rm_issue_history_outbox || '[]');
}
function cacheOf(h) {
  return JSON.parse(h.store.rm_issue_history_cache || '[]');
}

async function queuedWhileMissing() {
  const h = boot({ upsertError: missing, selectResult: { data: null, error: missing } });
  h.api.mount('receiptIssueHistoryBody', { kinds: ['receipt'], reissue: true, orgFilter: true });
  const first = JSON.parse(JSON.stringify(await h.api.record(receiptEntry('홍성은'))));
  const second = JSON.parse(JSON.stringify(await h.api.record({
    kind: 'certificate',
    action: 'png',
    course: 'cmt',
    title: '전신 과정',
    recipient: '김미정',
    doc_no: 'CMT-2026-0001',
    snapshot: { hours: '48 hours', name: '김미정' }
  })));
  assert.strictEqual(first.queued, true);
  assert.strictEqual(second.queued, true);
  const queued = outboxOf(h);
  assert.strictEqual(queued.length, 2);
  assert.notStrictEqual(queued[0].id, queued[1].id);
  assert.ok(h.calls.length >= 2);
  h.calls.forEach(function (call) {
    if (call.op !== 'upsert') return;
    assert.strictEqual(call.table, 'issue_history');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(call.options)), { onConflict: 'id', ignoreDuplicates: true });
    call.rows.forEach(function (row) {
      assert.ok(row.id);
      assert.strictEqual(row.pending, undefined);
      assert.strictEqual(row.snapshot.rrn, undefined);
      assert.strictEqual(row.snapshot.docAccount, undefined);
    });
  });
  const html = h.html();
  assert.ok(html.indexOf('홍성은') !== -1);
  assert.ok(html.indexOf('이 기기') !== -1);
  assert.ok(html.indexOf('아직 발급·저장 기록이 없습니다') === -1);
  assert.ok(html.indexOf(' · null · ') === -1);
  assert.ok(html.indexOf('undefined') === -1);
  return { h: h, ids: queued.map(function (row) { return row.id; }) };
}

(async function () {
  const built = boot().api._test.buildRow(receiptEntry('홍성은'));
  assert.strictEqual(built.kind, 'receipt');
  assert.strictEqual(built.amount, 340000);
  assert.strictEqual(built.issue_date, '2026-11-18');
  assert.strictEqual(built.snapshot.rrn, undefined);
  assert.strictEqual(built.snapshot.clientName, '홍성은');

  const held = await queuedWhileMissing();
  const ids = held.ids.slice();
  held.h.setUpsertError(null);
  held.h.setSelect({
    data: ids.map(function (id, i) {
      return {
        id: id,
        issued_at: '2026-12-21T0' + i + ':00:00.000Z',
        kind: i ? 'certificate' : 'receipt',
        center: 'incheon',
        course: i ? 'cmt' : '',
        org_id: i ? '' : 'incheon',
        title: i ? '전신 과정' : '8-session pass (80 min)',
        recipient: i ? '김미정' : '홍성은',
        issue_date: i ? null : '2026-11-18',
        doc_no: i ? 'CMT-2026-0001' : 'RMI-20261118',
        amount: i ? null : 340000,
        action: i ? 'png' : 'print',
        snapshot: {}
      };
    }),
    error: null
  });
  await held.h.api.refresh();
  assert.deepStrictEqual(outboxOf(held.h), []);
  const uploadedIds = [];
  held.h.calls.forEach(function (call) {
    if (call.op === 'upsert') call.rows.forEach(function (row) { uploadedIds.push(row.id); });
  });
  ids.forEach(function (id) {
    assert.strictEqual(uploadedIds.filter(function (got) { return got === id; }).length >= 1, true);
  });
  assert.ok(held.h.html().indexOf('홍성은') !== -1);
  assert.ok(cacheOf(held.h).length >= 1);

  const loaded = held.h.api.rows().filter(function (row) { return row.doc_no === 'RMI-20261118'; })[0];
  assert.ok(loaded);
  assert.strictEqual(loaded.recipient, '홍성은');

  await held.h.api.remove(ids[0]);
  const hideCalls = held.h.calls.filter(function (call) { return call.op === 'update' && call.patch && call.patch.deleted_at; });
  assert.ok(hideCalls.length >= 1);
  assert.strictEqual(hideCalls[hideCalls.length - 1].id, ids[0]);
  const deleteCalls = held.h.calls.filter(function (call) { return call.op === 'delete'; });
  assert.strictEqual(deleteCalls.length, 0);
  await held.h.api.restore(ids[0]);
  const restoreCalls = held.h.calls.filter(function (call) { return call.op === 'update' && call.patch && call.patch.deleted_at === null; });
  assert.ok(restoreCalls.length >= 1);

  const offline = boot({ session: null });
  offline.api.mount('receiptIssueHistoryBody', { kinds: ['receipt'] });
  const started = Date.now();
  const queued = await offline.api.record(receiptEntry('오프라인'));
  assert.ok(Date.now() - started < 1000);
  assert.strictEqual(queued.queued, true);
  assert.strictEqual(outboxOf(offline).length, 1);
  assert.strictEqual(offline.calls.length, 0);
  assert.ok(offline.html().indexOf('기다리는 기록 1건') !== -1);
  assert.ok(offline.html().indexOf('오프라인') !== -1);

  const receipt = fs.readFileSync(path.join(root, '영수증.html'), 'utf8');
  assert.ok(receipt.indexOf('issue-history.js?v=2') !== -1);
  assert.ok(receipt.indexOf('sms-history.js?v=4') !== -1);
  assert.ok(receipt.indexOf('id="btnSaveHistory"') !== -1);
  assert.ok(receipt.indexOf('id="receiptIssueHistoryBody"') !== -1);
  assert.ok(receipt.indexOf('id="certIssueHistoryBody"') !== -1);
  assert.ok(receipt.indexOf('recordReceiptHistory_') !== -1);
  assert.ok(receipt.indexOf('recordCertHistory_') !== -1);
  assert.ok(receipt.indexOf("hours: '48 hours'") !== -1);
  assert.ok(receipt.indexOf('<title>관리지원</title>') !== -1);
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(index.indexOf('href="영수증.html"') !== -1);
  assert.ok(index.indexOf('관리지원') !== -1);

  const sql = fs.readFileSync(path.join(root, 'supabase/issue-history.sql'), 'utf8');
  assert.ok(sql.indexOf('deleted_at timestamptz') !== -1);
  assert.ok(sql.indexOf('create table if not exists public.issue_history') !== -1);
  assert.ok(sql.indexOf('issue_history_issued_at_idx') !== -1);
  assert.ok(sql.indexOf('is_team_member()') !== -1);
  assert.ok(sql.indexOf('revoke all on table public.issue_history from anon') !== -1);
  assert.ok(sql.indexOf('grant select, insert, update, delete on table public.issue_history to authenticated') !== -1);
  assert.strictEqual(sql.indexOf('주민등록번호·계좌번호는 이 표에 넣지 않습니다'), sql.indexOf('주민등록번호·계좌번호는 이 표에 넣지 않습니다'));
  assert.ok(sql.indexOf('staff_private') === -1);

  const seed = fs.readFileSync(path.join(root, 'supabase/issue-history-seed.sql'), 'utf8');
  assert.ok(seed.indexOf('RMI-20261118') !== -1);
  assert.ok(seed.indexOf('RMI-20261221') !== -1);
  assert.ok(seed.indexOf('홍성은') !== -1);
  assert.ok(seed.indexOf('South of Korea') !== -1);
  assert.ok(seed.indexOf('on conflict (id) do nothing') !== -1);
  assert.ok(seed.indexOf('8-session pass (80 min)') !== -1);
  assert.ok(seed.indexOf('4-session pass (80 min)') !== -1);
  assert.ok(seed.indexOf('340000') !== -1);

  const issueJs = fs.readFileSync(path.join(root, 'issue-history.js'), 'utf8');
  assert.ok(issueJs.indexOf('rm_issue_history_outbox') !== -1);
  assert.ok(issueJs.indexOf('stripSensitive') !== -1);
  const cleaned = boot().api._test.stripSensitive({ clientName: '홍성은', docRrn: 'x', docAccount: 'y', nested: { rrn: 'z' } });
  assert.strictEqual(cleaned.clientName, '홍성은');
  assert.strictEqual(cleaned.docRrn, undefined);
  assert.strictEqual(cleaned.docAccount, undefined);
  assert.strictEqual(cleaned.nested.rrn, undefined);
  console.log('ok issue-history');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
