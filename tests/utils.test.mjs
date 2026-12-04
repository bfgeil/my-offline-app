import test from 'node:test';
import assert from 'node:assert/strict';

import {
  nextWeekday,
  nextMonthday,
  nextInterval,
  getDeadline,
  getEffectiveDeadlineTime,
  getDeadlineTimestamp,
  isTaskUpcoming,
  migrateDaysDeadline,
  resolveEditDlType,
  calcDeadlineFromOffset,
  calcOffsetFromDeadline,
  ensureMasterIds,
  getMasterForTask,
  calcCompletionStats,
  validateImportData,
  getRepeatOccurrencesInMonth,
  getNextResetCountdown,
} from '../js/utils.js';

test('nextWeekday: calculates next target day of week after base', () => {
  // 2026-12-01 is Tuesday (2)
  assert.equal(nextWeekday('2026-12-01', 2), '2026-12-08');
  assert.equal(nextWeekday('2026-12-01', 3), '2026-12-02');
  assert.equal(nextWeekday('2026-12-01', 0), '2026-12-06');
});

test('nextMonthday: handles end-of-month and leap years', () => {
  // 2024 is leap year (Feb has 29 days)
  assert.equal(nextMonthday('2024-01-31', 31), '2024-02-29');
  assert.equal(nextMonthday('2024-01-31', 0), '2024-02-29');
  // 2025 is non-leap year (Feb has 28 days)
  assert.equal(nextMonthday('2025-01-31', 31), '2025-02-28');
  assert.equal(nextMonthday('2025-01-31', 0), '2025-02-28');
  // Normal day
  assert.equal(nextMonthday('2026-12-01', 15), '2026-12-15');
  assert.equal(nextMonthday('2026-12-15', 15), '2027-01-15');
});

test('nextInterval: advances by interval from start date', () => {
  assert.equal(nextInterval('2026-12-01', '2026-12-05', 7), '2026-12-05');
  assert.equal(nextInterval('2026-12-05', '2026-12-05', 7), '2026-12-12');
  assert.equal(nextInterval('2026-12-07', '2026-12-05', 7), '2026-12-12');
});

test('getDeadline: carryOver repeat task retains overdue deadline instead of skipping', () => {
  const now = new Date(2026, 11, 10, 12, 0, 0); // 2026-12-10
  const task = {
    id: 't1',
    title: 'GameA',
    dlType: 'weekday',
    dlWeekday: 2,
    carryOver: true,
    carryOverDeadline: '2026-12-01',
  };
  assert.equal(getDeadline(task, now), '2026-12-01');
});

test('getEffectiveDeadlineTime & getDeadlineTimestamp: respects per-task override', () => {
  const master = { id: 'm1', name: 'GameA', deadlineTime: '04:00' };
  const tDefault = { id: 't1', title: 'GameA', dlType: 'date', dlDate: '2026-12-05' };
  const tEarly = { id: 't2', title: 'GameA', dlType: 'date', dlDate: '2026-12-05', deadlineTime: '02:00' };
  const tLate = { id: 't3', title: 'GameA', dlType: 'date', dlDate: '2026-12-05', deadlineTime: '14:59' };

  assert.equal(getEffectiveDeadlineTime(tDefault, master), '04:00');
  assert.equal(getEffectiveDeadlineTime(tEarly, master), '02:00');
  assert.equal(getEffectiveDeadlineTime(tLate, master), '14:59');

  assert.ok(getDeadlineTimestamp(tEarly, master) < getDeadlineTimestamp(tDefault, master));
  assert.ok(getDeadlineTimestamp(tDefault, master) < getDeadlineTimestamp(tLate, master));
});

test('isTaskUpcoming: detects future startDate and startTime', () => {
  const now = new Date(2026, 11, 1, 12, 0, 0); // 2026-12-01 12:00
  assert.equal(isTaskUpcoming({ startDate: '2026-12-02' }, now), true);
  assert.equal(isTaskUpcoming({ startDate: '2026-12-01', startTime: '15:00' }, now), true);
  assert.equal(isTaskUpcoming({ startDate: '2026-12-01', startTime: '11:00' }, now), false);
  assert.equal(isTaskUpcoming({}, now), false);
});

test('ensureMasterIds & getMasterForTask: links tasks by masterId and syncs rename', () => {
  const masters = [{ name: 'GameA', deadlineTime: '04:00' }];
  const tasks = [{ id: 't1', title: 'GameA' }];
  const done = [{ id: 'd1', title: 'GameA' }];

  const changed = ensureMasterIds(masters, tasks, done);
  assert.equal(changed, true);
  assert.ok(masters[0].id);
  assert.equal(tasks[0].masterId, masters[0].id);
  assert.equal(done[0].masterId, masters[0].id);

  // Rename master
  masters[0].name = 'GameA Renamed';
  const found = getMasterForTask(masters, tasks[0]);
  assert.equal(found.name, 'GameA Renamed');
});

test('calcCompletionStats: calculates 7-day counts and streak', () => {
  const now = new Date(2026, 11, 10, 15, 0, 0); // 2026-12-10
  const doneTasks = [
    { id: '1', completedAt: new Date(2026, 11, 10, 10, 0, 0).toISOString() },
    { id: '2', completedAt: new Date(2026, 11, 10, 11, 0, 0).toISOString() },
    { id: '3', completedAt: new Date(2026, 11, 9, 9, 0, 0).toISOString() },
    { id: '4', completedAt: new Date(2026, 11, 8, 9, 0, 0).toISOString() },
    // gap on Dec 7
    { id: '5', completedAt: new Date(2026, 11, 6, 9, 0, 0).toISOString() },
  ];

  const stats = calcCompletionStats(doneTasks, now);
  assert.equal(stats.streak, 3);
  assert.equal(stats.weekTotal, 5);
  assert.equal(stats.days.length, 7);
  assert.equal(stats.days[6].count, 2);
  assert.equal(stats.days[6].isToday, true);
});

test('validateImportData: rejects invalid structures and sanitizes valid payloads', () => {
  assert.equal(validateImportData(null).valid, false);
  assert.equal(validateImportData([]).valid, false);
  assert.equal(validateImportData({ tasks: 'not-an-array' }).valid, false);

  const res = validateImportData({
    tasks: [
      { id: 't1', title: ' GameA ', dlType: 'invalid_type', subtasks: [{ text: ' sub1 ', done: 1 }] },
      { id: 'bad', title: '' }, // filtered out
    ],
    masters: ['LegacyMaster', { name: 'GameA', deadlineTime: '99:99', autoDeleteDays: -5 }],
    settings: { sortKey: 'unknown', manualOrder: ['t1', 123] },
  });

  assert.equal(res.valid, true);
  assert.equal(res.sanitized.tasks.length, 1);
  assert.equal(res.sanitized.tasks[0].title, 'GameA');
  assert.equal(res.sanitized.tasks[0].dlType, 'date');
  assert.equal(res.sanitized.tasks[0].subtasks[0].text, 'sub1');
  assert.equal(res.sanitized.tasks[0].subtasks[0].done, true);
  assert.equal(res.sanitized.masters.length, 2);
  assert.equal(res.sanitized.masters[0].name, 'LegacyMaster');
  assert.equal(res.sanitized.settings.sortKey, 'deadline');
  assert.deepEqual(res.sanitized.settings.manualOrder, ['t1']);
});

test('resolveEditDlType: opens days task as date to prevent deadline reset on edit', () => {
  assert.equal(resolveEditDlType({ dlType: 'days', dlDays: 30, dlDate: '2027-01-02' }), 'date');
  assert.equal(resolveEditDlType({ dlType: 'days', dlDays: 30 }), 'days');
  assert.equal(resolveEditDlType({ dlType: 'date', dlDate: '2027-01-02' }), 'date');
  assert.equal(resolveEditDlType({ dlType: 'weekday', dlWeekday: 1 }), 'weekday');
  assert.equal(resolveEditDlType(null), 'date');

  // Legacy days task without dlDate gets migrated and then resolves to date
  const legacy = { dlType: 'days', dlDays: 30, createdAt: '2026-12-01T00:00:00.000Z' };
  assert.equal(migrateDaysDeadline(legacy), true);
  assert.ok(legacy.dlDate);
  assert.equal(resolveEditDlType(legacy), 'date');
});

test('calcDeadlineFromOffset: converts days and optional hours to date and time', () => {
  const now = new Date(2026, 11, 3, 16, 30, 0); // 2026-12-03 16:30

  // Days only (hours omitted -> deadlineTime stays empty)
  assert.deepEqual(calcDeadlineFromOffset(12, '', now), {
    dlDate: '2026-12-15',
    deadlineTime: '',
  });

  // Days + hours (same day, rounded up from 21:30 -> 22:00)
  assert.deepEqual(calcDeadlineFromOffset(12, 5, now), {
    dlDate: '2026-12-15',
    deadlineTime: '22:00',
  });

  // Days + hours crossing midnight (rounded up from 02:30 -> 03:00)
  assert.deepEqual(calcDeadlineFromOffset(1, 10, now), {
    dlDate: '2026-12-05',
    deadlineTime: '03:00',
  });

  // Exact hour stays as-is (no extra hour added)
  const exactNow = new Date(2026, 11, 3, 16, 0, 0);
  assert.deepEqual(calcDeadlineFromOffset(0, 5, exactNow), {
    dlDate: '2026-12-03',
    deadlineTime: '21:00',
  });

  // Rounding up past 23:xx rolls over to 00:00 of the next day
  const lateNow = new Date(2026, 11, 3, 23, 15, 0);
  assert.deepEqual(calcDeadlineFromOffset(0, 0, lateNow), {
    dlDate: '2026-12-04',
    deadlineTime: '00:00',
  });
});

test('calcOffsetFromDeadline: converts date and optional time to days and hours', () => {
  const now = new Date(2026, 11, 3, 16, 30, 0); // 2026-12-03 16:30

  // Date only (time omitted -> hours stays empty)
  assert.deepEqual(calcOffsetFromDeadline('2026-12-15', '', now), {
    days: 12,
    hours: '',
  });

  // Date + time
  assert.deepEqual(calcOffsetFromDeadline('2026-12-15', '21:30', now), {
    days: 12,
    hours: 5,
  });

  // Past date + time clamps to 0
  assert.deepEqual(calcOffsetFromDeadline('2026-12-01', '04:00', now), {
    days: 0,
    hours: 0,
  });
});

test('getRepeatOccurrencesInMonth: lists future repeat dates within target month', () => {
  const now = new Date(2026, 11, 3, 10, 0, 0); // 2026-12-03 (Thu)
  const weekly = {
    dlType: 'weekday',
    dlWeekday: 1, // Monday: current deadline is 2026-12-07
  };
  // Future occurrences in Dec 2026 after 12-07 -> 14, 21, 28
  assert.deepEqual(getRepeatOccurrencesInMonth(weekly, 2026, 11, now), [
    '2026-12-14',
    '2026-12-21',
    '2026-12-28',
  ]);

  // Next month (Jan 2027) -> 4, 11, 18, 25
  assert.deepEqual(getRepeatOccurrencesInMonth(weekly, 2027, 0, now), [
    '2027-01-04',
    '2027-01-11',
    '2027-01-18',
    '2027-01-25',
  ]);
});

test('getNextResetCountdown: calculates remaining time until next reset time', () => {
  const now = new Date(2026, 11, 3, 2, 15, 0); // 02:15
  const r1 = getNextResetCountdown('04:00', now);
  assert.equal(r1.hours, 1);
  assert.equal(r1.mins, 45);
  assert.equal(r1.text, 'あと1時間45分');
  assert.equal(r1.shortText, '1h45m');
  assert.equal(r1.isUrgent, true);

  // After reset time -> next day's reset
  const nowAfternoon = new Date(2026, 11, 3, 16, 0, 0); // 16:00
  const r2 = getNextResetCountdown('04:00', nowAfternoon);
  assert.equal(r2.hours, 12);
  assert.equal(r2.mins, 0);
  assert.equal(r2.text, 'あと12時間');
  assert.equal(r2.isUrgent, false);
});


