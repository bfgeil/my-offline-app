// ================================================================
// ユーティリティ・期限計算・マスタヘルパー・統計・バリデーション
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

export const VALID_DL_TYPES = ['date', 'days', 'weekday', 'monthday', 'interval', 'weeks'];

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
  if (!s || typeof s !== 'string') return null;
  const p = s.split('-');
  if (p.length !== 3) return null;
  const y = Number(p[0]);
  const m = Number(p[1]);
  const d = Number(p[2]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return new Date(y, m - 1, d);
}

export function todayStr(now = new Date()) {
  return toDateStr(now);
}

export function yesterdayStr(now = new Date()) {
  return toDateStr(new Date(now.getTime() - 86400000));
}

export function deadlineDiff(dateStr, deadlineTime, now = new Date()) {
  let cutH = 0;
  let cutM = 0;
  if (deadlineTime && typeof deadlineTime === 'string' && deadlineTime.includes(':')) {
    const p = deadlineTime.split(':');
    cutH = +p[0] || 0;
    cutM = +p[1] || 0;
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
  if (!d) return '';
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

// ================================================================
// マスタヘルパー（ID ベース＋名前フォールバック・アーカイブ対応）
// ================================================================

export function getDefaultMasters() {
  return [
    { id: 'm_default_a', name: 'ゲームA', deadlineTime: '04:00', autoDeleteDays: 0, color: '#2563eb', icon: '🎮', archived: false },
    { id: 'm_default_b', name: 'ゲームB', deadlineTime: '04:00', autoDeleteDays: 0, color: '#14b8a6', icon: '⚔️', archived: false },
    { id: 'm_default_c', name: 'ゲームC', deadlineTime: '04:00', autoDeleteDays: 0, color: '#f59e0b', icon: '🎯', archived: false },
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
    id: null,
    name: title || '',
    deadlineTime: '00:00',
    autoDeleteDays: 0,
    color: MASTER_COLORS[0],
    icon: '🎮',
    archived: false,
  };
}

export function getMasterForTask(masters, task) {
  if (!task) return getMasterByTitle(masters, '');
  if (task.masterId) {
    const idx = masters.findIndex((m) => m.id === task.masterId);
    if (idx !== -1) {
      const m = masters[idx];
      return {
        ...m,
        color: getMasterColor(m, idx),
        icon: getMasterIcon(m),
      };
    }
  }
  return getMasterByTitle(masters, task.title);
}

export function ensureMasterIds(masters, tasks, doneTasks) {
  let changed = false;
  masters.forEach((m, idx) => {
    if (!m.id) {
      m.id = genId();
      changed = true;
    }
    if (typeof m.archived !== 'boolean') {
      m.archived = false;
      changed = true;
    }
    if (!m.color) {
      m.color = MASTER_COLORS[idx % MASTER_COLORS.length];
      changed = true;
    }
    if (!m.icon) {
      m.icon = '🎮';
      changed = true;
    }
  });

  const byName = new Map(masters.map((m) => [m.name, m]));
  const byId = new Map(masters.map((m) => [m.id, m]));

  const linkList = (list) => {
    (list || []).forEach((item) => {
      if (item.masterId && byId.has(item.masterId)) {
        const m = byId.get(item.masterId);
        if (item.title !== m.name) {
          item.title = m.name;
          changed = true;
        }
      } else if (item.title && byName.has(item.title)) {
        item.masterId = byName.get(item.title).id;
        changed = true;
      }
    });
  };

  linkList(tasks);
  linkList(doneTasks);
  return changed;
}

export function getEffectiveDeadlineTime(task, master) {
  if (task && task.deadlineTime && typeof task.deadlineTime === 'string' && task.deadlineTime.includes(':')) {
    return task.deadlineTime;
  }
  return (master && master.deadlineTime) || '00:00';
}

export function getDeadlineTimestamp(task, master, now = new Date()) {
  const dl = getDeadline(task, now);
  if (!dl) return Infinity;
  const dlDate = parseDate(dl);
  if (!dlDate) return Infinity;
  const timeStr = getEffectiveDeadlineTime(task, master);
  const parts = timeStr.split(':');
  const hh = +parts[0] || 0;
  const mm = +parts[1] || 0;
  return new Date(dlDate.getFullYear(), dlDate.getMonth(), dlDate.getDate(), hh, mm, 0).getTime();
}

// ================================================================
// 開始予定日（開催前）判定
// ================================================================

export function isTaskUpcoming(task, now = new Date()) {
  if (!task || !task.startDate) return false;
  const start = parseDate(task.startDate);
  if (!start) return false;
  let hh = 0;
  let mm = 0;
  if (task.startTime && typeof task.startTime === 'string' && task.startTime.includes(':')) {
    const p = task.startTime.split(':');
    hh = +p[0] || 0;
    mm = +p[1] || 0;
  }
  const startTs = new Date(start.getFullYear(), start.getMonth(), start.getDate(), hh, mm, 0).getTime();
  return startTs > now.getTime();
}

// ================================================================
// 旧形式マイグレーション・繰り返し判定・期限計算
// ================================================================

// 旧形式の「〇日後」タスクに実期限日を補完する
export function migrateDaysDeadline(t) {
  if (t.dlType !== 'days' || t.dlDate) return false;
  const baseDate = t.createdAt ? new Date(t.createdAt) : new Date();
  baseDate.setHours(0, 0, 0, 0);
  baseDate.setDate(baseDate.getDate() + (t.dlDays || 0));
  t.dlDate = toDateStr(baseDate);
  return true;
}

// タスク編集モーダルで初期選択する期限タイプを返す
// 「〇日後」(days) は実期限日(dlDate)を保持したまま「日付指定」(date) として編集する
export function resolveEditDlType(t) {
  if (!t) return 'date';
  if (t.dlType === 'days' && t.dlDate) return 'date';
  return t.dlType || 'date';
}

// 「あと〇日・〇時間」から期限日(YYYY-MM-DD)と任意時刻(HH:MM)を算出
export function calcDeadlineFromOffset(days, hours, now = new Date()) {
  const hasDays = days !== '' && days !== null && days !== undefined;
  const hasHours = hours !== '' && hours !== null && hours !== undefined;
  if (!hasDays && !hasHours) {
    return { dlDate: toDateStr(now), deadlineTime: '' };
  }
  const dVal = hasDays ? Math.max(0, parseInt(days, 10) || 0) : 0;
  if (hasHours) {
    const hVal = Math.max(0, parseInt(hours, 10) || 0);
    const target = new Date(now.getTime() + (dVal * 24 + hVal) * 3600000);
    if (target.getMinutes() > 0 || target.getSeconds() > 0 || target.getMilliseconds() > 0) {
      target.setHours(target.getHours() + 1, 0, 0, 0);
    }
    const hh = String(target.getHours()).padStart(2, '0');
    const mm = String(target.getMinutes()).padStart(2, '0');
    return { dlDate: toDateStr(target), deadlineTime: `${hh}:${mm}` };
  }
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dVal);
  return { dlDate: toDateStr(target), deadlineTime: '' };
}

// 期限日(YYYY-MM-DD)と任意時刻(HH:MM)から「あと〇日・〇時間」を算出
export function calcOffsetFromDeadline(dateStr, timeStr = '', now = new Date()) {
  if (!dateStr) return { days: '', hours: '' };
  if (timeStr && typeof timeStr === 'string' && timeStr.includes(':')) {
    const diffMs = deadlineDiff(dateStr, timeStr, now);
    if (diffMs === null) return { days: '', hours: '' };
    if (diffMs <= 0) return { days: 0, hours: 0 };
    const days = Math.floor(diffMs / 86400000);
    const hours = Math.floor((diffMs % 86400000) / 3600000);
    return { days, hours };
  }
  const today = parseDate(toDateStr(now));
  const target = parseDate(dateStr);
  if (!today || !target) return { days: '', hours: '' };
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
  return { days: Math.max(0, diffDays), hours: '' };
}

export function isRepeat(t) {
  return ['weekday', 'monthday', 'interval', 'weeks'].includes(t.dlType);
}

export function nextWeekday(base, targetDow) {
  const d = parseDate(base);
  if (!d) return null;
  d.setDate(d.getDate() + 1);
  while (d.getDay() !== targetDow) d.setDate(d.getDate() + 1);
  return toDateStr(d);
}

export function nextMonthday(base, dayNum) {
  let d = parseDate(base);
  if (!d) return null;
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
  if (!start || !b || !interval || interval < 1) return null;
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

export function getDeadline(t, now = new Date()) {
  if (!t) return null;
  if (t.dlType === 'date') return t.dlDate || null;
  if (t.dlType === 'days') return t.dlDate || null;
  if (isRepeat(t) && t.carryOver) {
    if (!t.carryOverDeadline) {
      const base = t._completedUntil || yesterdayStr(now);
      t.carryOverDeadline = calcNext(t, base);
    }
    t._nextDeadline = t.carryOverDeadline;
    return t.carryOverDeadline;
  }
  if (!t._nextDeadline) {
    const base = t._completedUntil ? t._completedUntil : yesterdayStr(now);
    t._nextDeadline = calcNext(t, base);
  }
  return t._nextDeadline;
}

export function dlLabel(t) {
  if (t.dlType === 'date') return '日付指定';
  if (t.dlType === 'days') return `${t.dlDays}日後`;
  if (t.dlType === 'weekday') return `毎週${WD[t.dlWeekday]}曜日`;
  if (t.dlType === 'monthday') return t.dlMonthday === 0 ? '毎月末日' : `毎月${t.dlMonthday}日`;
  if (t.dlType === 'interval') return `${t.dlInterval}日ごと`;
  if (t.dlType === 'weeks') return `${t.dlWeeks}週間ごと`;
  return '';
}

export function cleanTaskForSync(t) {
  const c = { ...t };
  delete c._nextDeadline;
  return c;
}

// ================================================================
// 達成統計・連続達成日数（ストリーク）
// ================================================================

export function calcCompletionStats(doneTasks, now = new Date()) {
  const countsByDate = new Map();
  (doneTasks || []).forEach((c) => {
    if (!c || !c.completedAt) return;
    const d = new Date(c.completedAt);
    if (Number.isNaN(d.getTime())) return;
    const ds = toDateStr(d);
    countsByDate.set(ds, (countsByDate.get(ds) || 0) + 1);
  });

  // 過去7日間の完了数
  const days = [];
  let weekTotal = 0;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const ds = toDateStr(d);
    const count = countsByDate.get(ds) || 0;
    weekTotal += count;
    days.push({
      dateStr: ds,
      label: WD[d.getDay()],
      dayNum: d.getDate(),
      count,
      isToday: i === 0,
    });
  }

  // ストリーク計算（今日1件以上なら今日から、0件なら昨日から遡って連続日数を算出）
  let streak = 0;
  const cursor = new Date(today);
  if ((countsByDate.get(toDateStr(cursor)) || 0) === 0) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while ((countsByDate.get(toDateStr(cursor)) || 0) > 0) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
    if (streak > 3650) break;
  }

  return { days, streak, weekTotal };
}

// ================================================================
// インポートデータのバリデーション＆サニタイズ
// ================================================================

export function validateImportData(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['ルート要素はJSONオブジェクトである必要があります'], sanitized: null };
  }

  const sanitized = {};

  if (raw.tasks !== undefined) {
    if (!Array.isArray(raw.tasks)) {
      errors.push('tasks は配列である必要があります');
    } else {
      sanitized.tasks = raw.tasks
        .filter((t) => t && typeof t === 'object' && typeof t.title === 'string' && t.title.trim())
        .map((t) => {
          const dlType = VALID_DL_TYPES.includes(t.dlType) ? t.dlType : 'date';
          const subtasks = Array.isArray(t.subtasks)
            ? t.subtasks
                .filter((s) => s && typeof s === 'object' && typeof s.text === 'string' && s.text.trim())
                .map((s) => ({
                  id: typeof s.id === 'string' && s.id ? s.id : genId(),
                  text: s.text.trim(),
                  done: Boolean(s.done),
                }))
            : undefined;

          const cleaned = {
            ...t,
            id: typeof t.id === 'string' && t.id ? t.id : genId(),
            title: t.title.trim(),
            event: typeof t.event === 'string' ? t.event.trim() : '',
            memo: typeof t.memo === 'string' ? t.memo.trim() : '',
            dlType,
            carryOver: Boolean(t.carryOver),
          };
          if (subtasks && subtasks.length > 0) cleaned.subtasks = subtasks;
          else delete cleaned.subtasks;
          return cleaned;
        });
    }
  }

  if (raw.done !== undefined) {
    if (!Array.isArray(raw.done)) {
      errors.push('done は配列である必要があります');
    } else {
      sanitized.done = raw.done
        .filter((c) => c && typeof c === 'object' && typeof c.title === 'string' && c.title.trim())
        .map((c) => ({
          ...c,
          id: typeof c.id === 'string' && c.id ? c.id : genId(),
          title: c.title.trim(),
          event: typeof c.event === 'string' ? c.event.trim() : '',
          memo: typeof c.memo === 'string' ? c.memo.trim() : '',
          completedAt: typeof c.completedAt === 'string' && c.completedAt ? c.completedAt : new Date().toISOString(),
        }));
    }
  }

  if (raw.masters !== undefined) {
    if (!Array.isArray(raw.masters)) {
      errors.push('masters は配列である必要があります');
    } else {
      sanitized.masters = raw.masters
        .map((m, idx) => {
          if (typeof m === 'string' && m.trim()) {
            return {
              id: genId(),
              name: m.trim(),
              deadlineTime: '04:00',
              autoDeleteDays: 0,
              color: MASTER_COLORS[idx % MASTER_COLORS.length],
              icon: '🎮',
              archived: false,
            };
          }
          if (m && typeof m === 'object' && typeof m.name === 'string' && m.name.trim()) {
            return {
              id: typeof m.id === 'string' && m.id ? m.id : genId(),
              name: m.name.trim(),
              deadlineTime: typeof m.deadlineTime === 'string' && /^\d{2}:\d{2}$/.test(m.deadlineTime) ? m.deadlineTime : '04:00',
              autoDeleteDays: Number.isFinite(Number(m.autoDeleteDays)) ? Math.max(0, Number(m.autoDeleteDays)) : 0,
              color: typeof m.color === 'string' && m.color ? m.color : MASTER_COLORS[idx % MASTER_COLORS.length],
              icon: typeof m.icon === 'string' && m.icon.trim() ? m.icon.trim() : '🎮',
              archived: Boolean(m.archived),
            };
          }
          return null;
        })
        .filter(Boolean);
    }
  }

  if (raw.settings !== undefined) {
    if (typeof raw.settings !== 'object' || raw.settings === null || Array.isArray(raw.settings)) {
      errors.push('settings はオブジェクトである必要があります');
    } else {
      sanitized.settings = {
        sortKey: ['deadline', 'title', 'created', 'manual', 'group'].includes(raw.settings.sortKey)
          ? raw.settings.sortKey
          : 'deadline',
        viewMode: ['card', 'compact'].includes(raw.settings.viewMode) ? raw.settings.viewMode : 'card',
        manualOrder: Array.isArray(raw.settings.manualOrder)
          ? raw.settings.manualOrder.filter((x) => typeof x === 'string')
          : [],
        templates: Array.isArray(raw.settings.templates)
          ? raw.settings.templates.filter((tpl) => tpl && typeof tpl === 'object' && typeof tpl.name === 'string')
          : [],
      };
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized,
  };
}

// ================================================================
// カレンダー向け：繰り返しタスクの未来予定日算出
// ================================================================

export function getRepeatOccurrencesInMonth(task, year, month, now = new Date()) {
  if (!task || !isRepeat(task)) return [];
  const currentDl = getDeadline(task, now);
  if (!currentDl) return [];

  const monthStart = toDateStr(new Date(year, month, 1));
  const monthEnd = toDateStr(new Date(year, month + 1, 0));

  // 現在期限日より前の月は未来予定なし
  if (monthEnd <= currentDl) return [];

  const occurrences = [];
  let cursor = currentDl;
  // 最大400ステップで安全に打ち切り
  for (let i = 0; i < 400; i++) {
    const next = calcNext(task, cursor);
    if (!next || next <= cursor) break;
    if (next > monthEnd) break;
    if (next >= monthStart) {
      occurrences.push(next);
    }
    cursor = next;
  }
  return occurrences;
}

// ================================================================
// マスタのリセット時刻までのカウントダウン算出
// ================================================================

export function getNextResetCountdown(deadlineTime, now = new Date()) {
  let hh = 0;
  let mm = 0;
  if (deadlineTime && typeof deadlineTime === 'string' && deadlineTime.includes(':')) {
    const p = deadlineTime.split(':');
    hh = +p[0] || 0;
    mm = +p[1] || 0;
  }
  const target = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    hh,
    mm,
    0,
    0
  );
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  const diffMs = target.getTime() - now.getTime();
  const hours = Math.floor(diffMs / 3600000);
  const mins = Math.max(0, Math.floor((diffMs % 3600000) / 60000));
  const text = hours > 0 ? `あと${hours}時間${mins > 0 ? `${mins}分` : ''}` : `あと${Math.max(1, mins)}分`;
  const shortText = hours > 0 ? `${hours}h${mins > 0 ? `${String(mins).padStart(2, '0')}m` : ''}` : `${Math.max(1, mins)}m`;
  return { diffMs, hours, mins, text, shortText, isUrgent: diffMs < 3 * 3600000 };
}

