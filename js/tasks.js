// ================================================================
// タスク管理・サマリー・ストリーク・サブタスク・テンプレート・一括操作
// ================================================================

import {
  WD,
  genId,
  toDateStr,
  parseDate,
  todayStr,
  yesterdayStr,
  deadlineDiff,
  fmtDiff,
  fmtDate,
  h,
  stripUndefined,
  getMasterForTask,
  getEffectiveDeadlineTime,
  getDeadlineTimestamp,
  isTaskUpcoming,
  migrateDaysDeadline,
  resolveEditDlType,
  isRepeat,
  calcNext,
  getDeadline,
  dlLabel,
  calcCompletionStats,
} from './utils.js';
import {
  openModal,
  closeModal,
  showToast,
  showConfirm,
  attachTaskDragAndDrop,
  attachTaskSwipeActions,
} from './ui.js';
import { scheduleSave } from './storage.js';
import { state, triggerRenderAll } from './state.js';
import { buildTitleSelect } from './masters.js';

// ================================================================
// 自動削除＋繰り返しリセット
// ================================================================
export function checkAutoDelAndReset() {
  const now = new Date();
  const prevDoneLen = state.doneTasks.length;
  const prevStateSig = state.tasks
    .map((t) => `${t._completedUntil || ''}:${t.carryOverDeadline || ''}`)
    .join(',');

  // 自動削除
  state.doneTasks = state.doneTasks.filter((e) => {
    const master = getMasterForTask(state.masters, e);
    const days = master.autoDeleteDays || 0;
    if (!days || !e.completedAt) return true;
    return (now - new Date(e.completedAt)) / 86400000 < days;
  });

  // 繰り返しリセット（期限を過ぎた完了エントリを削除し次回期限を更新）
  state.doneTasks = state.doneTasks.filter((e) => {
    if (!e.isRepeat) return true;
    const orig = state.tasks.find((t) => t.id === e.taskId);
    const master = getMasterForTask(state.masters, orig || e);
    const dlTime = getEffectiveDeadlineTime(orig || e, master);
    if (e.deadline && deadlineDiff(e.deadline, dlTime, now) < 0) {
      if (orig) {
        orig._completedUntil = e.deadline;
        const nextDl = calcNext(orig, e.deadline);
        orig._nextDeadline = nextDl;
        if (orig.carryOver) {
          orig.carryOverDeadline = nextDl;
        }
      }
      return false;
    }
    return true;
  });

  const afterStateSig = state.tasks
    .map((t) => `${t._completedUntil || ''}:${t.carryOverDeadline || ''}`)
    .join(',');
  return state.doneTasks.length !== prevDoneLen || prevStateSig !== afterStateSig;
}

// ================================================================
// サマリー・プログレスバー・達成統計（ストリーク＆7日間グラフ）
// ================================================================
export function renderSummary() {
  const now = new Date();
  let overdue = 0;
  let dueToday = 0;
  let dueSoon = 0;
  let activeVisibleCount = 0;

  state.tasks.forEach((t) => {
    const master = getMasterForTask(state.masters, t);
    if (master.archived) return;
    if (isTaskUpcoming(t, now)) return;
    activeVisibleCount++;

    const dl = getDeadline(t, now);
    if (!dl) return;
    const dlTime = getEffectiveDeadlineTime(t, master);
    const diffMs = deadlineDiff(dl, dlTime, now);
    if (diffMs === null) return;
    if (diffMs < 0) overdue++;
    else if (diffMs < 86400000) dueToday++;
    if (diffMs >= 0 && diffMs < 86400000 * 3) dueSoon++;
  });

  const today = todayStr(now);
  const doneToday = state.doneTasks.filter((c) => {
    if (!c.completedAt) return false;
    return toDateStr(new Date(c.completedAt)) === today;
  }).length;

  const todayTotal = doneToday + overdue + dueToday;
  const pct = todayTotal === 0 ? 100 : Math.round((doneToday / todayTotal) * 100);

  document.getElementById('sumOverdue').textContent = String(overdue);
  document.getElementById('sumToday').textContent = String(dueToday);
  document.getElementById('sumSoon').textContent = String(dueSoon);
  document.getElementById('sumAll').textContent = String(activeVisibleCount);

  document.getElementById('progressFill').style.width = `${pct}%`;
  document.getElementById('summaryProgressText').textContent =
    todayTotal === 0
      ? '今日の予定はすべて完了！'
      : `本日 ${doneToday} / ${todayTotal} 件完了（${pct}%）`;

  document.querySelectorAll('.stat-pill[data-qfilter]').forEach((btn) => {
    const q = btn.dataset.qfilter;
    btn.classList.toggle('active', state.quickFilter === q);
  });

  document.getElementById('tabTaskCount').textContent = String(activeVisibleCount);
  document.getElementById('tabDoneCount').textContent = String(state.doneTasks.length);

  // ストリーク＆7日間ミニ棒グラフ
  renderStatsPanel(now);
}

function renderStatsPanel(now = new Date()) {
  const { days, streak, weekTotal } = calcCompletionStats(state.doneTasks, now);
  const streakBadge = document.getElementById('streakBadge');
  if (streakBadge) {
    streakBadge.textContent = streak > 0 ? `🔥 ${streak}日連続` : '📊 統計';
    streakBadge.classList.toggle('has-streak', streak > 0);
  }

  const panel = document.getElementById('statsPanel');
  if (!panel) return;
  panel.style.display = state.statsExpanded ? 'block' : 'none';
  if (!state.statsExpanded) return;

  const maxCount = Math.max(1, ...days.map((d) => d.count));
  const barsHtml = days
    .map((d) => {
      const heightPct = d.count === 0 ? 6 : Math.max(14, Math.round((d.count / maxCount) * 100));
      return `<div class="stats-bar-col${d.isToday ? ' today' : ''}" title="${h(d.dateStr)}: ${d.count}件完了">
        <div class="stats-bar-val">${d.count > 0 ? d.count : ''}</div>
        <div class="stats-bar-track">
          <div class="stats-bar-fill" style="height:${heightPct}%"></div>
        </div>
        <div class="stats-bar-label">${h(d.label)}</div>
      </div>`;
    })
    .join('');

  panel.innerHTML = `
    <div class="stats-meta">
      <span>🔥 連続達成: <strong>${streak}日</strong></span>
      <span>📅 過去7日間: <strong>${weekTotal}件完了</strong></span>
    </div>
    <div class="stats-bars">${barsHtml}</div>
  `;
}

export function toggleStatsPanel() {
  state.statsExpanded = !state.statsExpanded;
  renderStatsPanel();
}

// ================================================================
// タスク一覧フィルタ・ソート・描画
// ================================================================
export function getFilteredSortedTasks() {
  const now = new Date();
  const fText = document.getElementById('fText').value.trim().toLowerCase();
  const fTitle = document.getElementById('fTitle').value;
  const fRepeat = document.getElementById('fRepeat').value;
  const sortKey = document.getElementById('fSort').value;

  const matchesCommon = (t) => {
    const master = getMasterForTask(state.masters, t);
    // アーカイブ済みマスタは検索語がない通常表示では非表示
    if (master.archived && !fText && !fTitle) return false;
    if (fTitle && t.title !== fTitle) return false;
    if (fRepeat === 'once' && isRepeat(t)) return false;
    if (fRepeat === 'repeat' && !isRepeat(t)) return false;

    if (fText) {
      const subText = Array.isArray(t.subtasks) ? t.subtasks.map((s) => s.text).join(' ') : '';
      const hay = `${t.title} ${t.event || ''} ${t.memo || ''} ${subText}`.toLowerCase();
      if (!hay.includes(fText)) return false;
    }
    return true;
  };

  const activeList = [];
  const upcomingList = [];

  state.tasks.forEach((t) => {
    if (!matchesCommon(t)) return;
    if (isTaskUpcoming(t, now)) {
      upcomingList.push(t);
      return;
    }

    if (state.quickFilter) {
      const dl = getDeadline(t, now);
      if (!dl) return;
      const master = getMasterForTask(state.masters, t);
      const dlTime = getEffectiveDeadlineTime(t, master);
      const diffMs = deadlineDiff(dl, dlTime, now);
      if (diffMs === null) return;
      if (state.quickFilter === 'overdue' && diffMs >= 0) return;
      if (state.quickFilter === 'today' && (diffMs < 0 || diffMs >= 86400000)) return;
      if (state.quickFilter === 'soon' && (diffMs < 0 || diffMs >= 86400000 * 3)) return;
    }

    activeList.push(t);
  });

  const sortList = (arr) => {
    if (sortKey === 'deadline') {
      arr.sort((a, b) => {
        const ma = getMasterForTask(state.masters, a);
        const mb = getMasterForTask(state.masters, b);
        return getDeadlineTimestamp(a, ma, now) - getDeadlineTimestamp(b, mb, now);
      });
    } else if (sortKey === 'title') {
      arr.sort((a, b) => a.title.localeCompare(b.title, 'ja'));
    } else if (sortKey === 'created') {
      arr.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    } else if (sortKey === 'manual') {
      arr.sort((a, b) => {
        const ia = state.settings.manualOrder.indexOf(a.id);
        const ib = state.settings.manualOrder.indexOf(b.id);
        return (ia === -1 ? 999999 : ia) - (ib === -1 ? 999999 : ib);
      });
    }
  };

  sortList(activeList);
  upcomingList.sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));

  return { activeList, upcomingList };
}

export function renderTasks() {
  renderSummary();

  const fTextVal = document.getElementById('fText').value;
  document.getElementById('fTextClear').classList.toggle('show', fTextVal.length > 0);

  const hasFilter =
    Boolean(fTextVal.trim()) ||
    Boolean(document.getElementById('fTitle').value) ||
    Boolean(document.getElementById('fRepeat').value) ||
    Boolean(state.quickFilter);

  const { activeList, upcomingList } = getFilteredSortedTasks();

  // 一括操作バーの更新
  renderBulkBar(activeList);

  const filterMeta = document.getElementById('filterMeta');
  if (hasFilter) {
    filterMeta.style.display = 'flex';
    document.getElementById('filterCountText').textContent = `${activeList.length} 件を表示中`;
  } else {
    filterMeta.style.display = 'none';
  }

  const el = document.getElementById('taskList');
  const isManual = document.getElementById('fSort').value === 'manual' && !state.bulkMode;

  let html = '';
  if (activeList.length === 0) {
    html = hasFilter
      ? `<div class="empty-state">
           <div class="eicon">🔍</div>
           <div class="etitle">条件に一致するタスクがありません</div>
           <div class="edesc">検索条件やフィルタを変更してみてください</div>
         </div>`
      : `<div class="empty-state">
           <div class="eicon">✨</div>
           <div class="etitle">未完了のタスクはありません</div>
           <div class="edesc">「＋ 新規タスク追加」または右下の＋ボタンから登録しましょう</div>
         </div>`;
  } else {
    html = activeList
      .map((t) => taskCardHTML(t, { showManual: isManual, bulkMode: state.bulkMode }))
      .join('');
  }

  // 開催前・予定セクション（クイックフィルタ未指定時）
  if (!state.quickFilter && upcomingList.length > 0) {
    html += `<div class="upcoming-section">
      <button type="button" class="upcoming-toggle" data-action="toggle-upcoming">
        <span>🗓️ 開催前・予定（${upcomingList.length}件）</span>
        <span>${state.upcomingExpanded ? '▲ 閉じる' : '▼ 開く'}</span>
      </button>
      ${
        state.upcomingExpanded
          ? `<div class="upcoming-list">${upcomingList
              .map((t) =>
                taskCardHTML(t, { showManual: false, bulkMode: state.bulkMode, upcoming: true })
              )
              .join('')}</div>`
          : ''
      }
    </div>`;
  }

  el.innerHTML = html;

  if (isManual) {
    attachTaskDragAndDrop(el, reorderManualTask);
  }
  if (!state.bulkMode) {
    attachTaskSwipeActions(el, {
      onSwipeRight: (id) => completeTask(id),
      onSwipeLeft: (id) => openTaskModal(id),
    });
  }
}

function renderBulkBar(activeList) {
  const bulkBtn = document.getElementById('bulkToggleBtn');
  const bulkBar = document.getElementById('bulkBar');
  if (bulkBtn) {
    bulkBtn.classList.toggle('active', state.bulkMode);
    bulkBtn.textContent = state.bulkMode ? '✕ 選択終了' : '☑️ 一括選択';
  }
  if (!bulkBar) return;

  // 存在しないIDを掃除
  const validIds = new Set(state.tasks.map((t) => t.id));
  Array.from(state.selectedTaskIds).forEach((id) => {
    if (!validIds.has(id)) state.selectedTaskIds.delete(id);
  });

  if (!state.bulkMode) {
    bulkBar.style.display = 'none';
    return;
  }

  bulkBar.style.display = 'flex';
  const count = state.selectedTaskIds.size;
  document.getElementById('bulkCountText').textContent = `${count}件選択中`;
  document.getElementById('bulkCompleteBtn').disabled = count === 0;
  document.getElementById('bulkDeleteBtn').disabled = count === 0;

  const allSelected =
    activeList.length > 0 && activeList.every((t) => state.selectedTaskIds.has(t.id));
  document.getElementById('bulkSelectAllBtn').textContent = allSelected ? '全解除' : '全選択';
}

export function taskCardHTML(t, { showManual = false, bulkMode = false, upcoming = false } = {}) {
  const now = new Date();
  const dl = getDeadline(t, now);
  const master = getMasterForTask(state.masters, t);
  const dlTime = getEffectiveDeadlineTime(t, master);
  const hasCustomTime = Boolean(t.deadlineTime);
  const diffMs = dl ? deadlineDiff(dl, dlTime, now) : null;
  const rep = isRepeat(t);
  const isUpc = upcoming || isTaskUpcoming(t, now);

  let sCls = '';
  let bCls = '';
  let bTxt = '';
  if (isUpc) {
    sCls = 'upcoming';
    bCls = 'upcoming';
  } else if (diffMs !== null) {
    if (diffMs < 0) {
      sCls = 'overdue';
      bCls = 'overdue';
      bTxt = fmtDiff(diffMs);
    } else if (diffMs < 86400000) {
      sCls = 'soon';
      bCls = 'today';
      bTxt = fmtDiff(diffMs);
    } else if (diffMs < 86400000 * 3) {
      sCls = 'soon';
      bCls = 'soon';
      bTxt = fmtDiff(diffMs);
    } else {
      bTxt = fmtDiff(diffMs);
    }
  }

  const accentColor = sCls === 'overdue' ? 'var(--danger)' : master.color;
  const dlFmt = dl ? fmtDate(dl) + (dlTime && dlTime !== '00:00' ? ` ${dlTime}` : '') : '期限なし';
  const id = h(t.id);

  const bulkCheckbox = bulkMode
    ? `<label class="bulk-check"><input type="checkbox" data-action="toggle-select" data-id="${id}" ${
        state.selectedTaskIds.has(t.id) ? 'checked' : ''
      }></label>`
    : '';

  const dragHandle = showManual
    ? `<span class="drag-handle" title="ドラッグで並べ替え" aria-label="ドラッグで並べ替え">⋮⋮</span>`
    : '';

  const manualBtns = showManual
    ? `<span class="tact-spacer"></span>
       <button type="button" class="btn btn-ghost btn-sm" data-action="move-up" data-id="${id}" title="上へ">↑</button>
       <button type="button" class="btn btn-ghost btn-sm" data-action="move-down" data-id="${id}" title="下へ">↓</button>`
    : '';

  // サブタスク
  const subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
  let subtasksHtml = '';
  if (subtasks.length > 0) {
    const doneSub = subtasks.filter((s) => s.done).length;
    subtasksHtml = `<div class="subtask-list">
      <div class="subtask-summary">☑ チェックリスト（${doneSub}/${subtasks.length}）</div>
      ${subtasks
        .map(
          (s) => `<label class="subtask-item${s.done ? ' is-done' : ''}">
            <input type="checkbox" data-action="toggle-subtask" data-id="${id}" data-sub-id="${h(s.id)}" ${
              s.done ? 'checked' : ''
            }>
            <span>${h(s.text)}</span>
          </label>`
        )
        .join('')}
    </div>`;
  }

  const startBadge = isUpc
    ? `<span class="dbadge upcoming">🗓️ 開始: ${h(fmtDate(t.startDate))}${
        t.startTime ? ` ${h(t.startTime)}` : ''
      }</span>`
    : '';

  const skipBtn =
    rep && t.carryOver
      ? `<button type="button" class="btn btn-soft-warning btn-sm" data-action="skip" data-id="${id}" title="今回をスキップして次回へ">⏭ スキップ</button>`
      : '';

  return `<div class="tcard ${sCls}${
    bulkMode && state.selectedTaskIds.has(t.id) ? ' selected' : ''
  }" data-task-id="${id}" style="--card-accent:${h(accentColor)}">
    <div class="tcard-head">
      <div class="tcard-head-left">
        ${bulkCheckbox}
        ${dragHandle}
        <div class="ttitle">${h(t.event || t.title)}</div>
      </div>
      <span class="badge ${rep ? 'badge-r' : 'badge-o'}">${
        rep ? (t.carryOver ? '🔁 繰返(持越)' : '🔁 繰り返し') : '📌 1回'
      }</span>
    </div>
    <div class="game-tag">
      <span class="game-color-dot" style="background:${h(master.color)}"></span>
      <span>${h(master.icon)} ${h(t.title)}</span>
    </div>
    <div class="tmeta">
      ${startBadge}
      <span class="dbadge ${bCls}">⏰ ${h(dlFmt)}${hasCustomTime ? ' ★' : ''}</span>
      ${bTxt ? `<span class="dbadge ${bCls}">${h(bTxt)}</span>` : ''}
      <span>${h(dlLabel(t))}</span>
    </div>
    ${t.memo ? `<div class="tmemo">${h(t.memo)}</div>` : ''}
    ${subtasksHtml}
    <div class="tact">
      <button type="button" class="btn btn-soft-success btn-sm" data-action="complete" data-id="${id}">✅ 完了</button>
      ${skipBtn}
      <button type="button" class="btn btn-soft-primary btn-sm" data-action="edit" data-id="${id}">✏️ 編集</button>
      <button type="button" class="btn btn-ghost btn-sm" data-action="duplicate" data-id="${id}" title="複製">📄</button>
      <button type="button" class="btn btn-soft-danger btn-sm" data-action="delete" data-id="${id}" title="削除">🗑</button>
      ${manualBtns}
    </div>
  </div>`;
}

export function reorderManualTask(fromId, toId) {
  state.tasks.forEach((t) => {
    if (!state.settings.manualOrder.includes(t.id)) state.settings.manualOrder.push(t.id);
  });
  const order = state.settings.manualOrder;
  const fromIdx = order.indexOf(fromId);
  const toIdx = order.indexOf(toId);
  if (fromIdx === -1 || toIdx === -1) return;
  order.splice(fromIdx, 1);
  order.splice(toIdx, 0, fromId);
  scheduleSave();
  renderTasks();
}

export function moveTask(id, dir) {
  state.tasks.forEach((t) => {
    if (!state.settings.manualOrder.includes(t.id)) state.settings.manualOrder.push(t.id);
  });
  const order = state.settings.manualOrder;
  const idx = order.indexOf(id);
  if (idx === -1) return;
  const ni = idx + dir;
  if (ni < 0 || ni >= order.length) return;
  [order[idx], order[ni]] = [order[ni], order[idx]];
  scheduleSave();
  renderTasks();
}

// ================================================================
// 完了タスク描画
// ================================================================
export function renderDone() {
  const fTextEl = document.getElementById('fDoneText');
  const fText = fTextEl.value.trim().toLowerCase();
  document.getElementById('fDoneTextClear').classList.toggle('show', fTextEl.value.length > 0);
  const sortKey = document.getElementById('fDoneSort').value;
  const el = document.getElementById('doneList');

  const list = state.doneTasks.filter((c) => {
    if (!fText) return true;
    const hay = `${c.title} ${c.event || ''} ${c.memo || ''}`.toLowerCase();
    return hay.includes(fText);
  });

  if (sortKey === 'completedAt') {
    list.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
  } else if (sortKey === 'deadline') {
    list.sort((a, b) => (b.deadline || '').localeCompare(a.deadline || ''));
  } else if (sortKey === 'title') {
    list.sort((a, b) => a.title.localeCompare(b.title, 'ja'));
  }

  if (list.length === 0) {
    el.innerHTML = `<div class="empty-state">
      <div class="eicon">✅</div>
      <div class="etitle">完了済みタスクはありません</div>
      <div class="edesc">タスクを完了するとここに履歴が表示されます</div>
    </div>`;
    return;
  }

  el.innerHTML = list.map(doneCardHTML).join('');
}

export function doneCardHTML(c) {
  const id = h(c.id);
  const master = getMasterForTask(state.masters, c);
  const autoDelDays = master.autoDeleteDays || 0;
  const autoDelTxt = autoDelDays ? `（${autoDelDays}日後に自動削除）` : '';

  return `<div class="tcard done" style="--card-accent:${h(master.color)}">
    <div class="tcard-head">
      <div class="ttitle">${h(c.event || c.title)}</div>
      <span class="badge ${c.isRepeat ? 'badge-r' : 'badge-o'}">${
        c.isRepeat ? '🔁 繰り返し' : '📌 1回'
      }</span>
    </div>
    <div class="game-tag">
      <span class="game-color-dot" style="background:${h(master.color)}"></span>
      <span>${h(master.icon)} ${h(c.title)}</span>
    </div>
    <div class="tmeta">
      ${c.deadline ? `<span class="dbadge">⏰ 期限: ${h(fmtDate(c.deadline))}</span>` : ''}
      <span>完了: ${h(new Date(c.completedAt).toLocaleDateString('ja-JP'))}${h(autoDelTxt)}</span>
    </div>
    ${c.memo ? `<div class="tmemo">${h(c.memo)}</div>` : ''}
    <div class="tact">
      <button type="button" class="btn btn-soft-warning btn-sm" data-action="uncomplete" data-id="${id}">↩️ 未完了に戻す</button>
      <button type="button" class="btn btn-soft-danger btn-sm" data-action="delete-done" data-id="${id}">🗑 削除</button>
    </div>
  </div>`;
}

// ================================================================
// タスクモーダル（期限時刻上書き・開始予定日・持ち越し・サブタスク・テンプレート）
// ================================================================
export function renderDlInputs(presetDate = null) {
  const type = document.getElementById('inDlType').value;
  const area = document.getElementById('dlArea');
  let html = '';

  if (type === 'date') {
    html = `<div class="form-group"><label for="dl_date">期限日</label><input type="date" id="dl_date" value="${h(
      presetDate || todayStr()
    )}"></div>`;
  } else if (type === 'days') {
    html = `<div class="form-group"><label for="dl_days">今日から何日後？</label><input type="number" id="dl_days" min="0" value="1"></div>`;
  } else if (type === 'weekday') {
    html = `<div class="form-group"><label for="dl_weekday">曜日</label><select id="dl_weekday">${WD.map(
      (d, i) => `<option value="${i}">${d}曜日</option>`
    ).join('')}</select></div>`;
  } else if (type === 'monthday') {
    html = `<div class="form-group"><label for="dl_monthday">月の日付</label><select id="dl_monthday">${Array.from(
      { length: 31 },
      (_, i) => `<option value="${i + 1}">${i + 1}日</option>`
    ).join('')}<option value="0">末日</option></select></div>`;
  } else if (type === 'interval') {
    html = `<div class="form-group"><label for="dl_interval">繰り返し間隔（日数）</label><input type="number" id="dl_interval" min="1" value="7"></div>
            <div class="form-group"><label for="dl_start">開始日</label><input type="date" id="dl_start" value="${h(
              presetDate || todayStr()
            )}"></div>`;
  } else if (type === 'weeks') {
    html = `<div class="form-group"><label for="dl_weeks">繰り返し間隔（週数）</label><input type="number" id="dl_weeks" min="1" value="1"></div>
            <div class="form-group"><label for="dl_start">開始日</label><input type="date" id="dl_start" value="${h(
              presetDate || todayStr()
            )}"></div>`;
  }
  area.innerHTML = html;

  const carryRow = document.getElementById('carryOverRow');
  if (carryRow) {
    carryRow.style.display = isRepeat({ dlType: type }) ? 'flex' : 'none';
  }

  if (state.editingId) {
    const t = state.tasks.find((x) => x.id === state.editingId);
    if (t) restoreDlInputs(t);
  }
}

function restoreDlInputs(t) {
  let el;
  if ((t.dlType === 'date' || t.dlType === 'days') && (el = document.getElementById('dl_date')))
    el.value = t.dlDate || '';
  if (t.dlType === 'days' && (el = document.getElementById('dl_days')))
    el.value = t.dlDays != null ? t.dlDays : 1;
  if (t.dlType === 'weekday' && (el = document.getElementById('dl_weekday')))
    el.value = t.dlWeekday != null ? t.dlWeekday : 0;
  if (t.dlType === 'monthday' && (el = document.getElementById('dl_monthday')))
    el.value = t.dlMonthday != null ? t.dlMonthday : 1;
  if (t.dlType === 'interval') {
    if ((el = document.getElementById('dl_interval'))) el.value = t.dlInterval || 7;
    if ((el = document.getElementById('dl_start'))) el.value = t.dlStart || todayStr();
  }
  if (t.dlType === 'weeks') {
    if ((el = document.getElementById('dl_weeks'))) el.value = t.dlWeeks || 1;
    if ((el = document.getElementById('dl_start'))) el.value = t.dlStart || todayStr();
  }
}

function renderTemplateSelect() {
  const sel = document.getElementById('templateSelect');
  const delBtn = document.getElementById('deleteTemplateBtn');
  if (!sel) return;
  const templates = Array.isArray(state.settings.templates) ? state.settings.templates : [];
  sel.innerHTML =
    '<option value="">テンプレートから読み込み...</option>' +
    templates
      .map((tpl) => `<option value="${h(tpl.id)}">${h(tpl.name)}</option>`)
      .join('');
  if (delBtn) delBtn.style.display = templates.length > 0 ? 'inline-flex' : 'none';
}

export function renderModalSubtasks() {
  const box = document.getElementById('modalSubtaskList');
  if (!box) return;
  if (state.modalSubtasks.length === 0) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = state.modalSubtasks
    .map(
      (s, idx) => `<div class="modal-subtask-row">
        <span class="modal-subtask-text">${s.done ? '☑' : '☐'} ${h(s.text)}</span>
        <button type="button" class="icon-mini-btn" data-remove-subtask="${idx}" title="削除">✕</button>
      </div>`
    )
    .join('');
}

export function addModalSubtask() {
  const input = document.getElementById('inNewSubtask');
  const text = input.value.trim();
  if (!text) return;
  state.modalSubtasks.push({ id: genId(), text, done: false });
  input.value = '';
  renderModalSubtasks();
}

export function removeModalSubtask(idx) {
  state.modalSubtasks.splice(idx, 1);
  renderModalSubtasks();
}

export function openTaskModal(taskId = null, presetDate = null) {
  state.editingId = taskId || null;
  document.getElementById('taskModalTitle').textContent = taskId ? 'タスク編集' : '新規タスク追加';
  const sel = document.getElementById('inTitle');
  const existing = taskId ? state.tasks.find((x) => x.id === taskId) : null;
  buildTitleSelect(sel, existing ? existing.title : '');

  document.getElementById('inEvent').value = '';
  document.getElementById('inMemo').value = '';
  document.getElementById('inDlType').value = 'date';
  document.getElementById('inDeadlineTime').value = '';
  document.getElementById('inStartDate').value = '';
  document.getElementById('inStartTime').value = '';
  document.getElementById('inCarryOver').checked = false;
  document.getElementById('inNewSubtask').value = '';
  state.modalSubtasks = [];

  renderTemplateSelect();
  renderDlInputs(presetDate);

  if (existing) {
    if (existing.dlType === 'days' && !existing.dlDate) {
      migrateDaysDeadline(existing);
    }
    sel.value = existing.title;
    document.getElementById('inEvent').value = existing.event || '';
    document.getElementById('inMemo').value = existing.memo || '';
    document.getElementById('inDlType').value = resolveEditDlType(existing);
    document.getElementById('inDeadlineTime').value = existing.deadlineTime || '';
    document.getElementById('inStartDate').value = existing.startDate || '';
    document.getElementById('inStartTime').value = existing.startTime || '';
    document.getElementById('inCarryOver').checked = Boolean(existing.carryOver);
    state.modalSubtasks = Array.isArray(existing.subtasks)
      ? existing.subtasks.map((s) => ({ ...s }))
      : [];
    renderDlInputs();
  }

  renderModalSubtasks();
  openModal('taskModal');
}

function collectDlData(dlType) {
  const dlData = {};
  if (dlType === 'date') {
    const v = document.getElementById('dl_date').value;
    if (!v) return { error: '期限日を入力してください' };
    dlData.dlDate = v;
  } else if (dlType === 'days') {
    const v = parseInt(document.getElementById('dl_days').value, 10);
    if (isNaN(v) || v < 0) return { error: '日数を正しく入力してください' };
    dlData.dlDays = v;
    const deadlineDate = new Date();
    deadlineDate.setHours(0, 0, 0, 0);
    deadlineDate.setDate(deadlineDate.getDate() + v);
    dlData.dlDate = toDateStr(deadlineDate);
  } else if (dlType === 'weekday') {
    dlData.dlWeekday = parseInt(document.getElementById('dl_weekday').value, 10);
  } else if (dlType === 'monthday') {
    dlData.dlMonthday = parseInt(document.getElementById('dl_monthday').value, 10);
  } else if (dlType === 'interval') {
    const v = parseInt(document.getElementById('dl_interval').value, 10);
    if (isNaN(v) || v < 1) return { error: '繰り返し間隔を正しく入力してください' };
    dlData.dlInterval = v;
    dlData.dlStart = document.getElementById('dl_start').value || todayStr();
  } else if (dlType === 'weeks') {
    const v = parseInt(document.getElementById('dl_weeks').value, 10);
    if (isNaN(v) || v < 1) return { error: '週数を正しく入力してください' };
    dlData.dlWeeks = v;
    dlData.dlStart = document.getElementById('dl_start').value || todayStr();
  }
  return { dlData };
}

export function saveTask() {
  const title = document.getElementById('inTitle').value;
  if (!title) {
    showToast('タイトルを選択してください', { type: 'warning' });
    return;
  }
  // 未確定のサブタスク入力欄に文字が入っていれば自動で取り込む
  const pendingSub = document.getElementById('inNewSubtask').value.trim();
  if (pendingSub) {
    state.modalSubtasks.push({ id: genId(), text: pendingSub, done: false });
    document.getElementById('inNewSubtask').value = '';
  }

  const master = state.masters.find((m) => m.name === title);
  const masterId = master ? master.id : undefined;
  const event = document.getElementById('inEvent').value.trim();
  const memo = document.getElementById('inMemo').value.trim();
  const dlType = document.getElementById('inDlType').value;
  const deadlineTime = document.getElementById('inDeadlineTime').value.trim() || undefined;
  const startDate = document.getElementById('inStartDate').value.trim() || undefined;
  const startTime = document.getElementById('inStartTime').value.trim() || undefined;
  const carryOver = isRepeat({ dlType }) && document.getElementById('inCarryOver').checked;
  const subtasks =
    state.modalSubtasks.length > 0 ? state.modalSubtasks.map((s) => ({ ...s })) : undefined;

  const { dlData, error } = collectDlData(dlType);
  if (error) {
    showToast(error, { type: 'warning' });
    return;
  }

  const yesterday = yesterdayStr();
  let toastMsg = 'タスクを追加しました';

  if (state.editingId) {
    const idx = state.tasks.findIndex((t) => t.id === state.editingId);
    if (idx === -1) {
      showToast('タスクが見つかりません', { type: 'danger' });
      return;
    }
    const base = {
      ...state.tasks[idx],
      title,
      masterId,
      event,
      memo,
      dlType,
      deadlineTime,
      startDate,
      startTime,
      carryOver,
      subtasks,
      ...dlData,
    };
    ['dlDate', 'dlDays', 'dlWeekday', 'dlMonthday', 'dlInterval', 'dlStart', 'dlWeeks'].forEach(
      (k) => {
        if (!(k in dlData)) delete base[k];
      }
    );
    delete base._completedUntil;
    delete base.carryOverDeadline;
    if (isRepeat(base)) {
      const nextDl = calcNext(base, yesterday);
      base._nextDeadline = nextDl;
      if (base.carryOver) base.carryOverDeadline = nextDl;
    } else {
      base._nextDeadline = null;
    }
    state.tasks[idx] = stripUndefined(base);
    toastMsg = 'タスクを更新しました';
  } else {
    const nt = stripUndefined({
      id: genId(),
      title,
      masterId,
      event,
      memo,
      dlType,
      deadlineTime,
      startDate,
      startTime,
      carryOver,
      subtasks,
      createdAt: new Date().toISOString(),
      _nextDeadline: null,
      ...dlData,
    });
    if (isRepeat(nt)) {
      const nextDl = calcNext(nt, yesterday);
      nt._nextDeadline = nextDl;
      if (nt.carryOver) nt.carryOverDeadline = nextDl;
    }
    state.tasks.push(nt);
    state.settings.manualOrder.push(nt.id);
  }

  scheduleSave();
  triggerRenderAll();
  closeModal('taskModal');
  showToast(toastMsg, { type: 'success', duration: 2400 });
}

// ----------------------------------------------------------------
// テンプレート機能
// ----------------------------------------------------------------
export function applyTemplate(tplId) {
  if (!tplId) return;
  const tpl = (state.settings.templates || []).find((x) => x.id === tplId);
  if (!tpl) return;

  if (tpl.title) {
    const sel = document.getElementById('inTitle');
    buildTitleSelect(sel, tpl.title);
    sel.value = tpl.title;
  }
  document.getElementById('inEvent').value = tpl.event || '';
  document.getElementById('inMemo').value = tpl.memo || '';
  document.getElementById('inDlType').value = tpl.dlType || 'date';
  document.getElementById('inDeadlineTime').value = tpl.deadlineTime || '';
  document.getElementById('inCarryOver').checked = Boolean(tpl.carryOver);
  state.modalSubtasks = Array.isArray(tpl.subtasks)
    ? tpl.subtasks.map((text) => ({ id: genId(), text, done: false }))
    : [];

  renderDlInputs();
  restoreDlInputs(tpl);
  renderModalSubtasks();
  showToast(`テンプレート「${tpl.name}」を読み込みました`, { duration: 2000 });
}

export function saveCurrentAsTemplate() {
  const title = document.getElementById('inTitle').value;
  const event = document.getElementById('inEvent').value.trim();
  const defaultName = event ? `${title ? title + ' - ' : ''}${event}` : title || 'マイテンプレート';
  const name = defaultName.trim();
  if (!name) {
    showToast('タイトルまたはイベント名を入力してください', { type: 'warning' });
    return;
  }

  const dlType = document.getElementById('inDlType').value;
  const { dlData } = collectDlData(dlType);

  const tpl = stripUndefined({
    id: genId(),
    name,
    title,
    event,
    memo: document.getElementById('inMemo').value.trim(),
    dlType,
    deadlineTime: document.getElementById('inDeadlineTime').value.trim() || undefined,
    carryOver: isRepeat({ dlType }) && document.getElementById('inCarryOver').checked,
    subtasks: state.modalSubtasks.map((s) => s.text),
    ...(dlData || {}),
  });

  if (!Array.isArray(state.settings.templates)) state.settings.templates = [];
  state.settings.templates.push(tpl);
  scheduleSave();
  renderTemplateSelect();
  showToast(`テンプレート「${name}」を保存しました`, { type: 'success', duration: 2400 });
}

export async function deleteSelectedTemplate() {
  const sel = document.getElementById('templateSelect');
  const tplId = sel && sel.value;
  if (!tplId) {
    showToast('削除するテンプレートを選択してください', { type: 'warning' });
    return;
  }
  const tpl = (state.settings.templates || []).find((x) => x.id === tplId);
  if (!tpl) return;
  const ok = await showConfirm({
    title: 'テンプレートを削除',
    message: `テンプレート「${tpl.name}」を削除しますか？`,
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  state.settings.templates = state.settings.templates.filter((x) => x.id !== tplId);
  scheduleSave();
  renderTemplateSelect();
  showToast('テンプレートを削除しました', { duration: 2200 });
}

// ================================================================
// タスク操作（完了・スキップ・復元・複製・削除・サブタスク・一括）
// ================================================================
export function toggleSubtask(taskId, subtaskId) {
  const t = state.tasks.find((x) => x.id === taskId);
  if (!t || !Array.isArray(t.subtasks)) return;
  const s = t.subtasks.find((item) => item.id === subtaskId);
  if (!s) return;
  s.done = !s.done;
  scheduleSave();
  triggerRenderAll();
}

export function duplicateTask(id) {
  const src = state.tasks.find((x) => x.id === id);
  if (!src) return;
  const copy = stripUndefined({
    ...src,
    id: genId(),
    event: src.event ? `${src.event} (コピー)` : '',
    createdAt: new Date().toISOString(),
    subtasks: Array.isArray(src.subtasks)
      ? src.subtasks.map((s) => ({ id: genId(), text: s.text, done: false }))
      : undefined,
  });
  delete copy._completedUntil;
  delete copy._nextDeadline;
  delete copy.carryOverDeadline;
  if (isRepeat(copy)) {
    const nextDl = calcNext(copy, yesterdayStr());
    copy._nextDeadline = nextDl;
    if (copy.carryOver) copy.carryOverDeadline = nextDl;
  }
  state.tasks.push(copy);
  state.settings.manualOrder.push(copy.id);
  scheduleSave();
  triggerRenderAll();
  showToast(`「${src.event || src.title}」を複製しました`, { type: 'success', duration: 2400 });
}

export function skipRepeatTask(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t || !isRepeat(t)) return;
  const curDl = getDeadline(t) || todayStr();
  const nextDl = calcNext(t, curDl);
  t._completedUntil = curDl;
  t._nextDeadline = nextDl;
  if (t.carryOver) t.carryOverDeadline = nextDl;
  if (Array.isArray(t.subtasks)) {
    t.subtasks.forEach((s) => {
      s.done = false;
    });
  }
  scheduleSave();
  triggerRenderAll();
  showToast(`次回期限（${fmtDate(nextDl)}）へスキップしました`, { duration: 2400 });
}

export async function deleteTask(id) {
  const target = state.tasks.find((t) => t.id === id);
  const label = target ? target.event || target.title : 'このタスク';
  const ok = await showConfirm({
    title: 'タスクを削除',
    message: `「${label}」を削除しますか？`,
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  state.tasks = state.tasks.filter((t) => t.id !== id);
  state.settings.manualOrder = state.settings.manualOrder.filter((i) => i !== id);
  state.selectedTaskIds.delete(id);
  scheduleSave();
  triggerRenderAll();
  showToast('タスクを削除しました', { duration: 2400 });
}

function completeTaskCore(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return null;
  const dl = getDeadline(t);

  const origCopy = {};
  Object.keys(t).forEach((k) => {
    if (k !== '_nextDeadline' && t[k] !== undefined) origCopy[k] = t[k];
  });

  const doneId = genId();
  state.doneTasks.push(
    stripUndefined({
      id: doneId,
      taskId: id,
      masterId: t.masterId,
      title: t.title,
      event: t.event || '',
      memo: t.memo || '',
      dlType: t.dlType,
      deadline: dl,
      deadlineTime: t.deadlineTime,
      completedAt: new Date().toISOString(),
      isRepeat: isRepeat(t),
      _orig: origCopy,
    })
  );

  if (isRepeat(t)) {
    const nextDl = calcNext(t, dl || todayStr());
    t._completedUntil = dl || todayStr();
    t._nextDeadline = nextDl;
    if (t.carryOver) {
      t.carryOverDeadline = nextDl;
    }
    if (Array.isArray(t.subtasks)) {
      t.subtasks.forEach((s) => {
        s.done = false;
      });
    }
  } else {
    state.tasks = state.tasks.filter((x) => x.id !== id);
    state.settings.manualOrder = state.settings.manualOrder.filter((i) => i !== id);
    state.selectedTaskIds.delete(id);
  }

  return { task: t, doneId };
}

export function completeTask(id) {
  const res = completeTaskCore(id);
  if (!res) return;

  scheduleSave();
  triggerRenderAll();

  showToast(`「${res.task.event || res.task.title}」を完了しました`, {
    type: 'success',
    actionLabel: '元に戻す',
    onAction: () => uncomplete(res.doneId),
    duration: 4500,
  });
}

export function uncomplete(doneId) {
  const e = state.doneTasks.find((x) => x.id === doneId);
  if (!e) return;
  state.doneTasks = state.doneTasks.filter((x) => x.id !== doneId);

  if (e.isRepeat) {
    const orig = state.tasks.find((t) => t.id === e.taskId);
    if (orig && e.deadline) {
      const db = toDateStr(new Date(parseDate(e.deadline) - 86400000));
      orig._completedUntil = db;
      const restoredDl = calcNext(orig, db);
      orig._nextDeadline = restoredDl;
      if (orig.carryOver) orig.carryOverDeadline = e.deadline;
    }
  } else {
    const r = e._orig
      ? { ...e._orig, _nextDeadline: e.deadline }
      : {
          id: e.taskId,
          masterId: e.masterId,
          title: e.title,
          event: e.event,
          memo: e.memo,
          dlType: e.dlType || 'date',
          dlDate: e.deadline,
          deadlineTime: e.deadlineTime,
          _nextDeadline: e.deadline,
          createdAt: e.completedAt,
        };
    state.tasks.push(stripUndefined(r));
    state.settings.manualOrder.push(r.id);
  }

  scheduleSave();
  triggerRenderAll();
  showToast('未完了に戻しました', { duration: 2200 });
}

export async function deleteDone(id) {
  const ok = await showConfirm({
    title: '完了履歴を削除',
    message: 'この完了済みタスクを削除しますか？',
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;
  state.doneTasks = state.doneTasks.filter((x) => x.id !== id);
  scheduleSave();
  triggerRenderAll();
  showToast('完了履歴を削除しました', { duration: 2200 });
}

// ================================================================
// 一括操作
// ================================================================
export function toggleBulkMode() {
  state.bulkMode = !state.bulkMode;
  if (!state.bulkMode) state.selectedTaskIds.clear();
  renderTasks();
}

export function toggleSelectTask(id) {
  if (state.selectedTaskIds.has(id)) state.selectedTaskIds.delete(id);
  else state.selectedTaskIds.add(id);
  renderTasks();
}

export function toggleSelectAllVisible() {
  const { activeList } = getFilteredSortedTasks();
  const allSelected =
    activeList.length > 0 && activeList.every((t) => state.selectedTaskIds.has(t.id));
  if (allSelected) {
    activeList.forEach((t) => state.selectedTaskIds.delete(t.id));
  } else {
    activeList.forEach((t) => state.selectedTaskIds.add(t.id));
  }
  renderTasks();
}

export async function bulkCompleteSelected() {
  const ids = Array.from(state.selectedTaskIds);
  if (ids.length === 0) return;
  const ok = await showConfirm({
    title: '一括完了',
    message: `選択中の ${ids.length} 件のタスクをまとめて完了にしますか？`,
    confirmText: '完了にする',
  });
  if (!ok) return;

  ids.forEach((id) => completeTaskCore(id));
  state.selectedTaskIds.clear();
  state.bulkMode = false;
  scheduleSave();
  triggerRenderAll();
  showToast(`${ids.length} 件のタスクを完了しました`, { type: 'success', duration: 2600 });
}

export async function bulkDeleteSelected() {
  const ids = Array.from(state.selectedTaskIds);
  if (ids.length === 0) return;
  const ok = await showConfirm({
    title: '一括削除',
    message: `選択中の ${ids.length} 件のタスクをまとめて削除しますか？この操作は取り消せません。`,
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  const idSet = new Set(ids);
  state.tasks = state.tasks.filter((t) => !idSet.has(t.id));
  state.settings.manualOrder = state.settings.manualOrder.filter((i) => !idSet.has(i));
  state.selectedTaskIds.clear();
  state.bulkMode = false;
  scheduleSave();
  triggerRenderAll();
  showToast(`${ids.length} 件のタスクを削除しました`, { duration: 2600 });
}

export async function completeTodayTasks() {
  const now = new Date();
  const targets = state.tasks.filter((t) => {
    const master = getMasterForTask(state.masters, t);
    if (master.archived || isTaskUpcoming(t, now)) return false;
    const dl = getDeadline(t, now);
    if (!dl) return false;
    const diffMs = deadlineDiff(dl, getEffectiveDeadlineTime(t, master), now);
    return diffMs !== null && diffMs < 86400000;
  });

  if (targets.length === 0) {
    showToast('今日まで・期限超過のタスクはありません', { duration: 2200 });
    return;
  }

  const ok = await showConfirm({
    title: '今日のタスクをまとめて完了',
    message: `期限超過・今日までの ${targets.length} 件のタスクをすべて完了にしますか？`,
    confirmText: `${targets.length}件を完了`,
  });
  if (!ok) return;

  targets.forEach((t) => completeTaskCore(t.id));
  scheduleSave();
  triggerRenderAll();
  showToast(`${targets.length} 件のタスクをまとめて完了しました`, {
    type: 'success',
    duration: 2800,
  });
}
