'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const missing = {
  code: 'PGRST205',
  message: "Could not find the table 'public.sms_history' in the schema cache"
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
  let selectResult = opts.selectResult || { data: [], error: null };
  let session = opts.session === undefined ? { user: { id: 'team' } } : opts.session;
  let n = 0;
  const saved = [];
  const document = {
    getElementById: function (id) {
      if (!saved[id]) {
        saved[id] = { id: id, innerHTML: '', value: '', addEventListener: function () {} };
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
    parseInt: parseInt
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
          return {
            upsert: function (rows, options) {
              calls.push({ op: 'upsert', table: table, rows: JSON.parse(JSON.stringify(rows)), options: options });
              return Promise.resolve({ error: upsertError });
            },
            insert: function (rows) {
              calls.push({ op: 'insert', table: table, rows: rows });
              return Promise.resolve({ error: upsertError });
            },
            select: function () { return this; },
            order: function () { return this; },
            limit: function () { return Promise.resolve(selectResult); },
            range: function () { return Promise.resolve(selectResult); }
          };
        }
      };
    }
  };
  context.window.document = document;
  context.window.localStorage = localStorage;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'sms-history.js'), 'utf8'), context);
  return {
    api: context.SmsHistory,
    calls: calls,
    store: store,
    html: function () { return document.getElementById('smsHistoryBody').innerHTML; },
    setUpsertError: function (err) { upsertError = err; },
    setSelect: function (res) { selectResult = res; },
    setSession: function (value) { session = value; }
  };
}

function entry(label) {
  return {
    audience: 'student',
    course: 'real',
    label: label,
    channel: 'sms',
    body: '본문',
    recipients: [],
    sentCount: 1,
    failed: []
  };
}

function outboxOf(h) {
  return JSON.parse(h.store.rm_sms_history_outbox || '[]');
}

async function queuedWhileMissing() {
  const h = boot({ upsertError: missing, selectResult: { data: null, error: missing } });
  const first = JSON.parse(JSON.stringify(await h.api.record(entry('1주 전 영상'))));
  const second = JSON.parse(JSON.stringify(await h.api.record(entry('하루 전'))));
  assert.deepStrictEqual(first, { queued: true });
  assert.deepStrictEqual(second, { queued: true });
  const queued = outboxOf(h);
  assert.strictEqual(queued.length, 2);
  assert.notStrictEqual(queued[0].id, queued[1].id);
  assert.ok(h.calls.length >= 2);
  h.calls.forEach(function (call) {
    assert.strictEqual(call.op, 'upsert');
    assert.strictEqual(call.table, 'sms_history');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(call.options)), { onConflict: 'id', ignoreDuplicates: true });
    call.rows.forEach(function (row) {
      assert.ok(row.id);
      assert.strictEqual(row.pending, undefined);
    });
  });
  const html = h.html();
  assert.ok(html.indexOf('1주 전 영상') !== -1);
  assert.ok(html.indexOf('하루 전') !== -1);
  assert.ok(html.indexOf('이 기기') !== -1);
  assert.ok(html.indexOf('아직 보낸 기록이 없습니다') === -1);
  assert.ok(html.indexOf('이 기기에 아직 올리지 못한 기록 2건') !== -1);
  return { h: h, ids: queued.map(function (row) { return row.id; }) };
}

(async function () {
  const held = await queuedWhileMissing();
  const ids = held.ids.slice();
  held.h.setUpsertError(null);
  held.h.setSelect({
    data: ids.map(function (id, i) {
      return {
        id: id,
        sent_at: '2026-12-06T0' + i + ':00:00.000Z',
        audience: 'student',
        course: 'real',
        label: i ? '하루 전' : '1주 전 영상',
        channel: 'sms',
        body: '본문',
        recipients: [],
        sent_count: 1,
        failed: []
      };
    }),
    error: null
  });
  await held.h.api.refresh();
  assert.deepStrictEqual(outboxOf(held.h), []);
  const uploadedIds = [];
  held.h.calls.forEach(function (call) {
    call.rows.forEach(function (row) { uploadedIds.push(row.id); });
  });
  ids.forEach(function (id) {
    assert.strictEqual(uploadedIds.filter(function (got) { return got === id; }).length >= 1, true);
  });
  const again = held.h.calls.length;
  held.h.store.rm_sms_history_outbox = JSON.stringify(ids.map(function (id) {
    return { id: id, sent_at: '2026-12-06T00:00:00.000Z', audience: 'student', course: 'real', label: '1주 전 영상', channel: 'sms', body: '본문', recipients: [], sent_count: 1, failed: [] };
  }));
  await held.h.api.refresh();
  const retryIds = [];
  held.h.calls.slice(again).forEach(function (call) {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(call.options)), { onConflict: 'id', ignoreDuplicates: true });
    call.rows.forEach(function (row) { retryIds.push(row.id); });
  });
  assert.deepStrictEqual(retryIds.sort(), ids.slice().sort());
  assert.deepStrictEqual(outboxOf(held.h), []);
  assert.ok(held.h.html().indexOf('아직 보낸 기록이 없습니다') === -1);

  const offline = boot({ session: null });
  const started = Date.now();
  const queued = await offline.api.record(entry('등록 전'));
  assert.ok(Date.now() - started < 1000);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(queued)), { queued: true });
  assert.strictEqual(outboxOf(offline).length, 1);
  assert.strictEqual(offline.calls.length, 0);
  assert.ok(offline.html().indexOf('기다리는 기록 1건') !== -1);

  const receipt = fs.readFileSync(path.join(root, '영수증.html'), 'utf8');
  assert.ok(receipt.indexOf('sms-history.js?v=5') !== -1);
  assert.ok(receipt.indexOf('catch (eHist)') !== -1);
  const sql = fs.readFileSync(path.join(root, 'sms-history.sql'), 'utf8');
  assert.ok(sql.indexOf('create table if not exists public.sms_history') !== -1);
  assert.ok(sql.indexOf('sms_history_sent_at_idx') !== -1);
  assert.ok(sql.indexOf('revoke all on table public.sms_history from anon') !== -1);
  assert.strictEqual(sql.indexOf('0507'), -1);
  console.log('ok sms-history');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
