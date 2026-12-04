'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

function extractFunction(source, name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const match = re.exec(source);
  assert.ok(match, name + ' 함수가 index.html에 있어야 한다');
  const brace = source.indexOf('{', match.index);
  let depth = 0;
  let quote = '';
  for (let i = brace; i < source.length; i += 1) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      if (c === '\\') {
        i += 1;
        continue;
      }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && next === '/') {
      const nl = source.indexOf('\n', i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      assert.ok(end !== -1, name + ' 블록 주석이 닫혀야 한다');
      i = end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      continue;
    }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  throw new Error(name + ' 함수 끝을 찾지 못했다');
}

const storeSrc = extractFunction(html, 'storePendingScheduleSync_');
const retrySrc = extractFunction(html, 'retryScheduleSyncFromResult_');
const footnotesSrc = extractFunction(html, 'buildScheduleSyncFootnotesHtml_');

assert.ok(retrySrc.includes('runOpts.auto'), '자동 반영 분기가 있어야 한다');
assert.ok(retrySrc.includes("action: 'instructorRetryScheduleSync'"));
assert.ok(!retrySrc.includes('function refreshInlineAttendResultScheduleSync_'));
assert.ok(html.includes('스케줄표 반영 중… (출석은 저장됨)'));
assert.ok(html.includes('스케줄표 자동 반영 실패 — 출석 결과의 「스케줄표 재반영」을 눌러 주세요'));

const triggerMarker = 'if (data.scheduleSyncDeferred && state.pendingScheduleSync)';
const triggerAt = html.indexOf(triggerMarker);
assert.ok(triggerAt !== -1, '출석 결과 표시 뒤에 자동 반영 조건이 있어야 한다');
assert.strictEqual(html.indexOf(triggerMarker, triggerAt + triggerMarker.length), -1);
const triggerBrace = html.indexOf('{', triggerAt);
let triggerDepth = 0;
let triggerEnd = -1;
for (let i = triggerBrace; i < html.length; i += 1) {
  if (html[i] === '{') triggerDepth += 1;
  else if (html[i] === '}') {
    triggerDepth -= 1;
    if (triggerDepth === 0) {
      triggerEnd = i;
      break;
    }
  }
}
assert.ok(triggerEnd > triggerBrace);
const triggerSrc =
  'function triggerDeferredScheduleSync_(data) {\n' +
  html.slice(triggerAt, triggerEnd + 1) +
  '\n}';

const sandbox = {
  console: console,
};
vm.runInNewContext(
  [
    'var state = { pendingScheduleSync: null, selected: null, lastAttendResultData: null, inlineAttendResult: { html: "" }, lastAttendResultOpts: {}, selectedKey: "" };',
    'var apiResult = null;',
    'var apiError = null;',
    'var apiCalls = [];',
    'var toasts = [];',
    'var buttonLocks = [];',
    'var refreshCount = 0;',
    'var timeouts = [];',
    'function memberKey(m) { return String((m && m.id) || ""); }',
    'function escapeHtml(s) { return String(s == null ? "" : s); }',
    'function toast(msg) { toasts.push(String(msg)); }',
    'function setSessionActionButtonsDisabled(disabled) { buttonLocks.push(!!disabled); }',
    'function refreshInlineAttendResultScheduleSync_() { refreshCount += 1; }',
    'var _scheduleSyncAutoBusy_ = false;',
    'var timingRecords = [];',
    'function recordAttendTiming_(kind, info) { timingRecords.push({ kind: kind, info: info }); }',
    'async function api(payload, opts) {',
    '  apiCalls.push({ payload: payload, opts: opts });',
    '  if (apiError) throw apiError;',
    '  return apiResult;',
    '}',
    'function setTimeout(fn, ms) { timeouts.push({ fn: fn, ms: ms }); return timeouts.length; }',
    storeSrc,
    retrySrc,
    footnotesSrc,
    triggerSrc,
  ].join('\n'),
  sandbox
);

function fixtureMember() {
  return { id: 'm1', suffix8: '00000000', rowKey: 'r1', phoneLast4: '0000', name: '회원' };
}

function reset() {
  sandbox.state.pendingScheduleSync = null;
  sandbox.state.selected = null;
  sandbox.state.lastAttendResultData = null;
  sandbox.state.inlineAttendResult = { html: '' };
  sandbox.state.lastAttendResultOpts = {};
  sandbox.state.selectedKey = '';
  sandbox.apiResult = { ok: true, scheduleSynced: true, scheduleSyncMessage: '' };
  sandbox.apiError = null;
  sandbox.apiCalls.length = 0;
  sandbox.toasts.length = 0;
  sandbox.buttonLocks.length = 0;
  sandbox.refreshCount = 0;
  sandbox.timeouts.length = 0;
}

function arm(member, data) {
  sandbox.state.selected = member;
  sandbox.state.selectedKey = sandbox.memberKey(member);
  sandbox.state.lastAttendResultData = data;
  sandbox.storePendingScheduleSync_(member, data);
  sandbox.triggerDeferredScheduleSync_(data);
}

(async function () {
  reset();
  const synced = { completed: true, ok: true, scheduleSynced: true };
  arm(fixtureMember(), synced);
  assert.strictEqual(sandbox.state.pendingScheduleSync, null);
  assert.strictEqual(sandbox.timeouts.length, 0);
  assert.strictEqual(sandbox.apiCalls.length, 0);

  reset();
  const failed = {
    completed: true,
    ok: true,
    scheduleSynced: false,
    scheduleSyncMessage: '실패',
  };
  arm(fixtureMember(), failed);
  assert.ok(sandbox.state.pendingScheduleSync);
  assert.strictEqual(sandbox.state.pendingScheduleSync.deferred, false);
  assert.strictEqual(sandbox.state.pendingScheduleSync.scheduleInstHint, '');
  assert.strictEqual(sandbox.timeouts.length, 0);
  assert.strictEqual(sandbox.apiCalls.length, 0);
  const failedHtml = sandbox.buildScheduleSyncFootnotesHtml_(failed);
  assert.ok(failedHtml.includes('스케줄표 반영:'));
  assert.ok(!failedHtml.includes('스케줄표 반영 중'));

  reset();
  const absentFlag = { completed: true, ok: true, scheduleSynced: false };
  arm(fixtureMember(), absentFlag);
  assert.strictEqual(sandbox.timeouts.length, 0);
  assert.strictEqual(!!sandbox.state.pendingScheduleSync.deferred, false);

  reset();
  const notAttended = { completed: false, scheduleSynced: false, scheduleSyncDeferred: true };
  arm(fixtureMember(), notAttended);
  assert.strictEqual(sandbox.state.pendingScheduleSync, null);
  assert.strictEqual(sandbox.timeouts.length, 0);
  assert.strictEqual(sandbox.apiCalls.length, 0);

  reset();
  const deferred = {
    completed: true,
    ok: true,
    scheduleSynced: false,
    scheduleSyncDeferred: true,
    scheduleInstHint: 'hint-fixture',
    pendingFamilySyncTargets: [{ id: 'step-1' }],
    scheduleSyncMessage: '',
  };
  const member = fixtureMember();
  arm(member, deferred);
  assert.strictEqual(sandbox.state.pendingScheduleSync.deferred, true);
  assert.strictEqual(sandbox.state.pendingScheduleSync.scheduleInstHint, 'hint-fixture');
  assert.strictEqual(sandbox.state.pendingScheduleSync.memberKey, 'm1');
  assert.deepStrictEqual(sandbox.state.pendingScheduleSync.pendingFamilySyncTargets, [{ id: 'step-1' }]);
  const pendingHtml = sandbox.buildScheduleSyncFootnotesHtml_(deferred);
  assert.ok(pendingHtml.includes('스케줄표 반영 중… (출석은 저장됨)'));
  assert.ok(pendingHtml.includes('retryScheduleSyncFromResult_()'));
  assert.ok(!pendingHtml.includes('스케줄표 반영:'));
  assert.strictEqual(sandbox.timeouts.length, 1);
  assert.strictEqual(sandbox.timeouts[0].ms, 300);
  assert.strictEqual(sandbox.apiCalls.length, 0);

  sandbox.apiResult = {
    ok: true,
    scheduleSynced: true,
    partialSync: false,
    scheduleSyncMessage: '반영됨',
    pendingFamilySyncTargets: [],
    syncedFamilyTargets: [],
  };
  sandbox.timeouts[0].fn();
  await Promise.resolve();
  assert.strictEqual(sandbox.apiCalls.length, 1);
  assert.strictEqual(sandbox.apiCalls[0].payload.action, 'instructorRetryScheduleSync');
  assert.strictEqual(sandbox.apiCalls[0].payload.scheduleInstHint, 'hint-fixture');
  assert.strictEqual(sandbox.apiCalls[0].payload.suffix8, '00000000');
  assert.deepStrictEqual(sandbox.apiCalls[0].payload.pendingFamilySyncTargets, [{ id: 'step-1' }]);
  assert.strictEqual(sandbox.apiCalls[0].opts.timeoutMs, 60000);
  assert.strictEqual(sandbox.apiCalls[0].opts.preferPost, true);
  assert.strictEqual(sandbox.buttonLocks.length, 0);
  assert.strictEqual(sandbox.toasts.length, 0);
  assert.strictEqual(deferred.scheduleSynced, true);
  assert.strictEqual(deferred.scheduleSyncDeferred, false);
  assert.strictEqual(deferred.scheduleSyncMessage, '반영됨');
  assert.strictEqual(sandbox.state.pendingScheduleSync, null);
  assert.ok(sandbox.refreshCount >= 1);

  reset();
  const deferredFail = {
    completed: true,
    ok: true,
    scheduleSynced: false,
    scheduleSyncDeferred: true,
    scheduleInstHint: 'hint-fixture',
    scheduleSyncMessage: '',
  };
  arm(fixtureMember(), deferredFail);
  sandbox.apiResult = { ok: false, message: '시트 잠김' };
  sandbox.timeouts[0].fn();
  await Promise.resolve();
  assert.strictEqual(sandbox.apiCalls.length, 1);
  assert.strictEqual(sandbox.buttonLocks.length, 0);
  assert.deepStrictEqual(Array.from(sandbox.toasts), [
    '스케줄표 자동 반영 실패 — 출석 결과의 「스케줄표 재반영」을 눌러 주세요',
  ]);
  assert.strictEqual(deferredFail.scheduleSyncDeferred, false);
  assert.strictEqual(deferredFail.scheduleSyncMessage, '시트 잠김');
  assert.strictEqual(sandbox.refreshCount, 1);

  reset();
  const deferredThrow = {
    completed: true,
    ok: true,
    scheduleSynced: false,
    scheduleSyncDeferred: true,
    scheduleSyncMessage: '',
  };
  arm(fixtureMember(), deferredThrow);
  sandbox.apiError = new Error('network');
  sandbox.timeouts[0].fn();
  await Promise.resolve();
  assert.strictEqual(sandbox.apiCalls.length, 1);
  assert.strictEqual(deferredThrow.scheduleSyncMessage, '자동 반영 실패');
  assert.strictEqual(deferredThrow.scheduleSyncDeferred, false);
  assert.strictEqual(sandbox.buttonLocks.length, 0);

  reset();
  const deferredSwitch = {
    completed: true,
    ok: true,
    scheduleSynced: false,
    scheduleSyncDeferred: true,
    scheduleInstHint: 'hint-fixture',
    scheduleSyncMessage: '',
  };
  arm(fixtureMember(), deferredSwitch);
  sandbox.state.selected = { id: 'm2', suffix8: '00000000', rowKey: 'r2', phoneLast4: '0000', name: '회원' };
  sandbox.state.lastAttendResultData = {
    completed: true,
    scheduleSynced: false,
    scheduleSyncDeferred: true,
    scheduleSyncMessage: '다른 결과',
  };
  sandbox.apiResult = { ok: true, scheduleSynced: true, scheduleSyncMessage: '반영됨' };
  sandbox.timeouts[0].fn();
  await Promise.resolve();
  assert.strictEqual(sandbox.apiCalls.length, 1);
  assert.strictEqual(sandbox.state.lastAttendResultData.scheduleSyncDeferred, true);
  assert.strictEqual(sandbox.state.lastAttendResultData.scheduleSyncMessage, '다른 결과');
  assert.strictEqual(sandbox.refreshCount, 0);
  assert.strictEqual(sandbox.toasts.length, 0);

  reset();
  sandbox.state.pendingScheduleSync = null;
  await sandbox.retryScheduleSyncFromResult_({ auto: true });
  assert.strictEqual(sandbox.apiCalls.length, 0);
  assert.strictEqual(sandbox.toasts.length, 0);

  reset();
  const manualData = {
    completed: true,
    scheduleSynced: false,
    scheduleSyncMessage: '실패',
  };
  const manualMember = fixtureMember();
  sandbox.state.selected = manualMember;
  sandbox.state.lastAttendResultData = manualData;
  sandbox.storePendingScheduleSync_(manualMember, manualData);
  sandbox.apiResult = {
    ok: true,
    scheduleSynced: true,
    partialSync: false,
    scheduleSyncMessage: '',
    pendingFamilySyncTargets: [],
    syncedFamilyTargets: [],
  };
  await sandbox.retryScheduleSyncFromResult_();
  assert.strictEqual(sandbox.timeouts.length, 0);
  assert.strictEqual(sandbox.apiCalls.length, 1);
  assert.strictEqual(sandbox.apiCalls[0].payload.action, 'instructorRetryScheduleSync');
  assert.strictEqual(sandbox.apiCalls[0].payload.scheduleInstHint, '');
  assert.deepStrictEqual(Array.from(sandbox.buttonLocks), [true, false]);
  assert.ok(sandbox.toasts.indexOf('스케줄표 재반영 중…') !== -1);
  assert.ok(sandbox.toasts.indexOf('스케줄표 반영 완료') !== -1);
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
