'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const receipt = fs.readFileSync(path.join(root, '영수증.html'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function extractBraces(src, openAt) {
  let depth = 0;
  for (let i = openAt; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(openAt, i + 1);
    }
  }
  throw new Error('unclosed brace');
}

function bootIssue(opts) {
  opts = opts || {};
  const store = {};
  const localStorage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  };
  const calls = [];
  let selectResult = opts.selectResult || { data: [], error: null };
  let missingDeletedAt = !!opts.missingDeletedAt;
  let lastSelect = '';
  const document = {
    getElementById: function () {
      return { innerHTML: '', addEventListener: function () {}, querySelector: function () { return null; } };
    },
    createElement: function () { return {}; },
    head: { appendChild: function () {} }
  };
  const context = {
    document: document,
    localStorage: localStorage,
    crypto: { randomUUID: function () { return '00000000-0000-4000-8000-000000000099'; } },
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
  context.window.confirm = function () { return true; };
  context.window.supabase = {
    createClient: function () {
      return {
        auth: {
          getSession: function () { return Promise.resolve({ data: { session: { user: { id: 'team' } } } }); },
          signInWithPassword: function () { return Promise.resolve({ error: null }); },
          signOut: function () { return Promise.resolve({}); }
        },
        from: function () {
          const api = {
            upsert: function (rows) {
              calls.push({ op: 'upsert', rows: rows });
              return Promise.resolve({ error: null });
            },
            insert: function () { return Promise.resolve({ error: null }); },
            update: function (patch) {
              return {
                eq: function (col, id) {
                  calls.push({ op: 'update', patch: patch, id: id });
                  if (missingDeletedAt) {
                    return Promise.resolve({ error: { code: '42703', message: 'column deleted_at does not exist' } });
                  }
                  return Promise.resolve({ error: null });
                }
              };
            },
            delete: function () {
              return { in: function () { return Promise.resolve({ error: null }); } };
            },
            select: function (cols) { lastSelect = String(cols || ''); return api; },
            order: function () { return api; },
            limit: function () {
              if (missingDeletedAt && lastSelect.indexOf('deleted_at') !== -1) {
                return Promise.resolve({ data: null, error: { code: '42703', message: 'column deleted_at does not exist' } });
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
  return { api: context.IssueHistory, calls: calls, store: store };
}

function bootSms(opts) {
  opts = opts || {};
  const store = {};
  const localStorage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  };
  let selectResult = opts.selectResult || { data: [], error: null };
  const saved = [];
  const document = {
    getElementById: function (id) {
      if (!saved[id]) saved[id] = { id: id, innerHTML: '', addEventListener: function () {}, querySelector: function () { return null; } };
      return saved[id];
    },
    createElement: function () { return {}; },
    head: { appendChild: function () {} }
  };
  const context = {
    document: document,
    localStorage: localStorage,
    crypto: { randomUUID: function () { return '00000000-0000-4000-8000-000000000088'; } },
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
          getSession: function () { return Promise.resolve({ data: { session: { user: { id: 'team' } } } }); },
          signInWithPassword: function () { return Promise.resolve({ error: null }); },
          signOut: function () { return Promise.resolve({}); }
        },
        from: function () {
          return {
            upsert: function () { return Promise.resolve({ error: null }); },
            insert: function () { return Promise.resolve({ error: null }); },
            select: function () { return this; },
            order: function () { return this; },
            limit: function () { return Promise.resolve(selectResult); },
            range: function (from, to) {
              const data = (selectResult.data || []).slice(from, to + 1);
              return Promise.resolve({ data: data, error: selectResult.error });
            }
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
    html: function () { return document.getElementById('smsHistoryBody').innerHTML; },
    setSelect: function (res) { selectResult = res; }
  };
}

(async function () {
  const issue = bootIssue();
  const parse = issue.api.parseReceiptNo;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(parse('RMI-20261118'))), {
    prefix: 'RMI', ymd: '20261118', seq: 1, legacy: true
  });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(parse('RMI-20261221-02'))), {
    prefix: 'RMI', ymd: '20261221', seq: 2, legacy: false
  });
  assert.strictEqual(issue.api.nextReceiptNo('RMI', '20261221', 'incheon', []), 'RMI-20261221-01');
  assert.strictEqual(issue.api.nextReceiptNo('RMI', '20261118', 'incheon', [
    { kind: 'receipt', org_id: 'incheon', doc_no: 'RMI-20261118', issue_date: '2026-11-18' }
  ]), 'RMI-20261118-02');
  assert.strictEqual(issue.api.nextReceiptNo('RMI', '20261221', 'incheon', [
    { kind: 'receipt', org_id: 'incheon', doc_no: 'RMI-20261221-01', issue_date: '2026-12-21' },
    { kind: 'receipt', org_id: 'incheon', doc_no: 'RMI-20261221-02', issue_date: '2026-12-21' }
  ]), 'RMI-20261221-03');
  assert.strictEqual(issue.api.nextReceiptNo('RMY', '20261221', 'yaksu', [
    { kind: 'receipt', org_id: 'incheon', doc_no: 'RMI-20261221-01', issue_date: '2026-12-21' }
  ]), 'RMY-20261221-01');

  issue.api._test.setRows([
    {
      id: 'a',
      kind: 'receipt',
      org_id: 'incheon',
      recipient: '홍성은',
      amount: 340000,
      issue_date: '2026-12-21',
      snapshot: { payDate: '2026-12-21' }
    },
    {
      id: 'b',
      kind: 'receipt',
      org_id: 'incheon',
      recipient: '홍성은',
      amount: 340000,
      issue_date: '2026-12-21',
      deleted_at: '2026-12-21T00:00:00.000Z',
      snapshot: { payDate: '2026-12-21' }
    }
  ]);
  const dups = issue.api.findDuplicateReceipts({
    recipient: '홍성은', amount: '340,000', payDate: '2026-12-21', orgId: 'incheon'
  });
  assert.strictEqual(dups.length, 1);
  assert.strictEqual(dups[0].id, 'a');

  const missing = bootIssue({
    missingDeletedAt: true,
    selectResult: {
      data: [{
        id: 'keep-1',
        issued_at: '2026-12-21T00:00:00.000Z',
        kind: 'receipt',
        recipient: '홍성은',
        doc_no: 'RMI-20261221',
        snapshot: {}
      }],
      error: null
    }
  });
  await missing.api.load();
  assert.strictEqual(missing.api.rows().length, 1);
  await missing.api.remove('keep-1');
  assert.ok(missing.api.rows()[0].deleted_at);
  assert.ok(JSON.parse(missing.store.rm_issue_history_hides || '[]').length >= 1);

  const sms = bootSms();
  assert.strictEqual(sms.api._test.normalizeCourse('인천 작전'), 'incheon');
  assert.strictEqual(sms.api._test.normalizeCourse('약수'), 'yaksu');
  assert.strictEqual(sms.api._test.buildRow({ audience: 'member', course: '인천', body: '안녕' }).course, 'incheon');
  sms.api._test.setRows([
    {
      id: 's1',
      sent_at: '2026-12-20T03:00:00.000Z',
      audience: 'member',
      course: 'incheon',
      label: '미예약 안내',
      body: '예약 부탁드려요',
      recipients: [{ name: '김민수', phone: '01012345678' }]
    },
    {
      id: 's2',
      sent_at: '2026-11-01T03:00:00.000Z',
      audience: 'student',
      course: 'cmt',
      label: '하루 전',
      body: '내일 수업',
      recipients: [{ name: '이수강', phone: '01099998888' }]
    }
  ]);
  const notice = sms.api.lastNotice('김민수', '010-1234-5678');
  assert.ok(notice);
  assert.strictEqual(notice.label, '미예약 안내');
  sms.api._test.setFilter({ query: '5678' });
  assert.strictEqual(sms.api._test.visibleRows().length, 1);
  sms.api._test.setFilter({ query: '김민수' });
  assert.strictEqual(sms.api._test.visibleRows()[0].id, 's1');
  sms.api._test.setFilter({ query: '내일' });
  assert.strictEqual(sms.api._test.visibleRows()[0].id, 's2');
  sms.api._test.setFilter({ query: '', period: 'all' });
  assert.strictEqual(sms.api._test.visibleRows().length, 2);

  const startMark = '/* month-close:start */';
  const endMark = '/* month-close:end */';
  const start = receipt.indexOf(startMark);
  const end = receipt.indexOf(endMark);
  assert.ok(start !== -1 && end > start, '월 마감 구간이 있어야 한다');
  const block = receipt.slice(start + startMark.length, end);
  assert.strictEqual(block.indexOf('docRrn'), -1);
  assert.strictEqual(block.indexOf('주민등록'), -1);
  assert.strictEqual(block.indexOf('계좌'), -1);
  const STAFF = {
    choi: { id: 'p-choi', name: '최진옥' },
    sangmin: { id: 'p-sangmin', name: '이상민' }
  };
  const closeApi = new Function(
    'STAFF', 'docsPeople', 'findPerson', 'todayISO',
    block + '\nreturn { monthCloseOf_, monthStaffPaidList_, markMonthPaid_, setMonthCloseFlag_, setStaffPaidFlag_, monthCloseHtml_ };'
  )(
    STAFF,
    function (d) { return d.people || []; },
    function (d, id) { return (d.people || []).filter(function (p) { return p.id === id; })[0] || null; },
    function () { return '2026-12-21'; }
  );
  const docs = {
    people: [{ id: 'p-choi', name: '최진옥' }, { id: 'p-sangmin', name: '이상민' }],
    buckets: {
      tree: { pays: [{ pid: 'p-choi', ym: '2026-11', amount: 1000000 }] },
      incheon: { pays: [] },
      other: { pays: [] }
    }
  };
  closeApi.markMonthPaid_(docs, '2026-11', '2026-12-10');
  assert.strictEqual(docs.monthClose['2026-11'].staff['p-choi'].paid, true);
  assert.strictEqual(docs.monthClose['2026-11'].staff['p-choi'].paidAt, '2026-12-10');
  closeApi.setMonthCloseFlag_(docs, '2026-11', 'withhold', true, '2026-12-11');
  closeApi.setMonthCloseFlag_(docs, '2026-11', 'simple', true, '2026-12-12');
  closeApi.setMonthCloseFlag_(docs, '2026-11', 'wetax', true, '2026-12-13');
  const html = closeApi.monthCloseHtml_(docs, '2026-11', 'tax');
  assert.ok(html.indexOf('원천세 신고 완료') !== -1);
  assert.ok(html.indexOf('완료일 2026-12-11') !== -1);
  assert.ok(html.indexOf('최진옥 지급 완료') !== -1);
  assert.strictEqual(html.indexOf('주민'), -1);

  const issueJs = fs.readFileSync(path.join(root, 'issue-history.js'), 'utf8');
  const smsJs = fs.readFileSync(path.join(root, 'sms-history.js'), 'utf8');
  assert.ok(issueJs.indexOf('삭제됨 보기') !== -1);
  assert.ok(issueJs.indexOf('숨긴 항목') !== -1);
  assert.ok(issueJs.indexOf('data-issue-restore') !== -1);
  assert.ok(smsJs.indexOf('이 내용으로 다시 쓰기') !== -1);
  assert.ok(smsJs.indexOf('data-sms-more') !== -1);
  assert.ok(receipt.indexOf('data-unbooked-sms') !== -1);
  assert.ok(receipt.indexOf('안내함 · ') !== -1);
  assert.ok(receipt.indexOf('id="btnSmsReset"') !== -1);
  assert.ok(receipt.indexOf('rm_sms_template_edits') !== -1);
  assert.ok(receipt.indexOf('confirmDuplicateReceipt_') !== -1);
  assert.ok(receipt.indexOf('var o = ORGS[orgId] || {}') !== -1);
  assert.ok(receipt.indexOf('orgName: o.name') !== -1);
  assert.ok(receipt.indexOf('nextReceiptNo') !== -1);
  assert.ok(receipt.indexOf('id="docPayCloseBox"') !== -1);
  assert.ok(receipt.indexOf('id="docTaxCloseBox"') !== -1);
  assert.ok(receipt.indexOf('payrollSaveDocs') !== -1);
  assert.ok(receipt.indexOf("hours: '48 hours'") !== -1);
  assert.ok(receipt.indexOf('<title>관리지원</title>') !== -1);
  assert.ok(index.indexOf('href="영수증.html"') !== -1);
  assert.ok(index.indexOf('memberSmsCourse_') !== -1);
  assert.ok(index.indexOf("course: ''") === -1);
  assert.ok(index.indexOf('sms-history.js?v=4') !== -1);

  const deletedSql = fs.readFileSync(path.join(root, 'supabase/issue-history-deleted-at.sql'), 'utf8');
  assert.ok(deletedSql.indexOf('add column if not exists deleted_at timestamptz') !== -1);
  assert.ok(deletedSql.indexOf('issue_history_deleted_at_idx') !== -1);
  const backfill = fs.readFileSync(path.join(root, 'supabase/sms-history-course-backfill.sql'), 'utf8');
  assert.ok(backfill.indexOf("course = 'incheon'") !== -1);
  assert.ok(backfill.indexOf("course = 'yaksu'") !== -1);
  assert.ok(backfill.indexOf('empty_member_course') !== -1);
  console.log('ok admin-support-phase1');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
