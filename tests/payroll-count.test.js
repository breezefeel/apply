'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const sourcePath = path.join(__dirname, '..', 'apps-script', 'payrollCountCases.gs');
const sourceText = fs.readFileSync(sourcePath, 'utf8');
const startMark = '/* payroll-count:start */';
const endMark = '/* payroll-count:end */';
const start = sourceText.indexOf(startMark);
const end = sourceText.indexOf(endMark);
assert.ok(start !== -1 && end > start, '집계 함수 구간이 있어야 한다');
const source = sourceText.slice(start + startMark.length, end);
const api = new Function(
  source +
    '\nreturn { payrollMonthTabNames_, payrollStaffKey_, payrollPersonKey_, countPayrollSlots_, parsePayrollScheduleGrid_, payrollCountFromGrid_, countPayrollDays_, payrollBuildWritePlan_, payrollClassifySlot_ };'
)();

assert.deepStrictEqual(api.payrollMonthTabNames_('2026-11'), ['26-11월', '26-11월']);
assert.deepStrictEqual(api.payrollMonthTabNames_('2026-03'), ['26-3월', '26-03월']);
assert.strictEqual(api.payrollStaffKey_('최진옥'), 'choi');
assert.strictEqual(api.payrollStaffKey_('p-sangmin'), 'sangmin');

function slot(time, name, session) {
  return { time: time, name: name, session: session || '' };
}

// 최진옥: 2칸 페어 = 1건, 1칸 단독(일반 회원)은 확인 필요, 상담등록은 상담 +1,
// 결석은 수업 포함, 노쇼·취소·기호 칸(****)은 제외, 일반 상담은 확인 필요
const choiSlots = [
  slot('10:00', '회원A\n010-1111-2222', ''),
  slot('10:30', '〃', '〃'),
  slot('11:00', '회원B\n010-2222-3333', '3/8'),
  slot('11:30', '회원B\n010-2222-3333', '〃'),
  slot('12:00', '상담', ''),
  slot('12:30', '〃', ''),
  slot('13:00', '체험단', ''),
  slot('13:30', '〃', '〃'),
  slot('14:00', '****', ''),
  slot('14:30', '노쇼', ''),
  slot('15:00', '회원D\n010-4444-5555', '결석'),
  slot('15:30', '〃', ''),
  slot('16:00', '취소', ''),
  slot('16:30', '', ''),
  slot('17:00', '회원E\n010-5555-6666', '')
];
const choi = api.countPayrollSlots_(choiSlots, 'choi', '2026-11-02');
assert.strictEqual(choi.count, 4, '최진옥: 회원A 페어·회원B 페어·체험단 페어·회원D 결석 페어 = 4건');
assert.strictEqual(choi.consults, 0);
assert.deepStrictEqual(choi.excluded.map(function (row) { return row.kind; }), [
  '이름 가림', '노쇼', '취소'
]);
assert.ok(choi.needsReview.some(function (row) { return row.kind === '상담(보너스 확인)'; }), '일반 상담은 확인 필요');
assert.ok(choi.needsReview.some(function (row) { return row.kind === '1칸 단독'; }));

// 이상민: 한 칸 = 1건 (〃·숫자는 따로 세지 않음)
const sangminSlots = [
  slot('10:00', '회원A\n010-1111-2222', ''),
  slot('10:30', '〃', '〃'),
  slot('11:00', '회원B\n010-2222-3333', '3/8'),
  slot('11:30', '회원C\n010-3333-4444', '4/8'),
  slot('12:00', '상담', ''),
  slot('12:30', '상담등록', ''),
  slot('13:00', '****', ''),
  slot('14:00', '노쇼', ''),
  slot('15:00', '회원D\n010-4444-5555', '결석'),
  slot('16:00', '12', '')
];
const sangmin = api.countPayrollSlots_(sangminSlots, 'sangmin', '2026-11-02');
assert.strictEqual(sangmin.count, 4, '이상민: 회원A·회원B·회원C + 회원D 결석 = 4건');
assert.strictEqual(sangmin.consults, 1, '상담등록 1건 → 상담 +1');
assert.ok(!sangmin.excluded.some(function (row) { return row.kind === '상담'; }), '일반 상담은 제외가 아니라 확인 필요');
assert.ok(sangmin.needsReview.some(function (row) { return row.kind === '상담(보너스 확인)'; }));
assert.ok(sangmin.excluded.some(function (row) { return row.kind === '이름 가림'; }), '**** 칸은 자동 제외');
assert.ok(!sangmin.needsReview.some(function (row) { return row.kind === '이름 가림'; }));
assert.ok(sangmin.excluded.some(function (row) { return row.kind === '노쇼'; }));
assert.ok(!sangmin.excluded.some(function (row) { return row.kind === '결석'; }), '결석은 제외가 아니라 수업 카운트');
assert.ok(!sangmin.excluded.some(function (row) { return row.text === '〃'; }));

const emptySession = api.countPayrollSlots_([
  slot('09:00', '회원A\n010-1111-2222', ''),
  slot('09:30', '', '')
], 'sangmin', '2026-11-04');
assert.strictEqual(emptySession.count, 1, '이름+전화번호가 있고 회차가 비어 있으면 포함한다');

const manualNumber = api.countPayrollSlots_([
  slot('09:00', '12', ''),
  slot('09:30', '회원A\n010-1111-2222', '3/10')
], 'sangmin', '2026-11-04');
assert.strictEqual(manualNumber.count, 1, '이름 칸의 숫자는 건수로 세지 않는다');

const sameNamePair = api.countPayrollSlots_([
  slot('18:00', '김현지\n010-8249-6575', ''),
  slot('', '김현지\n010-8249-6575', ''),
  slot('', '이재범\n010-4036-5107', '31/30'),
  slot('21:00', '이재범\n010-4036-5107', '')
], 'choi', '2026-11-18');
assert.strictEqual(sameNamePair.count, 2, '같은 이름이 이어지면 〃 없이도 한 쌍으로 센다');

assert.strictEqual(api.payrollPersonKey_('김현지 010-0000-0000'), '김현지');
assert.strictEqual(api.payrollPersonKey_('김현지\n010-0000-0000'), '김현지');
const sameNameWithPhone = api.countPayrollSlots_([
  slot('18:00', '김현지 010-0000-0000', ''),
  slot('', '김현지\n010-0000-0000', ''),
  slot('', '이재범 010-0000-0000', '31/30'),
  slot('21:00', '이재범', '')
], 'choi', '2026-11-18');
assert.strictEqual(sameNameWithPhone.count, 1, '전화번호는 같은 사람으로 묶고, 전화번호 없는 1칸은 확인 필요');

function sampleGrid() {
  return [
    ['', '11/2', '', '', '', '', '', '11/3', '', '', '', '', ''],
    ['시간', '박준규', '회차', '최진옥', '회차', '이상민', '회차', '박준규', '회차', '최진옥', '회차', '이상민', '회차'],
    ['10:00', '', '', '회원A\n010-1111-2222', '1/8', '회원C\n010-3333-4444', '1/8', '', '', '회원F\n010-6666-7777', '2/8', '체험단', ''],
    ['10:30', '', '', '〃', '〃', '회원D\n010-4444-5555', '', '', '', '〃', '〃', '', ''],
    ['11:00', '', '', '상담', '', '****', '', '', '', '상담등록', '', '노 쇼', ''],
    ['11:30', '', '', '〃', '', '', '', '', '', '', '', '', ''],
    ['취소/변경', '', '', '8', '', '', '', '', '', '', '', '', '']
  ];
}

const fromGrid = api.payrollCountFromGrid_(sampleGrid(), '2026-11', 'choi');
assert.strictEqual(fromGrid.count, 2, '회원A 2칸 페어 + 회원F 2칸 페어 = 수업 2건');
assert.strictEqual(fromGrid.consults, 1, '12/3 상담등록 1건');
assert.deepStrictEqual(fromGrid.days, [
  { date: '2026-11-02', count: 1, consults: 0 },
  { date: '2026-11-03', count: 1, consults: 1 }
]);
assert.ok(fromGrid.needsReview.some(function (row) {
  return row.date === '2026-11-02' && row.kind === '상담(보너스 확인)';
}), '일반 상담은 확인 필요로 보고');
assert.ok(!fromGrid.excluded.some(function (row) { return row.kind === '상담'; }));
assert.deepStrictEqual(fromGrid.cancelRows, [7]);
assert.ok(fromGrid.final.summaryText.indexOf('수업 2건 · 상담등록 1건') >= 0);

const sangminGrid = api.payrollCountFromGrid_(sampleGrid(), '2026-11', 'sangmin');
assert.strictEqual(sangminGrid.count, 3, '이상민: 회원C, 회원D, 체험단 = 3건');
assert.ok(sangminGrid.excluded.some(function (row) { return row.kind === '이름 가림'; }), '**** 칸은 제외');
assert.ok(!sangminGrid.needsReview.some(function (row) { return row.kind === '이름 가림'; }));
assert.ok(sangminGrid.excluded.some(function (row) { return row.kind === '노쇼'; }));

function novemberTabWithNextMonth() {
  return [
    ['', '11/2', '', '12/1', ''],
    ['시간', '최진옥', '회차', '최진옥', '회차'],
    ['10:00', '회원A\n010-1111-2222', '', '회원B\n010-2222-3333', ''],
    ['10:30', '〃', '', '〃', ''],
    ['취소/변경', '', '', '', '']
  ];
}
const novemberOnly = api.payrollCountFromGrid_(novemberTabWithNextMonth(), '2026-11', 'choi');
assert.strictEqual(novemberOnly.count, 1, '11월 탭 오른쪽의 12월 칸은 11월 집계에서 뺀다');
assert.deepStrictEqual(novemberOnly.days, [{ date: '2026-11-02', count: 1, consults: 0 }]);
assert.ok(!novemberOnly.days.some(function (day) { return String(day.date).indexOf('2026-12') === 0; }));
const decemberOnly = api.payrollCountFromGrid_(novemberTabWithNextMonth(), '2026-12', 'choi');
assert.strictEqual(decemberOnly.count, 1, '12월로 집계하면 12월 칸만 센다');
assert.deepStrictEqual(decemberOnly.days, [{ date: '2026-12-01', count: 1, consults: 0 }]);

const november = [];
for (let row = 0; row < 162; row++) november.push(['']);
[30, 63, 96, 129, 162].forEach(function (line) {
  november[line - 1][0] = '취소/변경';
});
const foundRows = api.parsePayrollScheduleGrid_(november, '2026-11').cancelRows;
assert.deepStrictEqual(foundRows, [30, 63, 96, 129, 162]);

// 시트 표시 계획 — 글자를 쓰는 칸은 '취소/변경' 줄 회차 칸과 월 하단 합계 행뿐
const plan = api.payrollBuildWritePlan_(sampleGrid(), '2026-11', 'choi');
assert.ok(plan.colors.length >= 1, '수업 인정 칸에 배경색 계획이 있어야 한다');
assert.ok(plan.dayLines.some(function (line) {
  return line.date === '2026-11-02' && line.row === 7 && line.col === 5 && line.value === '1건';
}));
assert.ok(plan.dayLines.some(function (line) {
  return line.date === '2026-11-03' && line.row === 7 && line.col === 11 && line.value === '1건 · 상담+1';
}));
plan.colors.forEach(function (cell) {
  assert.ok(cell.col === 5 || cell.col === 11, '최진옥 회차 칸(E·K열)만 칠한다');
  assert.ok(['#dcfce7', '#fef3c7', '#ffedd5'].indexOf(cell.color) >= 0);
});
assert.ok(plan.colors.some(function (cell) { return cell.row === 3 && cell.col === 5; }));
assert.ok(plan.colors.some(function (cell) { return cell.row === 4 && cell.col === 5; }), '2칸 페어는 두 칸 모두 칠한다');
assert.ok(plan.colors.some(function (cell) { return cell.row === 5 && cell.col === 11 && cell.color === '#fef3c7'; }), '상담등록은 금색');
const namedCells = plan.colors.filter(function (cell) { return cell.col === 4 || cell.col === 10; });
assert.strictEqual(namedCells.length, 0, '이름 칸에는 색도 쓰지 않는다');
assert.strictEqual(plan.summaryRow, 8, '마지막 취소/변경 줄 아래 빈 행에 최종 합계 1줄');
assert.ok(plan.summaryText.indexOf('최종(최진옥): 수업 2건 · 상담등록 1건') >= 0);

const receipt = fs.readFileSync(path.join(__dirname, '..', '영수증.html'), 'utf8');
assert.ok(receipt.indexOf("action: 'payrollCountCases'") >= 0);
assert.ok(receipt.indexOf('writeBack: false') >= 0);
assert.ok(receipt.indexOf('writeBack: true') >= 0);
assert.ok(receipt.indexOf('시트에 표시 적용') >= 0);
assert.ok(receipt.indexOf('스케줄 집계 서버 기능이 아직 배포되지 않았습니다') >= 0);
assert.ok(receipt.indexOf("? '급여 계산' : '+추가'") >= 0);
assert.ok(receipt.indexOf('input[type="month"]') >= 0);
assert.ok(receipt.indexOf('-webkit-appearance: none;') >= 0);
assert.ok(receipt.indexOf('appearance: none;') >= 0);
assert.ok(receipt.indexOf('.pay-calc-month {\n    text-align: center;') >= 0);

console.log('ok payroll-count');
