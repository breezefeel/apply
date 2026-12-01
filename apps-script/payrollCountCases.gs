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
 * body: { ym: '2026-11', staff: 'choi' | 'sangmin', writeBack: false }
 * writeBack 기본값은 false. true일 때만 그 날짜 블록의 '취소/변경' 줄,
 * 해당 강사 회차 칸에 날짜별 건수를 쓴다. 이름 칸은 쓰지 않는다.
 *
 * 배포 전에는 영수증 화면이
 * 「스케줄 집계 서버 기능이 아직 배포되지 않았습니다」를 보여 준다.
 */
var PAYROLL_SCHEDULE_SPREADSHEET_ID = '1I8zIUUaP-eIGpB2y4dMgZbDRiBBzjpAGEWU0RD3yk8g';

/* payroll-count:start */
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

function payrollNameMasked_(name) {
  var text = String(name || '').trim();
  if (!text) return false;
  if (/\*{2,}/.test(text)) return true;
  if (/^[·•●*＊xX×\s]+$/.test(text)) return true;
  return false;
}

function payrollPersonKey_(name) {
  var text = String(name || '').replace(/\s+/g, ' ').trim();
  if (!text || text === '〃') return '';
  text = text.split(/\n/)[0].trim();
  text = text.replace(/\s*\d{2,3}-?\d{3,4}-?\d{4}\s*/g, '').trim();
  return text;
}

function payrollCellKind_(name, session) {
  var nameText = String(name || '').replace(/\s+/g, ' ').trim();
  var sessionText = String(session || '').replace(/\s+/g, ' ').trim();
  var blob = (nameText + ' ' + sessionText).trim();
  if (!blob) return { empty: true };
  var ditto = nameText === '〃' || sessionText === '〃';
  var kind = '';
  if (/상담/.test(blob)) kind = '상담';
  else if (/노\s*쇼/.test(blob)) kind = '노쇼';
  else if (/결석/.test(blob)) kind = '결석';
  else if (/취소/.test(blob)) kind = '취소';
  else if (payrollNameMasked_(nameText)) kind = '이름 없음';
  if (ditto) return { ditto: true, kind: kind };
  if (kind) return { kind: kind };
  if (/^\d+$/.test(nameText) && !sessionText) return { number: true };
  return { count: true };
}

function payrollSlotLabel_(slot) {
  var name = String(slot.name || '').trim();
  var session = String(slot.session || '').trim();
  if (name && session && name !== session) return name + ' · ' + session;
  return name || session;
}

function payrollPushExcluded_(excluded, slot, kind, date) {
  excluded.push({
    date: date || slot.date || '',
    time: slot.time || '',
    kind: kind,
    text: payrollSlotLabel_(slot)
  });
}

function countPayrollSlots_(slots, staff, date) {
  var excluded = [];
  var count = 0;
  var i;
  if (staff === 'choi') {
    i = 0;
    while (i < slots.length) {
      var first = slots[i];
      var second = null;
      if (i + 1 < slots.length) {
        var firstMin = payrollTimeMinutes_(first.time);
        var nextMin = payrollTimeMinutes_(slots[i + 1].time);
        var nextKind = payrollCellKind_(slots[i + 1].name, slots[i + 1].session);
        if (firstMin != null && nextMin != null && nextMin - firstMin === 30) second = slots[i + 1];
        else if (firstMin == null && nextMin == null) second = slots[i + 1];
        else if (nextKind.ditto) second = slots[i + 1];
        else if (payrollPersonKey_(first.name) && payrollPersonKey_(first.name) === payrollPersonKey_(slots[i + 1].name)) second = slots[i + 1];
      }
      var firstKind = payrollCellKind_(first.name, first.session);
      var secondKind = second ? payrollCellKind_(second.name, second.session) : { empty: true };
      if (firstKind.kind) payrollPushExcluded_(excluded, first, firstKind.kind, date);
      if (second && secondKind.kind && !secondKind.ditto) payrollPushExcluded_(excluded, second, secondKind.kind, date);
      else if (second && secondKind.ditto && firstKind.kind) payrollPushExcluded_(excluded, second, firstKind.kind, date);
      var blocked = !!(firstKind.kind || (second && secondKind.kind && !secondKind.ditto));
      var hasCase = !!(firstKind.count || (second && secondKind.count && !secondKind.ditto));
      if (!blocked && hasCase) count += 1;
      i += second ? 2 : 1;
    }
    return { count: count, excluded: excluded };
  }
  for (i = 0; i < slots.length; i++) {
    var slot = slots[i];
    var kind = payrollCellKind_(slot.name, slot.session);
    if (kind.empty || kind.ditto || kind.number) continue;
    if (kind.kind) {
      payrollPushExcluded_(excluded, slot, kind.kind, date);
      continue;
    }
    if (kind.count) count += 1;
  }
  return { count: count, excluded: excluded };
}

function countPayrollDays_(dayBlocks, staff) {
  var days = [];
  var excluded = [];
  var total = 0;
  var i;
  for (i = 0; i < dayBlocks.length; i++) {
    var block = dayBlocks[i];
    var one = countPayrollSlots_(block.slots || [], staff, block.date || '');
    var meaningful = one.count > 0 || one.excluded.length > 0;
    if (!meaningful) {
      var s;
      for (s = 0; s < (block.slots || []).length; s++) {
        var label = payrollSlotLabel_(block.slots[s]);
        if (label) { meaningful = true; break; }
      }
    }
    if (meaningful) days.push({ date: block.date || '', count: one.count });
    total += one.count;
    excluded = excluded.concat(one.excluded);
  }
  days.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  excluded.sort(function (a, b) {
    return String(a.date).localeCompare(String(b.date)) || String(a.time).localeCompare(String(b.time));
  });
  return { count: total, days: days, excluded: excluded };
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
    var colIndex;
    for (colIndex = 0; colIndex < columns.length; colIndex++) {
      var column = columns[colIndex];
      var date = dateForColumn(column.nameCol) || dateForColumn(column.sessionCol);
      var slots = [];
      for (r = headerRow + 1; r < block.end; r++) {
        var dataRow = values[r] || [];
        var name = payrollCellText_(dataRow[column.nameCol]);
        var session = column.sessionCol >= 0 ? payrollCellText_(dataRow[column.sessionCol]) : '';
        var time = payrollCellText_(dataRow[timeCol]);
        if (!name && !session && payrollTimeMinutes_(time) == null) continue;
        if (name.indexOf('취소/변경') >= 0) continue;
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
        cancelRow: block.end + 1,
        nameCol: column.nameCol + 1,
        sessionCol: column.sessionCol >= 0 ? column.sessionCol + 1 : 0
      });
    }
  }
  return {
    days: days,
    cancelRows: cancelIndexes.map(function (index) { return index + 1; })
  };
}

function payrollWriteBackCells_(parsed, staff, dayCounts) {
  var cells = [];
  var counts = {};
  var i;
  for (i = 0; i < (dayCounts || []).length; i++) counts[dayCounts[i].date] = dayCounts[i].count;
  var days = (parsed && parsed.days) || [];
  for (i = 0; i < days.length; i++) {
    var day = days[i];
    if (day.staff !== staff) continue;
    if (!Object.prototype.hasOwnProperty.call(counts, day.date)) continue;
    if (!day.sessionCol || day.sessionCol === day.nameCol) continue;
    cells.push({
      row: day.cancelRow,
      col: day.sessionCol,
      nameCol: day.nameCol,
      value: counts[day.date]
    });
  }
  return cells;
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
  return {
    count: counted.count,
    days: counted.days,
    excluded: counted.excluded,
    writeCells: payrollWriteBackCells_(parsed, key, counted.days),
    cancelRows: parsed.cancelRows
  };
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
  var wrote = false;
  if (body.writeBack === true) {
    var cells = counted.writeCells || [];
    for (i = 0; i < cells.length; i++) {
      var cell = cells[i];
      if (!cell.col || cell.col === cell.nameCol) continue;
      sheet.getRange(cell.row, cell.col).setValue(cell.value);
    }
    wrote = true;
  }
  return {
    ok: true,
    ym: body.ym,
    staff: staff,
    tab: sheet.getName(),
    count: counted.count,
    days: counted.days,
    excluded: counted.excluded,
    writeBack: wrote
  };
}
