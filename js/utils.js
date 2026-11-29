// ================================================================
// ユーティリティ・期限計算・マスタヘルパー
// ================================================================

export const WD = ['日', '月', '火', '水', '木', '金', '土'];

export const MASTER_COLORS = [
  '#2563eb', // Blue
  '#0ea5e9', // Sky
  '#14b8a6', // Teal
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#f97316', // Orange
  '#f43f5e', // Rose
  '#64748b', // Slate
];

export const MASTER_ICONS = [
  '🎮', '⚔️', '🛡️', '🎯', '🏆', '🃏', '🐉', '🚀', '⭐', '💎', '🔥', '🎲',
];

export function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function toDateStr(d) {
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}

export function parseDate(s) {
  if (!s) return null;
  const p = s.split('-');
  return new Date(+p[0], +p[1] - 1, +p[2]);
}

export function todayStr() {
  return toDateStr(new Date());
}

export function yesterdayStr() {
  return toDateStr(new Date(Date.now() - 86400000));
}

export function deadlineDiff(dateStr, deadlineTime) {
  const now = new Date();
  let cutH = 0;
  let cutM = 0;
  if (deadlineTime) {
    const p = deadlineTime.split(':');
    cutH = +p[0];
    cutM = +p[1];
  }
  const dlDate = parseDate(dateStr);
  if (!dlDate) return null;
  return (
    new Date(
      dlDate.getFullYear(),
      dlDate.getMonth(),
      dlDate.getDate(),
      cutH,
      cutM,
      0
    ).getTime() - now.getTime()
  );
}

export function fmtDiff(ms) {
  if (ms === null) return '';
  if (ms < 0) {
    const abs = Math.abs(ms);
    const d = Math.floor(abs / 86400000);
    const hh = Math.floor((abs % 86400000) / 3600000);
    if (d > 0) return `${d}日${hh}時間超過`;
    if (hh > 0) return `${hh}時間超過`;
    const mm = Math.max(1, Math.floor((abs % 3600000) / 60000));
    return `${mm}分超過`;
  }
  const d = Math.floor(ms / 86400000);
  const hh = Math.floor((ms % 86400000) / 3600000);
  if (d > 0) return `あと${d}日${hh}時間`;
  if (hh > 0) return `あと${hh}時間`;
  const mm = Math.max(1, Math.floor((ms % 3600000) / 60000));
  return `あと${mm}分`;
}

export function fmtDate(ds) {
  if (!ds) return '';
  const d = parseDate(ds);
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`;
}

export function h(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function stripUndefined(obj) {
  if (Array.isArray(obj)) {
    return obj.map(stripUndefined);
  }
  if (obj !== null && typeof obj === 'object') {
    const result = {};
    Object.keys(obj).forEach((k) => {
      if (obj[k] !== undefined) {
        result[k] = stripUndefined(obj[k]);
      }
    });
    return result;
  }
  return obj;
}

export function getDefaultMasters() {
  return [
    { name: 'ゲームA', deadlineTime: '04:00', autoDeleteDays: 0, color: '#2563eb', icon: '🎮' },
    { name: 'ゲームB', deadlineTime: '04:00', autoDeleteDays: 0, color: '#14b8a6', icon: '⚔️' },
    { name: 'ゲームC', deadlineTime: '04:00', autoDeleteDays: 0, color: '#f59e0b', icon: '🎯' },
  ];
}

export function getMasterColor(master, idx = 0) {
  if (master && master.color) return master.color;
  return MASTER_COLORS[Math.abs(idx) % MASTER_COLORS.length];
}

export function getMasterIcon(master) {
  return (master && master.icon) || '🎮';
}

export function getMasterByTitle(masters, title) {
  const idx = masters.findIndex((m) => m.name === title);
  if (idx !== -1) {
    const m = masters[idx];
    return {
      ...m,
      color: getMasterColor(m, idx),
      icon: getMasterIcon(m),
    };
  }
  return {
    name: title,
    deadlineTime: '00:00',
    autoDeleteDays: 0,
    color: MASTER_COLORS[0],
    icon: '🎮',
  };
}

// 旧形式の「〇日後」タスクに実期限日を補完する
export function migrateDaysDeadline(t) {
  if (t.dlType !== 'days' || t.dlDate) return false;
  const baseDate = t.createdAt ? new Date(t.createdAt) : new Date();
  baseDate.setHours(0, 0, 0, 0);
  baseDate.setDate(baseDate.getDate() + (t.dlDays || 0));
  t.dlDate = toDateStr(baseDate);
  return true;
}

// ================================================================
// 繰り返し判定・期限計算
// ================================================================

export function isRepeat(t) {
  return ['weekday', 'monthday', 'interval', 'weeks'].includes(t.dlType);
}

export function nextWeekday(base, targetDow) {
  const d = parseDate(base);
  d.setDate(d.getDate() + 1);
  while (d.getDay() !== targetDow) d.setDate(d.getDate() + 1);
  return toDateStr(d);
}

export function nextMonthday(base, dayNum) {
  let d = parseDate(base);
  d.setDate(d.getDate() + 1);
  for (let i = 0; i < 14; i++) {
    const y = d.getFullYear();
    const mo = d.getMonth();
    let target;
    if (dayNum === 0) {
      target = new Date(y, mo + 1, 0);
    } else {
      const last = new Date(y, mo + 1, 0).getDate();
      target = new Date(y, mo, Math.min(dayNum, last));
    }
    if (toDateStr(target) >= toDateStr(d)) return toDateStr(target);
    d = new Date(y, mo + 1, 1);
  }
  return null;
}

export function nextInterval(base, startStr, interval) {
  const start = parseDate(startStr);
  const b = parseDate(base);
  const diff = Math.ceil((b - start) / 86400000);
  if (diff < 0) return toDateStr(start);
  const rem = diff % interval;
  const add = rem === 0 ? interval : interval - rem;
  const next = new Date(b);
  next.setDate(next.getDate() + add);
  return toDateStr(next);
}

export function calcNext(t, base) {
  if (t.dlType === 'weekday') return nextWeekday(base, t.dlWeekday);
  if (t.dlType === 'monthday') return nextMonthday(base, t.dlMonthday);
  if (t.dlType === 'interval') return nextInterval(base, t.dlStart, t.dlInterval);
  if (t.dlType === 'weeks') return nextInterval(base, t.dlStart, (t.dlWeeks || 1) * 7);
  return null;
}

export function getDeadline(t) {
  if (t.dlType === 'date') return t.dlDate || null;
  if (t.dlType === 'days') return t.dlDate || null;
  if (!t._nextDeadline) {
    const base = t._completedUntil ? t._completedUntil : yesterdayStr();
    t._nextDeadline = calcNext(t, base);
  }
  return t._nextDeadline;
}

export function dlLabel(t) {
  if (t.dlType === 'date') return '日付指定';
  if (t.dlType === 'days') return `${t.dlDays}日後`;
  if (t.dlType === 'weekday') return `毎週${WD[t.dlWeekday]}曜日`;
  if (t.dlType === 'monthday') return t.dlMonthday === 0 ? '毎月末日' : `毎月${t.dlMonthday}日`;
  if (t.dlType === 'interval') return `${t.dlInterval}日毎`;
  if (t.dlType === 'weeks') return `${t.dlWeeks}週間毎`;
  return '';
}

export function cleanTaskForSync(t) {
  const c = { ...t };
  delete c._nextDeadline;
  return c;
}
