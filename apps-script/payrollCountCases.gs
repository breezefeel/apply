/**
 * 약수 스케줄 월 탭에서 최진옥·이상민 건수를 집계한다.
 *
 * 기존 웹앱 doGet/doPost에서 PIN 검사를 통과한 뒤 아래를 호출한다.
 *   if (action === 'payrollCountCases') {
 *     return ContentService
 *       .createTextOutput(JSON.stringify(payrollCountCases(body)))
 *       .setMimeType(ContentService.MimeType.JSON);
 *   }
 *
 * body: { ym: '2026-12', staff: 'choi' | 'sangmin', writeBack: false }
 * writeBack 기본값은 false. true일 때만 시트에 표시한다.
 *  · 이름·회차 칸의 기존 글자는 절대 바꾸지 않는다 (출석 앱·Supabase 동기화 보호).
 *  · 회차 칸 배경색: 수업 인정 #dcfce7 · 상담등록 #fef3c7 · 확인 필요 #ffedd5 (제외 칸은 이전 표시색만 초기화).
 *  · 각 날짜 하단 '취소/변경' 줄(해당 강사 회차 칸)에 'N건 · 상담+M'.
 *  · 월 하단 안전한 빈 행에 최종 합계 1줄.
 *
 * 배포 전에는 영수증 화면이
 * 「스케줄 집계 서버 기능이 아직 배포되지 않았습니다」를 보여 준다.
 */
var PAYROLL_SCHEDULE_SPREADSHEET_ID = '1I8zIUUaP-eIGpB2y4dMgZbDRiBBzjpAGEWU0RD3yk8g';

/* payroll-count:start */
var PAYROLL_STAFF_NAMES_ = { choi: '최진옥', sangmin: '이상민' };

/** 영수증.html의 CASE_RATES와 같은 단가 (금액은 최종 합계 참고용). */
var PAYROLL_CASE_RATES_ = {
  choi: [[80, 35000], [120, 37000], [Infinity, 40000]],
  sangmin: [[160, 17500], [240, 18500], [Infinity, 20000]]
};
/** 상담등록 1건당 보너스 — 강사별 단가 (최진옥 15,000원 · 이상민 7,500원). */
var PAYROLL_CONSULT_RATES_ = { choi: 15000, sangmin: 7500 };

var PAYROLL_COLOR_CLASS_ = '#dcfce7';
var PAYROLL_COLOR_CONSULT_ = '#fef3c7';
var PAYROLL_COLOR_REVIEW_ = '#ffedd5';
var PAYROLL_HIGHLIGHT_COLORS_ = ['#dcfce7', '#fef3c7', '#ffedd5'];

/** Code.gs CONFIG.INSTRUCTORS의 bandColors와 같은 값 (초기화용 기본 배경). */
var PAYROLL_BAND_COLORS_ = {
  park: ['#DEEEF7', '#C9E0F2', '#B4D2EA'],
  choi: ['#FEF2EB', '#F8D9C8', '#F3D0BC'],
  sangmin: ['#F0F7EB', '#D8EBC8', '#C4DFB0']
};

/** 비수업 일정 키워드 — 회차 칸에 '완료'가 적혀 있어도 무조건 제외한다. */
var PAYROLL_NON_CLASS_KEYWORDS_ = [
  '치과', '정수기', '병원', '점검', '수리', '미팅', '공사', '배송', '청소',
  '은행', '관공서', '우체국', '택배', '학회', '세미나', '선관위', '회의'
];

/** 이름/회차에 이 말이 있으면 비수업 메모여도 수업 카운트로 인정한다. */
var PAYROLL_CLASS_MARKERS_ = ['실장님', '체험단'];

/** 회원이 아닌 메모 — 결석이 적혀 있어도 자동 제외한다 (2027-01-02). */
var PAYROLL_NON_MEMBER_MEMOS_ = ['퇴근', '휴가', '공석', '예약마감'];

/** 상담·평가 보너스 확인 라벨 (일반 평가·상담은 수업 0건, 보너스 대상 여부를 확인 필요로 분리) */
var PAYROLL_REVIEW_EVAL_ = '평가(보너스 확인)';
var PAYROLL_REVIEW_CONSULT_ = '상담(보너스 확인)';

var PAYROLL_SUMMARY_PREFIX_ = '최종(';
var PAYROLL_STATS_MARKER_ = '【월간 통계】';

function payrollPad2_(n) {
  n = String(n);
  return n.length < 2 ? '0' + n : n;
}

function payrollMonthTabNames_(ym) {
  var parts = String(ym || '').split('-');
  var year = parseInt(parts[0], 10);
  var month = parseInt(parts[1], 10);
  if (!year || !month) return [];
  var yy = String(year % 100);
  if (yy.length < 2) yy = '0' + yy;
  return [yy + '-' + month + '월', yy + '-' + payrollPad2_(month) + '월'];
}

function payrollStaffKey_(staff) {
  var text = String(staff || '').replace(/\s/g, '');
  if (text === 'choi' || text === '최진옥' || text === 'p-choi') return 'choi';
  if (text === 'sangmin' || text === '이상민' || text === 'p-sangmin') return 'sangmin';
  return '';
}

function payrollHeaderStaff_(text) {
  var compact = String(text || '').replace(/\s/g, '');
  if (!compact || compact === '회차') return '';
  if (compact.indexOf('최진옥') >= 0) return 'choi';
  if (compact.indexOf('이상민') >= 0) return 'sangmin';
  if (compact.indexOf('박준규') >= 0) return 'park';
  return '';
}

function payrollCellText_(value) {
  if (value == null) return '';
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return value.getFullYear() + '-' + payrollPad2_(value.getMonth() + 1) + '-' + payrollPad2_(value.getDate());
  }
  return String(value).replace(/\u00a0/g, ' ').trim();
}

/**
 * 회차 칸 텍스트 — 시트가 '1/8'·'2/16' 같은 회차를 날짜(Date, m/d 서식)로 저장한 칸은
 * 원래 표기대로 'M/D' 문자열로 되돌린다. (getValues()는 날짜 칸을 Date로 준다)
 */
function payrollSessionCellText_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return (value.getMonth() + 1) + '/' + value.getDate();
  }
  return payrollCellText_(value);
}

function payrollTimeMinutes_(text) {
  var match = String(text || '').trim().match(/^(\d{1,2})\s*:\s*(\d{2})/);
  if (!match) return null;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

function parseScheduleDate_(value, ym) {
  var text = payrollCellText_(value);
  if (!text) return '';
  var parts = String(ym || '').split('-');
  var year = parseInt(parts[0], 10) || 0;
  var iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return iso[1] + '-' + payrollPad2_(iso[2]) + '-' + payrollPad2_(iso[3]);
  var korean = text.match(/(\d{1,2})\s*월\s*(\d{1,2})/);
  if (korean && year) return year + '-' + payrollPad2_(korean[1]) + '-' + payrollPad2_(korean[2]);
  var slash = text.match(/(?:(\d{4})\s*[./-]\s*)?(\d{1,2})\s*[./]\s*(\d{1,2})/);
  if (slash && year) {
    var y = slash[1] ? parseInt(slash[1], 10) : year;
    var month = parseInt(slash[2], 10);
    var day = parseInt(slash[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return y + '-' + payrollPad2_(month) + '-' + payrollPad2_(day);
    }
  }
  return '';
}

/** 실제 이름이 아닌 마스킹·기호 칸 (***·****·*·-·?·· 등) — 결석이 적혀도 카운트하지 않는다. */
function payrollNameMasked_(name) {
  var text = String(name || '').replace(/\u00a0/g, ' ').trim();
  if (!text) return false;
  if (/\*/.test(text)) return true;
  if (payrollHasPhone_(text)) return false; // 전화번호만 있는 칸은 '이름 없음' 확인 필요로 남긴다
  // 한글/영문 이름이 없이 기호·숫자만 있는 칸
  if (!/[가-힣ㄱ-ㅎㅏ-ㅣA-Za-z]/.test(text)) return true;
  return false;
}

function payrollPersonKey_(name) {
  var text = String(name || '').replace(/\s+/g, ' ').trim();
  if (!text || text === '〃') return '';
  text = text.split(/\n/)[0].trim();
  text = text.replace(/\s*\d{2,3}-?\d{3,4}-?\d{4}\s*/g, '').trim();
  return text;
}

/** 이름·회차 칸 어딘가에 전화번호가 있는지 (010-1234-5678 · 01012345678 · 02-123-4567). */
function payrollHasPhone_(text) {
  var s = String(text || '');
  if (/01[016789][\s.-]?\d{3,4}[\s.-]?\d{4}/.test(s)) return true;
  if (/(^|[^\d])\d{2,3}-\d{3,4}-\d{4}($|[^\d])/.test(s)) return true;
  return false;
}

/** 회차 칸의 첫 비정형 문구 (완료·평가·상담 등). N/M·〃·결석·출석·빈칸이면 ''. */
function payrollSessionStatus_(sessionText) {
  var lines = String(sessionText || '').split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) {
    var line = String(lines[i] || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (line === '〃') continue;
    if (/^\d+\s*\/\s*\d+$/.test(line)) continue;
    if (/^출석/.test(line)) continue;
    if (line === '결석') continue;
    return line;
  }
  return '';
}

/**
 * 한 칸 분류 (확정 규칙 2027-01-02 개정).
 *   count    : 수업 인정 — N/M 회차 · 회원정보(이름+전화번호) · 실장님 · 체험단 · 결석(실제 이름이 있는 칸)
 *   consult  : 상담등록·상담 등록·상담완료·등록·평가등록·평가 등록 — 수업 0, 상담 보너스 +1
 *   excluded : 취소·노쇼 · 마스킹/기호 칸(*** 등) · 비회원 메모(퇴근·휴가·공석·예약마감) · 비수업 일정 키워드
 *   review   : 일반 평가·상담(보너스 확인) · 위 어디에도 딱 안 떨어지는 애매한 칸 (needsReview)
 *   empty / ditto(〃) / number(숫자만)
 */
function payrollClassifySlot_(name, session) {
  var nameText = String(name == null ? '' : name).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  var sessionText = String(session == null ? '' : session).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (!nameText && !sessionText) return { type: 'empty' };
  if (nameText === '〃' || sessionText === '〃') return { type: 'ditto' };
  if (/^\d+$/.test(nameText) && !sessionText) return { type: 'number' };
  var blob = (nameText + ' ' + sessionText).trim();
  var compact = blob.replace(/\s+/g, '');
  // 0) 실제 이름이 아닌 마스킹/기호 칸 — 결석이 적혀 있어도 자동 제외
  if (nameText && payrollNameMasked_(nameText)) return { type: 'excluded', kind: '이름 가림' };
  // 0-1) 비회원 메모(퇴근·휴가·공석·예약마감) — 결석이 적혀 있어도 제외
  var nm;
  for (nm = 0; nm < PAYROLL_NON_MEMBER_MEMOS_.length; nm++) {
    if (compact.indexOf(PAYROLL_NON_MEMBER_MEMOS_[nm]) >= 0) {
      return { type: 'excluded', kind: '비회원 메모', keyword: PAYROLL_NON_MEMBER_MEMOS_[nm] };
    }
  }
  // 1) 상담등록·평가등록: '상담' 또는 '평가'와 '등록'이 함께 있으면 명확한 등록 표기
  //    (상담등록 · 상담 등록 · 상담완료·등록 · 평가등록 · 평가 등록)
  if (blob.indexOf('등록') >= 0 && (blob.indexOf('상담') >= 0 || blob.indexOf('평가') >= 0)) {
    return { type: 'consult', kind: blob.indexOf('평가') >= 0 && blob.indexOf('상담') < 0 ? '평가등록' : '상담등록' };
  }
  // 2) 자동 제외 — 노쇼·취소 · 비수업 일정 키워드(완료여도 제외)
  if (/노\s*쇼/.test(blob)) return { type: 'excluded', kind: '노쇼' };
  if (blob.indexOf('취소') >= 0) return { type: 'excluded', kind: '취소' };
  var k;
  for (k = 0; k < PAYROLL_NON_CLASS_KEYWORDS_.length; k++) {
    if (compact.indexOf(PAYROLL_NON_CLASS_KEYWORDS_[k]) >= 0) {
      return { type: 'excluded', kind: '비수업', keyword: PAYROLL_NON_CLASS_KEYWORDS_[k] };
    }
  }
  // 3) 결석 — 수업 인정 (단, 실제 이름이 있는 칸만. 이름 칸에 '결석'만 적힌 경우는 제외)
  if (blob.indexOf('결석') >= 0) {
    var absentKey = payrollPersonKey_(nameText).replace(/\s+/g, '');
    if (!absentKey || /^(결석|출석|취소|노쇼|완료)$/.test(absentKey)) {
      return { type: 'excluded', kind: '결석' };
    }
    return { type: 'count', kind: '결석' };
  }
  // 4) 일반 평가·상담 — 수업 0건, 보너스 대상 여부를 확인 필요로 분리
  if (blob.indexOf('평가') >= 0) return { type: 'review', kind: PAYROLL_REVIEW_EVAL_ };
  if (blob.indexOf('상담') >= 0) return { type: 'review', kind: PAYROLL_REVIEW_CONSULT_ };
  for (k = 0; k < PAYROLL_CLASS_MARKERS_.length; k++) {
    if (compact.indexOf(PAYROLL_CLASS_MARKERS_[k]) >= 0) {
      return { type: 'count', kind: PAYROLL_CLASS_MARKERS_[k] };
    }
  }
  var hasRatio = /\d+\s*\/\s*\d+/.test(sessionText);
  var personKey = payrollPersonKey_(nameText);
  var hasName = !!personKey && !/^\d+$/.test(personKey);
  var hasPhone = payrollHasPhone_(blob);
  var status = payrollSessionStatus_(sessionText);
  if (hasRatio) {
    if (!hasName) return { type: 'review', kind: '이름 없음' };
    return { type: 'count', kind: '회차' };
  }
  if (hasName && hasPhone) {
    if (status && status !== '완료') return { type: 'review', kind: '회차 표기', reason: status };
    return { type: 'count', kind: '회원정보' };
  }
  if (hasPhone && !hasName) return { type: 'review', kind: '이름 없음' };
  if (hasName) {
    if (!status) return { type: 'review', kind: '회차 없음' };
    if (status === '완료') return { type: 'review', kind: '완료만 있음' };
    return { type: 'review', kind: '회차 표기', reason: status };
  }
  return { type: 'review', kind: status === '완료' ? '완료만 있음' : '메모' };
}

function payrollSlotLabel_(slot) {
  var name = String(slot.name || '').trim();
  var session = String(slot.session || '').trim();
  if (name && session && name !== session) return name + ' · ' + session;
  return name || session;
}

function payrollPushExcluded_(excluded, slot, kind, date, keyword) {
  excluded.push({
    date: date || slot.date || '',
    time: slot.time || '',
    kind: kind,
    text: payrollSlotLabel_(slot),
    keyword: keyword || ''
  });
}

function payrollPushReview_(needsReview, slot, kind, date, reason) {
  needsReview.push({
    date: date || slot.date || '',
    time: slot.time || '',
    kind: kind || '확인 필요',
    text: payrollSlotLabel_(slot),
    reason: reason || ''
  });
}

/**
 * 하루치 강사 칸 집계.
 * - 최진옥: 연속 두 칸(〃·같은 이름·30분 간격) 페어 = 1건. 페어가 아닌 1칸 단독은
 *   실장님·체험단·결석만 인정하고 일반 회원 1칸은 needsReview('1칸 단독')로 분리한다.
 * - 이상민: 한 칸 = 1건 (〃·숫자만 칸은 건너뜀).
 */
function countPayrollSlots_(slots, staff, date) {
  var excluded = [];
  var needsReview = [];
  var marks = [];
  var count = 0;
  var consults = 0;
  var i;
  slots = slots || [];

  function markUnit(members, type) {
    for (var m = 0; m < members.length; m++) {
      marks.push({ slot: members[m].index, type: type });
    }
  }

  function reviewUnit(members) {
    var main = members[0];
    var kind = main.cls.kind || '확인 필요';
    var reason = main.cls.reason || '';
    if (members.length > 1) {
      var extraKind = members[1].cls.kind || '';
      if (extraKind && extraKind !== kind) kind = kind + '·' + extraKind;
    }
    payrollPushReview_(needsReview, main.slot, kind, date, reason);
  }

  if (staff === 'choi') {
    i = 0;
    while (i < slots.length) {
      var first = slots[i];
      var firstCls = payrollClassifySlot_(first.name, first.session);
      if (firstCls.type === 'empty') {
        i += 1;
        continue;
      }
      var second = null;
      var secondCls = null;
      if (i + 1 < slots.length) {
        var cand = slots[i + 1];
        var candCls = payrollClassifySlot_(cand.name, cand.session);
        if (candCls.type !== 'empty') {
          var firstMin = payrollTimeMinutes_(first.time);
          var nextMin = payrollTimeMinutes_(cand.time);
          var samePerson = !!(payrollPersonKey_(first.name) && payrollPersonKey_(first.name) === payrollPersonKey_(cand.name));
          var bothStructured = (firstCls.type === 'count' || firstCls.type === 'consult') && (candCls.type === 'count' || candCls.type === 'consult');
          var paired = false;
          if (candCls.type === 'ditto') paired = true;
          else if (samePerson) paired = true;
          else if (bothStructured && firstMin != null && nextMin != null && nextMin - firstMin === 30) paired = true;
          else if (bothStructured && firstMin == null && nextMin == null) paired = true;
          if (paired) {
            second = cand;
            secondCls = candCls;
          }
        }
      }
      var members = [{ slot: first, cls: firstCls, index: i }];
      if (second) {
        var effSecond = secondCls.type === 'ditto' ? firstCls : secondCls;
        members.push({ slot: second, cls: effSecond, index: i + 1, ditto: secondCls.type === 'ditto' });
      }

      // 1) 자동 제외 — 어느 한 칸이라도 제외면 페어 전체를 제외
      var excludedMembers = [];
      for (var mi = 0; mi < members.length; mi++) {
        if (members[mi].cls.type === 'excluded') excludedMembers.push(members[mi]);
      }
      if (excludedMembers.length) {
        for (var ei = 0; ei < excludedMembers.length; ei++) {
          var em = excludedMembers[ei];
          if (em.ditto) continue;
          payrollPushExcluded_(excluded, em.slot, em.cls.kind, date, em.cls.keyword);
        }
        markUnit(members, 'excluded');
        i += second ? 2 : 1;
        continue;
      }

      // 2) 상담등록 — 수업 0, 상담 보너스 +1
      var hasConsult = false;
      for (var ci = 0; ci < members.length; ci++) {
        if (members[ci].cls.type === 'consult') hasConsult = true;
      }
      if (hasConsult) {
        consults += 1;
        markUnit(members, 'consult');
        i += second ? 2 : 1;
        continue;
      }

      var countMembers = [];
      var reviewMembers = [];
      for (var ci2 = 0; ci2 < members.length; ci2++) {
        if (members[ci2].cls.type === 'count') countMembers.push(members[ci2]);
        else if (members[ci2].cls.type === 'review') reviewMembers.push(members[ci2]);
      }

      if (!second) {
        var only = firstCls;
        if (only.type === 'count') {
          // 1칸 단독이라도 실장님·체험단·결석은 수업 1건으로 인정한다 (결석 카운트 포함)
          if (only.kind === '실장님' || only.kind === '체험단' || only.kind === '결석') {
            count += 1;
            markUnit(members, 'count');
          } else {
            payrollPushReview_(needsReview, first, '1칸 단독', date, only.kind);
            markUnit(members, 'review');
          }
        } else if (only.type === 'review') {
          reviewUnit(members);
          markUnit(members, 'review');
        }
        // number · ditto(짝 없는 〃) 는 건너뜀
        i += 1;
        continue;
      }

      if (countMembers.length && !reviewMembers.length) {
        count += 1;
        markUnit(members, 'count');
      } else if (countMembers.length && reviewMembers.length) {
        reviewUnit(members);
        markUnit(members, 'review');
      } else if (reviewMembers.length) {
        reviewUnit(members);
        markUnit(members, 'review');
      }
      i += 2;
    }
    return { count: count, consults: consults, excluded: excluded, needsReview: needsReview, marks: marks };
  }

  for (i = 0; i < slots.length; i++) {
    var slot = slots[i];
    var kind = payrollClassifySlot_(slot.name, slot.session);
    if (kind.type === 'empty' || kind.type === 'ditto' || kind.type === 'number') continue;
    if (kind.type === 'excluded') {
      payrollPushExcluded_(excluded, slot, kind.kind, date, kind.keyword);
      marks.push({ slot: i, type: 'excluded' });
      continue;
    }
    if (kind.type === 'consult') {
      consults += 1;
      marks.push({ slot: i, type: 'consult' });
      continue;
    }
    if (kind.type === 'count') {
      count += 1;
      marks.push({ slot: i, type: 'count' });
      continue;
    }
    if (kind.type === 'review') {
      payrollPushReview_(needsReview, slot, kind.kind, date, kind.reason);
      marks.push({ slot: i, type: 'review' });
      continue;
    }
  }
  return { count: count, consults: consults, excluded: excluded, needsReview: needsReview, marks: marks };
}

function countPayrollDays_(dayBlocks, staff) {
  var days = [];
  var excluded = [];
  var needsReview = [];
  var total = 0;
  var consults = 0;
  var i;
  for (i = 0; i < dayBlocks.length; i++) {
    var block = dayBlocks[i];
    var one = countPayrollSlots_(block.slots || [], staff, block.date || '');
    var meaningful = one.count > 0 || one.consults > 0 || one.excluded.length > 0 || one.needsReview.length > 0;
    if (!meaningful) {
      var s;
      for (s = 0; s < (block.slots || []).length; s++) {
        var label = payrollSlotLabel_(block.slots[s]);
        if (label) { meaningful = true; break; }
      }
    }
    if (meaningful) days.push({ date: block.date || '', count: one.count, consults: one.consults });
    total += one.count;
    consults += one.consults;
    excluded = excluded.concat(one.excluded);
    needsReview = needsReview.concat(one.needsReview);
  }
  days.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  excluded.sort(function (a, b) {
    return String(a.date).localeCompare(String(b.date)) || String(a.time).localeCompare(String(b.time));
  });
  needsReview.sort(function (a, b) {
    return String(a.date).localeCompare(String(b.date)) || String(a.time).localeCompare(String(b.time));
  });
  return { count: total, consults: consults, days: days, excluded: excluded, needsReview: needsReview };
}

function parsePayrollScheduleGrid_(values, ym) {
  values = values || [];
  var cancelIndexes = [];
  var r;
  var c;
  for (r = 0; r < values.length; r++) {
    var row = values[r] || [];
    for (c = 0; c < row.length; c++) {
      if (payrollCellText_(row[c]).indexOf('취소/변경') >= 0) {
        cancelIndexes.push(r);
        break;
      }
    }
  }
  var blocks = [];
  var start = 0;
  for (r = 0; r < cancelIndexes.length; r++) {
    blocks.push({ start: start, end: cancelIndexes[r] });
    start = cancelIndexes[r] + 1;
  }
  var days = [];
  var b;
  for (b = 0; b < blocks.length; b++) {
    var block = blocks[b];
    var headerRow = -1;
    var columns = [];
    for (r = block.start; r < block.end; r++) {
      var header = values[r] || [];
      var found = false;
      for (c = 0; c < header.length; c++) {
        var staff = payrollHeaderStaff_(header[c]);
        if (!staff) continue;
        found = true;
        var nextHeader = payrollHeaderStaff_(header[c + 1]);
        columns.push({
          staff: staff,
          nameCol: c,
          sessionCol: nextHeader ? -1 : c + 1
        });
      }
      if (found) {
        headerRow = r;
        break;
      }
    }
    if (headerRow < 0) continue;
    var dateAt = {};
    var dr;
    for (dr = block.start; dr <= headerRow; dr++) {
      var dateRow = values[dr] || [];
      for (c = 0; c < dateRow.length; c++) {
        var parsedDate = parseScheduleDate_(dateRow[c], ym);
        if (parsedDate) dateAt[c] = parsedDate;
      }
    }
    function dateForColumn(col) {
      var bestCol = -1;
      var best = '';
      var key;
      for (key in dateAt) {
        if (!Object.prototype.hasOwnProperty.call(dateAt, key)) continue;
        var index = parseInt(key, 10);
        if (index <= col && index >= bestCol) {
          bestCol = index;
          best = dateAt[key];
        }
      }
      return best;
    }
    var timeCol = 0;
    var timeHits = 0;
    var scanCol;
    var width = 0;
    for (r = headerRow + 1; r < block.end; r++) width = Math.max(width, (values[r] || []).length);
    for (scanCol = 0; scanCol < width; scanCol++) {
      var hits = 0;
      for (r = headerRow + 1; r < block.end; r++) {
        if (payrollTimeMinutes_(payrollCellText_((values[r] || [])[scanCol])) != null) hits += 1;
      }
      if (hits > timeHits) {
        timeHits = hits;
        timeCol = scanCol;
      }
    }
    // 행별 유효 시간 — :00 행만 값이 있고 :30 행은 비어 있으므로 앞 시간에서 유추한다.
    var rowTimes = {};
    var lastHour = '';
    for (r = headerRow + 1; r < block.end; r++) {
      var timeRaw = payrollCellText_((values[r] || [])[timeCol]);
      if (/^\d{1,2}:\d{2}$/.test(timeRaw)) lastHour = timeRaw;
      var timeEff = timeRaw;
      if (!timeEff && /^\d{1,2}:00$/.test(lastHour)) timeEff = lastHour.replace(':00', ':30');
      if (timeEff && /^\d{1,2}:\d{2}$/.test(timeEff)) rowTimes[r + 1] = timeEff;
    }
    var colIndex;
    for (colIndex = 0; colIndex < columns.length; colIndex++) {
      var column = columns[colIndex];
      var date = dateForColumn(column.nameCol) || dateForColumn(column.sessionCol);
      var slots = [];
      for (r = headerRow + 1; r < block.end; r++) {
        var dataRow = values[r] || [];
        var name = payrollCellText_(dataRow[column.nameCol]);
        var session = column.sessionCol >= 0 ? payrollSessionCellText_(dataRow[column.sessionCol]) : '';
        if (!name && !session) continue;
        if (name.indexOf('취소/변경') >= 0) continue;
        var time = rowTimes[r + 1] || payrollCellText_(dataRow[timeCol]);
        slots.push({
          date: date,
          time: time,
          name: name,
          session: session,
          row: r + 1,
          nameCol: column.nameCol + 1,
          sessionCol: column.sessionCol >= 0 ? column.sessionCol + 1 : 0
        });
      }
      days.push({
        date: date,
        staff: column.staff,
        slots: slots,
        firstRow: headerRow + 2,
        cancelRow: block.end + 1,
        nameCol: column.nameCol + 1,
        sessionCol: column.sessionCol >= 0 ? column.sessionCol + 1 : 0,
        rowTimes: rowTimes
      });
    }
  }
  return {
    days: days,
    cancelRows: cancelIndexes.map(function (index) { return index + 1; })
  };
}

function payrollCaseUnit_(staff, count) {
  var tiers = PAYROLL_CASE_RATES_[staff];
  if (!tiers || !(count > 0)) return 0;
  for (var i = 0; i < tiers.length; i++) {
    if (count <= tiers[i][0]) return tiers[i][1];
  }
  return 0;
}

function payrollConsultUnit_(staff) {
  return PAYROLL_CONSULT_RATES_[staff] || 0;
}

function payrollWon_(n) {
  n = parseInt(n, 10) || 0;
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function payrollFinalSummary_(staff, count, consults, reviewCount) {
  var name = PAYROLL_STAFF_NAMES_[staff] || staff;
  var caseUnit = payrollCaseUnit_(staff, count);
  var caseAmount = count * caseUnit;
  var consultUnit = payrollConsultUnit_(staff);
  var consultAmount = consults * consultUnit;
  var gross = caseAmount + consultAmount;
  var summaryText =
    '최종(' + name + '): 수업 ' + count + '건 · 상담등록 ' + consults + '건 · 확인필요 ' + reviewCount +
    '건 · 세전 ' + payrollWon_(gross) + '원';
  return {
    staff: staff,
    name: name,
    cases: count,
    consults: consults,
    needsReview: reviewCount,
    caseUnit: caseUnit,
    consultUnit: consultUnit,
    caseAmount: caseAmount,
    consultAmount: consultAmount,
    gross: gross,
    summaryText: summaryText
  };
}

function payrollCountFromGrid_(values, ym, staff) {
  var key = payrollStaffKey_(staff);
  var parsed = parsePayrollScheduleGrid_(values, ym);
  var blocks = [];
  var monthPrefix = String(ym || '').slice(0, 7) + '-';
  var i;
  for (i = 0; i < parsed.days.length; i++) {
    if (parsed.days[i].staff !== key) continue;
    // 같은 탭 오른쪽에 붙은 다음 달 칸은 제외
    var blockDate = String(parsed.days[i].date || '');
    if (blockDate && blockDate.indexOf(monthPrefix) !== 0) continue;
    blocks.push(parsed.days[i]);
  }
  var counted = countPayrollDays_(blocks, key);
  var finalInfo = payrollFinalSummary_(key, counted.count, counted.consults, counted.needsReview.length);
  return {
    staff: key,
    staffName: PAYROLL_STAFF_NAMES_[key] || key,
    count: counted.count,
    consults: counted.consults,
    consultCount: counted.consults,
    days: counted.days,
    excluded: counted.excluded,
    needsReview: counted.needsReview,
    needsReviewCount: counted.needsReview.length,
    final: finalInfo,
    cancelRows: parsed.cancelRows
  };
}

// ---------------------------------------------------------------------------
// 시트 표시 (writeBack: true 일 때만) — 계획을 먼저 만들고 적용한다.
// ---------------------------------------------------------------------------

function payrollDayLineText_(count, consults) {
  var text = (count || 0) + '건';
  if (consults > 0) text += ' · 상담+' + consults;
  return text;
}

function payrollNormHex_(value) {
  var s = String(value == null ? '' : value).trim().toLowerCase();
  if (!s) return '';
  var m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) {
    return '#' + [m[1], m[2], m[3]].map(function (x) {
      var h = Number(x).toString(16);
      return h.length < 2 ? '0' + h : h;
    }).join('');
  }
  if (s.charAt(0) !== '#') s = '#' + s;
  if (s.length === 4) s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
  return s;
}

/** 초기화용 기본 배경 — Code.gs의 시간대 색과 같은 값 (오전 8~12 · 오후 1~6 · 저녁 7~). */
function payrollBandColorFor_(staff, col, time) {
  try {
    if (typeof instructorLightColorForScheduleCol_ === 'function') {
      var live = instructorLightColorForScheduleCol_(col, time || '');
      if (live) return live;
    }
  } catch (ignore) {}
  var bands = PAYROLL_BAND_COLORS_[staff] || PAYROLL_BAND_COLORS_.park;
  var mins = payrollTimeMinutes_(time);
  var idx = 0;
  if (mins != null) {
    if (mins >= 19 * 60) idx = 2;
    else if (mins >= 13 * 60) idx = 1;
  }
  return bands[idx] || bands[0];
}

function payrollFindSummaryRow_(values, staffName) {
  var prefix = PAYROLL_SUMMARY_PREFIX_ + staffName + ')';
  for (var r = 0; r < values.length; r++) {
    var row = values[r] || [];
    var max = Math.min(row.length, 4);
    for (var c = 0; c < max; c++) {
      if (String(row[c] == null ? '' : row[c]).trim().indexOf(prefix) === 0) return r + 1;
    }
  }
  return 0;
}

function payrollFindStatsMarkerRow_(values) {
  for (var r = 0; r < values.length; r++) {
    var row = values[r] || [];
    for (var c = 0; c < row.length; c++) {
      if (String(row[c] == null ? '' : row[c]).indexOf(PAYROLL_STATS_MARKER_) >= 0) return r + 1;
    }
  }
  return 0;
}

function payrollRowIsEmpty_(values, rowNumber) {
  var row = values[rowNumber - 1];
  if (!row) return true;
  for (var c = 0; c < row.length; c++) {
    if (String(row[c] == null ? '' : row[c]).trim() !== '') return false;
  }
  return true;
}

/**
 * 월 하단 최종 합계 1줄을 쓸 안전한 행을 고른다.
 *  - 이미 쓴「최종(강사):」줄이 있으면 그 행을 다시 쓴다.
 *  - 없으면 마지막 '취소/변경' 줄 아래에서, 기존 【월간 통계】 블록(빈 간격 행 포함)보다 위의
 *    첫 빈 행을 쓴다. 쓸 수 있는 빈 행이 없으면 0 (요약을 건너뜀).
 */
function payrollChooseSummaryRow_(values, staffName) {
  var existing = payrollFindSummaryRow_(values, staffName);
  if (existing > 0) return { row: existing, existing: true };
  var lastCancel = 0;
  var r;
  for (r = 0; r < values.length; r++) {
    var a = String((values[r] && values[r][0]) == null ? '' : values[r][0]).trim();
    if (a === '취소/변경') lastCancel = r + 1;
  }
  if (!lastCancel) lastCancel = values.length;
  var statsRow = payrollFindStatsMarkerRow_(values);
  var limit = statsRow > 0 ? statsRow - 2 : values.length + 1;
  for (r = lastCancel + 1; r <= limit; r++) {
    if (payrollRowIsEmpty_(values, r)) return { row: r, existing: false };
  }
  return { row: 0, existing: false };
}

/**
 * writeBack 계획 (쓰기 없음 — 테스트 가능한 순수 계산).
 *  colors     : 회차 칸 배경색 [{row, col, color, type}]
 *  resetCells : 이전 급여 표시색(#dcfce7 등)이면 기본 배경으로 되돌릴 후보 [{row, col, baseColor}]
 *  dayLines   : '취소/변경' 줄 회차 칸에 쓸 날짜별 건수 [{row, col, date, value}]
 *  summaryRow : 최종 합계 1줄을 쓸 행 (0이면 건너뜀)
 */
function payrollBuildWritePlan_(values, ym, staff) {
  var key = payrollStaffKey_(staff);
  var parsed = parsePayrollScheduleGrid_(values, ym);
  var monthPrefix = String(ym || '').slice(0, 7) + '-';
  var name = PAYROLL_STAFF_NAMES_[key] || key;
  var plan = {
    staff: key,
    staffName: name,
    ym: ym,
    colors: [],
    resetCells: [],
    dayLines: [],
    summaryRow: 0,
    summaryCol: 2,
    summaryText: '',
    summaryExisting: false,
    final: null
  };
  var totalCount = 0;
  var totalConsults = 0;
  var totalReview = 0;
  var i;
  for (i = 0; i < parsed.days.length; i++) {
    var block = parsed.days[i];
    if (block.staff !== key) continue;
    var blockDate = String(block.date || '');
    if (!blockDate || blockDate.indexOf(monthPrefix) !== 0) continue;
    if (!block.sessionCol || block.sessionCol === block.nameCol) continue;
    var one = countPayrollSlots_(block.slots || [], key, blockDate);
    totalCount += one.count;
    totalConsults += one.consults;
    totalReview += one.needsReview.length;

    var r;
    for (r = block.firstRow; r < block.cancelRow; r++) {
      plan.resetCells.push({
        row: r,
        col: block.sessionCol,
        baseColor: payrollBandColorFor_(key, block.sessionCol, (block.rowTimes && block.rowTimes[r]) || '')
      });
    }
    var m;
    for (m = 0; m < one.marks.length; m++) {
      var mark = one.marks[m];
      var slot = (block.slots || [])[mark.slot];
      if (!slot) continue;
      var color = '';
      if (mark.type === 'count') color = PAYROLL_COLOR_CLASS_;
      else if (mark.type === 'consult') color = PAYROLL_COLOR_CONSULT_;
      else if (mark.type === 'review') color = PAYROLL_COLOR_REVIEW_;
      if (color) {
        plan.colors.push({ row: slot.row, col: block.sessionCol, color: color, type: mark.type });
      }
    }
    var meaningful = one.count > 0 || one.consults > 0 || one.excluded.length > 0 || one.needsReview.length > 0;
    if (meaningful) {
      plan.dayLines.push({
        row: block.cancelRow,
        col: block.sessionCol,
        date: blockDate,
        value: payrollDayLineText_(one.count, one.consults)
      });
    }
  }
  plan.final = payrollFinalSummary_(key, totalCount, totalConsults, totalReview);
  plan.summaryText = plan.final.summaryText;
  var choice = payrollChooseSummaryRow_(values, name);
  plan.summaryRow = choice.row;
  plan.summaryExisting = choice.existing;
  return plan;
}

/**
 * 계획을 시트에 적용한다. (sheet: SpreadsheetApp.Sheet 호환 객체 — 테스트에서는 모의 객체)
 * 이름 칸·일반 회차 칸은 setValue 하지 않는다. 취소/변경 줄 회차 칸과 요약 행만 setValue.
 */
function payrollApplyWritePlan_(sheet, plan) {
  var info = {
    colored: 0,
    reset: 0,
    dayLines: 0,
    summaryRow: 0,
    summaryText: (plan && plan.summaryText) || '',
    skippedSummary: false
  };
  if (!sheet || !plan) return info;
  var lastRow = Math.max(sheet.getLastRow(), 1);
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var bgs = sheet.getRange(1, 1, lastRow, lastCol).getBackgrounds();
  var palette = {};
  var p;
  for (p = 0; p < PAYROLL_HIGHLIGHT_COLORS_.length; p++) {
    palette[payrollNormHex_(PAYROLL_HIGHLIGHT_COLORS_[p])] = true;
  }
  var colorAt = {};
  var c;
  for (c = 0; c < plan.colors.length; c++) {
    colorAt[plan.colors[c].row + ':' + plan.colors[c].col] = true;
  }
  var r;
  for (r = 0; r < plan.resetCells.length; r++) {
    var rc = plan.resetCells[r];
    if (rc.row < 1 || rc.row > lastRow || rc.col < 1 || rc.col > lastCol) continue;
    if (colorAt[rc.row + ':' + rc.col]) continue;
    var cur = payrollNormHex_(bgs[rc.row - 1][rc.col - 1]);
    if (!palette[cur]) continue;
    sheet.getRange(rc.row, rc.col).setBackground(rc.baseColor || '#ffffff');
    info.reset += 1;
  }
  var c2;
  for (c2 = 0; c2 < plan.colors.length; c2++) {
    var item = plan.colors[c2];
    if (item.row < 1 || item.row > lastRow || item.col < 1 || item.col > lastCol) continue;
    sheet.getRange(item.row, item.col).setBackground(item.color);
    info.colored += 1;
  }
  var d;
  for (d = 0; d < plan.dayLines.length; d++) {
    var line = plan.dayLines[d];
    if (!line.row || !line.col) continue;
    sheet.getRange(line.row, line.col).setValue(line.value);
    info.dayLines += 1;
  }
  if (plan.summaryRow > 0) {
    var need = plan.summaryRow - sheet.getMaxRows();
    if (need > 0) sheet.insertRowsAfter(sheet.getMaxRows(), need);
    sheet.getRange(plan.summaryRow, plan.summaryCol || 2).setValue(plan.summaryText);
    info.summaryRow = plan.summaryRow;
  } else {
    info.skippedSummary = true;
  }
  return info;
}
/* payroll-count:end */

function payrollScheduleSpreadsheet_() {
  try {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  } catch (ignore) {}
  return SpreadsheetApp.openById(PAYROLL_SCHEDULE_SPREADSHEET_ID);
}

function payrollCountCases(body) {
  body = body || {};
  var staff = payrollStaffKey_(body.staff);
  if (!staff) return { ok: false, message: '강사를 확인해 주세요' };
  var tabNames = payrollMonthTabNames_(body.ym);
  if (!tabNames.length) return { ok: false, message: '지급연월을 확인해 주세요' };
  var book = payrollScheduleSpreadsheet_();
  var sheet = null;
  var i;
  for (i = 0; i < tabNames.length; i++) {
    sheet = book.getSheetByName(tabNames[i]);
    if (sheet) break;
  }
  if (!sheet) return { ok: false, message: '스케줄 탭을 찾지 못했습니다. ' + tabNames[0] };
  var values = sheet.getDataRange().getValues();
  var counted = payrollCountFromGrid_(values, body.ym, staff);
  var result = {
    ok: true,
    ym: body.ym,
    staff: staff,
    staffName: PAYROLL_STAFF_NAMES_[staff] || staff,
    tab: sheet.getName(),
    count: counted.count,
    consultCount: counted.consults,
    consults: counted.consults,
    days: counted.days,
    excluded: counted.excluded,
    needsReview: counted.needsReview,
    needsReviewCount: counted.needsReview.length,
    final: counted.final,
    writeBack: false
  };
  if (body.writeBack === true) {
    var plan = payrollBuildWritePlan_(values, body.ym, staff);
    result.writeBackInfo = payrollApplyWritePlan_(sheet, plan);
    result.writeBack = true;
    if (plan.final) result.final = plan.final;
  }
  return result;
}
