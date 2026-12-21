'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const startMark = '/* member-history:start */';
const endMark = '/* member-history:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start !== -1 && end > start, 'index.html에 회원 히스토리 표시 함수가 있어야 한다');

const source = html.slice(start + startMark.length, end);
const api = new Function(
  source +
    '\nreturn { CONDITION_HISTORY_PREVIEW_COUNT, conditionHistoryDateKey_, conditionHistoryGroupKey_, groupConditionHistoryByDate_, conditionHistoryVisibleGroups_ };'
)();

const newestFirst = [
  { dateStr: '2026-08-25', sessionNote: '최근' },
  { dateStr: '2026-08-18', sessionNote: '직전' },
  { dateStr: '2026-08-18', sessionNote: '같은 날 이전' },
  { dateStr: '2026-08-11', sessionNote: '이전' },
  { dateStr: '2026-08-04', sessionNote: '이전2' },
  { dateStr: '2026-07-28', sessionNote: '이전3' },
  { dateStr: '2026-07-21', sessionNote: '이전4' },
  { dateStr: '2026-07-07', sessionNote: '가장 오래됨' },
];

const originalOrder = newestFirst.map(function (item) { return item.dateStr + ':' + item.sessionNote; });
const groups = api.groupConditionHistoryByDate_(newestFirst);

assert.deepStrictEqual(
  newestFirst.map(function (item) { return item.dateStr + ':' + item.sessionNote; }),
  originalOrder,
  '화면 정렬이 서버 배열 순서를 바꾸면 안 된다'
);
assert.deepStrictEqual(
  groups.map(function (g) { return g.dateStr; }),
  ['2026-08-25', '2026-08-18', '2026-08-11', '2026-08-04', '2026-07-28', '2026-07-21', '2026-07-07']
);
assert.strictEqual(groups[0].items[0].sessionNote, '최근');
assert.deepStrictEqual(
  groups[1].items.map(function (item) { return item.sessionNote; }),
  ['직전', '같은 날 이전']
);

const oldestFirst = newestFirst.slice().reverse();
assert.deepStrictEqual(
  api.groupConditionHistoryByDate_(oldestFirst).map(function (g) { return g.dateStr; }),
  ['2026-08-25', '2026-08-18', '2026-08-11', '2026-08-04', '2026-07-28', '2026-07-21', '2026-07-07']
);

assert.strictEqual(api.CONDITION_HISTORY_PREVIEW_COUNT, 5);
assert.deepStrictEqual(
  api.conditionHistoryVisibleGroups_(groups, false).map(function (g) { return g.dateStr; }),
  ['2026-08-25', '2026-08-18', '2026-08-11', '2026-08-04', '2026-07-28']
);
assert.strictEqual(api.conditionHistoryVisibleGroups_(groups, true).length, 7);
assert.strictEqual(api.conditionHistoryGroupKey_(groups[0]), '2026-08-25');
assert.strictEqual(api.conditionHistoryDateKey_('2026-08-25 오전'), '2026-08-25');

assert.ok(html.indexOf('id="sessionCheckPanel"') < html.indexOf('id="memberConditionHistory"'), 'VAS 패널이 히스토리보다 앞에 있어야 한다');
assert.ok(html.indexOf('member-overview-main') !== -1);
assert.ok(html.indexOf('이전 기록 더보기') !== -1);
assert.ok(html.indexOf('최신이 배열 앞') !== -1, '직전 세션 참고 로직 주석이 유지되어야 한다');

console.log('member-history.test.js ok');
