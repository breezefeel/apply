'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const startMark = 'function isScheduleSessionAbsentClient';
const endMark = 'function parseSessionCountsFromMember_';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start !== -1 && end > start, '출석 판별 함수가 index.html에 있어야 한다');

const source = html.slice(start, end);
const api = new Function(
  'function memberKey(m) { return String((m && (m.key || m.name)) || ""); }\n' +
    'function memberPersonKey(m) { return String((m && (m.personKey || m.name)) || ""); }\n' +
    'var state = { completedKeys: {}, completedPersonKeys: {} };\n' +
    source +
    '\nreturn { memberChipExtraClass: memberChipExtraClass, memberChipMarkedAttended_: memberChipMarkedAttended_, isMemberCompleted: isMemberCompleted, isMemberAbsent: isMemberAbsent, state: state };'
)();

function chip(partial) {
  return Object.assign(
    {
      name: '회원',
      key: 'k1',
      personKey: 'p1',
      time: '10:00',
      scheduleSession: '',
      sessionDisplay: ''
    },
    partial || {}
  );
}

function reset() {
  api.state.completedKeys = {};
  api.state.completedPersonKeys = {};
}

function has(cls, name) {
  return new RegExp('\\b' + name + '\\b').test(cls);
}

reset();
let cls = api.memberChipExtraClass(chip({ sessionDisplay: '3/10' }));
assert.strictEqual(has(cls, 'attended'), false, '미출석');
assert.strictEqual(has(cls, 'done'), false, '미출석에는 done도 없다');
assert.strictEqual(api.memberChipMarkedAttended_(chip({ sessionDisplay: '3/10' })), false);

reset();
cls = api.memberChipExtraClass(chip({ scheduleSession: '8/10', sessionDisplay: '8/10' }));
assert.strictEqual(has(cls, 'attended'), true, 'N/M 출석');
assert.strictEqual(has(cls, 'done'), true);
assert.strictEqual(has(cls, 'absent'), false);

reset();
api.state.completedKeys.k1 = true;
cls = api.memberChipExtraClass(chip({ sessionDisplay: '8/10' }));
assert.strictEqual(has(cls, 'attended'), true, 'completedKeys');
assert.strictEqual(has(cls, 'done'), true);

reset();
api.state.completedPersonKeys.p1 = true;
cls = api.memberChipExtraClass(chip({ sessionDisplay: '3/10' }));
assert.strictEqual(has(cls, 'attended'), true, 'completedPersonKeys');

reset();
cls = api.memberChipExtraClass(chip({ scheduleSession: '〃' }));
assert.strictEqual(has(cls, 'attended'), true, '〃 출석');
assert.strictEqual(has(cls, 'done'), true);

reset();
cls = api.memberChipExtraClass(chip({ scheduleSession: '60/60', sessionDisplay: '60/60' }));
assert.strictEqual(has(cls, 'attended'), true, '마지막 회차 출석');

reset();
cls = api.memberChipExtraClass(chip({ scheduleSession: '결석', sessionDisplay: '8/10' }));
assert.strictEqual(has(cls, 'attended'), false, '결석 취소선 없음');
assert.strictEqual(has(cls, 'absent'), true);
assert.strictEqual(has(cls, 'done'), true, '결석 색은 done으로 유지');

reset();
cls = api.memberChipExtraClass(chip({ scheduleSession: '완료', sessionDisplay: '61/60' }));
assert.strictEqual(has(cls, 'attended'), false, '완료 문구 취소선 없음');
assert.strictEqual(has(cls, 'done'), true, '완료 색은 유지');
assert.strictEqual(has(cls, 'absent'), false);

reset();
cls = api.memberChipExtraClass(chip({ scheduleSession: '61/60', sessionDisplay: '61/60' }));
assert.strictEqual(has(cls, 'attended'), true, '61/60 스케줄 출석은 취소선');
assert.strictEqual(has(cls, 'done'), true);
assert.strictEqual(has(cls, 'absent'), false);
assert.strictEqual(api.isMemberCompleted(chip({ scheduleSession: '61/60', sessionDisplay: '61/60' })), true);

reset();
api.state.completedKeys.k1 = true;
cls = api.memberChipExtraClass(chip({ sessionDisplay: '61/60' }));
assert.strictEqual(has(cls, 'attended'), true, 'completedKeys + 61/60');
assert.strictEqual(has(cls, 'done'), true);

reset();
api.state.completedPersonKeys.p1 = true;
cls = api.memberChipExtraClass(chip({ sessionDisplay: '61/60' }));
assert.strictEqual(has(cls, 'attended'), true, 'completedPersonKeys + 61/60');

reset();
cls = api.memberChipExtraClass(chip({ sessionDisplay: '61/60' }));
assert.strictEqual(has(cls, 'attended'), false, '61/60 표시만으로는 출석이 아니다');
assert.strictEqual(has(cls, 'done'), false);

reset();
cls = api.memberChipExtraClass(chip({ scheduleSession: '기타' }));
assert.strictEqual(has(cls, 'attended'), false, '기타');
assert.strictEqual(has(cls, 'done'), true);

reset();
cls = api.memberChipExtraClass(chip({ scheduleSession: '상담', sessionDisplay: '4/10' }));
assert.strictEqual(has(cls, 'attended'), false, '상담');
assert.strictEqual(has(cls, 'done'), true);

reset();
api.state.completedKeys.k1 = true;
cls = api.memberChipExtraClass(chip({ scheduleSession: '완료', sessionDisplay: '61/60' }));
assert.strictEqual(has(cls, 'attended'), false, '완료 문구가 있으면 완료 키여도 취소선 없음');

const strikes = html.match(/text-decoration:\s*line-through/g) || [];
assert.strictEqual(strikes.length, 2, '취소선은 출석 칩과 스테이지 제외 행만');
assert.match(
  html,
  /\.member-chip\.attended \.time-tag,\s*\n\s*\.member-chip\.attended \.chip-name\s*\{[^}]*text-decoration:\s*line-through/
);
assert.match(html, /\.stage-today-row\.excluded \.stage-today-label\s*\{[^}]*text-decoration:\s*line-through/);
assert.doesNotMatch(html, /\.member-chip\.done \.chip-name\s*\{[^}]*text-decoration:\s*line-through/);
assert.doesNotMatch(html, /\.member-chip\.done \.time-tag\s*\{[^}]*text-decoration:\s*line-through/);
assert.doesNotMatch(html, /\.member-chip\.absent\.done[\s\S]{0,180}text-decoration:\s*line-through/);
assert.doesNotMatch(html, /\.sess\.sess-note\s*\{[^}]*text-decoration:\s*line-through/);
assert.doesNotMatch(html, /\.member-chip\.done \.sess\.sess-note\s*\{[^}]*text-decoration/);
assert.match(
  html,
  /\.member-chip\.absent\s*\{\s*background:\s*#d9d9d9\s*!important;\s*border-color:\s*#bdbdbd\s*!important;\s*color:\s*#555;/
);
assert.match(html, /\.member-chip\.done\s*\{[^}]*box-shadow:\s*inset/);
assert.match(html, /\.member-chip\.absent\.done\s*\{[^}]*box-shadow:\s*inset/);

console.log('ok chip-strike');
