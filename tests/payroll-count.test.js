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
    '\nreturn { payrollMonthTabNames_, payrollStaffKey_, payrollPersonKey_, countPayrollSlots_, parsePayrollScheduleGrid_, payrollCountFromGrid_, payrollWriteBackCells_, countPayrollDays_ };'
)();

assert.deepStrictEqual(api.payrollMonthTabNames_('2026-11'), ['26-11월', '26-11월']);
assert.deepStrictEqual(api.payrollMonthTabNames_('2026-03'), ['26-3월', '26-03월']);
assert.strictEqual(api.payrollStaffKey_('최진옥'), 'choi');
assert.strictEqual(api.payrollStaffKey_('p-sangmin'), 'sangmin');

function slot(time, name, session) {
  return { time: time, name: name, session: session || '' };
}

const choiSlots = [
  slot('10:00', '회원A', ''),
  slot('10:30', '〃', '〃'),
  slot('11:00', '회원B', ''),
  slot('11:30', '회원C', ''),
  slot('12:00', '상담', ''),
  slot('12:30', '〃', ''),
  slot('13:00', '체험단', ''),
  slot('13:30', '〃', ''),
  slot('14:00', '****', ''),
  slot('14:30', '노쇼', ''),
  slot('15:00', '회원D', '결석'),
  slot('15:30', '〃', ''),
  slot('16:00', '취소', ''),
  slot('16:30', '', ''),
  slot('17:00', '회원E', '')
];
const choi = api.countPayrollSlots_(choiSlots, 'choi', '2026-11-02');
assert.strictEqual(choi.count, 4, '최진옥: 연속 두 칸은 1건, 체험단 포함, 제외 칸은 빼기');
assert.deepStrictEqual(choi.excluded.map(function (row) { return row.kind; }), [
  '상담', '상담', '이름 없음', '노쇼', '결석', '결석', '취소'
]);

const sangmin = api.countPayrollSlots_(choiSlots, 'sangmin', '2026-11-02');
assert.strictEqual(sangmin.count, 5, '이상민: 이름 칸마다 1건, 〃는 따로 세지 않음');
assert.ok(sangmin.excluded.some(function (row) { return row.kind === '이름 없음'; }));
assert.ok(sangmin.excluded.some(function (row) { return row.kind === '노쇼'; }));
assert.ok(!sangmin.excluded.some(function (row) { return row.text === '〃'; }));

const emptySession = api.countPayrollSlots_([
  slot('09:00', '회원A', ''),
  slot('09:30', '', '')
], 'sangmin', '2026-11-04');
assert.strictEqual(emptySession.count, 1, '이름이 있고 회차가 비어 있으면 포함한다');

const manualNumber = api.countPayrollSlots_([
  slot('09:00', '12', ''),
  slot('09:30', '회원A', '3/10')
], 'sangmin', '2026-11-04');
assert.strictEqual(manualNumber.count, 1, '이름 칸의 숫자는 건수로 세지 않는다');

const sameNamePair = api.countPayrollSlots_([
  slot('18:00', '김현지', ''),
  slot('', '김현지', ''),
  slot('', '이재범', '31/30'),
  slot('21:00', '이재범', '')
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
assert.strictEqual(sameNameWithPhone.count, 2, '이름 칸의 전화번호는 같은 사람으로 묶는다');

function sampleGrid() {
  return [
    ['', '11/2', '', '', '', '', '', '11/3', '', '', '', '', ''],
    ['시간', '박준규', '회차', '최진옥', '회차', '이상민', '회차', '박준규', '회차', '최진옥', '회차', '이상민', '회차'],
    ['10:00', '', '', '회원A', '', '회원C', '1/8', '', '', '회원F', '', '체험단', ''],
    ['10:30', '', '', '〃', '〃', '회원D', '', '', '', '〃', '', '', ''],
    ['11:00', '', '', '상담', '', '****', '', '', '', '', '', '노 쇼', ''],
    ['11:30', '', '', '〃', '', '', '', '', '', '', '', '', ''],
    ['취소/변경', '', '', '8', '', '', '', '', '', '', '', '', '']
  ];
}

const fromGrid = api.payrollCountFromGrid_(sampleGrid(), '2026-11', 'choi');
assert.strictEqual(fromGrid.count, 2);
assert.deepStrictEqual(fromGrid.days, [
  { date: '2026-11-02', count: 1 },
  { date: '2026-11-03', count: 1 }
]);
assert.ok(fromGrid.excluded.some(function (row) {
  return row.date === '2026-11-02' && row.kind === '상담';
}));
assert.deepStrictEqual(fromGrid.cancelRows, [7]);
fromGrid.writeCells.forEach(function (cell) {
  assert.notStrictEqual(cell.col, cell.nameCol);
  assert.strictEqual(cell.row, 7);
  assert.ok(cell.value === 1);
});
const nameCells = fromGrid.writeCells.filter(function (cell) { return cell.col === 4 || cell.col === 10; });
assert.strictEqual(nameCells.length, 0, '이름 칸에는 되돌려 쓰지 않는다');

const sangminGrid = api.payrollCountFromGrid_(sampleGrid(), '2026-11', 'sangmin');
assert.strictEqual(sangminGrid.count, 3, '회원C, 회원D, 체험단');
assert.ok(sangminGrid.excluded.some(function (row) { return row.kind === '이름 없음'; }));
assert.ok(sangminGrid.excluded.some(function (row) { return row.kind === '노쇼'; }));

function novemberTabWithNextMonth() {
  return [
    ['', '11/2', '', '12/1', ''],
    ['시간', '최진옥', '회차', '최진옥', '회차'],
    ['10:00', '회원A', '', '회원B', ''],
    ['10:30', '〃', '', '〃', ''],
    ['취소/변경', '', '', '', '']
  ];
}
const novemberOnly = api.payrollCountFromGrid_(novemberTabWithNextMonth(), '2026-11', 'choi');
assert.strictEqual(novemberOnly.count, 1, '11월 탭 오른쪽의 12월 칸은 11월 집계에서 뺀다');
assert.deepStrictEqual(novemberOnly.days, [{ date: '2026-11-02', count: 1 }]);
assert.ok(!novemberOnly.days.some(function (day) { return String(day.date).indexOf('2026-12') === 0; }));
const decemberOnly = api.payrollCountFromGrid_(novemberTabWithNextMonth(), '2026-12', 'choi');
assert.strictEqual(decemberOnly.count, 1, '12월로 집계하면 12월 칸만 센다');
assert.deepStrictEqual(decemberOnly.days, [{ date: '2026-12-01', count: 1 }]);

const november = [];
for (let row = 0; row < 162; row++) november.push(['']);
[30, 63, 96, 129, 162].forEach(function (line) {
  november[line - 1][0] = '취소/변경';
});
const foundRows = api.parsePayrollScheduleGrid_(november, '2026-11').cancelRows;
assert.deepStrictEqual(foundRows, [30, 63, 96, 129, 162]);

const receipt = fs.readFileSync(path.join(__dirname, '..', '영수증.html'), 'utf8');
assert.ok(receipt.indexOf("action: 'payrollCountCases'") >= 0);
assert.ok(receipt.indexOf('writeBack: false') >= 0);
assert.ok(receipt.indexOf('스케줄 집계 서버 기능이 아직 배포되지 않았습니다') >= 0);
assert.ok(receipt.indexOf("? '급여 계산' : '+추가'") >= 0);
assert.ok(receipt.indexOf('input[type="month"]') >= 0);
assert.ok(receipt.indexOf('-webkit-appearance: none;') >= 0);
assert.ok(receipt.indexOf('appearance: none;') >= 0);
assert.ok(receipt.indexOf('.pay-calc-month {\n    text-align: center;') >= 0);

console.log('ok payroll-count');
