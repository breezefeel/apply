'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const missing = {
  code: 'PGRST205',
  message: "Could not find the table 'public.asset_versions' in the schema cache"
};
const missingCol = {
  code: 'PGRST204',
  message: "Could not find the 'actor' column of 'issue_history' in the schema cache"
};

function storage() {
  const store = {};
  return {
    store: store,
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; }
    }
  };
}

function bootOps(opts) {
  opts = opts || {};
  const mem = storage();
  const calls = [];
  let selectResult = opts.selectResult || { data: [], error: null };
  let writeError = opts.writeError || null;
  const saved = {};
  const document = {
    getElementById: function (id) {
      if (!saved[id]) saved[id] = { id: id, innerHTML: '', hidden: true, addEventListener: function () {}, querySelector: function () { return null; } };
      return saved[id];
    },
    createElement: function () { return {}; },
    head: { appendChild: function () {} },
    addEventListener: function () {}
  };
  const context = {
    document: document,
    localStorage: mem.localStorage,
    crypto: { randomUUID: function () { return '00000000-0000-4000-8000-000000000077'; } },
    console: console,
    Promise: Promise,
    Date: Date,
    JSON: JSON,
    Math: Math,
    String: String,
    parseInt: parseInt,
    parseFloat: parseFloat,
    Object: Object,
    Array: Array
  };
  context.window = context;
  context.window.supabase = {
    createClient: function () {
      return {
        auth: {
          getSession: function () {
            return Promise.resolve({ data: { session: opts.session === undefined ? { user: { id: 'team' } } : opts.session } });
          }
        },
        from: function (table) {
          const api = {
            select: function () { return api; },
            order: function () { return api; },
            eq: function () { return api; },
            limit: function () { return Promise.resolve(selectResult); },
            update: function (patch) {
              calls.push({ op: 'update', table: table, patch: patch });
              return { eq: function () { return Promise.resolve({ error: writeError }); } };
            },
            upsert: function (row) {
              calls.push({ op: 'upsert', table: table, row: row });
              return Promise.resolve({ error: writeError });
            },
            insert: function (row) {
              calls.push({ op: 'insert', table: table, row: row });
              return Promise.resolve({ error: writeError });
            }
          };
          return api;
        }
      };
    }
  };
  context.window.document = document;
  context.window.localStorage = mem.localStorage;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'ops-track.js'), 'utf8'), context);
  return { api: context.OpsTrack, calls: calls, store: mem.store, html: function (id) { return document.getElementById(id).innerHTML; } };
}

function bootIssue() {
  const mem = storage();
  const calls = [];
  let n = 0;
  const saved = {};
  const document = {
    getElementById: function (id) {
      if (!saved[id]) saved[id] = { id: id, innerHTML: '', value: '', addEventListener: function () {}, querySelector: function () { return null; } };
      return saved[id];
    },
    createElement: function () { return {}; },
    head: { appendChild: function () {} }
  };
  const context = {
    document: document,
    localStorage: mem.localStorage,
    crypto: { randomUUID: function () { n += 1; return '00000000-0000-4000-8000-' + String(n).padStart(12, '0'); } },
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
        auth: { getSession: function () { return Promise.resolve({ data: { session: { user: { id: 'team' } } } }); } },
        from: function () {
          const api = {
            upsert: function (rows) {
              calls.push({ op: 'upsert', rows: JSON.parse(JSON.stringify(rows)) });
              return Promise.resolve({ error: null });
            },
            insert: function () { return Promise.resolve({ error: null }); },
            update: function (patch) {
              return {
                eq: function (col, id) {
                  calls.push({ op: 'update', patch: patch, id: id });
                  if (patch && patch.actor && calls.filter(function (c) { return c.op === 'update' && c.patch && c.patch.actor; }).length === 1) {
                    return Promise.resolve({ error: missingCol });
                  }
                  return Promise.resolve({ error: null });
                }
              };
            },
            delete: function () { return { in: function () { return Promise.resolve({ error: null }); } }; },
            select: function (cols) { api._cols = cols; return api; },
            order: function () { return api; },
            limit: function () {
              if (String(api._cols || '').indexOf('actor') !== -1 && !calls._actorSelect) {
                calls._actorSelect = true;
                return Promise.resolve({ data: null, error: missingCol });
              }
              return Promise.resolve({ data: [], error: null });
            }
          };
          return api;
        }
      };
    }
  };
  context.window.document = document;
  context.window.localStorage = mem.localStorage;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'issue-history.js'), 'utf8'), context);
  return { api: context.IssueHistory, calls: calls, store: mem.store, html: function () { return document.getElementById('receiptIssueHistoryBody').innerHTML; } };
}

function bootSms() {
  const mem = storage();
  const calls = [];
  const saved = {};
  const document = {
    getElementById: function (id) {
      if (!saved[id]) saved[id] = { id: id, innerHTML: '', addEventListener: function () {} };
      return saved[id];
    },
    createElement: function () { return {}; },
    head: { appendChild: function () {} }
  };
  const context = {
    document: document,
    localStorage: mem.localStorage,
    crypto: { randomUUID: function () { return '00000000-0000-4000-8000-000000000066'; } },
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
        auth: { getSession: function () { return Promise.resolve({ data: { session: null } }); } },
        from: function () {
          return {
            update: function (patch) {
              calls.push({ op: 'update', patch: patch });
              return { eq: function () { return Promise.resolve({ error: missingCol }); } };
            },
            upsert: function () { return Promise.resolve({ error: null }); },
            select: function () { return this; },
            order: function () { return this; },
            limit: function () { return Promise.resolve({ data: [], error: null }); },
            range: function () { return Promise.resolve({ data: [], error: null }); }
          };
        }
      };
    }
  };
  context.window.document = document;
  context.window.localStorage = mem.localStorage;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'sms-history.js'), 'utf8'), context);
  return { api: context.SmsHistory, calls: calls, store: mem.store, html: function () { return document.getElementById('smsHistoryBody').innerHTML; } };
}

(async function () {
  const ops = bootOps({ session: null }).api._test;
  const merged = ops.mergeWorkLog({
    sms: [
      { id: 's1', sent_at: '2026-12-20T01:00:00.000Z', course: 'yaksu', label: '재등록', body: '66만원', recipients: [{ name: '김민수' }], actor: '운영이', work_status: 'draft' },
      { id: 's2', sent_at: '2026-12-21T03:00:00.000Z', course: 'incheon', label: '미예약 안내', body: '예약', recipients: [{ name: '박하늘' }], actor: '준규 님', work_status: 'done' }
    ],
    issues: [
      { id: 'i1', issued_at: '2026-12-21T02:00:00.000Z', kind: 'receipt', recipient: '홍성은', title: '8회', center: 'incheon', deleted_at: null, actor: '운영이', work_status: 'review' },
      { id: 'i2', issued_at: '2026-12-21T04:00:00.000Z', kind: 'price', recipient: '', title: '가격표', center: 'yaksu', deleted_at: '2026-12-21T05:00:00.000Z' }
    ],
    closes: [
      { id: 'c1', at: '2026-12-19T12:00:00', center: 'yaksu', subject: '최진옥', title: '2026-11 급여 지급 완료', detail: '지급 완료', work_status: 'done' }
    ]
  });
  assert.strictEqual(merged.length, 4);
  assert.strictEqual(merged[0].kind, 'unbooked');
  assert.strictEqual(merged[0].subject, '박하늘');
  assert.strictEqual(merged.filter(function (row) { return row.sourceId === 'i2'; }).length, 0);
  assert.strictEqual(ops.filterWorkLog(merged, { kind: 'payroll' }).map(function (row) { return row.subject; }).join(','), '최진옥');
  assert.strictEqual(ops.filterWorkLog(merged, { center: 'incheon' }).map(function (row) { return row.kind; }).sort().join(','), 'issue,unbooked');
  assert.strictEqual(ops.filterWorkLog(merged, { q: '홍성은' })[0].source, 'issue');
  assert.strictEqual(ops.filterWorkLog(merged, { kind: 'sms', center: 'yaksu', q: '김민수' }).length, 1);

  const closes = ops.closeEvents({
    people: [{ id: 'p-choi', name: '최진옥', rrn: 'secret-rrn', account: 'secret-account' }],
    buckets: { tree: { pays: [{ pid: 'p-choi', ym: '2026-11', amount: 1000 }] }, incheon: { pays: [] }, other: { pays: [] } },
    monthClose: { '2026-11': { staff: { 'p-choi': { paid: true, paidAt: '2026-12-10' } }, withhold: { done: true, doneAt: '2026-12-11' }, simple: {}, wetax: {} } }
  });
  assert.strictEqual(closes.length, 2);
  assert.strictEqual(closes[0].center, 'yaksu');
  assert.strictEqual(JSON.stringify(closes).indexOf('secret'), -1);

  const card = {
    sigPrice: '12.5만원',
    programs: [{ rows: [{ total: '8.5만원', unit: '회당 8.25만원' }, { total: '66만원', unit: '' }] }]
  };
  const same = ops.detectPriceDrift(card, [{ source: 'faq', label: '약수 상담 FAQ', text: '50분 1회 8만 5천원\n주 2회 8회 66만원\n시그니처 1회 12만 5천원' }]);
  assert.strictEqual(same.length, 0);
  const drift = ops.detectPriceDrift(card, [{ source: 'sms', label: '재등록 문자', text: '50분 1회 9만원' }]);
  assert.strictEqual(drift.length, 1);
  assert.strictEqual(drift[0].won, 90000);
  assert.ok(drift[0].label.indexOf('문자') !== -1);

  const localDocs = {
    people: [{ id: 'p-choi', name: '최진옥', rrn: '900101-1234567', account: '110-222', bank: '국민', phone: '010' }],
    buckets: { tree: { pays: [{ pid: 'p-choi', ym: '2026-11', amount: 800000, desc: '11월' }] }, incheon: { pays: [] }, other: { pays: [] } },
    monthClose: {}
  };
  const remoteDocs = {
    people: [{ id: 'p-choi', name: '최진옥', rrn: 'should-not-compare', account: 'should-not-compare' }],
    buckets: { tree: { pays: [{ pid: 'p-choi', ym: '2026-11', amount: 900000, desc: '11월' }] }, incheon: { pays: [] }, other: { pays: [] } },
    monthClose: {}
  };
  const diff = ops.diffPayroll(localDocs, remoteDocs);
  assert.strictEqual(diff.same, false);
  assert.strictEqual(diff.rows[0].name, '최진옥');
  assert.strictEqual(diff.rows[0].local, 800000);
  assert.strictEqual(diff.rows[0].remote, 900000);
  assert.strictEqual(ops.payrollDecision(localDocs, remoteDocs, null).action, 'ask');
  assert.strictEqual(ops.payrollDecision(localDocs, localDocs, null).action, 'keep');
  const fpApi = bootOps({ session: null }).api;
  const emptyDocs = {
    people: localDocs.people,
    buckets: { tree: { pays: [] }, incheon: { pays: [] }, other: { pays: [] } },
    monthClose: {}
  };
  assert.strictEqual(fpApi.payrollDecision(localDocs, remoteDocs, { fingerprint: fpApi.payrollFingerprint(emptyDocs) }).action, 'ask');
  assert.strictEqual(fpApi.payrollDecision(localDocs, remoteDocs, { fingerprint: fpApi.payrollFingerprint(localDocs) }).action, 'apply-remote');
  assert.strictEqual(fpApi.payrollDecision(localDocs, remoteDocs, { fingerprint: fpApi.payrollFingerprint(remoteDocs) }).action, 'push-local');

  const snap = fpApi.makePayrollSnapshot(localDocs, { source: 'sheet', note: '시트 저장 전' });
  assert.strictEqual(snap.payload.people[0].rrn, undefined);
  assert.strictEqual(snap.payload.people[0].account, undefined);
  assert.strictEqual(snap.payload.people[0].bank, undefined);
  assert.strictEqual(snap.payload.people[0].phone, undefined);
  assert.strictEqual(snap.payload.people[0].name, '최진옥');
  assert.strictEqual(snap.payload.buckets.tree.pays[0].amount, 800000);
  assert.strictEqual(JSON.stringify(snap).indexOf('900101'), -1);
  assert.strictEqual(JSON.stringify(snap).indexOf('110-222'), -1);

  const board = ops.defaultLinkBoard();
  assert.ok(board.groups.length >= 4);
  assert.strictEqual(board.groups[0].title, '회원 후기');
  assert.strictEqual(board.groups[0].items[0].name, '약수점 후기');
  assert.strictEqual(board.groups[0].items[0].href, 'https://breezefeel.github.io/drpark/review?branch=yaksu');
  assert.strictEqual(board.groups[0].items[0].copy, 'https://breezefeel.github.io/drpark/review?branch=yaksu');
  assert.strictEqual(board.groups[0].items[1].name, '인천점 후기');
  assert.strictEqual(board.groups[0].items[1].href, 'https://breezefeel.github.io/drpark/review?branch=incheon');
  assert.strictEqual(board.groups[0].items[1].copy, 'https://breezefeel.github.io/drpark/review?branch=incheon');
  assert.strictEqual(board.groups[1].items[0].name, '프로필');
  let edited = ops.addLinkItem(board, board.groups[1].id, { name: '새 안내', sub: '추가', href: 'https://example.com' });
  const added = edited.groups[1].items[edited.groups[1].items.length - 1];
  edited = ops.updateLinkItem(edited, edited.groups[1].id, added.id, { name: '고친 안내' });
  edited = ops.moveLinkItem(edited, edited.groups[1].id, added.id, -1);
  assert.strictEqual(edited.groups[1].items[edited.groups[1].items.length - 2].name, '고친 안내');
  const movedGroup = ops.moveLinkGroup(edited, edited.groups[0].id, 1);
  assert.notStrictEqual(movedGroup.groups[0].id, edited.groups[0].id);
  edited = ops.removeLinkItem(edited, edited.groups[1].id, added.id);
  assert.ok(edited.groups[1].items.every(function (item) { return item.name !== '고친 안내'; }));

  const versions = [{ id: 'a', asset_key: 'price:yaksu', version_no: 1, is_current: true }];
  assert.strictEqual(ops.nextVersionNo(versions, 'price:yaksu'), 2);
  const marked = ops.markCurrent(versions.concat([{ id: 'b', asset_key: 'price:yaksu', version_no: 2, is_current: false }]), 'price:yaksu', 'b');
  assert.strictEqual(marked.filter(function (row) { return row.is_current; })[0].id, 'b');

  const offline = bootOps({ session: null, writeError: missing });
  const savedVer = await offline.api.saveAssetVersion({ asset_key: 'price:yaksu', title: '약수 가격표', payload: card, effective_on: '2026-12-21' });
  assert.strictEqual(savedVer.local, true);
  assert.strictEqual(savedVer.row.version_no, 1);
  assert.strictEqual(savedVer.row.is_current, true);
  const listed = await offline.api.loadAssetVersions('price:yaksu');
  assert.strictEqual(listed.length, 1);
  assert.strictEqual(offline.calls.length, 0);

  const broken = bootOps({ writeError: missing });
  const linkSaved = await broken.api.saveLinkBoard(board);
  assert.strictEqual(linkSaved.local, true);
  const linkLoaded = await broken.api.loadLinkBoard();
  assert.strictEqual(linkLoaded.groups[0].items[0].name, '약수점 후기');
  assert.strictEqual(linkLoaded.groups[0].items[1].name, '인천점 후기');
  assert.strictEqual(linkLoaded.groups[1].items[0].name, '프로필');
  assert.ok(broken.calls.some(function (call) { return call.table === 'link_boards'; }));
  const snapSaved = await broken.api.rememberPayrollSnapshot(localDocs, { source: 'sheet', note: '이전' });
  assert.strictEqual(snapSaved.row.payload.people[0].rrn, undefined);
  const snaps = await broken.api.loadPayrollSnapshots();
  assert.ok(snaps.length >= 1);
  assert.strictEqual(JSON.stringify(snaps).indexOf('900101'), -1);

  const issue = bootIssue();
  issue.api.mount('receiptIssueHistoryBody', { kinds: ['receipt'] });
  await issue.api.record({ kind: 'receipt', action: 'print', recipient: '홍성은', center: 'incheon', amount: '10000', snapshot: { clientName: '홍성은', rrn: 'no' } });
  const row = issue.api.rows()[0];
  assert.strictEqual(row.actor, '운영이');
  assert.strictEqual(row.work_status, 'draft');
  assert.strictEqual(row.snapshot.actor, '운영이');
  assert.strictEqual(row.snapshot.rrn, undefined);
  await issue.api.load();
  assert.ok(issue.calls._actorSelect);
  const changed = await issue.api.setWork(row.id, { actor: '준규 님', work_status: 'review' });
  assert.strictEqual(changed.ok || changed.queued, true);
  assert.strictEqual(issue.api._test.workOf(issue.api.rows()[0]).actor, '준규 님');
  assert.strictEqual(issue.api._test.workOf(issue.api.rows()[0]).work_status, 'review');
  assert.ok(issue.html().indexOf('준규 님 확인') !== -1);
  assert.ok(issue.html().indexOf('undefined') === -1);
  const workUpdates = issue.calls.filter(function (call) { return call.op === 'update' && call.patch && call.patch.snapshot; });
  assert.ok(workUpdates.length >= 1);

  const sms = bootSms();
  sms.api._test.setRows([{ id: 'sms-1', sent_at: '2026-12-21T00:00:00.000Z', audience: 'member', course: 'yaksu', label: '미예약 안내', body: '예약', recipients: [{ name: '박하늘', phone: '01011112222' }], sent_count: 1, failed: [] }]);
  const smsChanged = await sms.api.setWork('sms-1', { actor: '준규 님', work_status: 'done' });
  assert.strictEqual(smsChanged.local || smsChanged.queued, true);
  assert.strictEqual(sms.api._test.workOf(sms.api.rows()[0]).work_status, 'done');
  assert.ok(sms.html().indexOf('완료') !== -1);
  assert.ok(sms.html().indexOf('준규 님') !== -1);
  assert.strictEqual(sms.calls.filter(function (call) { return call.op === 'update'; }).length, 0);

  const receipt = fs.readFileSync(path.join(root, '영수증.html'), 'utf8');
  assert.ok(receipt.indexOf('id="appTabLog"') !== -1);
  assert.ok(receipt.indexOf('id="panelLog"') !== -1);
  assert.ok(receipt.indexOf('id="workLogBody"') !== -1);
  assert.ok(receipt.indexOf('ops-track.js?v=2') !== -1);
  assert.ok(receipt.indexOf('https://breezefeel.github.io/drpark/review?branch=yaksu') !== -1);
  assert.ok(receipt.indexOf('https://breezefeel.github.io/drpark/review?branch=incheon') !== -1);
  assert.ok(receipt.indexOf('회원 후기') !== -1);
  assert.ok(receipt.indexOf('id="priceDriftFaq"') !== -1);
  assert.ok(receipt.indexOf('id="payrollConflict"') !== -1);
  assert.ok(receipt.indexOf('id="payrollSnapBox"') !== -1);
  assert.ok(receipt.indexOf('payrollDecision') !== -1);
  assert.ok(receipt.indexOf("hours: '48 hours'") !== -1);
  assert.ok(receipt.indexOf('<title>관리지원</title>') !== -1);
  assert.ok(receipt.indexOf('프로필') !== -1);
  assert.ok(receipt.indexOf('sms-history.js?v=5') !== -1);
  assert.ok(receipt.indexOf('issue-history.js?v=2') !== -1);
  const sql = fs.readFileSync(path.join(root, 'supabase/ops-track.sql'), 'utf8');
  assert.ok(sql.indexOf('add column if not exists actor') !== -1);
  assert.ok(sql.indexOf('add column if not exists work_status') !== -1);
  assert.ok(sql.indexOf('create table if not exists public.asset_versions') !== -1);
  assert.ok(sql.indexOf('create table if not exists public.payroll_snapshots') !== -1);
  assert.ok(sql.indexOf('create table if not exists public.link_boards') !== -1);
  assert.ok(sql.indexOf('is_team_member()') !== -1);
  assert.ok(sql.indexOf('revoke all on table public.asset_versions from anon') !== -1);
  assert.ok(sql.indexOf('revoke all on table public.payroll_snapshots from anon') !== -1);
  assert.ok(sql.indexOf('revoke all on table public.link_boards from anon') !== -1);
  assert.ok(sql.indexOf('주민등록번호·계좌번호는 아래 표와 스냅샷에 넣지 않습니다') !== -1);
  console.log('ok ops-track');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
