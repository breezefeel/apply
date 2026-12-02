'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const receiptPath = path.join(__dirname, '..', '영수증.html');
const receipt = fs.readFileSync(receiptPath, 'utf8');
const startMark = '/* payslip:start */';
const endMark = '/* payslip:end */';
const start = receipt.indexOf(startMark);
const end = receipt.indexOf(endMark);
assert.ok(start !== -1 && end > start, '급여명세서 계산 구간이 있어야 한다');
const source = receipt.slice(start + startMark.length, end);
assert.strictEqual(source.indexOf('docRrn'), -1);
assert.strictEqual(source.indexOf('docPhone'), -1);
assert.strictEqual(source.indexOf('docAccount'), -1);
assert.strictEqual(source.indexOf('주민등록'), -1);
assert.strictEqual(source.indexOf('계좌'), -1);

const api = new Function(
  source +
    '\nreturn { withholdOf: withholdOf, payslipWithhold_: payslipWithhold_, buildPayslip_: buildPayslip_, payslipSheetHtml_: payslipSheetHtml_, payslipWon_: payslipWon_, payslipFileStem_: payslipFileStem_ };'
)();

assert.deepStrictEqual(api.withholdOf(910000), { income: 27300, local: 2730, net: 879970 });
assert.deepStrictEqual(api.withholdOf(940000), { income: 28200, local: 2820, net: 908980 });
assert.deepStrictEqual(api.withholdOf(1000000), { income: 30000, local: 3000, net: 967000 });
assert.deepStrictEqual(api.withholdOf(100), { income: 3, local: 0, net: 97 });
assert.deepStrictEqual(api.payslipWithhold_(100), api.withholdOf(100));

function sumLines(model) {
  return model.lines.reduce(function (sum, line) { return sum + line.amount; }, 0);
}

const memberOnly = api.buildPayslip_({
  ym: '2026-11',
  name: '홍길동',
  payerName: '샘플 사업장',
  cases: 52,
  caseUnit: 17500,
  consults: 0,
  consultUnit: 15000,
  gross: 52 * 17500,
  payDate: '2026-12-02',
  greeting: '  이번 달도 수고했습니다.  ',
  rrn: '900101-1234567',
  phone: '010-1234-5678',
  account: '110123456789',
  bank: '국민은행'
});
assert.strictEqual(memberOnly.ymLabel, '2026년 11월');
assert.strictEqual(memberOnly.payDateLabel, '2026년 12월 2일');
assert.strictEqual(memberOnly.name, '홍길동');
assert.strictEqual(memberOnly.payerName, '샘플 사업장');
assert.strictEqual(memberOnly.gross, 910000);
assert.strictEqual(memberOnly.income, 27300);
assert.strictEqual(memberOnly.local, 2730);
assert.strictEqual(memberOnly.deduction, 30030);
assert.strictEqual(memberOnly.net, 879970);
assert.strictEqual(memberOnly.income + memberOnly.local + memberOnly.net, memberOnly.gross);
assert.strictEqual(memberOnly.standardWithhold, true);
assert.strictEqual(memberOnly.greeting, '이번 달도 수고했습니다.');
assert.deepStrictEqual(memberOnly.lines.map(function (line) { return line.kind; }), ['member']);
assert.strictEqual(memberOnly.lines[0].detail, '52건 × 17,500원');
assert.strictEqual(memberOnly.lines[0].amount, 910000);
assert.strictEqual(sumLines(memberOnly), memberOnly.gross);
assert.ok(!('rrn' in memberOnly) && !('phone' in memberOnly) && !('account' in memberOnly) && !('bank' in memberOnly));
assert.ok(memberOnly.note.indexOf('3%') >= 0);
assert.ok(memberOnly.note.indexOf('3.3%') >= 0);
assert.ok(memberOnly.note.indexOf('아닙니다') >= 0);

const withConsult = api.buildPayslip_({
  ym: '2026-11',
  name: '홍길동',
  payerName: '샘플 사업장',
  cases: 52,
  caseUnit: 17500,
  consults: 2,
  consultUnit: 15000,
  gross: 52 * 17500 + 2 * 15000,
  payDate: '2026-12-02'
});
assert.deepStrictEqual(withConsult.lines.map(function (line) { return [line.kind, line.amount]; }), [
  ['member', 910000],
  ['consult', 30000]
]);
assert.strictEqual(withConsult.lines[1].detail, '2건 × 15,000원');
assert.strictEqual(withConsult.gross, 940000);
assert.strictEqual(withConsult.net, 908980);
assert.strictEqual(sumLines(withConsult), withConsult.gross);
assert.strictEqual(withConsult.greeting, '');

const manual = api.buildPayslip_({
  ym: '2026-06',
  name: '홍길동',
  payerName: '기타 상호',
  gross: '1,000,000',
  payDate: '2026-06-30'
});
assert.deepStrictEqual(manual.lines.map(function (line) { return line.kind; }), ['other']);
assert.strictEqual(manual.lines[0].label, '기타 금액');
assert.strictEqual(manual.lines[0].amount, 1000000);
assert.strictEqual(manual.income, 30000);
assert.strictEqual(manual.local, 3000);
assert.strictEqual(manual.net, 967000);

const remainder = api.buildPayslip_({
  cases: 10,
  caseUnit: 17500,
  gross: 200000
});
assert.deepStrictEqual(remainder.lines.map(function (line) { return [line.kind, line.amount]; }), [
  ['member', 175000],
  ['other', 25000]
]);
assert.strictEqual(sumLines(remainder), 200000);

const shortfall = api.buildPayslip_({
  cases: 2,
  caseUnit: 17500,
  gross: 10000
});
assert.strictEqual(sumLines(shortfall), 10000);
assert.strictEqual(shortfall.lines[1].amount, -25000);
assert.strictEqual(shortfall.net, 10000 - shortfall.income - shortfall.local);

const customTax = api.buildPayslip_({
  gross: 1000,
  income: 1,
  local: 1
});
assert.strictEqual(customTax.standardWithhold, false);
assert.strictEqual(customTax.incomeDetail, '화면 금액');
assert.strictEqual(customTax.localDetail, '화면 금액');
assert.strictEqual(customTax.net, 998);
assert.ok(customTax.note.indexOf('화면') >= 0);
assert.strictEqual(customTax.note.indexOf('3.3%'), -1);

const html = api.payslipSheetHtml_(memberOnly);
assert.ok(html.indexOf('급여명세서') >= 0);
assert.ok(html.indexOf('귀속·지급월 2026년 11월') >= 0);
assert.ok(html.indexOf('홍길동') >= 0);
assert.ok(html.indexOf('샘플 사업장') >= 0);
assert.ok(html.indexOf('52건 × 17,500원') >= 0);
assert.ok(html.indexOf('910,000원') >= 0);
assert.ok(html.indexOf('27,300원') >= 0);
assert.ok(html.indexOf('2,730원') >= 0);
assert.ok(html.indexOf('879,970원') >= 0);
assert.ok(html.indexOf('실지급액 (차인지급액)') >= 0);
assert.ok(html.indexOf('이번 달도 수고했습니다.') >= 0);
assert.strictEqual(html.indexOf('900101'), -1);
assert.strictEqual(html.indexOf('1234567'), -1);
assert.strictEqual(html.indexOf('010-1234'), -1);
assert.strictEqual(html.indexOf('5678'), -1);
assert.strictEqual(html.indexOf('110123'), -1);
assert.strictEqual(html.indexOf('456789'), -1);
assert.strictEqual(html.indexOf('국민'), -1);
assert.strictEqual(html.indexOf('주민'), -1);
assert.strictEqual(html.indexOf('계좌'), -1);
assert.strictEqual(html.indexOf('전화'), -1);

const hostile = api.payslipSheetHtml_(api.buildPayslip_({
  name: '<img src=x onerror=alert(1)>',
  payerName: '상호 & "견본"',
  gross: 1000,
  greeting: '<script>alert(1)</script>'
}));
assert.strictEqual(hostile.indexOf('<img'), -1);
assert.strictEqual(hostile.indexOf('<script'), -1);
assert.ok(hostile.indexOf('&lt;img') >= 0);
assert.ok(hostile.indexOf('&amp;') >= 0);
assert.ok(hostile.indexOf('&lt;script&gt;') >= 0);

assert.strictEqual(api.payslipFileStem_(memberOnly), '급여명세서_홍길동_2026-11');
assert.strictEqual(api.payslipFileStem_(api.buildPayslip_({ name: 'a/b:c', ym: '2026-11', gross: 1 })), '급여명세서_a b c_2026-11');

const uiStart = receipt.indexOf('function collectPayslipInput_');
const uiEnd = receipt.indexOf('function refreshPayslipView_');
assert.ok(uiStart !== -1 && uiEnd > uiStart);
const ui = receipt.slice(uiStart, uiEnd);
['docRrn', 'docPhone', 'docAccount', '.rrn', '.phone', '.account', '.bank'].forEach(function (token) {
  assert.strictEqual(ui.indexOf(token), -1, token);
});
assert.ok(ui.indexOf('caseUnitPrice') >= 0);
assert.ok(ui.indexOf('CONSULT_BONUS') >= 0);
assert.ok(ui.indexOf('withholdOf') >= 0);

assert.ok(receipt.indexOf('id="btnPayslip"') >= 0);
assert.ok(receipt.indexOf('급여명세서 만들기') >= 0);
assert.ok(receipt.indexOf('printing-payslip') >= 0);
assert.ok(receipt.indexOf('id="payslipPrintSheet"') >= 0);
assert.ok(receipt.indexOf("contains('printing-payslip')") >= 0);

console.log('ok payslip');
