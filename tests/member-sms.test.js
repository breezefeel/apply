'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const receiptPath = path.join(__dirname, '..', '영수증.html');
const receipt = fs.readFileSync(receiptPath, 'utf8');

function extractInlineScript(src) {
  const start = src.indexOf('<script>\n(function () {');
  assert.ok(start !== -1, '영수증.html 인라인 스크립트가 있어야 한다');
  const from = start + '<script>\n'.length;
  const end = src.indexOf('\n</script>', from);
  assert.ok(end > from, '인라인 스크립트가 닫혀 있어야 한다');
  return src.slice(from, end);
}

function extractBraces(src, openAt) {
  let depth = 0;
  let quote = '';
  for (let i = openAt; i < src.length; i++) {
    const ch = src[i];
    const prev = i > 0 ? src[i - 1] : '';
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
      if (depth === 0) return src.slice(openAt, i + 1);
    }
  }
  throw new Error('unclosed brace');
}

function extractFunction(src, name) {
  const sig = 'function ' + name + '(';
  const start = src.indexOf(sig);
  assert.ok(start !== -1, name + ' 함수가 있어야 한다');
  const brace = src.indexOf('{', start);
  return src.slice(start, brace) + extractBraces(src, brace);
}

const inline = extractInlineScript(receipt);
new vm.Script(inline, { filename: '영수증.html' });

assert.ok(receipt.indexOf('id="smsToneLead"') !== -1, '회원 문자 톤 안내가 있어야 한다');
assert.ok(receipt.indexOf('안부·기념일 문자 기준: 과하게 정중한 표현을 피하고 친근한 해요체(:), !)로 작성 · 080 없는 비광고 순수 안부(혜택·할인 문구 제외)') !== -1);

const branchSig = 'var BRANCH = ';
const branchAt = receipt.indexOf(branchSig);
assert.ok(branchAt !== -1, 'BRANCH 데이터가 있어야 한다');
const BRANCH = new Function('return ' + extractBraces(receipt, receipt.indexOf('{', branchAt)) + ';')();

assert.strictEqual(BRANCH.yaksu.smsName, '리얼무브먼트 약수점');
assert.strictEqual(BRANCH.incheon.smsName, '리얼무브먼트 인천점');
assert.strictEqual(BRANCH.yaksu.phone, '0507-1359-4596');
assert.strictEqual(BRANCH.incheon.phone, '0507-1312-4596');

function templatesFor(branch) {
  const sandbox = {
    BRANCH: BRANCH,
    consultBranch: branch,
    SMS_AD_TAIL: '무료수신거부 #{수신거부번호}'
  };
  vm.createContext(sandbox);
  vm.runInContext(extractFunction(receipt, 'memberSmsTemplates') + '\nthis.memberSmsTemplates = memberSmsTemplates;', sandbox);
  return sandbox.memberSmsTemplates();
}

function byId(list, id) {
  const hit = list.filter(function (t) { return t.id === id; })[0];
  assert.ok(hit, '템플릿 ' + id);
  return hit;
}

const NON_AD = [
  { id: 'greeting', label: '안부·기념일 인사 (비광고)' },
  { id: 'seasonGroupA', label: '연말 안부 · 잔여 0 (이전 회원)' },
  { id: 'seasonGroupB', label: '연말 안부 · 60일 미방문 (휴면)' },
  { id: 'seasonGroupC', label: '연말 안부 · 현재 방문 중' }
];

const yaksu = templatesFor('yaksu');
const incheon = templatesFor('incheon');

assert.ok(byId(yaksu, 'checkin').ad === true, '기존 안부 광고 템플릿은 유지한다');
assert.ok(byId(yaksu, 'renew').ad === true, '기존 재등록 광고 템플릿은 유지한다');
assert.ok(byId(yaksu, 'checkin').text.indexOf('(광고)') === 0);
assert.ok(byId(yaksu, 'renew').text.indexOf('무료수신거부') !== -1);

const NOSHOW_TEXT = [
  '안녕하세요, #{이름}님! 리얼무브먼트입니다 😊',
  '',
  '오늘 첫 예약 시간에 뵙지 못해서, 혹시 무슨 일이 있으셨나 싶어 연락드렸어요. 전화가 연결되지 않아 문자로 남겨요.',
  '',
  '바쁘셨거나 일정이 바뀌셨다면 괜찮아요. 편하신 날짜와 시간대를 답장으로 알려주시면 다시 예약 잡아드릴게요.',
  '',
  '감사합니다!'
].join('\n');

[yaksu, incheon].forEach(function (list) {
  const ids = list.map(function (t) { return t.id; });
  const cancelAt = ids.indexOf('cancel');
  assert.ok(cancelAt !== -1, 'cancel 템플릿이 있어야 한다');
  assert.strictEqual(ids[cancelAt + 1], 'noshow', 'noshow는 cancel 바로 다음에 있어야 한다');
  const t = byId(list, 'noshow');
  assert.strictEqual(t.label, '첫 예약 노쇼 안부');
  assert.strictEqual(t.ad, undefined, 'noshow 에는 ad 플래그가 없어야 한다');
  assert.strictEqual(t.text, NOSHOW_TEXT);
  assert.ok(t.text.indexOf('\n\n') !== -1, '문단 사이 빈 줄이 있어야 한다');
  assert.strictEqual(t.text.indexOf('(광고)'), -1);
  assert.strictEqual(t.text.indexOf('080'), -1);
  assert.strictEqual(t.text.indexOf('수신거부'), -1);
  assert.strictEqual(t.text.indexOf('이소연'), -1);
});

NON_AD.forEach(function (spec) {
  [yaksu, incheon].forEach(function (list) {
    const t = byId(list, spec.id);
    assert.strictEqual(t.label, spec.label);
    assert.strictEqual(t.ad, undefined, spec.id + ' 에는 ad 플래그가 없어야 한다');
    assert.strictEqual(t.text.indexOf('(광고)'), -1, spec.id + ' 에 (광고)가 없어야 한다');
    assert.strictEqual(t.text.indexOf('080'), -1, spec.id + ' 에 080이 없어야 한다');
    assert.strictEqual(t.text.indexOf('수신거부'), -1, spec.id + ' 에 수신거부가 없어야 한다');
    assert.ok(t.text.indexOf('#{이름}') !== -1);
    assert.ok(t.text.indexOf(':)') !== -1);
    assert.ok(t.text.indexOf('!') !== -1);
  });
});

assert.ok(byId(yaksu, 'greeting').text.indexOf('[리얼무브먼트 약수점]') === 0);
assert.ok(byId(incheon, 'greeting').text.indexOf('[리얼무브먼트 인천점]') === 0);

assert.ok(byId(yaksu, 'seasonGroupA').text.indexOf('[리얼무브먼트 약수점]') === 0);
assert.ok(byId(incheon, 'seasonGroupA').text.indexOf('[리얼무브먼트 인천점]') === 0);
assert.strictEqual(byId(yaksu, 'seasonGroupA').text.indexOf('문의:'), -1);
assert.strictEqual(byId(incheon, 'seasonGroupA').text.indexOf('문의:'), -1);
assert.ok(byId(yaksu, 'seasonGroupA').text.indexOf('오랜만에 안부 인사드려요!') !== -1);
assert.ok(byId(yaksu, 'seasonGroupA').text.indexOf('메리 크리스마스, 그리고 행복한 연말 보내세요!') !== -1);

assert.ok(byId(yaksu, 'seasonGroupB').text.indexOf('[리얼무브먼트 약수점]') === 0);
assert.ok(byId(incheon, 'seasonGroupB').text.indexOf('[리얼무브먼트 인천점]') === 0);
assert.ok(byId(yaksu, 'seasonGroupB').text.indexOf('리얼무브먼트 약수점 0507-1359-4596') !== -1);
assert.ok(byId(incheon, 'seasonGroupB').text.indexOf('리얼무브먼트 인천점 0507-1312-4596') !== -1);
assert.strictEqual(byId(yaksu, 'seasonGroupB').text.indexOf('0507-1312-4596'), -1);
assert.strictEqual(byId(incheon, 'seasonGroupB').text.indexOf('0507-1359-4596'), -1);
assert.ok(byId(yaksu, 'seasonGroupB').text.indexOf('남아 있는 회차는 편하실 때 언제든 다시 이어서 나오시면 됩니다.') !== -1);

assert.ok(byId(yaksu, 'seasonGroupC').text.indexOf('[리얼무브먼트 약수점]') === 0);
assert.ok(byId(incheon, 'seasonGroupC').text.indexOf('[리얼무브먼트 인천점]') === 0);
assert.ok(byId(yaksu, 'seasonGroupC').text.indexOf('리얼무브먼트 약수점 0507-1359-4596') !== -1);
assert.ok(byId(incheon, 'seasonGroupC').text.indexOf('리얼무브먼트 인천점 0507-1312-4596') !== -1);
assert.ok(byId(yaksu, 'seasonGroupC').text.indexOf('올 한 해 같이 운동하며 즐겁게 시간 보내 주셔서 정말 감사해요!') !== -1);

function bootSend(opts) {
  opts = opts || {};
  const els = {
    smsText: { value: opts.text || '' },
    smsExtra: { value: opts.extra || '홍길동 010-1234-5678' },
    smsOptout: { value: opts.optout || '' },
    smsStatus: { textContent: '' },
    btnSmsSend: { disabled: false },
    smsReserveAt: { value: '' }
  };
  const confirms = [];
  const sandbox = {
    consultBranch: opts.branch || 'yaksu',
    BRANCH: BRANCH,
    SMS_OPTOUT_KEY: 'rm_sms_optout_number',
    SMS_AD_TAIL: '무료수신거부 #{수신거부번호}',
    SMS_WAY: '',
    smsTemplateId: { yaksu: opts.templateId, incheon: opts.templateId },
    smsCourseId: {},
    smsEdits: {},
    smsPeople: [],
    smsChecked: {},
    smsSending: false,
    unbookedRows: [],
    PAYROLL_API_URL: 'https://example.invalid',
    localStorage: {
      store: {},
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(this.store, k) ? this.store[k] : null; },
      setItem: function (k, v) { this.store[k] = String(v); }
    },
    document: {
      getElementById: function (id) { return els[id] || null; }
    },
    window: {
      confirm: function (msg) {
        confirms.push(msg);
        return false;
      },
      AdminPhase3: null,
      SmsHistory: null,
      _unbookedSmsTarget: null
    },
    fetch: function () { throw new Error('sendSmsNow should stop at confirm in this test'); },
    Promise: Promise,
    Date: Date
  };
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.$ = function (id) { return sandbox.document.getElementById(id); };
  vm.createContext(sandbox);
  const blockStart = receipt.indexOf('  function isMemberBranch()');
  const blockEnd = receipt.indexOf('\n  function reuseSmsHistory_');
  assert.ok(blockStart !== -1 && blockEnd > blockStart, '회원 문자 발송 구간이 있어야 한다');
  vm.runInContext(
    'var $ = function (id) { return document.getElementById(id); };\n' +
      receipt.slice(blockStart, blockEnd) +
      '\nthis.sendSmsNow = sendSmsNow; this.setSmsStatus = setSmsStatus;',
    sandbox
  );
  sandbox.sendSmsNow();
  return { status: els.smsStatus.textContent, confirms: confirms, els: els };
}

NON_AD.forEach(function (spec) {
  ['yaksu', 'incheon'].forEach(function (branch) {
    const text = byId(templatesFor(branch), spec.id).text;
    const result = bootSend({ branch: branch, templateId: spec.id, text: text, optout: '' });
    assert.strictEqual(result.status, '', spec.id + ' / ' + branch + ' 는 080 없이 광고 검사에 걸리면 안 된다: ' + result.status);
    assert.strictEqual(result.confirms.length, 1, spec.id + ' / ' + branch + ' 는 확인 창까지 가야 한다');
    assert.ok(result.confirms[0].indexOf(spec.label) !== -1, '확인 창에 템플릿 라벨이 있어야 한다');
    assert.strictEqual(result.confirms[0].indexOf('(광고 문자)'), -1);
    assert.ok(result.confirms[0].indexOf('홍길동') !== -1);
  });
});

['yaksu', 'incheon'].forEach(function (branch) {
  const text = byId(templatesFor(branch), 'noshow').text;
  const copied = String(text || '');
  assert.strictEqual(copied, NOSHOW_TEXT, 'noshow / ' + branch + ' 복사 원문이 문단 빈 줄을 유지해야 한다');
  assert.ok(copied.indexOf('😊\n\n오늘 첫 예약') !== -1);
  assert.ok(copied.indexOf('남겨요.\n\n바쁘셨거나') !== -1);
  assert.ok(copied.indexOf('드릴게요.\n\n감사합니다!') !== -1);
  const result = bootSend({ branch: branch, templateId: 'noshow', text: text, optout: '' });
  assert.strictEqual(result.status, '', 'noshow / ' + branch + ' 는 080 없이 광고 검사에 걸리면 안 된다: ' + result.status);
  assert.strictEqual(result.confirms.length, 1, 'noshow / ' + branch + ' 는 확인 창까지 가야 한다');
  assert.ok(result.confirms[0].indexOf('첫 예약 노쇼 안부') !== -1, '확인 창에 템플릿 라벨이 있어야 한다');
  assert.strictEqual(result.confirms[0].indexOf('(광고 문자)'), -1);
  assert.ok(result.confirms[0].indexOf('홍길동') !== -1);
});

const adBlocked = bootSend({
  branch: 'yaksu',
  templateId: 'checkin',
  text: byId(yaksu, 'checkin').text,
  optout: ''
});
assert.ok(
  /자리표시|수신거부|\(광고\)/.test(adBlocked.status),
  '광고 템플릿은 080 없이 막혀야 한다: ' + adBlocked.status
);
assert.strictEqual(adBlocked.confirms.length, 0);

const labelFn = extractFunction(receipt, 'smsCurrentLabel');
assert.ok(labelFn.indexOf('hit.label') !== -1);
const sendStart = receipt.indexOf('  function sendSmsNow()');
const sendEnd = receipt.indexOf('\n  function reuseSmsHistory_');
assert.ok(sendStart !== -1 && sendEnd > sendStart);
assert.ok(receipt.slice(sendStart, sendEnd).indexOf('label: window._unbookedSmsTarget ? \'미예약 안내\' : smsCurrentLabel()') !== -1);

console.log('member-sms.test.js ok');
