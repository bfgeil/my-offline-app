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
  getMasterColor,
  getMasterIcon,
  getEffectiveDeadlineTime,
  getDeadlineTimestamp,
  getNextResetCountdown,
  isTaskUpcoming,
  migrateDaysDeadline,
  resolveEditDlType,
  calcDeadlineFromOffset,
  calcOffsetFromDeadline,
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
import { svgIcon } from './icons.js';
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
// 表示モード切替（card / compact）
// ================================================================
export function updateViewModeButton() {
  const btn = document.getElementById('viewModeToggleBtn');
  if (!btn) return;
  const compact = state.settings.viewMode === 'compact';
  btn.innerHTML = compact ? svgIcon('layoutGrid', 16) : svgIcon('layoutList', 16);
  btn.title = compact ? 'カード表示に切替' : 'コンパクト表示に切替';
  btn.setAttribute('aria-label', btn.title);
  btn.classList.toggle('active', compact);
}

export function toggleViewMode() {
  state.settings.viewMode = state.settings.viewMode === 'compact' ? 'card' : 'compact';
  updateViewModeButton();
  scheduleSave();
  renderTasks();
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

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setTxt('sumOverdue', overdue);
  setTxt('sumToday', dueToday);
  setTxt('sumSoon', dueSoon);
  setTxt('sumAll', activeVisibleCount);

  const fillEl = document.getElementById('progressFill');
  if (fillEl) fillEl.style.width = `${pct}%`;
  setTxt(
    'summaryProgressText',
    todayTotal === 0
      ? '今日の予定はすべて完了！'
      : `本日 ${doneToday} / ${todayTotal} 件完了（${pct}%）`
  );

  document.querySelectorAll('.stat-pill[data-qfilter]').forEach((btn) => {
    const q = btn.dataset.qfilter;
    btn.classList.toggle('active', state.quickFilter === q);
  });

  setTxt('tabTaskCount', activeVisibleCount);
  setTxt('tabDoneCount', state.doneTasks.length);

  // ストリーク＆7日間ミニ棒グラフ
  renderStatsPanel(now);
}

function renderStatsPanel(now = new Date()) {
  const { days, streak, weekTotal } = calcCompletionStats(state.doneTasks, now);
  const streakBadge = document.getElementById('streakBadge');
  if (streakBadge) {
    streakBadge.innerHTML =
      streak > 0
        ? `${svgIcon('flame', 13)}<span>${streak}日連続</span>`
        : `${svgIcon('barChart', 13)}<span>統計</span>`;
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
      <span class="stats-meta-item">${svgIcon('flame', 13)} 連続達成: <strong>${streak}日</strong></span>
      <span class="stats-meta-item">${svgIcon('calendar', 13)} 過去7日間: <strong>${weekTotal}件完了</strong></span>
    </div>
    <div class="stats-bars">${barsHtml}</div>
  `;
}

export function toggleStatsPanel() {
  state.statsExpanded = !state.statsExpanded;
  renderStatsPanel();
}

// ================================================================
// タイトル別クイックフィルタチップ（リセットカウントダウン付き）
// ================================================================
export function renderTitleChips(now = new Date()) {
  const container = document.getElementById('titleChips');
  if (!container) return;

  const visibleMasters = state.masters.filter((m) => !m.archived);
  if (visibleMasters.length === 0) {
    container.style.display = 'none';
    return;
  }
  container.style.display = 'flex';

  const currentTitle = document.getElementById('fTitle')?.value || '';
  const countsByName = new Map();
  let totalActive = 0;

  state.tasks.forEach((t) => {
    const m = getMasterForTask(state.masters, t);
    if (m.archived || isTaskUpcoming(t, now)) return;
    totalActive++;
    countsByName.set(m.name, (countsByName.get(m.name) || 0) + 1);
  });

  const allChip = `<button type="button" class="title-chip${currentTitle === '' ? ' active' : ''}" data-title-chip="">
    <span class="title-chip-name">すべて</span>
    <span class="title-chip-count">${totalActive}</span>
  </button>`;

  const masterChips = visibleMasters
    .map((m, idx) => {
      const color = getMasterColor(m, idx);
      const icon = getMasterIcon(m);
      const count = countsByName.get(m.name) || 0;
      const isActive = currentTitle === m.name;
      const reset = getNextResetCountdown(m.deadlineTime || '04:00', now);
      return `<button type="button" class="title-chip${isActive ? ' active' : ''}" data-title-chip="${h(
        m.name
      )}" style="--chip-accent:${h(color)}" title="${h(m.name)}（リセット ${h(
        m.deadlineTime || '04:00'
      )} / ${h(reset.text)}）">
        <span class="title-chip-dot" style="background:${h(color)}"></span>
        <span class="title-chip-icon">${h(icon)}</span>
        <span class="title-chip-name">${h(m.name)}</span>
        <span class="title-chip-count">${count}</span>
        <span class="title-chip-reset${reset.isUrgent ? ' urgent' : ''}" title="次回リセットまで ${h(
          reset.text
        )}">${svgIcon('clock', 10)}${h(reset.shortText)}</span>
      </button>`;
    })
    .join('');

  container.innerHTML = allChip + masterChips;
}

// ================================================================
// タスク一覧フィルタ・ソート・描画
// ================================================================
export function getFilteredSortedTasks() {
  const now = new Date();
  const fText = (document.getElementById('fText')?.value || '').trim().toLowerCase();
  const fTitle = document.getElementById('fTitle')?.value || '';
  const fRepeat = document.getElementById('fRepeat')?.value || '';
  const sortKey = document.getElementById('fSort')?.value || 'deadline';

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
    if (sortKey === 'deadline' || sortKey === 'group') {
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

function renderGroupedTasksHTML(activeList, { compact, bulkMode, now }) {
  const groups = new Map();
  activeList.forEach((t) => {
    const master = getMasterForTask(state.masters, t);
    const key = master.name || t.title || 'その他';
    if (!groups.has(key)) {
      groups.set(key, { master, items: [] });
    }
    groups.get(key).items.push(t);
  });

  // マスタ登録順を優先して並べる
  const masterOrder = new Map(state.masters.map((m, i) => [m.name, i]));
  const sortedEntries = Array.from(groups.entries()).sort(([nameA], [nameB]) => {
    const ia = masterOrder.has(nameA) ? masterOrder.get(nameA) : 9999;
    const ib = masterOrder.has(nameB) ? masterOrder.get(nameB) : 9999;
    if (ia !== ib) return ia - ib;
    return nameA.localeCompare(nameB, 'ja');
  });

  return sortedEntries
    .map(([name, { master, items }]) => {
      const collapsed = state.collapsedGroups.has(name);
      const reset = getNextResetCountdown(master.deadlineTime || '04:00', now);
      return `<section class="task-group-section${collapsed ? ' is-collapsed' : ''}">
        <button type="button" class="task-group-header" data-action="toggle-group" data-group-name="${h(
          name
        )}">
          <span class="task-group-left">
            <span class="task-group-dot" style="background:${h(master.color)}"></span>
            <span class="task-group-icon">${h(master.icon)}</span>
            <span class="task-group-title">${h(name)}</span>
            <span class="task-group-count">${items.length}件</span>
          </span>
          <span class="task-group-right">
            <span class="task-group-reset${reset.isUrgent ? ' urgent' : ''}">${svgIcon(
              'clock',
              12
            )} リセット ${h(reset.text)}</span>
            <span class="task-group-chevron">${
              collapsed ? svgIcon('chevronDown', 15) : svgIcon('chevronUp', 15)
            }</span>
          </span>
        </button>
        ${
          collapsed
            ? ''
            : `<div class="task-group-grid${compact ? ' is-compact' : ''}">${items
                .map((t) => taskCardHTML(t, { showManual: false, bulkMode, compact }))
                .join('')}</div>`
        }
      </section>`;
    })
    .join('');
}

export function renderTasks() {
  const now = new Date();
  renderSummary();
  renderTitleChips(now);
  updateViewModeButton();

  const fTextVal = document.getElementById('fText')?.value || '';
  document.getElementById('fTextClear')?.classList.toggle('show', fTextVal.length > 0);

  const sortKey = document.getElementById('fSort')?.value || 'deadline';
  const compact = state.settings.viewMode === 'compact';

  const hasFilter =
    Boolean(fTextVal.trim()) ||
    Boolean(document.getElementById('fTitle')?.value) ||
    Boolean(document.getElementById('fRepeat')?.value) ||
    Boolean(state.quickFilter);

  const { activeList, upcomingList } = getFilteredSortedTasks();

  // 一括操作バーの更新
  renderBulkBar(activeList);

  const filterMeta = document.getElementById('filterMeta');
  if (filterMeta) {
    if (hasFilter) {
      filterMeta.style.display = 'flex';
      const cntEl = document.getElementById('filterCountText');
      if (cntEl) cntEl.textContent = `${activeList.length} 件を表示中`;
    } else {
      filterMeta.style.display = 'none';
    }
  }

  const el = document.getElementById('taskList');
  if (!el) return;
  const isManual = sortKey === 'manual' && !state.bulkMode;
  const isGrouped = sortKey === 'group';

  el.classList.toggle('view-compact', compact);
  el.classList.toggle('view-grouped', isGrouped);

  let html = '';
  if (activeList.length === 0) {
    html = hasFilter
      ? `<div class="empty-state">
           <div class="eicon">${svgIcon('search', 30)}</div>
           <div class="etitle">条件に一致するタスクがありません</div>
           <div class="edesc">検索条件やフィルタを変更してみてください</div>
         </div>`
      : `<div class="empty-state">
           <div class="eicon">${svgIcon('sparkles', 30)}</div>
           <div class="etitle">未完了のタスクはありません</div>
           <div class="edesc">「新規タスク追加」または右下の＋ボタンから登録しましょう</div>
         </div>`;
  } else if (isGrouped) {
    html = renderGroupedTasksHTML(activeList, { compact, bulkMode: state.bulkMode, now });
  } else {
    html = activeList
      .map((t) => taskCardHTML(t, { showManual: isManual, bulkMode: state.bulkMode, compact }))
      .join('');
  }

  // 開催前・予定セクション（クイックフィルタ未指定時）
  if (!state.quickFilter && upcomingList.length > 0) {
    html += `<div class="upcoming-section">
      <button type="button" class="upcoming-toggle" data-action="toggle-upcoming">
        <span class="upcoming-toggle-label">${svgIcon('calendar', 14)} 開催前・予定（${
          upcomingList.length
        }件）</span>
        <span class="upcoming-toggle-caret">${
          state.upcomingExpanded ? svgIcon('chevronUp', 15) : svgIcon('chevronDown', 15)
        }</span>
      </button>
      ${
        state.upcomingExpanded
          ? `<div class="upcoming-list${compact ? ' is-compact' : ''}">${upcomingList
              .map((t) =>
                taskCardHTML(t, { showManual: false, bulkMode: state.bulkMode, upcoming: true, compact })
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
    bulkBtn.innerHTML = state.bulkMode
      ? `${svgIcon('x', 14)}<span>選択終了</span>`
      : `${svgIcon('checkSquare', 14)}<span>一括選択</span>`;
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
  const cntEl = document.getElementById('bulkCountText');
  if (cntEl) cntEl.textContent = `${count}件選択中`;
  const cBtn = document.getElementById('bulkCompleteBtn');
  const dBtn = document.getElementById('bulkDeleteBtn');
  if (cBtn) cBtn.disabled = count === 0;
  if (dBtn) dBtn.disabled = count === 0;

  const allSelected =
    activeList.length > 0 && activeList.every((t) => state.selectedTaskIds.has(t.id));
  const saBtn = document.getElementById('bulkSelectAllBtn');
  if (saBtn) saBtn.textContent = allSelected ? '全解除' : '全選択';
}

export function taskCardHTML(
  t,
  { showManual = false, bulkMode = false, upcoming = false, compact = false } = {}
) {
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
  let isDueToday = false;
  if (isUpc) {
    sCls = 'upcoming';
    bCls = 'upcoming';
  } else if (diffMs !== null) {
    if (diffMs < 0) {
      sCls = 'overdue';
      bCls = 'overdue';
      bTxt = fmtDiff(diffMs);
    } else if (diffMs < 86400000) {
      sCls = 'today';
      bCls = 'today';
      bTxt = fmtDiff(diffMs);
      isDueToday = true;
    } else if (diffMs < 86400000 * 3) {
      sCls = 'soon';
      bCls = 'soon';
      bTxt = fmtDiff(diffMs);
    } else {
      bTxt = fmtDiff(diffMs);
    }
  }

  // 左端バーは常にゲームカラーを維持（緊急度はバッジと微細ボーダーで棲み分け）
  const accentColor = master.color;
  const dlFmt = dl ? fmtDate(dl) + (dlTime && dlTime !== '00:00' ? ` ${dlTime}` : '') : '期限なし';
  const id = h(t.id);

  const bulkCheckbox = bulkMode
    ? `<label class="bulk-check"><input type="checkbox" data-action="toggle-select" data-id="${id}" ${
        state.selectedTaskIds.has(t.id) ? 'checked' : ''
      }></label>`
    : '';

  const dragHandle = showManual
    ? `<span class="drag-handle" title="ドラッグで並べ替え" aria-label="ドラッグで並べ替え">${svgIcon(
        'grip',
        15
      )}</span>`
    : '';

  const manualBtns = showManual
    ? `<button type="button" class="icon-mini-btn" data-action="move-up" data-id="${id}" title="上へ">${svgIcon(
        'chevronUp',
        13
      )}</button>
       <button type="button" class="icon-mini-btn" data-action="move-down" data-id="${id}" title="下へ">${svgIcon(
        'chevronDown',
        13
      )}</button>`
    : '';

  const overflowMenu = `<div class="card-menu-wrap">
    <button type="button" class="card-more-btn" data-action="toggle-card-menu" data-id="${id}" title="その他操作" aria-label="その他操作" aria-expanded="false">
      ${svgIcon('more', 16)}
    </button>
    <div class="card-menu-dropdown" role="menu">
      <button type="button" class="card-menu-item" data-action="edit" data-id="${id}" role="menuitem">${svgIcon(
        'edit',
        14
      )}<span>編集</span></button>
      <button type="button" class="card-menu-item" data-action="duplicate" data-id="${id}" role="menuitem">${svgIcon(
        'copy',
        14
      )}<span>複製</span></button>
      ${
        rep && t.carryOver
          ? `<button type="button" class="card-menu-item warn" data-action="skip" data-id="${id}" role="menuitem">${svgIcon(
              'skip',
              14
            )}<span>今回をスキップ</span></button>`
          : ''
      }
      <button type="button" class="card-menu-item danger" data-action="delete" data-id="${id}" role="menuitem">${svgIcon(
        'trash',
        14
      )}<span>削除</span></button>
    </div>
  </div>`;

  const swipeWrapStart = `<div class="tcard-swipe-wrap">
    <div class="swipe-bg swipe-bg-complete" aria-hidden="true">${svgIcon('check', 18)}<span>完了</span></div>
    <div class="swipe-bg swipe-bg-edit" aria-hidden="true"><span>編集</span>${svgIcon('edit', 17)}</div>`;
  const swipeWrapEnd = `</div>`;

  // コンパクト表示モード
  if (compact) {
    const subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
    const subMini =
      subtasks.length > 0
        ? `<span class="compact-sub-pill">${svgIcon('checkSquare', 11)} ${
            subtasks.filter((s) => s.done).length
          }/${subtasks.length}</span>`
        : '';

    return `${swipeWrapStart}<div class="tcard tcard-compact ${sCls}${
      bulkMode && state.selectedTaskIds.has(t.id) ? ' selected' : ''
    }" data-task-id="${id}" style="--card-accent:${h(accentColor)}">
      <div class="compact-left">
        ${
          bulkMode
            ? bulkCheckbox
            : `<button type="button" class="quick-complete-circle" data-action="complete" data-id="${id}" title="完了にする" aria-label="完了にする">${svgIcon(
                'check',
                13
              )}</button>`
        }
        ${dragHandle}
        <div class="compact-main">
          <div class="compact-title-row">
            <span class="compact-game-icon" title="${h(t.title)}">${h(master.icon)}</span>
            <span class="ttitle">${h(t.event || t.title)}</span>
            ${rep ? `<span class="compact-rep-icon" title="${h(dlLabel(t))}">${svgIcon('repeat', 12)}</span>` : ''}
            ${subMini}
          </div>
          <div class="compact-sub-row">
            <span class="compact-game-name">${h(t.title)}</span>
            <span class="compact-dot">·</span>
            <span class="compact-dl-date">${h(dlFmt)}</span>
          </div>
        </div>
      </div>
      <div class="compact-right">
        ${bTxt ? `<span class="dbadge ${bCls}">${h(bTxt)}</span>` : ''}
        ${manualBtns}
        ${overflowMenu}
      </div>
    </div>${swipeWrapEnd}`;
  }

  // 通常カード表示モード：サブタスク（進捗バー＆折りたたみ）
  const subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
  let subtasksHtml = '';
  if (subtasks.length > 0) {
    const doneSub = subtasks.filter((s) => s.done).length;
    const subPct = Math.round((doneSub / subtasks.length) * 100);
    const expanded = state.subtaskExpandState.has(t.id)
      ? state.subtaskExpandState.get(t.id)
      : subtasks.length <= 3;

    subtasksHtml = `<div class="subtask-list${expanded ? '' : ' is-collapsed'}">
      <button type="button" class="subtask-header-btn" data-action="toggle-subtasks-panel" data-id="${id}">
        <span class="subtask-summary">${svgIcon('checkSquare', 13)} チェックリスト（${doneSub}/${
          subtasks.length
        }）</span>
        <span class="subtask-header-right">
          <span class="subtask-mini-bar"><span class="subtask-mini-fill" style="width:${subPct}%"></span></span>
          <span class="subtask-caret">${
            expanded ? svgIcon('chevronUp', 13) : svgIcon('chevronDown', 13)
          }</span>
        </span>
      </button>
      ${
        expanded
          ? `<div class="subtask-items">${subtasks
              .map(
                (s) => `<label class="subtask-item${s.done ? ' is-done' : ''}">
                  <input type="checkbox" data-action="toggle-subtask" data-id="${id}" data-sub-id="${h(
                    s.id
                  )}" ${s.done ? 'checked' : ''}>
                  <span>${h(s.text)}</span>
                </label>`
              )
              .join('')}</div>`
          : ''
      }
    </div>`;
  }

  const startBadge = isUpc
    ? `<span class="dbadge upcoming">${svgIcon('calendar', 12)} 開始: ${h(fmtDate(t.startDate))}${
        t.startTime ? ` ${h(t.startTime)}` : ''
      }</span>`
    : '';

  // 今日期限のカードにマスタリセット時刻カウントダウンを表示（独自時刻未指定時）
  let resetPill = '';
  if (isDueToday && !hasCustomTime && master.deadlineTime) {
    const reset = getNextResetCountdown(master.deadlineTime, now);
    resetPill = `<span class="reset-live-badge${reset.isUrgent ? ' urgent' : ''}" title="マスタ設定のリセット時刻 ${h(
      master.deadlineTime
    )}">リセットまで ${h(reset.text)}</span>`;
  }

  return `${swipeWrapStart}<div class="tcard ${sCls}${
    bulkMode && state.selectedTaskIds.has(t.id) ? ' selected' : ''
  }" data-task-id="${id}" style="--card-accent:${h(accentColor)}">
    <div class="tcard-head">
      <div class="tcard-head-left">
        ${bulkCheckbox}
        ${dragHandle}
        <div class="ttitle">${h(t.event || t.title)}</div>
      </div>
      <div class="tcard-head-right">
        <span class="badge ${rep ? 'badge-r' : 'badge-o'}">${
          rep ? svgIcon('repeat', 11) : svgIcon('pin', 11)
        }<span>${rep ? (t.carryOver ? '繰返(持越)' : '繰り返し') : '1回'}</span></span>
        ${overflowMenu}
      </div>
    </div>
    <div class="game-tag">
      <span class="game-color-dot" style="background:${h(master.color)}"></span>
      <span>${h(master.icon)} ${h(t.title)}</span>
    </div>
    <div class="tmeta">
      ${startBadge}
      <span class="dbadge ${bCls}">${svgIcon('clock', 12)} ${h(dlFmt)}${hasCustomTime ? ' ★' : ''}</span>
      ${bTxt ? `<span class="dbadge ${bCls}">${h(bTxt)}</span>` : ''}
      ${resetPill}
      <span class="tmeta-rule">${h(dlLabel(t))}</span>
    </div>
    ${t.memo ? `<div class="tmemo">${h(t.memo)}</div>` : ''}
    ${subtasksHtml}
    <div class="tact">
      <button type="button" class="btn btn-soft-success btn-sm" data-action="complete" data-id="${id}">${svgIcon(
        'check',
        14
      )}<span>完了</span></button>
      <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="${id}">${svgIcon(
        'edit',
        13
      )}<span>編集</span></button>
      ${
        showManual
          ? `<span class="tact-spacer"></span>${manualBtns}`
          : ''
      }
    </div>
  </div>${swipeWrapEnd}`;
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
// 完了タスク描画・履歴メンテナンス
// ================================================================
export function getFilteredDoneTasks() {
  const fText = (document.getElementById('fDoneText')?.value || '').trim().toLowerCase();
  const fTitle = document.getElementById('fDoneTitle')?.value || '';
  const sortKey = document.getElementById('fDoneSort')?.value || 'completedAt';

  const list = state.doneTasks.filter((c) => {
    if (fTitle && c.title !== fTitle) return false;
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
  return list;
}

export function renderDone() {
  const fTextEl = document.getElementById('fDoneText');
  document.getElementById('fDoneTextClear')?.classList.toggle('show', (fTextEl?.value || '').length > 0);
  const el = document.getElementById('doneList');
  if (!el) return;

  const list = getFilteredDoneTasks();

  const metaEl = document.getElementById('doneCountMeta');
  if (metaEl) metaEl.textContent = `${list.length} 件の履歴`;
  const clearBtn = document.getElementById('clearVisibleDoneBtn');
  if (clearBtn) clearBtn.disabled = list.length === 0;

  if (list.length === 0) {
    el.innerHTML = `<div class="empty-state">
      <div class="eicon">${svgIcon('checkCircle', 30)}</div>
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
        c.isRepeat ? svgIcon('repeat', 11) : svgIcon('pin', 11)
      }<span>${c.isRepeat ? '繰り返し' : '1回'}</span></span>
    </div>
    <div class="game-tag">
      <span class="game-color-dot" style="background:${h(master.color)}"></span>
      <span>${h(master.icon)} ${h(c.title)}</span>
    </div>
    <div class="tmeta">
      ${c.deadline ? `<span class="dbadge">${svgIcon('clock', 12)} 期限: ${h(fmtDate(c.deadline))}</span>` : ''}
      <span>完了: ${h(new Date(c.completedAt).toLocaleDateString('ja-JP'))}${h(autoDelTxt)}</span>
    </div>
    ${c.memo ? `<div class="tmemo">${h(c.memo)}</div>` : ''}
    <div class="tact">
      <button type="button" class="btn btn-soft-warning btn-sm" data-action="uncomplete" data-id="${id}">${svgIcon(
        'undo',
        13
      )}<span>未完了に戻す</span></button>
      <button type="button" class="btn btn-soft-danger btn-sm" data-action="delete-done" data-id="${id}">${svgIcon(
        'trash',
        13
      )}<span>削除</span></button>
    </div>
  </div>`;
}

// ================================================================
// タスクモーダル（1回/繰り返し切替・日付⇔日数時間連動・任意項目チップ・テンプレート）
// ================================================================
let modalDlMode = 'once'; // 'once' | 'repeat'
let modalRepeatType = 'weekday'; // 'weekday' | 'monthday' | 'interval' | 'weeks'
let modalPresetDate = null;
const modalOptOpen = { memo: false, subtasks: false, start: false };

function getActiveDlType() {
  return modalDlMode === 'repeat' ? modalRepeatType : 'date';
}

function getActiveDeadlineTime() {
  const id = modalDlMode === 'repeat' ? 'dl_repeat_time' : 'dl_time';
  const el = document.getElementById(id);
  return el ? el.value.trim() || undefined : undefined;
}

function applyModalDlModeUI() {
  document.querySelectorAll('#dlModeSeg [data-dl-mode]').forEach((btn) => {
    const active = btn.dataset.dlMode === modalDlMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  const onceArea = document.getElementById('dlOnceArea');
  const repeatArea = document.getElementById('dlRepeatArea');
  if (onceArea) onceArea.style.display = modalDlMode === 'once' ? 'block' : 'none';
  if (repeatArea) repeatArea.style.display = modalDlMode === 'repeat' ? 'block' : 'none';

  document.querySelectorAll('#repeatTypePills [data-repeat-type]').forEach((btn) => {
    const active = btn.dataset.repeatType === modalRepeatType;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
}

export function setModalDlMode(mode) {
  if (mode !== 'once' && mode !== 'repeat') return;
  if (modalDlMode === mode) return;
  const onceTimeEl = document.getElementById('dl_time');
  const repTimeEl = document.getElementById('dl_repeat_time');
  if (mode === 'repeat' && onceTimeEl && repTimeEl && !repTimeEl.value && onceTimeEl.value) {
    repTimeEl.value = onceTimeEl.value;
  } else if (mode === 'once' && onceTimeEl && repTimeEl && !onceTimeEl.value && repTimeEl.value) {
    onceTimeEl.value = repTimeEl.value;
    syncOnceFromDate();
  }
  modalDlMode = mode;
  applyModalDlModeUI();
  if (mode === 'repeat') {
    const box = document.getElementById('dlRepeatInputs');
    if (box && !box.innerHTML) renderRepeatInputs(modalPresetDate);
  }
}

export function setModalRepeatType(type) {
  if (!['weekday', 'monthday', 'interval', 'weeks'].includes(type)) return;
  modalRepeatType = type;
  applyModalDlModeUI();
  renderRepeatInputs(modalPresetDate);
}

export function renderRepeatInputs(presetDate = null) {
  const area = document.getElementById('dlRepeatInputs');
  if (!area) return;
  const startDefault = presetDate || todayStr();
  let html = '';

  if (modalRepeatType === 'weekday') {
    html = `<div class="form-group"><label for="dl_weekday">曜日</label><select id="dl_weekday">${WD.map(
      (d, i) => `<option value="${i}">${d}曜日</option>`
    ).join('')}</select></div>`;
  } else if (modalRepeatType === 'monthday') {
    html = `<div class="form-group"><label for="dl_monthday">月の日付</label><select id="dl_monthday">${Array.from(
      { length: 31 },
      (_, i) => `<option value="${i + 1}">${i + 1}日</option>`
    ).join('')}<option value="0">末日</option></select></div>`;
  } else if (modalRepeatType === 'interval') {
    html = `<div class="form-group"><label for="dl_interval">間隔（日数）</label><input type="number" id="dl_interval" min="1" value="7"></div>
            <div class="form-group"><label for="dl_start">開始日</label><input type="date" id="dl_start" value="${h(
              startDefault
            )}"></div>`;
  } else if (modalRepeatType === 'weeks') {
    html = `<div class="form-group"><label for="dl_weeks">間隔（週数）</label><input type="number" id="dl_weeks" min="1" value="1"></div>
            <div class="form-group"><label for="dl_start">開始日</label><input type="date" id="dl_start" value="${h(
              startDefault
            )}"></div>`;
  }
  area.innerHTML = html;

  if (state.editingId) {
    const t = state.tasks.find((x) => x.id === state.editingId);
    if (t) restoreRepeatInputs(t);
  }
}

function restoreRepeatInputs(t) {
  let el;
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

export function syncOnceFromDate() {
  const dateEl = document.getElementById('dl_date');
  const timeEl = document.getElementById('dl_time');
  const daysEl = document.getElementById('dl_days');
  const hoursEl = document.getElementById('dl_hours');
  if (!dateEl || !timeEl || !daysEl || !hoursEl) return;
  const { days, hours } = calcOffsetFromDeadline(dateEl.value, timeEl.value);
  daysEl.value = days === '' ? '' : String(days);
  hoursEl.value = hours === '' ? '' : String(hours);
}

export function syncOnceFromOffset() {
  const dateEl = document.getElementById('dl_date');
  const timeEl = document.getElementById('dl_time');
  const daysEl = document.getElementById('dl_days');
  const hoursEl = document.getElementById('dl_hours');
  if (!dateEl || !timeEl || !daysEl || !hoursEl) return;
  const { dlDate, deadlineTime } = calcDeadlineFromOffset(daysEl.value, hoursEl.value);
  dateEl.value = dlDate;
  timeEl.value = deadlineTime;
}

export function updateOptionalChipStates() {
  const memoVal = (document.getElementById('inMemo')?.value || '').trim();
  const subCount = state.modalSubtasks.length;
  const startVal =
    (document.getElementById('inStartDate')?.value || '').trim() ||
    (document.getElementById('inStartTime')?.value || '').trim();

  const chipMemo = document.getElementById('chipMemo');
  if (chipMemo) {
    chipMemo.classList.toggle('active', modalOptOpen.memo);
    chipMemo.classList.toggle('has-value', Boolean(memoVal));
    chipMemo.textContent = memoVal ? '✓ メモ' : '＋ メモを追加';
  }
  const chipSubtasks = document.getElementById('chipSubtasks');
  if (chipSubtasks) {
    chipSubtasks.classList.toggle('active', modalOptOpen.subtasks);
    chipSubtasks.classList.toggle('has-value', subCount > 0);
    chipSubtasks.textContent = subCount > 0 ? `✓ サブタスク (${subCount})` : '＋ サブタスクを追加';
  }
  const chipStart = document.getElementById('chipStart');
  if (chipStart) {
    chipStart.classList.toggle('active', modalOptOpen.start);
    chipStart.classList.toggle('has-value', Boolean(startVal));
    chipStart.textContent = startVal ? '✓ 開始日' : '＋ 開始日を設定';
  }
}

function renderOptionalPanels() {
  const map = {
    memo: 'optPanelMemo',
    subtasks: 'optPanelSubtasks',
    start: 'optPanelStart',
  };
  Object.entries(map).forEach(([key, panelId]) => {
    const el = document.getElementById(panelId);
    if (el) el.style.display = modalOptOpen[key] ? 'block' : 'none';
  });
  updateOptionalChipStates();
}

export function toggleOptionalPanel(key) {
  if (!(key in modalOptOpen)) return;
  modalOptOpen[key] = !modalOptOpen[key];
  renderOptionalPanels();
  if (modalOptOpen[key]) {
    const focusMap = { memo: 'inMemo', subtasks: 'inNewSubtask', start: 'inStartDate' };
    document.getElementById(focusMap[key])?.focus();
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
    updateOptionalChipStates();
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
  updateOptionalChipStates();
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
  modalPresetDate = presetDate;
  document.getElementById('taskModalTitle').textContent = taskId ? 'タスク編集' : '新規タスク追加';
  const sel = document.getElementById('inTitle');
  const existing = taskId ? state.tasks.find((x) => x.id === taskId) : null;
  buildTitleSelect(sel, existing ? existing.title : '');

  document.getElementById('inEvent').value = '';
  document.getElementById('inMemo').value = '';
  document.getElementById('inStartDate').value = '';
  document.getElementById('inStartTime').value = '';
  document.getElementById('inCarryOver').checked = false;
  document.getElementById('inNewSubtask').value = '';
  state.modalSubtasks = [];

  modalDlMode = 'once';
  modalRepeatType = 'weekday';
  modalOptOpen.memo = false;
  modalOptOpen.subtasks = false;
  modalOptOpen.start = false;

  document.getElementById('dl_date').value = presetDate || todayStr();
  document.getElementById('dl_time').value = '';
  document.getElementById('dl_repeat_time').value = '';
  syncOnceFromDate();

  renderTemplateSelect();
  renderRepeatInputs(presetDate);

  if (existing) {
    if (existing.dlType === 'days' && !existing.dlDate) {
      migrateDaysDeadline(existing);
    }
    sel.value = existing.title;
    document.getElementById('inEvent').value = existing.event || '';
    document.getElementById('inMemo').value = existing.memo || '';
    document.getElementById('inStartDate').value = existing.startDate || '';
    document.getElementById('inStartTime').value = existing.startTime || '';
    document.getElementById('inCarryOver').checked = Boolean(existing.carryOver);
    state.modalSubtasks = Array.isArray(existing.subtasks)
      ? existing.subtasks.map((s) => ({ ...s }))
      : [];

    const editType = resolveEditDlType(existing);
    if (isRepeat({ dlType: editType })) {
      modalDlMode = 'repeat';
      modalRepeatType = editType;
      document.getElementById('dl_repeat_time').value = existing.deadlineTime || '';
      document.getElementById('dl_time').value = existing.deadlineTime || '';
      renderRepeatInputs(presetDate);
      restoreRepeatInputs(existing);
    } else {
      modalDlMode = 'once';
      document.getElementById('dl_date').value = existing.dlDate || todayStr();
      document.getElementById('dl_time').value = existing.deadlineTime || '';
      document.getElementById('dl_repeat_time').value = existing.deadlineTime || '';
      syncOnceFromDate();
    }

    modalOptOpen.memo = Boolean(existing.memo);
    modalOptOpen.subtasks = state.modalSubtasks.length > 0;
    modalOptOpen.start = Boolean(existing.startDate || existing.startTime);
  }

  applyModalDlModeUI();
  renderModalSubtasks();
  renderOptionalPanels();
  openModal('taskModal');
}

function collectDlData(dlType) {
  const dlData = {};
  if (dlType === 'date') {
    const v = document.getElementById('dl_date').value;
    if (!v) return { error: '期限日を入力してください' };
    dlData.dlDate = v;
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
  const dlType = getActiveDlType();
  const deadlineTime = getActiveDeadlineTime();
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
  document.getElementById('inCarryOver').checked = Boolean(tpl.carryOver);
  state.modalSubtasks = Array.isArray(tpl.subtasks)
    ? tpl.subtasks.map((text) => ({ id: genId(), text, done: false }))
    : [];

  const tplType = tpl.dlType || 'date';
  if (isRepeat({ dlType: tplType })) {
    modalDlMode = 'repeat';
    modalRepeatType = tplType;
    document.getElementById('dl_repeat_time').value = tpl.deadlineTime || '';
    renderRepeatInputs(modalPresetDate);
    restoreRepeatInputs(tpl);
  } else {
    modalDlMode = 'once';
    if (tpl.dlType === 'days' && tpl.dlDays != null) {
      const { dlDate, deadlineTime } = calcDeadlineFromOffset(tpl.dlDays, null);
      document.getElementById('dl_date').value = dlDate;
      document.getElementById('dl_time').value = tpl.deadlineTime || deadlineTime;
    } else {
      document.getElementById('dl_date').value = tpl.dlDate || todayStr();
      document.getElementById('dl_time').value = tpl.deadlineTime || '';
    }
    syncOnceFromDate();
  }

  modalOptOpen.memo = Boolean(tpl.memo);
  modalOptOpen.subtasks = state.modalSubtasks.length > 0;
  applyModalDlModeUI();
  renderModalSubtasks();
  renderOptionalPanels();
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

  const dlType = getActiveDlType();
  const { dlData } = collectDlData(dlType);

  const tpl = stripUndefined({
    id: genId(),
    name,
    title,
    event,
    memo: document.getElementById('inMemo').value.trim(),
    dlType,
    deadlineTime: getActiveDeadlineTime(),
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

export function toggleTaskGroup(groupName) {
  if (!groupName) return;
  if (state.collapsedGroups.has(groupName)) state.collapsedGroups.delete(groupName);
  else state.collapsedGroups.add(groupName);
  renderTasks();
}

export function toggleSubtaskPanel(taskId) {
  const t = state.tasks.find((x) => x.id === taskId);
  if (!t || !Array.isArray(t.subtasks)) return;
  const current = state.subtaskExpandState.has(taskId)
    ? state.subtaskExpandState.get(taskId)
    : t.subtasks.length <= 3;
  state.subtaskExpandState.set(taskId, !current);
  renderTasks();
}

export async function deleteTask(id) {
  const target = state.tasks.find((t) => t.id === id);
  if (!target) return;
  const label = target.event || target.title || 'このタスク';
  const ok = await showConfirm({
    title: 'タスクを削除',
    message: `「${label}」を削除しますか？`,
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  const backupTask = JSON.parse(JSON.stringify(target));
  const backupOrderIdx = state.settings.manualOrder.indexOf(id);

  state.tasks = state.tasks.filter((t) => t.id !== id);
  state.settings.manualOrder = state.settings.manualOrder.filter((i) => i !== id);
  state.selectedTaskIds.delete(id);
  scheduleSave();
  triggerRenderAll();

  showToast(`「${label}」を削除しました`, {
    actionLabel: '元に戻す',
    onAction: () => {
      if (!state.tasks.some((t) => t.id === backupTask.id)) {
        state.tasks.push(backupTask);
        if (backupOrderIdx >= 0) {
          state.settings.manualOrder.splice(backupOrderIdx, 0, backupTask.id);
        } else {
          state.settings.manualOrder.push(backupTask.id);
        }
        scheduleSave();
        triggerRenderAll();
        showToast('削除を取り消しました', { duration: 2200 });
      }
    },
    duration: 5000,
  });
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
    duration: 5000,
  });
}

function uncompleteCore(doneId) {
  const e = state.doneTasks.find((x) => x.id === doneId);
  if (!e) return false;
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
  return true;
}

export function uncomplete(doneId) {
  if (!uncompleteCore(doneId)) return;
  scheduleSave();
  triggerRenderAll();
  showToast('未完了に戻しました', { duration: 2200 });
}

function uncompleteBatch(doneIds) {
  let count = 0;
  doneIds.forEach((id) => {
    if (uncompleteCore(id)) count++;
  });
  if (count > 0) {
    scheduleSave();
    triggerRenderAll();
    showToast(`${count} 件を未完了に戻しました`, { duration: 2400 });
  }
}

export async function deleteDone(id) {
  const target = state.doneTasks.find((x) => x.id === id);
  if (!target) return;
  const ok = await showConfirm({
    title: '完了履歴を削除',
    message: 'この完了済みタスクを削除しますか？',
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  const backup = JSON.parse(JSON.stringify(target));
  state.doneTasks = state.doneTasks.filter((x) => x.id !== id);
  scheduleSave();
  triggerRenderAll();
  showToast('完了履歴を削除しました', {
    actionLabel: '元に戻す',
    onAction: () => {
      if (!state.doneTasks.some((x) => x.id === backup.id)) {
        state.doneTasks.push(backup);
        scheduleSave();
        triggerRenderAll();
        showToast('完了履歴を復元しました', { duration: 2200 });
      }
    },
    duration: 5000,
  });
}

export async function purgeOldDoneTasks(days = 7) {
  const cutoff = Date.now() - days * 86400000;
  const targets = state.doneTasks.filter(
    (c) => c.completedAt && new Date(c.completedAt).getTime() < cutoff
  );
  if (targets.length === 0) {
    showToast(`${days}日以上前の完了履歴はありません`, { duration: 2200 });
    return;
  }
  const ok = await showConfirm({
    title: '古い履歴を削除',
    message: `${days}日以上前に完了した ${targets.length} 件の履歴を削除しますか？`,
    confirmText: `${targets.length}件を削除`,
    danger: true,
  });
  if (!ok) return;

  const backup = JSON.parse(JSON.stringify(targets));
  const idSet = new Set(targets.map((c) => c.id));
  state.doneTasks = state.doneTasks.filter((c) => !idSet.has(c.id));
  scheduleSave();
  triggerRenderAll();
  showToast(`${targets.length} 件の古い履歴を削除しました`, {
    actionLabel: '元に戻す',
    onAction: () => {
      const existing = new Set(state.doneTasks.map((c) => c.id));
      backup.forEach((c) => {
        if (!existing.has(c.id)) state.doneTasks.push(c);
      });
      scheduleSave();
      triggerRenderAll();
      showToast('削除した履歴を復元しました', { duration: 2200 });
    },
    duration: 5000,
  });
}

export async function clearVisibleDoneTasks() {
  const targets = getFilteredDoneTasks();
  if (targets.length === 0) return;
  const ok = await showConfirm({
    title: '表示中の履歴を一括削除',
    message: `現在表示中の ${targets.length} 件の完了履歴をすべて削除しますか？`,
    confirmText: `${targets.length}件を削除`,
    danger: true,
  });
  if (!ok) return;

  const backup = JSON.parse(JSON.stringify(targets));
  const idSet = new Set(targets.map((c) => c.id));
  state.doneTasks = state.doneTasks.filter((c) => !idSet.has(c.id));
  scheduleSave();
  triggerRenderAll();
  showToast(`${targets.length} 件の完了履歴を削除しました`, {
    actionLabel: '元に戻す',
    onAction: () => {
      const existing = new Set(state.doneTasks.map((c) => c.id));
      backup.forEach((c) => {
        if (!existing.has(c.id)) state.doneTasks.push(c);
      });
      scheduleSave();
      triggerRenderAll();
      showToast('削除した履歴を復元しました', { duration: 2200 });
    },
    duration: 5000,
  });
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

  const doneIds = [];
  ids.forEach((id) => {
    const res = completeTaskCore(id);
    if (res) doneIds.push(res.doneId);
  });
  state.selectedTaskIds.clear();
  state.bulkMode = false;
  scheduleSave();
  triggerRenderAll();
  showToast(`${doneIds.length} 件のタスクを完了しました`, {
    type: 'success',
    actionLabel: '元に戻す',
    onAction: () => uncompleteBatch(doneIds),
    duration: 5000,
  });
}

export async function bulkDeleteSelected() {
  const ids = Array.from(state.selectedTaskIds);
  if (ids.length === 0) return;
  const ok = await showConfirm({
    title: '一括削除',
    message: `選択中の ${ids.length} 件のタスクをまとめて削除しますか？`,
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  const idSet = new Set(ids);
  const backupTasks = JSON.parse(JSON.stringify(state.tasks.filter((t) => idSet.has(t.id))));
  const backupOrder = [...state.settings.manualOrder];

  state.tasks = state.tasks.filter((t) => !idSet.has(t.id));
  state.settings.manualOrder = state.settings.manualOrder.filter((i) => !idSet.has(i));
  state.selectedTaskIds.clear();
  state.bulkMode = false;
  scheduleSave();
  triggerRenderAll();
  showToast(`${backupTasks.length} 件のタスクを削除しました`, {
    actionLabel: '元に戻す',
    onAction: () => {
      const existing = new Set(state.tasks.map((t) => t.id));
      backupTasks.forEach((t) => {
        if (!existing.has(t.id)) state.tasks.push(t);
      });
      state.settings.manualOrder = backupOrder;
      scheduleSave();
      triggerRenderAll();
      showToast('一括削除を取り消しました', { duration: 2200 });
    },
    duration: 5000,
  });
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

  const doneIds = [];
  targets.forEach((t) => {
    const res = completeTaskCore(t.id);
    if (res) doneIds.push(res.doneId);
  });
  scheduleSave();
  triggerRenderAll();
  showToast(`${doneIds.length} 件のタスクをまとめて完了しました`, {
    type: 'success',
    actionLabel: '元に戻す',
    onAction: () => uncompleteBatch(doneIds),
    duration: 5000,
  });
}
