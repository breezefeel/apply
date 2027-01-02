'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const sourceText = fs.readFileSync(path.join(root, 'apps-script', 'payrollCountCases.gs'), 'utf8');
const startMark = '/* payroll-count:start */';
const endMark = '/* payroll-count:end */';
const start = sourceText.indexOf(startMark);
const end = sourceText.indexOf(endMark);
assert.ok(start !== -1 && end > start, '집계 함수 구간이 있어야 한다');
const source = sourceText.slice(start + startMark.length, end);
const api = new Function(
  source +
    '\nreturn { payrollClassifySlot_, countPayrollSlots_, payrollCountFromGrid_, payrollFinalSummary_, payrollBuildWritePlan_, payrollApplyWritePlan_, payrollChooseSummaryRow_, payrollConsultUnit_, payrollCaseUnit_, payrollDayLineText_, payrollSessionCellText_ };'
)();

// ---------------------------------------------------------------------------
// 1. 확정 규칙 4분류
// ---------------------------------------------------------------------------
function cls(name, session) {
  return api.payrollClassifySlot_(name, session);
}
// 수업 인정 — N/M 회차 · 회원정보(이름+전화번호) · 실장님 · 체험단 · 결석(실제 이름 칸)
assert.strictEqual(cls('안성희\n010-2078-9617', '32/38').type, 'count');
assert.strictEqual(cls('안성희\n010-2078-9617', '32/38').kind, '회차');
assert.strictEqual(cls('김현지\n010-8249-6575', '').type, 'count', '이름+전화번호만 있어도 수업 인정');
assert.strictEqual(cls('김현지\n010-8249-6575', '').kind, '회원정보');
assert.strictEqual(cls('실장님', '완료').type, 'count', '실장님 포함');
assert.strictEqual(cls('실장님', '완료').kind, '실장님');
assert.strictEqual(cls('실장님', '완료').kind, '실장님');
assert.strictEqual(cls('박정민\n010-9920-4342', '체험단').type, 'count', '체험단 포함');
assert.strictEqual(cls('체험단', '').type, 'count');
assert.strictEqual(cls('황신재 /010-8288-1933', '체험단').kind, '체험단');

// 자동 제외 — 취소·노쇼 + 마스킹/기호 칸 + 비회원 메모 + 비수업 일정(완료여도 무조건)
assert.strictEqual(cls('회원', '취소').type, 'excluded');
assert.strictEqual(cls('회원', '노쇼').type, 'excluded');
assert.strictEqual(cls('회원', '노 쇼').kind, '노쇼');
assert.strictEqual(cls('김채영', '노쇼').type, 'excluded', '노쇼는 카운트하지 않는다');
assert.strictEqual(cls('김채영', '노쇼').kind, '노쇼');
// 결석 — 실제 이름이 있는 칸은 수업 인정
const absent = cls('김한', '결석');
assert.strictEqual(absent.type, 'count', '결석은 수업 카운트에 포함한다');
assert.strictEqual(absent.kind, '결석');
assert.strictEqual(cls('회원', '결석').type, 'count');
assert.strictEqual(cls('결석', '').type, 'excluded', '이름 칸에 결석만 적힌 칸은 제외');
// 마스킹/기호 칸 — 결석이 적혀 있어도 자동 제외
['***', '****', '*', '-', '?', '·', '※'].forEach(function (sym) {
  const c = cls(sym, '결석');
  assert.strictEqual(c.type, 'excluded', sym + ' + 결석 → 자동 제외');
  assert.strictEqual(c.kind, '이름 가림');
  assert.strictEqual(cls(sym, '').type, 'excluded', sym + ' 단독 → 자동 제외');
});
// 비회원 메모 — 결석이 적혀 있어도 제외
['퇴근', '휴가', '공석', '예약마감'].forEach(function (memo) {
  const c = cls(memo, '결석');
  assert.strictEqual(c.type, 'excluded', memo + ' + 결석 → 자동 제외');
  assert.strictEqual(c.kind, '비회원 메모');
  assert.strictEqual(c.keyword, memo);
});
const dental = cls('연세이도치과예약', '완료');
assert.strictEqual(dental.type, 'excluded', '연세이도치과예약 완료 → 무조건 제외');
assert.strictEqual(dental.kind, '비수업');
assert.strictEqual(dental.keyword, '치과');
const water = cls('쿠쿠 정수기', '완료');
assert.strictEqual(water.type, 'excluded', '쿠쿠 정수기 완료 → 무조건 제외');
assert.strictEqual(water.keyword, '정수기');
['병원', '점검', '수리', '미팅', '공사', '배송', '청소', '은행', '관공서', '우체국', '택배'].forEach(function (kw) {
  assert.strictEqual(cls(kw + ' 일정', '완료').type, 'excluded', kw + ' 키워드는 제외');
});
const plainConsult = cls('이효순\n010-5310-5695', '상담');
assert.strictEqual(plainConsult.type, 'review', '일반 상담은 수업 0건 · 확인 필요로 분리');
assert.strictEqual(plainConsult.kind, '상담(보너스 확인)');
const plainEval = cls('박명옥', '평가');
assert.strictEqual(plainEval.type, 'review', '일반 평가는 수업 0건 · 확인 필요로 분리');
assert.strictEqual(plainEval.kind, '평가(보너스 확인)');
const noShowConsult = api.countPayrollSlots_([{ time: '12:00', name: '이바다', session: '상담' }], 'sangmin', '2026-11-24');
assert.strictEqual(noShowConsult.count, 0, '일반 상담은 수업 0건');
assert.strictEqual(noShowConsult.consults, 0, '일반 상담은 보너스도 자동 0');
assert.strictEqual(noShowConsult.needsReview.length, 1, '일반 상담은 확인 필요 목록에 올린다');
assert.strictEqual(noShowConsult.needsReview[0].kind, '상담(보너스 확인)');
const plainEvalSangmin = api.countPayrollSlots_([{ time: '14:00', name: '박명옥', session: '평가' }], 'sangmin', '2026-12-03');
assert.strictEqual(plainEvalSangmin.count, 0, '일반 평가는 수업 0건');
assert.strictEqual(plainEvalSangmin.consults, 0);
assert.strictEqual(plainEvalSangmin.needsReview[0].kind, '평가(보너스 확인)');

// 상담등록·평가등록 — 수업 0, 상담 보너스 +1
['상담등록', '상담 등록', '상담완료·등록', '상담 등록 완료', '평가등록', '평가 등록'].forEach(function (label) {
  const c = cls('이상담\n010-2222-3333', label);
  assert.strictEqual(c.type, 'consult', label + ' → 상담 보너스 +1');
});
const consultOnly = api.countPayrollSlots_([
  { time: '11:00', name: '이상담\n010-2222-3333', session: '상담등록' },
  { time: '12:00', name: '김상담\n010-2222-3333', session: '상담 등록' }
], 'sangmin', '2026-12-01');
assert.strictEqual(consultOnly.count, 0, '상담등록은 수업 카운트 0');
assert.strictEqual(consultOnly.consults, 2, '상담등록 1건당 상담 +1');
const choiConsultSingle = api.countPayrollSlots_([
  { time: '11:00', name: '이상담\n010-2222-3333', session: '상담등록' }
], 'choi', '2026-12-01');
assert.strictEqual(choiConsultSingle.count, 0);
assert.strictEqual(choiConsultSingle.consults, 1, '최진옥은 1칸 상담등록도 상담 +1');

// 확인 필요 — 어디에도 딱 안 떨어지는 애매한 칸
assert.strictEqual(cls('메모만', '완료').type, 'review', '완료만 적힌 비정형 칸');
assert.strictEqual(cls('메모만', '완료').kind, '완료만 있음');
assert.strictEqual(cls('홍길동', '').type, 'review', '회차·전화번호 없는 단순 메모');
assert.strictEqual(cls('홍길동', '').kind, '회차 없음');
assert.strictEqual(cls('****', '').type, 'excluded', '이름 가림 칸은 제외');
assert.strictEqual(cls('****', '').kind, '이름 가림');
assert.strictEqual(cls('박명옥\n010-6422-9895', '평가').type, 'review');
assert.strictEqual(cls('박명옥\n010-6422-9895', '평가').kind, '평가(보너스 확인)');
assert.strictEqual(cls('인디바', '완료').type, 'review');
assert.strictEqual(cls('***', '결석').type, 'excluded', '이름이 가려져도 결석은 제외');
assert.strictEqual(cls('010-1234-5678', '').kind, '이름 없음');

// 최진옥 2칸 페어 vs 1칸 단독
const choiPair = api.countPayrollSlots_([
  { time: '10:00', name: '안성희\n010-2078-9617', session: '32/38' },
  { time: '10:30', name: '〃', session: '〃' }
], 'choi', '2026-12-01');
assert.strictEqual(choiPair.count, 1, '최진옥 2칸 페어 = 1건');
const choiSingle = api.countPayrollSlots_([
  { time: '11:00', name: 'MC Conaha Maelah Reeh\n010-3946-1887', session: '완료' }
], 'choi', '2026-12-28');
assert.strictEqual(choiSingle.count, 0, '최진옥 1칸 단독 회원은 조용히 세지 않는다');
assert.strictEqual(choiSingle.needsReview.length, 1);
assert.strictEqual(choiSingle.needsReview[0].kind, '1칸 단독');
const choiSingleMarker = api.countPayrollSlots_([
  { time: '11:00', name: '박정민\n010-9920-4342', session: '체험단' }
], 'choi', '2026-12-18');
assert.strictEqual(choiSingleMarker.count, 1, '1칸 단독이어도 체험단은 수업 인정');
const choiDental = api.countPayrollSlots_([
  { time: '14:30', name: '연세이도치과예약', session: '완료' }
], 'choi', '2026-12-15');
assert.strictEqual(choiDental.count, 0);
assert.strictEqual(choiDental.excluded.length, 1);
const choiShiljangPair = api.countPayrollSlots_([
  { time: '18:00', name: '실장님', session: '완료' },
  { time: '18:30', name: '실장님', session: '완료' }
], 'choi', '2026-12-21');
assert.strictEqual(choiShiljangPair.count, 1, '실장님 2칸은 한 건');
// 최진옥: 결석 + 〃 2칸 페어 = 1건 (김한 결석 예시)
const choiAbsentPair = api.countPayrollSlots_([
  { time: '16:00', name: '김한', session: '결석' },
  { time: '16:30', name: '김한', session: '〃' }
], 'choi', '2026-12-03');
assert.strictEqual(choiAbsentPair.count, 1, '최진옥 결석 2칸 페어 = 1건');
assert.strictEqual(choiAbsentPair.excluded.length, 0);
const choiAbsentDitto = api.countPayrollSlots_([
  { time: '16:00', name: '김한', session: '결석' },
  { time: '16:30', name: '〃', session: '〃' }
], 'choi', '2026-12-03');
assert.strictEqual(choiAbsentDitto.count, 1, '최진옥 결석 + 〃 2칸 페어 = 1건');
const choiAbsentSingle = api.countPayrollSlots_([
  { time: '11:00', name: '이소연\n010-8277-0714', session: '결석' }
], 'choi', '2026-12-31');
assert.strictEqual(choiAbsentSingle.count, 1, '최진옥 1칸 단독 결석도 수업 1건');
assert.strictEqual(choiAbsentSingle.needsReview.length, 0);
const choiMaskedAbsent = api.countPayrollSlots_([
  { time: '16:00', name: '***', session: '결석' },
  { time: '16:30', name: '***', session: '〃' }
], 'choi', '2026-12-03');
assert.strictEqual(choiMaskedAbsent.count, 0, '*** 결석은 최진옥도 카운트하지 않는다');
assert.strictEqual(choiMaskedAbsent.excluded.length, 1);
assert.strictEqual(choiMaskedAbsent.excluded[0].kind, '이름 가림');
// 이상민: 김채영 노쇼 2칸 모두 0건, *** 결석 0건
const sangminNoShow = api.countPayrollSlots_([
  { time: '14:00', name: '김채영', session: '노쇼' },
  { time: '14:30', name: '김채영', session: '노쇼' },
  { time: '15:00', name: '***', session: '결석' }
], 'sangmin', '2026-12-03');
assert.strictEqual(sangminNoShow.count, 0, '노쇼·*** 결석 모두 0건');
assert.strictEqual(sangminNoShow.consults, 0);
assert.strictEqual(sangminNoShow.excluded.filter(function (r) { return r.kind === '노쇼'; }).length, 2);
assert.strictEqual(sangminNoShow.excluded.filter(function (r) { return r.kind === '이름 가림'; }).length, 1);
assert.strictEqual(sangminNoShow.needsReview.length, 0);

// 이상민 1칸 = 1건
const sangminOne = api.countPayrollSlots_([
  { time: '10:00', name: '추상희\n010-2277-0952', session: '55/60' },
  { time: '10:30', name: '강예린\n\t010-8028-1390', session: '체험단' }
], 'sangmin', '2026-12-01');
assert.strictEqual(sangminOne.count, 2, '이상민 1칸 = 1건');

// 회차 칸이 시트에서 날짜(m/d)로 저장돼 getValues()가 Date를 주는 경우 → 'M/D' 문자열로 되돌려 회차 인정
assert.strictEqual(api.payrollSessionCellText_(new Date(2026, 0, 8)), '1/8');
assert.strictEqual(api.payrollSessionCellText_(new Date(2027, 1, 16)), '2/16');
assert.strictEqual(api.payrollSessionCellText_(new Date(2026, 7, 8)), '8/8');
assert.strictEqual(api.payrollSessionCellText_('2/16'), '2/16', '문자열 회차는 그대로');
const dateCellsGrid = [
  ['S', '12월 01일 (화)', '', '', '', '', ''],
  ['시간', '박준규', '회차', '최진옥', '회차', '이상민', '회차'],
  ['10:00', '', '', '김현지\n010-8249-6575', new Date(2026, 7, 8), '정문영\n010-8805-8563', new Date(2026, 1, 8)],
  ['10:30', '', '', '〃', '〃', '', ''],
  ['11:00', '', '', '', '', '이효순\n010-5310-5695', new Date(2027, 1, 16)],
  ['취소/변경', '', '', '', '', '', '']
];
const choiDateCells = api.payrollCountFromGrid_(dateCellsGrid, '2026-12', 'choi');
assert.strictEqual(choiDateCells.count, 1, 'Date(2026-08-08)→8/8 최진옥 페어 1건 인정');
assert.strictEqual(choiDateCells.needsReview.length, 0, 'Date 회차는 확인 필요로 빠지지 않는다');
const sangminDateCells = api.payrollCountFromGrid_(dateCellsGrid, '2026-12', 'sangmin');
assert.strictEqual(sangminDateCells.count, 2, 'Date(2026-02-08)→2/8, Date(2027-02-16)→2/16 각 1건 인정');
assert.strictEqual(sangminDateCells.needsReview.length, 0);
assert.deepStrictEqual(sangminDateCells.days, [{ date: '2026-12-01', count: 2, consults: 0 }]);

// ---------------------------------------------------------------------------
// 2. 상담 보너스 단가 분리 (최진옥 15,000원 · 이상민 7,500원)
// ---------------------------------------------------------------------------
assert.strictEqual(api.payrollConsultUnit_('choi'), 15000);
assert.strictEqual(api.payrollConsultUnit_('sangmin'), 7500);
assert.strictEqual(api.payrollCaseUnit_('choi', 80), 35000);
assert.strictEqual(api.payrollCaseUnit_('choi', 81), 37000);
assert.strictEqual(api.payrollCaseUnit_('choi', 121), 40000);
assert.strictEqual(api.payrollCaseUnit_('sangmin', 200), 18500);
const choiFinal = api.payrollFinalSummary_('choi', 34, 2, 1);
assert.strictEqual(choiFinal.consultUnit, 15000);
assert.strictEqual(choiFinal.consultAmount, 30000);
assert.strictEqual(choiFinal.gross, 34 * 35000 + 2 * 15000);
assert.strictEqual(
  choiFinal.summaryText,
  '최종(최진옥): 수업 34건 · 상담등록 2건 · 확인필요 1건 · 세전 1,220,000원'
);
const sangminFinal = api.payrollFinalSummary_('sangmin', 200, 3, 0);
assert.strictEqual(sangminFinal.consultUnit, 7500);
assert.strictEqual(sangminFinal.consultAmount, 22500);
assert.strictEqual(sangminFinal.gross, 200 * 18500 + 3 * 7500);
assert.strictEqual(
  sangminFinal.summaryText,
  '최종(이상민): 수업 200건 · 상담등록 3건 · 확인필요 0건 · 세전 3,722,500원'
);
assert.strictEqual(api.payrollDayLineText_(4, 0), '4건');
assert.strictEqual(api.payrollDayLineText_(4, 1), '4건 · 상담+1');
assert.strictEqual(api.payrollDayLineText_(0, 2), '0건 · 상담+2');

// ---------------------------------------------------------------------------
// 3. 시트 표시 (writeBack) — 계획 적용, 텍스트 무변경, 배경색·날짜 건수·최종 합계
// ---------------------------------------------------------------------------
function sampleValues() {
  function empty() { return ['', '', '', '', '', '', '', '', '', '', '', '', '']; }
  const rows = [];
  rows.push(['S', '12월 01일 (화)', '', '', '', '', '', '12월 02일 (수)', '', '', '', '', '']);
  rows.push(['시간', '박준규', '회차', '최진옥', '회차', '이상민', '회차', '박준규', '회차', '최진옥', '회차', '이상민', '회차']);
  // 3
  const r3 = empty(); r3[0] = '10:00'; r3[3] = '김하나\n010-1111-2222'; r3[4] = '12/20'; r3[5] = '조회원\n010-0000-1111'; r3[6] = '3/8'; r3[9] = '최다솜\n010-7777-8888'; r3[10] = '3/8';
  rows.push(r3);
  // 4 (10:30)
  const r4 = empty(); r4[3] = '〃'; r4[4] = '〃'; r4[9] = '〃'; r4[10] = '〃';
  rows.push(r4);
  // 5
  const r5 = empty(); r5[0] = '11:00'; r5[3] = '이상담\n010-2222-3333'; r5[4] = '상담등록'; r5[5] = '고상담\n010-9999-8888'; r5[6] = '상담등록'; r5[9] = '김상담\n010-6666-5555'; r5[10] = '상담 등록'; r5[11] = '상담둘\n010-8888-7777'; r5[12] = '상담 등록';
  rows.push(r5);
  rows.push(empty()); // 6 (11:30)
  // 7
  const r7 = empty(); r7[0] = '12:00'; r7[3] = '실장님'; r7[4] = '완료';
  rows.push(r7);
  rows.push(empty()); // 8
  // 9
  const r9 = empty(); r9[0] = '13:00'; r9[3] = '연세이도치과예약'; r9[4] = '완료'; r9[9] = '쿠쿠 정수기'; r9[10] = '완료';
  rows.push(r9);
  rows.push(empty()); // 10
  // 11
  const r11 = empty(); r11[0] = '14:00'; r11[3] = 'MC 게스트\n010-3333-4444'; r11[4] = '완료'; r11[9] = '메모만'; r11[10] = '완료';
  rows.push(r11);
  rows.push(empty()); // 12
  // 13
  const r13 = empty(); r13[0] = '15:00'; r13[9] = '박정민\n010-5555-6666'; r13[10] = '체험단';
  rows.push(r13);
  rows.push(empty()); // 14 (15:30)
  // 15
  const r15 = empty(); r15[0] = '16:00';
  rows.push(r15);
  rows.push(empty()); // 16 (16:30)
  // 17 취소/변경 줄 — 예전 값 '9' 가 있던 자리
  const r17 = empty(); r17[0] = '취소/변경'; r17[4] = '9';
  rows.push(r17);
  rows.push(empty()); // 18 최종 합계용 빈 행
  rows.push(empty()); // 19 【월간 통계】 간격 행(값 없음)
  // 20 통계 블록
  const r20 = empty(); r20[1] = '【월간 통계】 2026년 12월 강사 예약·완료';
  rows.push(r20);
  const r21 = empty(); r21[1] = '강사'; r21[2] = '회원 수'; r21[3] = '예약'; r21[4] = '완료';
  rows.push(r21);
  const r22 = empty(); r22[1] = '최진옥'; r22[2] = 60; r22[3] = 60; r22[4] = 60;
  rows.push(r22);
  return rows;
}

// 미리보기(집계) 결과
const counted = api.payrollCountFromGrid_(sampleValues(), '2026-12', 'choi');
assert.strictEqual(counted.count, 4, '최진옥: 12/01 김하나 페어 + 실장님, 12/02 최다솜 페어 + 체험단 = 4건');
assert.strictEqual(counted.consults, 2, '상담등록 2건');
assert.strictEqual(counted.needsReview.length, 2, '확인 필요 2건 (1칸 단독 · 완료만 있음)');
assert.ok(counted.excluded.some(function (row) { return row.kind === '비수업' && row.keyword === '치과'; }));
assert.ok(counted.excluded.some(function (row) { return row.kind === '비수업' && row.keyword === '정수기'; }));
assert.deepStrictEqual(counted.days, [
  { date: '2026-12-01', count: 2, consults: 1 },
  { date: '2026-12-02', count: 2, consults: 1 }
]);
assert.strictEqual(counted.final.summaryText, '최종(최진옥): 수업 4건 · 상담등록 2건 · 확인필요 2건 · 세전 170,000원');

// 계획 확인 — summary row는 마지막 취소/변경 줄과 【월간 통계】 사이 빈 행
const plan = api.payrollBuildWritePlan_(sampleValues(), '2026-12', 'choi');
assert.strictEqual(plan.summaryRow, 18, '최종 합계는 통계 블록을 건드리지 않는 빈 행 18');
assert.strictEqual(plan.summaryText, '최종(최진옥): 수업 4건 · 상담등록 2건 · 확인필요 2건 · 세전 170,000원');
const dayLines = {};
plan.dayLines.forEach(function (line) {
  dayLines[line.date] = line;
});
assert.deepStrictEqual(dayLines['2026-12-01'], { row: 17, col: 5, date: '2026-12-01', value: '2건 · 상담+1' });
assert.deepStrictEqual(dayLines['2026-12-02'], { row: 17, col: 11, date: '2026-12-02', value: '2건 · 상담+1' });

function colorOf(list, row, col) {
  const hit = list.filter(function (c) { return c.row === row && c.col === col; });
  return hit.length ? hit[0].color : '';
}
assert.strictEqual(colorOf(plan.colors, 3, 5), '#dcfce7', '수업 인정 1번째 칸');
assert.strictEqual(colorOf(plan.colors, 4, 5), '#dcfce7', '최진옥 2칸 페어는 두 칸 모두 연두');
assert.strictEqual(colorOf(plan.colors, 5, 5), '#fef3c7', '상담등록은 금색');
assert.strictEqual(colorOf(plan.colors, 7, 5), '#dcfce7', '실장님 포함 → 연두');
assert.strictEqual(colorOf(plan.colors, 11, 5), '#ffedd5', '확인 필요 → 주황');
assert.strictEqual(colorOf(plan.colors, 9, 5), '', '비수업(치과)은 색 칠하지 않음');
assert.strictEqual(colorOf(plan.colors, 3, 11), '#dcfce7');
assert.strictEqual(colorOf(plan.colors, 13, 11), '#dcfce7', '체험단 포함 → 연두');
assert.strictEqual(colorOf(plan.colors, 9, 11), '', '비수업(정수기)은 색 칠하지 않음');
// 이름 칸(4=D, 10=J)과 박준규·이상민 열에는 절대 쓰지 않는다
plan.colors.forEach(function (cell) {
  assert.ok(cell.col === 5 || cell.col === 11, '최진옥 회차 칸에만 색을 칠한다: ' + cell.row + ',' + cell.col);
});
plan.resetCells.forEach(function (cell) {
  assert.ok(cell.col === 5 || cell.col === 11, '초기화 후보도 최진옥 회차 칸만');
});

// 모의 시트로 적용 — 실제로 호출되는 쓰기/setBackground 기록
function makeMockSheet(initial, maxRows) {
  const grid = initial.map(function (row) { return row.slice(); });
  const bg = initial.map(function () { return new Array(13).fill('#ffffff'); });
  const log = { values: [], backgrounds: [], inserted: 0 };
  let maxRowCount = maxRows || initial.length;
  function cell(r, c) {
    while (grid.length < r) grid.push([]);
    if (!grid[r - 1]) grid[r - 1] = [];
    while (grid[r - 1].length < c) grid[r - 1].push('');
    return r + ':' + c;
  }
  function rangeObj(r, c, nr, nc) {
    nr = nr || 1; nc = nc || 1;
    return {
      getBackgrounds: function () {
        const out = [];
        for (let i = 0; i < nr; i++) {
          const line = [];
          for (let j = 0; j < nc; j++) line.push((bg[r - 1 + i] && bg[r - 1 + i][c - 1 + j]) || '#ffffff');
          out.push(line);
        }
        return out;
      },
      getBackground: function () { return (bg[r - 1] && bg[r - 1][c - 1]) || '#ffffff'; },
      setBackground: function (color) {
        const k = cell(r, c);
        while (bg.length < r) bg.push(new Array(Math.max(13, c + 1)).fill('#ffffff'));
        bg[r - 1][c - 1] = color;
        log.backgrounds.push({ row: r, col: c, color: color, key: k });
        return this;
      },
      setValue: function (value) {
        cell(r, c);
        grid[r - 1][c - 1] = value;
        log.values.push({ row: r, col: c, value: value });
        return this;
      },
      getValues: function () {
        const out = [];
        for (let i = 0; i < nr; i++) out.push((grid[r - 1 + i] || []).slice(c - 1, c - 1 + nc));
        return out;
      }
    };
  }
  return {
    log: log,
    grid: grid,
    bg: bg,
    getName: function () { return '26-12월'; },
    getLastRow: function () {
      let last = 0;
      for (let r = 0; r < grid.length; r++) {
        const row = grid[r] || [];
        for (let c = 0; c < row.length; c++) {
          if (String(row[c] == null ? '' : row[c]).trim() !== '') last = r + 1;
        }
      }
      return last;
    },
    getLastColumn: function () {
      let last = 0;
      for (let r = 0; r < grid.length; r++) {
        const row = grid[r] || [];
        for (let c = 0; c < row.length; c++) {
          if (String(row[c] == null ? '' : row[c]).trim() !== '') last = Math.max(last, c + 1);
        }
      }
      return Math.max(last, 13);
    },
    getMaxRows: function () { return maxRowCount; },
    insertRowsAfter: function (afterRow, n) {
      maxRowCount += n;
      log.inserted += n;
    },
    getDataRange: function () {
      return rangeObj(1, 1, initial.length, 13);
    },
    getRange: function (r, c, nr, nc) { return rangeObj(r, c, nr, nc); }
  };
}

// 이전에 잘못 칠해진 긴급 초기화 대상: 치과 칸 E9에 예전 연두가 남아 있다고 가정
const initialValues = sampleValues();
const mock = makeMockSheet(initialValues);
mock.bg[8][4] = '#dcfce7'; // E9 (연세이도치과예약 · 완료) 이전 급여 표시색
mock.bg[8][10] = '#fef3c7'; // K9 (쿠쿠 정수기 · 완료) 이전 급여 표시색
mock.bg[14][4] = '#93c5fd'; // E15 상태 보호색 — 건드리면 안 됨
const info = api.payrollApplyWritePlan_(mock, plan);
assert.strictEqual(info.colored, 10, '수업 인정 8칸 + 상담등록 2칸');
assert.strictEqual(info.dayLines, 2);
assert.strictEqual(info.summaryRow, 18);
assert.strictEqual(info.reset, 2, '이전 급여 표시색 2칸을 기본 배경으로 초기화');

// 1) setValue 호출은 '취소/변경' 줄 회차 칸과 최종 합계 행뿐 — 이름·회차 글자는 1글자도 안 바꾼다
const allowedValueCells = { '17:5': true, '17:11': true, '18:2': true };
mock.log.values.forEach(function (call) {
  const key = call.row + ':' + call.col;
  assert.ok(allowedValueCells[key], '허용되지 않은 셀에 setValue: ' + key + '=' + call.value);
});
assert.strictEqual(mock.log.values.length, 3, '날짜별 건수 2칸 + 최종 합계 1칸 = 3번만 setValue');
assert.strictEqual(mock.grid[16][4], '2건 · 상담+1', '12/01 취소/변경 줄 회차 칸 (예전 9 덮어씀)');
assert.strictEqual(mock.grid[16][10], '2건 · 상담+1', '12/02 취소/변경 줄 회차 칸');
assert.strictEqual(mock.grid[17][1], '최종(최진옥): 수업 4건 · 상담등록 2건 · 확인필요 2건 · 세전 170,000원');
// 이름·회차 데이터 칸과 【월간 통계】 블록은 그대로
assert.strictEqual(mock.grid[2][3], '김하나\n010-1111-2222');
assert.strictEqual(mock.grid[2][4], '12/20');
assert.strictEqual(mock.grid[8][3], '연세이도치과예약');
assert.strictEqual(mock.grid[8][4], '완료');
assert.strictEqual(mock.grid[12][9], '박정민\n010-5555-6666');
assert.strictEqual(mock.grid[19][1], '【월간 통계】 2026년 12월 강사 예약·완료');
assert.strictEqual(mock.grid[21][1], '최진옥');
for (let c = 0; c < 13; c++) {
  assert.strictEqual(mock.grid[18][c], '', '통계 간격 행(19)은 그대로 비어 있어야 한다');
}
// 2) 배경색 — 수업 연두 · 상담 금색 · 확인 필요 주황, 페어 두 칸 모두
function bgAt(r, c) { return mock.bg[r - 1][c - 1]; }
assert.strictEqual(bgAt(3, 5), '#dcfce7');
assert.strictEqual(bgAt(4, 5), '#dcfce7');
assert.strictEqual(bgAt(5, 5), '#fef3c7');
assert.strictEqual(bgAt(7, 5), '#dcfce7');
assert.strictEqual(bgAt(9, 5), '#F8D9C8', '제외된 칸은 이전 표시색을 오후 기본 배경으로 초기화');
assert.strictEqual(bgAt(11, 5), '#ffedd5');
assert.strictEqual(bgAt(3, 11), '#dcfce7');
assert.strictEqual(bgAt(5, 11), '#fef3c7');
assert.strictEqual(bgAt(9, 11), '#F8D9C8', '정수기 칸도 이전 금색을 초기화');
assert.strictEqual(bgAt(11, 11), '#ffedd5');
assert.strictEqual(bgAt(13, 11), '#dcfce7');
assert.strictEqual(bgAt(15, 5), '#93c5fd', '상태 보호색은 건드리지 않는다');
// 이름 칸 배경은 한 번도 바뀌지 않는다
mock.log.backgrounds.forEach(function (call) {
  assert.ok(call.col === 5 || call.col === 11, '배경도 최진옥 회차 칸에만');
});
assert.ok(!mock.log.backgrounds.some(function (call) { return call.row >= 19; }), '통계 블록 배경은 그대로');

// 3) 이미 쓴 요약 줄이 있으면 같은 행을 다시 쓴다
const withOldSummary = sampleValues();
withOldSummary[17][1] = '최종(최진옥): 수업 1건 · 상담등록 0건 · 확인필요 0건 · 세전 35,000원';
const again = api.payrollBuildWritePlan_(withOldSummary, '2026-12', 'choi');
assert.strictEqual(again.summaryRow, 18);
assert.strictEqual(again.summaryExisting, true);

// 4) 이상민 요약은 강사별 상담 단가(7,500원)로 계산된다
const sangminPlan = api.payrollBuildWritePlan_(sampleValues(), '2026-12', 'sangmin');
assert.strictEqual(sangminPlan.final.consultUnit, 7500);

// ---------------------------------------------------------------------------
// 4. payrollCountCases 호출 페이로드 — 기본은 writeBack:false 미리보기, 쓰기 없음
// ---------------------------------------------------------------------------
function makeSheetApp(sheet) {
  return {
    getActiveSpreadsheet: function () { return null; },
    openById: function () {
      return {
        getSheetByName: function () { return sheet; }
      };
    }
  };
}
const mod = new Function(
  'SpreadsheetApp',
  sourceText + '\nreturn { payrollCountCases: payrollCountCases };'
);

// (a) writeBack 없이 호출 → 읽기 전용
const previewSheet = makeMockSheet(sampleValues());
const preview = mod(makeSheetApp(previewSheet)).payrollCountCases({ ym: '2026-12', staff: 'choi' });
assert.strictEqual(preview.ok, true);
assert.strictEqual(preview.writeBack, false);
assert.strictEqual(preview.count, 4);
assert.strictEqual(preview.consultCount, 2, '상담등록 자동 집계 → consultCount 2');
assert.strictEqual(preview.consults, 2);
assert.strictEqual(preview.needsReview.length, 2);
assert.strictEqual(preview.needsReviewCount, 2);
assert.strictEqual(preview.final.summaryText, '최종(최진옥): 수업 4건 · 상담등록 2건 · 확인필요 2건 · 세전 170,000원');
assert.strictEqual(previewSheet.log.values.length, 0, '미리보기는 setValue 없음');
assert.strictEqual(previewSheet.log.backgrounds.length, 0, '미리보기는 setBackground 없음');

// (b) writeBack: false 명시 → 역시 읽기 전용
const previewSheet2 = makeMockSheet(sampleValues());
const preview2 = mod(makeSheetApp(previewSheet2)).payrollCountCases({ ym: '2026-12', staff: 'sangmin', writeBack: false });
assert.strictEqual(preview2.ok, true);
assert.strictEqual(preview2.writeBack, false);
assert.strictEqual(previewSheet2.log.values.length, 0);
assert.strictEqual(previewSheet2.log.backgrounds.length, 0);

// (c) writeBack: true → 시트 표시 적용 + writeBackInfo 반환
const applySheet = makeMockSheet(sampleValues());
applySheet.bg[8][4] = '#dcfce7';
const applied = mod(makeSheetApp(applySheet)).payrollCountCases({ ym: '2026-12', staff: 'choi', writeBack: true });
assert.strictEqual(applied.ok, true);
assert.strictEqual(applied.writeBack, true);
assert.strictEqual(applied.count, 4);
assert.strictEqual(applied.consultCount, 2);
assert.strictEqual(applied.writeBackInfo.colored, 10);
assert.strictEqual(applied.writeBackInfo.dayLines, 2);
assert.strictEqual(applied.writeBackInfo.summaryRow, 18);
assert.strictEqual(applied.writeBackInfo.reset, 1);
assert.strictEqual(applySheet.grid[16][4], '2건 · 상담+1');
assert.strictEqual(applySheet.grid[17][1], '최종(최진옥): 수업 4건 · 상담등록 2건 · 확인필요 2건 · 세전 170,000원');
// 이름·회차 글자 무변경
assert.strictEqual(applySheet.grid[2][3], '김하나\n010-1111-2222');
assert.strictEqual(applySheet.grid[2][4], '12/20');
assert.strictEqual(applySheet.grid[8][3], '연세이도치과예약');

// (d) 상담 보너스 강사별 분리 — 이상민은 7,500원
const sangminSheet = makeMockSheet(sampleValues());
const sangminRes = mod(makeSheetApp(sangminSheet)).payrollCountCases({ ym: '2026-12', staff: 'sangmin' });
assert.strictEqual(sangminRes.count, 1, '이상민 수업 1건');
assert.strictEqual(sangminRes.consultCount, 2, '이상민 상담등록 2건');
assert.strictEqual(sangminRes.final.consultUnit, 7500);
assert.strictEqual(sangminRes.final.consultAmount, 2 * 7500, '이상민 상담 보너스는 7,500원/건');
assert.strictEqual(sangminRes.final.gross, 17500 + 2 * 7500);

// ---------------------------------------------------------------------------
// 5. 영수증.html — 미리보기 → confirm → writeBack:true, 강사별 상담 단가
// ---------------------------------------------------------------------------
const receipt = fs.readFileSync(path.join(root, '영수증.html'), 'utf8');
assert.ok(receipt.indexOf('var CONSULT_BONUS = {\n    choi: 15000,\n    sangmin: 7500\n  };') >= 0, '상담 보너스 단가 분리 상수');
assert.ok(receipt.indexOf('function consultBonusOf(tab)') >= 0);
assert.ok(receipt.indexOf('CONSULT_BONUS[staffTabOf(d)]') >= 0, '명세서에도 강사별 상담 단가');
assert.ok(receipt.indexOf("confirm('「' + staffName") >= 0, '시트에 표시 적용 전 confirm 창');
assert.ok(receipt.indexOf('writeBack: true') >= 0, '적용 버튼은 writeBack: true로 호출');
assert.ok(receipt.indexOf('btnPayCalcWriteBack') >= 0);
assert.ok(receipt.indexOf('시트에 표시 적용') >= 0);
assert.ok(receipt.indexOf('시트에 표시 완료') >= 0);
assert.ok(receipt.indexOf('<b>확인 필요</b>') >= 0, '확인 필요 섹션');
assert.ok(receipt.indexOf('결석은 수업 건수에 포함합니다') >= 0, '결석 포함 규칙 문구');
assert.ok(receipt.indexOf('노쇼·취소·*** 등 기호/가림 칸') >= 0, '노쇼·기호 칸 제외 규칙 문구');
assert.ok(receipt.indexOf('상담등록·평가등록은 상담 보너스 +1') >= 0, '평가등록 보너스 문구');
assert.ok(receipt.indexOf('일반 평가·상담은 수업 0건으로 「확인 필요」') >= 0, '일반 평가·상담 확인 필요 문구');
assert.ok(receipt.indexOf('결석은 수업으로 포함하고, 노쇼·취소·*** 등 기호 칸은 제외합니다.') >= 0, '적용 확인창 규칙 문구');
assert.ok(receipt.indexOf('<b>최종 합계</b>') >= 0, '최종 합계 섹션');
assert.ok(receipt.indexOf('미리보기 (읽기 전용)') >= 0, '기본은 미리보기');
assert.ok(receipt.indexOf('consultBonusOf(staffKey)') >= 0, '미리보기 합계도 강사별 상담 단가');
assert.ok(receipt.indexOf('payCalcConsultCount_(res)') >= 0, '집계 시 상담 성공 건수 자동 연결');
assert.ok(receipt.indexOf('payCalcPreview_') >= 0);

console.log('ok payroll-rules');
