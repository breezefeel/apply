'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const receipt = fs.readFileSync(path.join(root, '영수증.html'), 'utf8');
const src = fs.readFileSync(path.join(root, 'inquiry-log.js'), 'utf8');

function extractBraces(text, openAt) {
  let depth = 0;
  let quote = '';
  for (let i = openAt; i < text.length; i++) {
    const ch = text[i];
    const prev = i > 0 ? text[i - 1] : '';
    if (quote) {
      if (ch === quote && prev !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(openAt, i + 1);
    }
  }
  throw new Error('unclosed brace');
}

function extractFunction(text, name) {
  const sig = 'function ' + name + '(';
  const start = text.indexOf(sig);
  assert.ok(start !== -1, name + ' 함수가 있어야 한다');
  const brace = text.indexOf('{', start);
  return text.slice(start, brace) + extractBraces(text, brace);
}

function extractInlineScript(page) {
  const start = page.indexOf('<script>\n(function () {');
  assert.ok(start !== -1, '영수증.html 인라인 스크립트가 있어야 한다');
  const from = start + '<script>\n'.length;
  const end = page.indexOf('\n</script>', from);
  return page.slice(from, end);
}

const inline = extractInlineScript(receipt);
const branchSig = 'var BRANCH = ';
const branchAt = receipt.indexOf(branchSig);
const BRANCH = new Function('return ' + extractBraces(receipt, receipt.indexOf('{', branchAt)) + ';')();

function faqFor(branch) {
  const sandbox = {
    BRANCH: BRANCH,
    consultBranch: branch,
    isAcademyBranch: function () { return false; },
    academyFaqs: function () { return []; },
    mapBlurb: function () { return BRANCH[branch].map || ''; }
  };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction(inline, 'faqItems') + '\nthis.faqItems = faqItems;', sandbox);
  return sandbox.faqItems();
}

const ASK = '혹시 저희 센터는 어디를 보고 알게 되셨는지도 편하게 알려 주세요.';
const BOOKING = '두 시간대 중 편하신 시간을 말씀해주시면 확정해드리겠습니다. 혹시 두 시간 모두 어려우시면 편하신 다른 시간도 알려주세요.';
['yaksu', 'incheon'].forEach(function (branch) {
  const items = faqFor(branch);
  const consult = items.filter(function (it) { return it.id === 'consult'; })[0];
  assert.ok(consult, branch + ' 상담 신청 템플릿');
  assert.ok(consult.text.indexOf(ASK) !== -1, branch + ' 상담 신청에 유입 경로 질문이 있어야 한다');
  assert.strictEqual(consult.text.indexOf('혹시 저희 센터는 어디를 보고 알게 되셨는지 알려주시면 더 잘 안내해 드릴게요.'), -1);
  assert.ok(consult.text.indexOf('남겨주신 고민 내용 잘 확인했습니다.') !== -1);
  assert.ok(consult.text.indexOf('희망 일정에 맞춰 아래 시간으로 예약을 잡아두려고 하는데 이 시간 괜찮으실까요?') !== -1);
  assert.ok(consult.text.indexOf('감사합니다.') !== -1);
  const lines = consult.text.split('\n');
  const askAt = lines.indexOf(ASK);
  const bookAt = lines.indexOf(BOOKING);
  const thanksAt = lines.indexOf('감사합니다.');
  assert.ok(askAt > 0, '유입 경로 질문이 한 줄이어야 한다');
  assert.ok(bookAt !== -1 && thanksAt !== -1);
  assert.ok(bookAt < askAt && askAt < thanksAt, '유입 경로 질문은 예약 시간 문단 다음, 감사합니다 앞이어야 한다');
  assert.strictEqual(lines[askAt - 1], '');
  assert.strictEqual(lines[askAt + 1], '');
  assert.strictEqual(lines[thanksAt - 1], '');
});

assert.ok(receipt.indexOf('id="inquiryLogCard"') !== -1);
assert.ok(receipt.indexOf('문의 기록') !== -1);
assert.ok(receipt.indexOf('inquiry-log.js?v=2') !== -1);
assert.ok(receipt.indexOf('연락처는 알 때만 뒤 4자리를 적습니다.') !== -1);
assert.ok(src.indexOf('선택해 주세요') !== -1);
assert.ok(src.indexOf('data-inq-logout') === -1);
assert.ok(src.indexOf('더 보기') !== -1);

function boot(opts) {
  opts = opts || {};
  const store = {};
  const localStorage = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  };
  const calls = [];
  let remoteItems = opts.remoteItems || [];
  let session = opts.session === undefined ? { user: { id: 'team' } } : opts.session;
  let n = 0;
  const saved = {};
  function el(id) {
    if (!saved[id]) {
      saved[id] = {
        id: id,
        innerHTML: '',
        hidden: false,
        value: '',
        querySelector: function () { return null; },
        querySelectorAll: function () { return []; },
        addEventListener: function () {},
        closest: function () { return null; }
      };
    }
    return saved[id];
  }
  const document = {
    getElementById: function (id) { return el(id); },
    createElement: function () { return { onload: null, onerror: null }; },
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
    Array: Array,
    Object: Object,
    parseInt: parseInt,
    confirm: function () { return true; }
  };
  context.window = context;
  context.window.confirm = context.confirm;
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
            select: function () { return api; },
            eq: function () { return api; },
            limit: function () {
              calls.push({ op: 'select', table: table });
              return Promise.resolve({ data: [{ id: 'inquiry-log', items: remoteItems }], error: null });
            },
            upsert: function (row, options) {
              calls.push({ op: 'upsert', table: table, row: JSON.parse(JSON.stringify(row)), options: options });
              remoteItems = row.items || [];
              return Promise.resolve({ error: null });
            }
          };
          return api;
        }
      };
    }
  };
  vm.createContext(context);
  vm.runInContext(src, context);
  return { api: context.window.InquiryLog, calls: calls, store: store, localStorage: localStorage };
}

(async function () {
  const h = boot({ session: null });
  const t = h.api._test;
  assert.strictEqual(t.last4('010-1234-5678'), '01012345678');
  assert.strictEqual(t.last4('12'), '12');
  assert.strictEqual(t.validLast4(''), true);
  assert.strictEqual(t.validLast4('1234'), true);
  assert.strictEqual(t.validLast4('12'), false);
  assert.strictEqual(t.validLast4('12345'), false);
  assert.strictEqual(t.PAGE, 10);
  assert.strictEqual(t.BOARD_ID, 'inquiry-log');
  assert.strictEqual(JSON.stringify(t.SOURCES), JSON.stringify(['당근', '네이버 플레이스', '네이버 광고', '구글 광고', '인스타·블로그', '지인 소개', '기타']));
  assert.strictEqual(JSON.stringify(t.RESULTS), JSON.stringify(['상담만', '예약', '등록']));

  const week = t.weekRange(new Date('2026-12-28T12:00:00'));
  assert.strictEqual(week.start, '2026-12-28');
  assert.strictEqual(week.end, '2027-01-03');

  const summary = t.weeklySummary([
    { id: '1', date: '2026-12-28', branch: 'yaksu', last4: '1111', source: '당근', result: '상담만', memo: '', updated_at: '2026-12-28T01:00:00.000Z' },
    { id: '2', date: '2026-12-29', branch: 'yaksu', last4: '2222', source: '당근', result: '예약', memo: '', updated_at: '2026-12-29T01:00:00.000Z' },
    { id: '3', date: '2026-12-30', branch: 'incheon', last4: '3333', source: '네이버 광고', result: '등록', memo: '', updated_at: '2026-12-30T01:00:00.000Z' },
    { id: '4', date: '2026-12-20', branch: 'yaksu', last4: '4444', source: '당근', result: '등록', memo: '', updated_at: '2026-12-20T01:00:00.000Z' },
    { id: '5', date: '2026-12-28', branch: 'incheon', last4: '5555', source: '기타', result: '상담만', memo: '', updated_at: '2026-12-28T02:00:00.000Z', deleted: true }
  ], new Date('2026-12-28T12:00:00'));
  assert.strictEqual(summary.totals.yaksu.inquiry, 2);
  assert.strictEqual(summary.totals.yaksu.booked, 1);
  assert.strictEqual(summary.totals.yaksu.enrolled, 0);
  assert.strictEqual(summary.totals.incheon.inquiry, 1);
  assert.strictEqual(summary.totals.incheon.booked, 1);
  assert.strictEqual(summary.totals.incheon.enrolled, 1);
  assert.strictEqual(summary.sources['당근'].yaksu.inquiry, 2);
  assert.strictEqual(summary.sources['네이버 광고'].incheon.enrolled, 1);
  assert.strictEqual(summary.sources['네이버 광고'].incheon.booked, 1);

  const merged = t.mergeRows(
    [{ id: 'a', date: '2026-12-28', branch: 'yaksu', last4: '1111', source: '당근', result: '상담만', memo: 'old', updated_at: '2026-12-28T01:00:00.000Z' }],
    [{ id: 'a', date: '2026-12-28', branch: 'yaksu', last4: '1111', source: '당근', result: '예약', memo: 'new', updated_at: '2026-12-28T03:00:00.000Z' },
     { id: 'b', date: '2026-12-28', branch: 'incheon', last4: '9999', source: '기타', result: '상담만', memo: '', updated_at: '2026-12-28T02:00:00.000Z' }]
  );
  assert.strictEqual(merged.length, 2);
  assert.strictEqual(merged.filter(function (r) { return r.id === 'a'; })[0].memo, 'new');

  const bad = await h.api.save({ date: '2026-12-28', branch: 'yaksu', last4: '12', source: '당근', result: '상담만' });
  assert.strictEqual(bad.ok, false);
  const noSource = await h.api.save({ date: '2026-12-28', branch: 'yaksu', last4: '', source: '', result: '상담만' });
  assert.strictEqual(noSource.ok, false);
  const fullPhone = await h.api.save({ date: '2026-12-28', branch: 'yaksu', last4: '010-0000-7788', source: '당근', result: '상담만' });
  assert.strictEqual(fullPhone.ok, false);

  const noPhone = await h.api.save({
    date: '2026-12-28',
    branch: 'yaksu',
    last4: '',
    source: '인스타·블로그',
    result: '상담만',
    memo: '채팅 문의'
  });
  assert.ok(noPhone.local);
  assert.strictEqual(h.api.rows()[0].last4, '');

  const saved = await h.api.save({
    date: '2026-12-28',
    branch: 'incheon',
    last4: '7788',
    source: '네이버 플레이스',
    result: '예약',
    memo: '저녁 희망'
  });
  assert.ok(saved.local);
  assert.strictEqual(h.api.rows().length, 2);
  assert.strictEqual(h.api.rows().filter(function (r) { return r.last4 === '7788'; })[0].last4, '7788');
  assert.strictEqual(h.calls.length, 0);

  const id = h.api.rows().filter(function (r) { return r.last4 === '7788'; })[0].id;
  await h.api.save({
    id: id,
    date: '2026-12-28',
    branch: 'incheon',
    last4: '7788',
    source: '네이버 플레이스',
    result: '등록',
    memo: '등록함'
  });
  assert.strictEqual(h.api.rows().filter(function (r) { return r.id === id; })[0].result, '등록');

  await h.api.remove(id);
  assert.strictEqual(h.api.rows().length, 1);

  const online = boot({
    remoteItems: [{
      id: 'remote-1',
      date: '2026-12-28',
      branch: 'yaksu',
      last4: '1010',
      source: '구글 광고',
      result: '상담만',
      memo: '',
      updated_at: '2026-12-28T04:00:00.000Z'
    }]
  });
  online.localStorage.setItem('rm_inquiry_log', JSON.stringify([{
    id: 'local-1',
    date: '2026-12-28',
    branch: 'incheon',
    last4: '',
    source: '기타',
    result: '상담만',
    memo: '로그인 전',
    updated_at: '2026-12-28T05:00:00.000Z'
  }]));
  online.api.mount('inquiryLogCard', { branch: 'yaksu' });
  await new Promise(function (resolve) { setTimeout(resolve, 40); });
  await online.api.refresh();
  assert.ok(online.calls.some(function (c) { return c.table === 'link_boards' && c.op === 'select'; }));
  assert.ok(online.calls.some(function (c) { return c.op === 'upsert' && c.row.items.some(function (r) { return r.id === 'local-1'; }); }), '기존 팀 세션이면 이 기기 기록을 서버에 올려야 한다');
  assert.strictEqual(online.api.rows().some(function (r) { return r.id === 'remote-1'; }), true);
  assert.strictEqual(online.api.rows().some(function (r) { return r.id === 'local-1'; }), true);

  await online.api.save({
    date: '2026-12-28',
    branch: 'yaksu',
    last4: '2020',
    source: '지인 소개',
    result: '상담만',
    memo: ''
  });
  const upsert = online.calls.filter(function (c) { return c.op === 'upsert'; }).pop();
  assert.ok(upsert);
  assert.strictEqual(upsert.table, 'link_boards');
  assert.strictEqual(upsert.row.id, 'inquiry-log');
  assert.ok(upsert.row.items.some(function (r) { return r.last4 === '2020'; }));
  assert.ok(upsert.row.items.every(function (r) { return String(r.last4 || '').length <= 4; }));
  assert.strictEqual(JSON.stringify(upsert.row).indexOf('010-'), -1);

  console.log('ok inquiry-log');
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
