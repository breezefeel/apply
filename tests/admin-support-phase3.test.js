'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const receipt = fs.readFileSync(path.join(root, '영수증.html'), 'utf8');
const sql = fs.readFileSync(path.join(root, 'supabase/unbooked-weeks.sql'), 'utf8');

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

function boot(opts) {
  opts = opts || {};
  const mem = storage();
  const calls = [];
  const document = {
    getElementById: function () { return null; },
    createElement: function () { return {}; },
    head: { appendChild: function () {} }
  };
  const context = {
    document: document,
    localStorage: mem.localStorage,
    console: console,
    Promise: Promise,
    Date: Date,
    JSON: JSON,
    Math: Math,
    String: String,
    parseInt: parseInt,
    Object: Object,
    Array: Array,
    Intl: Intl,
    Number: Number,
    isFinite: isFinite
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
            limit: function () {
              calls.push({ op: 'select', table: table });
              if (opts.missingTable) {
                return Promise.resolve({
                  data: null,
                  error: { code: 'PGRST205', message: "Could not find the table 'public.unbooked_weeks' in the schema cache" }
                });
              }
              return Promise.resolve({ data: opts.remote || [], error: null });
            },
            upsert: function (row) {
              calls.push({ op: 'upsert', table: table, row: row });
              if (opts.missingTable) {
                return Promise.resolve({
                  error: { code: 'PGRST205', message: "Could not find the table 'public.unbooked_weeks' in the schema cache" }
                });
              }
              return Promise.resolve({ error: null });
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
  vm.runInContext(fs.readFileSync(path.join(root, 'admin-phase3.js'), 'utf8'), context);
  return { api: context.AdminPhase3, calls: calls, store: mem.store };
}

function kst(y, m, d, h, min) {
  return new Date(Date.UTC(y, m - 1, d, h - 9, min || 0, 0));
}

(async function () {
  const app = boot();
  const api = app.api;

  const monday = kst(2026, 12, 21, 10, 0);
  const week = api.weekKey(monday);
  assert.strictEqual(api.prevWeekKey(week), api.weekKey(kst(2026, 12, 14, 10, 0)));

  const prev = api.snapshotRows([
    { name: '김민수', phone: '010-1111-2222', branch: '인천', instructor: '최진옥', remain: 4, reserved: 1, unbooked: 3 },
    { name: '이서연', phone: '01033334444', branch: '인천', instructor: '최진옥', remain: 2, reserved: 0, unbooked: 2 },
    { name: '박하늘', phone: '01055556666', branch: '인천', instructor: '이상민', remain: 1, reserved: 1, unbooked: 0 }
  ]);
  const cur = api.snapshotRows([
    { name: '이서연', phone: '010-3333-4444', branch: '인천', instructor: '최진옥', remain: 2, reserved: 0, unbooked: 2 },
    { name: '정다은', phone: '01077778888', branch: '인천', instructor: '이상민', remain: 3, reserved: 1, unbooked: 2 },
    { name: '박하늘', phone: '01055556666', branch: '인천', instructor: '이상민', remain: 1, reserved: 1, unbooked: 0 }
  ]);
  const diff = api.diffWeeks(cur, prev);
  assert.deepStrictEqual(diff.added.map(function (r) { return r.name; }), ['정다은']);
  assert.deepStrictEqual(diff.kept.map(function (r) { return r.name; }), ['이서연']);
  assert.deepStrictEqual(diff.resolved.map(function (r) { return r.name; }), ['김민수']);
  assert.strictEqual(diff.current, 2);
  assert.strictEqual(diff.previous, 2);

  const csv = api.unbookedCsv(cur, '최진옥');
  assert.ok(csv.indexOf('강사,회원,연락처') !== -1);
  assert.ok(csv.indexOf('이서연') !== -1);
  assert.ok(csv.indexOf('정다은') === -1);
  assert.ok(csv.indexOf('주민') === -1);
  const clip = api.unbookedClipboard(cur, '');
  assert.ok(clip.indexOf('[최진옥]') !== -1);
  assert.ok(clip.indexOf('[이상민]') !== -1);
  assert.ok(clip.indexOf('이서연') !== -1);

  const dirty = api.snapshotRows([
    { name: '김민수', phone: '01011112222', branch: '약수', instructor: '최진옥', unbooked: 1, rrn: '900101-1234567', account: '110-123-456789' }
  ]);
  const dirtyJson = JSON.stringify(dirty);
  assert.strictEqual(dirtyJson.indexOf('900101'), -1);
  assert.strictEqual(dirtyJson.indexOf('110-123'), -1);
  assert.strictEqual(dirtyJson.indexOf('rrn'), -1);
  assert.strictEqual(dirtyJson.indexOf('account'), -1);

  const failed = api.failedPeople({
    recipients: [
      { name: '김민수', phone: '01012345678' },
      { name: '이서연', phone: '01099998888' }
    ],
    failed: [{ phoneTail: '5678' }]
  });
  assert.strictEqual(failed.length, 1);
  assert.strictEqual(failed[0].name, '김민수');
  assert.strictEqual(failed[0].phone, '01012345678');
  const failedFull = api.failedPeople({
    recipients: [{ name: '이서연', phone: '01099998888' }],
    failed: [{ phone: '010-9999-8888', name: '이서연' }]
  });
  assert.strictEqual(failedFull.length, 1);
  assert.strictEqual(failedFull[0].phone, '01099998888');

  assert.strictEqual(api.isQuietHour(kst(2026, 12, 21, 22, 30)), true);
  assert.strictEqual(api.isQuietHour(kst(2026, 12, 22, 3, 15)), true);
  assert.strictEqual(api.isQuietHour(kst(2026, 12, 22, 8, 0)), false);
  assert.strictEqual(api.isQuietHour(kst(2026, 12, 22, 20, 59)), false);
  assert.strictEqual(api.isQuietHour(kst(2026, 12, 22, 21, 0)), true);
  assert.strictEqual(api.formatKst(api.nextAllowedKst(kst(2026, 12, 21, 22, 30))), '2026-12-22 09:00 KST');
  assert.strictEqual(api.formatKst(api.nextAllowedKst(kst(2026, 12, 22, 3, 15))), '2026-12-22 09:00 KST');
  assert.strictEqual(api.formatKst(api.nextAllowedKst(kst(2026, 12, 22, 21, 0))), '2026-12-23 09:00 KST');
  assert.strictEqual(api.formatKst(api.nextAllowedKst(kst(2026, 12, 22, 10, 0))), '2026-12-22 10:00 KST');
  assert.strictEqual(api.toDatetimeLocal(api.parseDatetimeLocal('2026-12-22T09:00')), '2026-12-22T09:00');

  const payload = api.reservePayload({
    text: '예약 부탁드려요',
    phones: ['010-1234-5678'],
    course: 'incheon',
    reserveAt: '2026-12-22T09:00'
  });
  assert.strictEqual(payload.body.action, 'academySendNoticeSms');
  assert.strictEqual(payload.body.reserveAtKst, '2026-12-22 09:00 KST');
  assert.ok(payload.text.indexOf('보내지') !== -1 || payload.text.indexOf('예약') !== -1);

  const bundle = api.taxBundle({
    ym: '2026-11',
    payerName: '힐링트리 주식회사',
    bizNo: '801-86-01629',
    payerTab: '힐링트리',
    dueWithhold: '2026년 12월 10일',
    dueSimple: '2026년 12월 31일',
    rows: [
      { name: '최진옥', job: '학원강사', amount: 1000000, income: 30000, local: 3000, net: 967000, rrn: '900101-1234567', account: '110-123-456789' },
      { name: '이상민', job: '학원강사', amount: 500000, income: 15000, local: 1500, net: 483500, rrn: '880202-2345678' }
    ],
    close: { withhold: true, withholdAt: '2026-12-10', simple: false, wetax: false }
  });
  assert.strictEqual(bundle.count, 2);
  assert.strictEqual(bundle.amount, 1500000);
  assert.strictEqual(bundle.income, 45000);
  assert.strictEqual(bundle.local, 4500);
  const taxCsv = api.taxBundleCsv(bundle);
  const taxHtml = api.taxBundleHtml(bundle);
  assert.ok(taxCsv.indexOf('원천세') !== -1);
  assert.ok(taxCsv.indexOf('간이지급') !== -1);
  assert.ok(taxCsv.indexOf('위택스') !== -1);
  assert.ok(taxCsv.indexOf('최진옥') !== -1);
  assert.ok(taxCsv.indexOf('900101') === -1);
  assert.ok(taxCsv.indexOf('110-123') === -1);
  assert.ok(taxCsv.indexOf('주민등록번호') === -1);
  assert.ok(taxCsv.indexOf('계좌번호') === -1);
  assert.ok(taxHtml.indexOf('900101') === -1);
  assert.ok(taxHtml.indexOf('110-123') === -1);
  assert.ok(taxHtml.indexOf('최진옥') !== -1);
  assert.ok(taxHtml.indexOf('특별징수세액') !== -1);

  const missing = boot({ missingTable: true });
  const saved = await missing.api.saveWeek('incheon', [
    { name: '이서연', phone: '01033334444', branch: '인천', instructor: '최진옥', unbooked: 2 }
  ], monday);
  assert.strictEqual(saved.local, true);
  assert.strictEqual(saved.fallback, true);
  const local = JSON.parse(missing.store.rm_unbooked_weeks || '[]');
  assert.strictEqual(local.length, 1);
  assert.strictEqual(local[0].branch, 'incheon');
  assert.strictEqual(local[0].rows[0].name, '이서연');
  assert.strictEqual(JSON.stringify(local).indexOf('900101'), -1);
  const loaded = await missing.api.loadWeeks();
  assert.strictEqual(loaded.source, 'local');
  assert.strictEqual(loaded.fallback, true);
  assert.strictEqual(loaded.rows[0].rows[0].name, '이서연');

  const ok = boot();
  const serverSave = await ok.api.saveWeek('yaksu', [
    { name: '김민수', phone: '01011112222', branch: '약수', instructor: '최진옥', unbooked: 1 }
  ], monday);
  assert.strictEqual(serverSave.ok, true);
  assert.ok(ok.calls.some(function (c) { return c.op === 'upsert' && c.table === 'unbooked_weeks'; }));
  assert.strictEqual(JSON.stringify(ok.calls).indexOf('rrn'), -1);

  assert.ok(receipt.indexOf('<title>관리지원</title>') !== -1);
  assert.ok(receipt.indexOf("hours: '48 hours'") !== -1);
  assert.ok(receipt.indexOf('admin-phase3.js?v=1') !== -1);
  assert.ok(receipt.indexOf('id="unbookedWeek"') !== -1);
  assert.ok(receipt.indexOf('실패 인원 재발송') !== -1 || fs.readFileSync(path.join(root, 'sms-history.js'), 'utf8').indexOf('실패 인원 재발송') !== -1);
  assert.ok(receipt.indexOf('id="smsReserveAt"') !== -1);
  assert.ok(receipt.indexOf('id="btnTaxBundlePreview"') !== -1);
  assert.ok(receipt.indexOf('id="mobileDock"') !== -1);
  assert.ok(receipt.indexOf('tab === \'docs\'') !== -1);
  assert.ok(sql.indexOf('create table if not exists public.unbooked_weeks') !== -1);
  assert.ok(sql.indexOf('(select public.is_team_member())') !== -1);
  assert.ok(sql.indexOf('revoke all on table public.unbooked_weeks from anon') !== -1);
  assert.ok(sql.indexOf('주민등록번호') !== -1);
  console.log('ok admin-support-phase3');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
