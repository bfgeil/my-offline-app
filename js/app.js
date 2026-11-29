// ================================================================
// ゲームタスク管理 — メインアプリケーション
// ================================================================

import {
  WD,
  MASTER_COLORS,
  MASTER_ICONS,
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
  getMasterByTitle,
  getMasterColor,
  getMasterIcon,
  migrateDaysDeadline,
  isRepeat,
  calcNext,
  getDeadline,
  dlLabel,
} from './utils.js';

import {
  initTheme,
  cycleTheme,
  showToast,
  openModal,
  closeModal,
  initModalBackdrops,
  showConfirm,
  attachTaskDragAndDrop,
} from './ui.js';

import {
  isNotificationSupported,
  getNotificationPermission,
  getReminderSettings,
  saveReminderSettings,
  requestNotificationPermission,
  sendTestNotification,
  checkTaskReminders,
} from './notifications.js';

import {
  initStorage,
  signInWithGoogle,
  signOutUser,
  enterLocalMode,
  isInLocalMode,
  getCurrentUser,
  makeSyncSnapshot,
  scheduleSave,
  writeToFirebase,
} from './storage.js';

// ================================================================
// アプリ状態
// ================================================================
let tasks = [];
let doneTasks = [];
let masters = [];
let settings = { sortKey: 'deadline', manualOrder: [] };
let currentTab = 'task';
let quickFilter = ''; // '' | 'overdue' | 'today' | 'soon'
let editingId = null;
let editingMasterIdx = null;
let calYear = null;
let calMonth = null;
let selectedCalDate = null;

// ================================================================
// 自動削除＋繰り返しリセット
// ================================================================
function checkAutoDelAndReset() {
  const now = new Date();
  const prevDoneLen = doneTasks.length;
  const prevCompletedUntil = tasks.map((t) => t._completedUntil || '').join(',');

  // 自動削除
  doneTasks = doneTasks.filter((e) => {
    const master = getMasterByTitle(masters, e.title);
    const days = master.autoDeleteDays || 0;
    if (!days || !e.completedAt) return true;
    return (now - new Date(e.completedAt)) / 86400000 < days;
  });

  // 繰り返しリセット（期限を過ぎた完了エントリを削除し次回期限を更新）
  doneTasks = doneTasks.filter((e) => {
    if (!e.isRepeat) return true;
    const master = getMasterByTitle(masters, e.title);
    if (e.deadline && deadlineDiff(e.deadline, master.deadlineTime) < 0) {
      const orig = tasks.find((t) => t.id === e.taskId);
      if (orig) {
        orig._completedUntil = e.deadline;
        orig._nextDeadline = calcNext(orig, e.deadline);
      }
      return false;
    }
    return true;
  });

  const afterCompletedUntil = tasks.map((t) => t._completedUntil || '').join(',');
  return doneTasks.length !== prevDoneLen || prevCompletedUntil !== afterCompletedUntil;
}

// ================================================================
// 同期ステータス・認証UI
// ================================================================
function setSyncStatus(state) {
  const el = document.getElementById('syncStatus');
  if (!el) return;
  const map = {
    ok: { cls: 'sync-ok', text: '同期済み' },
    pending: { cls: 'sync-pending', text: '同期中...' },
    local: { cls: 'sync-local', text: 'ローカル保存' },
    offline: { cls: 'sync-offline', text: 'オフライン' },
  };
  const info = map[state] || map.offline;
  el.className = `sync-pill ${info.cls}`;
  el.innerHTML = `<span class="sync-dot"></span><span class="sync-text">${info.text}</span>`;
}

function updateAuthUI({ user, localMode }) {
  const loginPage = document.getElementById('loginPage');
  const appRoot = document.getElementById('appRoot');
  const tabsWrap = document.getElementById('tabsWrap');
  const authBtn = document.getElementById('authActionBtn');

  const active = Boolean(user || localMode);
  loginPage.style.display = active ? 'none' : 'flex';
  appRoot.style.display = active ? 'block' : 'none';
  tabsWrap.style.display = active ? 'block' : 'none';

  if (user) {
    authBtn.textContent = '🚪';
    authBtn.title = `ログアウト（${user.email || user.displayName || 'Google'}）`;
  } else if (localMode) {
    authBtn.textContent = '☁️';
    authBtn.title = 'Googleでログインしてクラウド同期';
  } else {
    authBtn.textContent = '🔑';
    authBtn.title = 'ログイン';
  }
}

// ================================================================
// サマリー・プログレスバー
// ================================================================
function renderSummary() {
  let overdue = 0;
  let dueToday = 0;
  let dueSoon = 0;

  tasks.forEach((t) => {
    const dl = getDeadline(t);
    if (!dl) return;
    const master = getMasterByTitle(masters, t.title);
    const diffMs = deadlineDiff(dl, master.deadlineTime || '00:00');
    if (diffMs === null) return;
    if (diffMs < 0) overdue++;
    else if (diffMs < 86400000) dueToday++;
    if (diffMs >= 0 && diffMs < 86400000 * 3) dueSoon++;
  });

  const today = todayStr();
  const doneToday = doneTasks.filter((c) => {
    if (!c.completedAt) return false;
    return toDateStr(new Date(c.completedAt)) === today;
  }).length;

  const todayTotal = doneToday + overdue + dueToday;
  const pct = todayTotal === 0 ? 100 : Math.round((doneToday / todayTotal) * 100);

  document.getElementById('sumOverdue').textContent = String(overdue);
  document.getElementById('sumToday').textContent = String(dueToday);
  document.getElementById('sumSoon').textContent = String(dueSoon);
  document.getElementById('sumAll').textContent = String(tasks.length);

  document.getElementById('progressFill').style.width = `${pct}%`;
  document.getElementById('summaryProgressText').textContent =
    todayTotal === 0
      ? '今日の予定はすべて完了！'
      : `本日 ${doneToday} / ${todayTotal} 件完了（${pct}%）`;

  document.querySelectorAll('.stat-pill[data-qfilter]').forEach((btn) => {
    const q = btn.dataset.qfilter;
    btn.classList.toggle('active', quickFilter === q);
  });

  document.getElementById('tabTaskCount').textContent = String(tasks.length);
  document.getElementById('tabDoneCount').textContent = String(doneTasks.length);
}

// ================================================================
// タスク一覧フィルタ・ソート・描画
// ================================================================
function getFilteredSortedTasks() {
  const fText = document.getElementById('fText').value.trim().toLowerCase();
  const fTitle = document.getElementById('fTitle').value;
  const fRepeat = document.getElementById('fRepeat').value;
  const sortKey = document.getElementById('fSort').value;

  const list = tasks.filter((t) => {
    if (fTitle && t.title !== fTitle) return false;
    if (fRepeat === 'once' && isRepeat(t)) return false;
    if (fRepeat === 'repeat' && !isRepeat(t)) return false;

    if (quickFilter) {
      const dl = getDeadline(t);
      if (!dl) return false;
      const master = getMasterByTitle(masters, t.title);
      const diffMs = deadlineDiff(dl, master.deadlineTime || '00:00');
      if (diffMs === null) return false;
      if (quickFilter === 'overdue' && diffMs >= 0) return false;
      if (quickFilter === 'today' && (diffMs < 0 || diffMs >= 86400000)) return false;
      if (quickFilter === 'soon' && (diffMs < 0 || diffMs >= 86400000 * 3)) return false;
    }

    if (fText) {
      const hay = `${t.title} ${t.event || ''} ${t.memo || ''}`.toLowerCase();
      if (!hay.includes(fText)) return false;
    }
    return true;
  });

  if (sortKey === 'deadline') {
    list.sort((a, b) => (getDeadline(a) || '9999-99-99').localeCompare(getDeadline(b) || '9999-99-99'));
  } else if (sortKey === 'title') {
    list.sort((a, b) => a.title.localeCompare(b.title, 'ja'));
  } else if (sortKey === 'created') {
    list.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  } else if (sortKey === 'manual') {
    list.sort((a, b) => {
      const ia = settings.manualOrder.indexOf(a.id);
      const ib = settings.manualOrder.indexOf(b.id);
      return (ia === -1 ? 999999 : ia) - (ib === -1 ? 999999 : ib);
    });
  }
  return list;
}

function renderTasks() {
  renderSummary();

  const fTextVal = document.getElementById('fText').value;
  document.getElementById('fTextClear').classList.toggle('show', fTextVal.length > 0);

  const hasFilter =
    Boolean(fTextVal.trim()) ||
    Boolean(document.getElementById('fTitle').value) ||
    Boolean(document.getElementById('fRepeat').value) ||
    Boolean(quickFilter);

  const list = getFilteredSortedTasks();
  const filterMeta = document.getElementById('filterMeta');
  if (hasFilter) {
    filterMeta.style.display = 'flex';
    document.getElementById('filterCountText').textContent = `${list.length} / ${tasks.length} 件を表示中`;
  } else {
    filterMeta.style.display = 'none';
  }

  const el = document.getElementById('taskList');
  if (list.length === 0) {
    el.innerHTML = hasFilter
      ? `<div class="empty-state">
           <div class="eicon">🔍</div>
           <div class="etitle">条件に一致するタスクがありません</div>
           <div class="edesc">検索条件やフィルタを変更してみてください</div>
         </div>`
      : `<div class="empty-state">
           <div class="eicon">✨</div>
           <div class="etitle">未完了のタスクはありません</div>
           <div class="edesc">上の「＋ 新規タスク追加」からタスクを登録しましょう</div>
         </div>`;
    return;
  }

  const isManual = document.getElementById('fSort').value === 'manual';
  el.innerHTML = list.map((t) => taskCardHTML(t, { showManual: isManual })).join('');

  if (isManual) {
    attachTaskDragAndDrop(el, reorderManualTask);
  }
}

function taskCardHTML(t, { showManual = false } = {}) {
  const dl = getDeadline(t);
  const master = getMasterByTitle(masters, t.title);
  const dlTime = master.deadlineTime || '00:00';
  const diffMs = dl ? deadlineDiff(dl, dlTime) : null;
  const rep = isRepeat(t);

  let sCls = '';
  let bCls = '';
  let bTxt = '';
  if (diffMs !== null) {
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

  const dragHandle = showManual
    ? `<span class="drag-handle" title="ドラッグで並べ替え" aria-label="ドラッグで並べ替え">⋮⋮</span>`
    : '';

  const manualBtns = showManual
    ? `<span class="tact-spacer"></span>
       <button type="button" class="btn btn-ghost btn-sm" data-action="move-up" data-id="${id}" title="上へ">↑</button>
       <button type="button" class="btn btn-ghost btn-sm" data-action="move-down" data-id="${id}" title="下へ">↓</button>`
    : '';

  return `<div class="tcard ${sCls}" data-task-id="${id}" style="--card-accent:${h(accentColor)}">
    <div class="tcard-head">
      <div class="tcard-head-left">
        ${dragHandle}
        <div class="ttitle">${h(t.event || t.title)}</div>
      </div>
      <span class="badge ${rep ? 'badge-r' : 'badge-o'}">${rep ? '🔁 繰り返し' : '📌 1回'}</span>
    </div>
    <div class="game-tag">
      <span class="game-color-dot" style="background:${h(master.color)}"></span>
      <span>${h(master.icon)} ${h(t.title)}</span>
    </div>
    <div class="tmeta">
      <span class="dbadge ${bCls}">⏰ ${h(dlFmt)}</span>
      ${bTxt ? `<span class="dbadge ${bCls}">${h(bTxt)}</span>` : ''}
      <span>${h(dlLabel(t))}</span>
    </div>
    ${t.memo ? `<div class="tmemo">${h(t.memo)}</div>` : ''}
    <div class="tact">
      <button type="button" class="btn btn-soft-success btn-sm" data-action="complete" data-id="${id}">✅ 完了</button>
      <button type="button" class="btn btn-soft-primary btn-sm" data-action="edit" data-id="${id}">✏️ 編集</button>
      <button type="button" class="btn btn-soft-danger btn-sm" data-action="delete" data-id="${id}" title="削除">🗑</button>
      ${manualBtns}
    </div>
  </div>`;
}

function reorderManualTask(fromId, toId) {
  tasks.forEach((t) => {
    if (!settings.manualOrder.includes(t.id)) settings.manualOrder.push(t.id);
  });
  const order = settings.manualOrder;
  const fromIdx = order.indexOf(fromId);
  const toIdx = order.indexOf(toId);
  if (fromIdx === -1 || toIdx === -1) return;
  order.splice(fromIdx, 1);
  order.splice(toIdx, 0, fromId);
  scheduleSave();
  renderTasks();
}

function moveTask(id, dir) {
  tasks.forEach((t) => {
    if (!settings.manualOrder.includes(t.id)) settings.manualOrder.push(t.id);
  });
  const order = settings.manualOrder;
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
function renderDone() {
  const fTextEl = document.getElementById('fDoneText');
  const fText = fTextEl.value.trim().toLowerCase();
  document.getElementById('fDoneTextClear').classList.toggle('show', fTextEl.value.length > 0);
  const sortKey = document.getElementById('fDoneSort').value;
  const el = document.getElementById('doneList');

  const list = doneTasks.filter((c) => {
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

function doneCardHTML(c) {
  const id = h(c.id);
  const master = getMasterByTitle(masters, c.title);
  const autoDelDays = master.autoDeleteDays || 0;
  const autoDelTxt = autoDelDays ? `（${autoDelDays}日後に自動削除）` : '';

  return `<div class="tcard done" style="--card-accent:${h(master.color)}">
    <div class="tcard-head">
      <div class="ttitle">${h(c.event || c.title)}</div>
      <span class="badge ${c.isRepeat ? 'badge-r' : 'badge-o'}">${c.isRepeat ? '🔁 繰り返し' : '📌 1回'}</span>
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
// タスク追加・編集・完了・削除
// ================================================================
function buildTitleSelect(sel, val) {
  sel.innerHTML = '';
  const b = document.createElement('option');
  b.value = '';
  b.textContent = '-- 選択してください --';
  sel.appendChild(b);
  masters.forEach((m) => {
    const o = document.createElement('option');
    o.value = m.name;
    o.textContent = `${getMasterIcon(m)} ${m.name}`;
    sel.appendChild(o);
  });
  sel.value = val || '';
}

function renderDlInputs(presetDate = null) {
  const type = document.getElementById('inDlType').value;
  const area = document.getElementById('dlArea');
  let html = '';

  if (type === 'date') {
    html = `<div class="form-group"><label for="dl_date">期限日</label><input type="date" id="dl_date" value="${h(presetDate || todayStr())}"></div>`;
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
            <div class="form-group"><label for="dl_start">開始日</label><input type="date" id="dl_start" value="${h(presetDate || todayStr())}"></div>`;
  } else if (type === 'weeks') {
    html = `<div class="form-group"><label for="dl_weeks">繰り返し間隔（週数）</label><input type="number" id="dl_weeks" min="1" value="1"></div>
            <div class="form-group"><label for="dl_start">開始日</label><input type="date" id="dl_start" value="${h(presetDate || todayStr())}"></div>`;
  }
  area.innerHTML = html;

  if (editingId) {
    const t = tasks.find((x) => x.id === editingId);
    if (t) restoreDlInputs(t);
  }
}

function restoreDlInputs(t) {
  let el;
  if (t.dlType === 'date' && (el = document.getElementById('dl_date'))) el.value = t.dlDate || '';
  if (t.dlType === 'days' && (el = document.getElementById('dl_days'))) el.value = t.dlDays != null ? t.dlDays : 1;
  if (t.dlType === 'weekday' && (el = document.getElementById('dl_weekday'))) el.value = t.dlWeekday != null ? t.dlWeekday : 0;
  if (t.dlType === 'monthday' && (el = document.getElementById('dl_monthday'))) el.value = t.dlMonthday != null ? t.dlMonthday : 1;
  if (t.dlType === 'interval') {
    if ((el = document.getElementById('dl_interval'))) el.value = t.dlInterval || 7;
    if ((el = document.getElementById('dl_start'))) el.value = t.dlStart || todayStr();
  }
  if (t.dlType === 'weeks') {
    if ((el = document.getElementById('dl_weeks'))) el.value = t.dlWeeks || 1;
    if ((el = document.getElementById('dl_start'))) el.value = t.dlStart || todayStr();
  }
}

function openTaskModal(taskId = null, presetDate = null) {
  editingId = taskId || null;
  document.getElementById('taskModalTitle').textContent = taskId ? 'タスク編集' : '新規タスク追加';
  const sel = document.getElementById('inTitle');
  buildTitleSelect(sel, '');
  document.getElementById('inEvent').value = '';
  document.getElementById('inMemo').value = '';
  document.getElementById('inDlType').value = 'date';
  renderDlInputs(presetDate);

  if (taskId) {
    const t = tasks.find((x) => x.id === taskId);
    if (t) {
      sel.value = t.title;
      document.getElementById('inEvent').value = t.event || '';
      document.getElementById('inMemo').value = t.memo || '';
      document.getElementById('inDlType').value = t.dlType;
      renderDlInputs();
    }
  }
  openModal('taskModal');
}

function saveTask() {
  const title = document.getElementById('inTitle').value;
  if (!title) {
    showToast('タイトルを選択してください', { type: 'warning' });
    return;
  }
  const event = document.getElementById('inEvent').value.trim();
  const memo = document.getElementById('inMemo').value.trim();
  const dlType = document.getElementById('inDlType').value;
  const dlData = {};

  if (dlType === 'date') {
    const v = document.getElementById('dl_date').value;
    if (!v) {
      showToast('期限日を入力してください', { type: 'warning' });
      return;
    }
    dlData.dlDate = v;
  } else if (dlType === 'days') {
    const v = parseInt(document.getElementById('dl_days').value, 10);
    if (isNaN(v) || v < 0) {
      showToast('日数を正しく入力してください', { type: 'warning' });
      return;
    }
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
    if (isNaN(v) || v < 1) {
      showToast('繰り返し間隔を正しく入力してください', { type: 'warning' });
      return;
    }
    dlData.dlInterval = v;
    dlData.dlStart = document.getElementById('dl_start').value || todayStr();
  } else if (dlType === 'weeks') {
    const v = parseInt(document.getElementById('dl_weeks').value, 10);
    if (isNaN(v) || v < 1) {
      showToast('週数を正しく入力してください', { type: 'warning' });
      return;
    }
    dlData.dlWeeks = v;
    dlData.dlStart = document.getElementById('dl_start').value || todayStr();
  }

  const yesterday = yesterdayStr();
  let toastMsg = 'タスクを追加しました';

  if (editingId) {
    const idx = tasks.findIndex((t) => t.id === editingId);
    if (idx === -1) {
      showToast('タスクが見つかりません', { type: 'danger' });
      return;
    }
    const base = { ...tasks[idx], title, event, memo, dlType, ...dlData };
    ['dlDate', 'dlDays', 'dlWeekday', 'dlMonthday', 'dlInterval', 'dlStart', 'dlWeeks'].forEach((k) => {
      if (!(k in dlData)) delete base[k];
    });
    delete base._completedUntil;
    base._nextDeadline = isRepeat(base) ? calcNext(base, yesterday) : null;
    tasks[idx] = base;
    toastMsg = 'タスクを更新しました';
  } else {
    const nt = {
      id: genId(),
      title,
      event,
      memo,
      dlType,
      createdAt: new Date().toISOString(),
      _nextDeadline: null,
      ...dlData,
    };
    if (isRepeat(nt)) nt._nextDeadline = calcNext(nt, yesterday);
    tasks.push(nt);
    settings.manualOrder.push(nt.id);
  }

  scheduleSave();
  renderAll();
  closeModal('taskModal');
  showToast(toastMsg, { type: 'success', duration: 2400 });
}

async function deleteTask(id) {
  const target = tasks.find((t) => t.id === id);
  const label = target ? target.event || target.title : 'このタスク';
  const ok = await showConfirm({
    title: 'タスクを削除',
    message: `「${label}」を削除しますか？`,
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  tasks = tasks.filter((t) => t.id !== id);
  settings.manualOrder = settings.manualOrder.filter((i) => i !== id);
  scheduleSave();
  renderAll();
  showToast('タスクを削除しました', { duration: 2400 });
}

function completeTask(id) {
  const t = tasks.find((x) => x.id === id);
  if (!t) return;
  const dl = getDeadline(t);

  const origCopy = {};
  Object.keys(t).forEach((k) => {
    if (k !== '_nextDeadline' && t[k] !== undefined) origCopy[k] = t[k];
  });

  const doneId = genId();
  doneTasks.push(
    stripUndefined({
      id: doneId,
      taskId: id,
      title: t.title,
      event: t.event || '',
      memo: t.memo || '',
      dlType: t.dlType,
      deadline: dl,
      completedAt: new Date().toISOString(),
      isRepeat: isRepeat(t),
      _orig: origCopy,
    })
  );

  if (isRepeat(t)) {
    const nextDl = calcNext(t, dl || todayStr());
    t._completedUntil = dl || todayStr();
    t._nextDeadline = nextDl;
  } else {
    tasks = tasks.filter((x) => x.id !== id);
    settings.manualOrder = settings.manualOrder.filter((i) => i !== id);
  }

  scheduleSave();
  renderAll();

  showToast(`「${t.event || t.title}」を完了しました`, {
    type: 'success',
    actionLabel: '元に戻す',
    onAction: () => uncomplete(doneId),
    duration: 4500,
  });
}

function uncomplete(doneId) {
  const e = doneTasks.find((x) => x.id === doneId);
  if (!e) return;
  doneTasks = doneTasks.filter((x) => x.id !== doneId);

  if (e.isRepeat) {
    const orig = tasks.find((t) => t.id === e.taskId);
    if (orig && e.deadline) {
      const db = toDateStr(new Date(parseDate(e.deadline) - 86400000));
      orig._completedUntil = db;
      orig._nextDeadline = calcNext(orig, db);
    }
  } else {
    const r = e._orig
      ? { ...e._orig, _nextDeadline: e.deadline }
      : {
          id: e.taskId,
          title: e.title,
          event: e.event,
          memo: e.memo,
          dlType: e.dlType || 'date',
          dlDate: e.deadline,
          _nextDeadline: e.deadline,
          createdAt: e.completedAt,
        };
    tasks.push(r);
    settings.manualOrder.push(r.id);
  }

  scheduleSave();
  renderAll();
  showToast('未完了に戻しました', { duration: 2200 });
}

async function deleteDone(id) {
  const ok = await showConfirm({
    title: '完了履歴を削除',
    message: 'この完了済みタスクを削除しますか？',
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;
  doneTasks = doneTasks.filter((x) => x.id !== id);
  scheduleSave();
  renderAll();
  showToast('完了履歴を削除しました', { duration: 2200 });
}

// ================================================================
// カレンダー（マスタ色分け＋詳細から直接操作＋その日で追加）
// ================================================================
function getTasksForDate(ds) {
  const res = [];
  tasks.forEach((t) => {
    if (getDeadline(t) === ds) res.push({ ...t, _done: false });
  });
  doneTasks.forEach((c) => {
    if (c.deadline === ds) res.push({ ...c, _done: true });
  });
  return res;
}

function renderCalendar() {
  const now = new Date();
  if (calYear == null) calYear = now.getFullYear();
  if (calMonth == null) calMonth = now.getMonth();
  document.getElementById('calLabel').textContent = `${calYear}年${calMonth + 1}月`;

  const today = todayStr();
  const first = new Date(calYear, calMonth, 1);
  const last = new Date(calYear, calMonth + 1, 0);
  const sdow = first.getDay();

  let html = WD.map((d, i) => `<div class="cal-hd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}">${d}</div>`).join('');
  for (let i = 0; i < sdow; i++) html += '<div class="cal-cell empty"></div>';

  for (let d = 1; d <= last.getDate(); d++) {
    const ds = toDateStr(new Date(calYear, calMonth, d));
    const isTd = ds === today;
    const isSel = ds === selectedCalDate;
    const dow = new Date(calYear, calMonth, d).getDay();
    const dts = getTasksForDate(ds);
    const dnCls = dow === 0 ? 'sun' : dow === 6 ? 'sat' : '';

    const MAX_DOTS = 3;
    const visibleDts = dts.slice(0, MAX_DOTS);
    const remainCount = dts.length - MAX_DOTS;

    const dotsHtml = visibleDts
      .map((t) => {
        const master = getMasterByTitle(masters, t.title);
        const diffMs = t._done ? 0 : deadlineDiff(ds, master.deadlineTime);
        const cls = t._done ? 'done' : diffMs === null ? '' : diffMs < 0 ? 'overdue' : diffMs < 86400000 ? 'soon' : '';
        const label = t.event ? `${t.title} ${t.event}` : t.title;
        return `<div class="cal-dot ${cls}" style="--dot-accent:${h(master.color)}">${h(label)}</div>`;
      })
      .join('');

    const moreHtml = remainCount > 0 ? `<div class="cal-more">+${remainCount}件</div>` : '';

    html += `<div class="cal-cell${isTd ? ' today' : ''}${isSel ? ' selected' : ''}" data-cal-date="${ds}">
      <div class="cal-dn ${dnCls}">${d}</div>
      <div class="cal-dots">${dotsHtml}</div>
      ${moreHtml}
    </div>`;
  }

  document.getElementById('calGrid').innerHTML = html;

  if (selectedCalDate) {
    renderCalDayDetail(selectedCalDate, false);
  }
}

function renderCalDayDetail(ds, scroll = true) {
  selectedCalDate = ds;
  const dts = getTasksForDate(ds);
  document.getElementById('calDetailTitle').textContent = `${fmtDate(ds)} のタスク`;
  const body = document.getElementById('calDetailBody');

  if (dts.length === 0) {
    body.innerHTML = `<div class="empty-state" style="padding:24px 16px">
      <div class="etitle">この日のタスクはありません</div>
      <div class="edesc">右上の「＋ 追加」からこの日付でタスクを作成できます</div>
    </div>`;
  } else {
    body.innerHTML = dts
      .map((t) => (t._done ? doneCardHTML(t) : taskCardHTML(t, { showManual: false })))
      .join('');
  }

  const detail = document.getElementById('calDetail');
  detail.style.display = 'block';
  if (scroll) {
    detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

// ================================================================
// マスタ管理（カラー・アイコン対応＋リネーム追従）
// ================================================================
function renderMasterList() {
  const el = document.getElementById('masterListEl');
  el.innerHTML = '';
  if (masters.length === 0) {
    el.innerHTML = '<div style="color:var(--muted);text-align:center;padding:20px">マスタがありません</div>';
    return;
  }

  masters.forEach((m, i) => {
    const color = getMasterColor(m, i);
    const icon = getMasterIcon(m);
    const div = document.createElement('div');
    div.className = 'mitem';
    div.innerHTML = `
      <span class="mitem-badge" style="background:${h(color)}">${h(icon)}</span>
      <div class="mitem-name">
        <div class="mitem-title">${h(m.name)}</div>
        <div class="mitem-sub">期限時刻: ${h(m.deadlineTime || '00:00')} ・ ${
      m.autoDeleteDays ? `${m.autoDeleteDays}日後に自動削除` : '自動削除なし'
    }</div>
      </div>
      <button type="button" class="btn btn-soft-primary btn-sm" data-master-edit="${i}">編集</button>
      <button type="button" class="btn btn-soft-danger btn-sm" data-master-del="${i}">削除</button>
    `;
    el.appendChild(div);
  });
}

function renderMasterPickers(selectedColor, selectedIcon) {
  const swatches = document.getElementById('colorSwatches');
  swatches.innerHTML =
    MASTER_COLORS.map(
      (c) =>
        `<button type="button" class="color-swatch${c.toLowerCase() === selectedColor.toLowerCase() ? ' selected' : ''}" data-swatch-color="${c}" style="background:${c}" aria-label="${c}"></button>`
    ).join('') +
    `<input type="color" id="meColor" class="color-custom-input" value="${h(selectedColor)}" title="カスタム色">`;

  const emojiBox = document.getElementById('emojiPicks');
  emojiBox.innerHTML = MASTER_ICONS.map(
    (ic) => `<button type="button" class="emoji-pick" data-pick-icon="${ic}">${ic}</button>`
  ).join('');

  document.getElementById('meIcon').value = selectedIcon;
}

function openMasterEditModal(idx) {
  editingMasterIdx = idx;
  document.getElementById('masterEditTitle').textContent = idx === null ? 'マスタ追加' : 'マスタ編集';

  if (idx === null) {
    document.getElementById('meName').value = '';
    document.getElementById('meTime').value = '04:00';
    document.getElementById('meAutoDel').value = '0';
    renderMasterPickers(MASTER_COLORS[masters.length % MASTER_COLORS.length], '🎮');
  } else {
    const m = masters[idx];
    document.getElementById('meName').value = m.name;
    document.getElementById('meTime').value = m.deadlineTime || '04:00';
    document.getElementById('meAutoDel').value = String(m.autoDeleteDays || 0);
    renderMasterPickers(getMasterColor(m, idx), getMasterIcon(m));
  }
  openModal('masterEditModal');
}

function saveMaster() {
  const name = document.getElementById('meName').value.trim();
  const dlTime = document.getElementById('meTime').value || '04:00';
  const autoDel = parseInt(document.getElementById('meAutoDel').value, 10) || 0;
  const color = document.getElementById('meColor').value || MASTER_COLORS[0];
  const icon = document.getElementById('meIcon').value.trim() || '🎮';

  if (!name) {
    showToast('タイトル名を入力してください', { type: 'warning' });
    return;
  }
  const dup = masters.findIndex((m) => m.name === name);
  if (dup !== -1 && dup !== editingMasterIdx) {
    showToast('同じ名前のタイトルが既に存在します', { type: 'warning' });
    return;
  }

  const entry = { name, deadlineTime: dlTime, autoDeleteDays: autoDel, color, icon };

  if (editingMasterIdx === null) {
    masters.push(entry);
  } else {
    const oldName = masters[editingMasterIdx].name;
    masters[editingMasterIdx] = entry;
    // タイトル名変更時に既存タスク・完了履歴のタイトルも追従させる
    if (oldName !== name) {
      tasks.forEach((t) => {
        if (t.title === oldName) t.title = name;
      });
      doneTasks.forEach((c) => {
        if (c.title === oldName) c.title = name;
      });
    }
  }

  scheduleSave();
  closeModal('masterEditModal');
  renderMasterList();
  renderAll();
  showToast('マスタを保存しました', { type: 'success', duration: 2200 });
}

async function deleteMaster(idx) {
  const target = masters[idx];
  if (!target) return;
  const ok = await showConfirm({
    title: 'マスタを削除',
    message: `「${target.name}」を削除しますか？`,
    confirmText: '削除する',
    danger: true,
  });
  if (!ok) return;

  masters.splice(idx, 1);
  scheduleSave();
  renderMasterList();
  renderAll();
  showToast('マスタを削除しました', { duration: 2200 });
}

function rebuildTitleFilter() {
  const sel = document.getElementById('fTitle');
  const cur = sel.value;
  sel.innerHTML = '';
  const b = document.createElement('option');
  b.value = '';
  b.textContent = '全タイトル';
  sel.appendChild(b);
  masters.forEach((m) => {
    const o = document.createElement('option');
    o.value = m.name;
    o.textContent = `${getMasterIcon(m)} ${m.name}`;
    sel.appendChild(o);
  });
  sel.value = masters.some((m) => m.name === cur) ? cur : '';
}

// ================================================================
// インポート / エクスポート
// ================================================================
function buildExportPayload() {
  const data = { _at: new Date().toISOString(), _v: '5.0' };
  if (document.getElementById('chkTasks').checked) {
    data.tasks = tasks.map((t) => {
      const c = { ...t };
      delete c._nextDeadline;
      return c;
    });
  }
  if (document.getElementById('chkDone').checked) data.done = doneTasks;
  if (document.getElementById('chkMasters').checked) data.masters = masters;
  if (document.getElementById('chkSettings').checked) data.settings = settings;
  return JSON.stringify(data, null, 2);
}

function doExport() {
  document.getElementById('exportBox').value = buildExportPayload();
  document.getElementById('exportSection').style.display = 'block';
  document.getElementById('importSection').style.display = 'none';
}

function downloadExportFile() {
  const json = document.getElementById('exportBox').value || buildExportPayload();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `game-tasks-${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('JSONファイルを保存しました', { type: 'success', duration: 2200 });
}

async function copyExport() {
  const box = document.getElementById('exportBox');
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(box.value);
    } else {
      box.select();
      document.execCommand('copy');
    }
    showToast('クリップボードにコピーしました', { type: 'success', duration: 2200 });
  } catch {
    showToast('コピーに失敗しました', { type: 'danger' });
  }
}

async function doImport() {
  const text = document.getElementById('importBox').value.trim();
  if (!text) {
    showToast('インポートするJSONを貼り付けてください', { type: 'warning' });
    return;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    showToast('JSONの形式が正しくありません', { type: 'danger' });
    return;
  }

  const mode = document.getElementById('importMode').value;
  const ct = document.getElementById('chkTasks').checked;
  const cd = document.getElementById('chkDone').checked;
  const cm = document.getElementById('chkMasters').checked;
  const cs = document.getElementById('chkSettings').checked;

  if (mode === 'overwrite') {
    const ok = await showConfirm({
      title: 'データを上書き',
      message: '現在の選択項目データをインポート内容で上書きします。よろしいですか？',
      confirmText: '上書きする',
      danger: true,
    });
    if (!ok) return;
    if (ct && data.tasks) tasks = data.tasks;
    if (cd && data.done) doneTasks = data.done;
    if (cm && data.masters) masters = data.masters;
    if (cs && data.settings) settings = data.settings;
  } else {
    if (ct && data.tasks) {
      const existing = new Set(tasks.map((t) => t.id));
      data.tasks.forEach((t) => {
        if (!existing.has(t.id)) tasks.push(t);
      });
    }
    if (cd && data.done) {
      const existing = new Set(doneTasks.map((c) => c.id));
      data.done.forEach((c) => {
        if (!existing.has(c.id)) doneTasks.push(c);
      });
    }
    if (cm && data.masters) {
      data.masters.forEach((m) => {
        const entry = typeof m === 'string' ? { name: m, deadlineTime: '04:00', autoDeleteDays: 0 } : m;
        if (!masters.find((x) => x.name === entry.name)) masters.push(entry);
      });
    }
    if (cs && data.settings) settings = { ...settings, ...data.settings };
  }

  if (!Array.isArray(settings.manualOrder)) settings.manualOrder = [];
  const y = yesterdayStr();
  tasks.forEach((t) => {
    migrateDaysDeadline(t);
    if (isRepeat(t)) {
      const base = t._completedUntil || y;
      t._nextDeadline = calcNext(t, base);
    }
    if (!settings.manualOrder.includes(t.id)) settings.manualOrder.push(t.id);
  });

  scheduleSave();
  renderAll();
  closeModal('ieModal');
  showToast('インポートが完了しました', { type: 'success' });
}

// ================================================================
// 通知設定モーダル
// ================================================================
function updateNotifIndicator() {
  const cfg = getReminderSettings();
  const active = cfg.enabled && getNotificationPermission() === 'granted';
  const dot = document.getElementById('notifActiveDot');
  if (dot) dot.style.display = active ? 'block' : 'none';
}

function openNotifModal() {
  const cfg = getReminderSettings();
  const perm = getNotificationPermission();
  const toggle = document.getElementById('notifEnabledToggle');
  const leadSel = document.getElementById('notifLeadHours');
  const statusEl = document.getElementById('notifPermStatus');

  toggle.checked = cfg.enabled && perm === 'granted';
  leadSel.value = String(cfg.leadHours || 3);

  const permLabels = {
    granted: '許可済み（通知を受け取れます）',
    denied: 'ブロック中（ブラウザのサイト設定から許可してください）',
    default: '未設定（ONにすると許可ダイアログが表示されます）',
    unsupported: 'このブラウザは通知APIに対応していません',
  };
  statusEl.textContent = permLabels[perm] || '';
  openModal('notifModal');
}

// ================================================================
// タブ切替・全体描画
// ================================================================
function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab').forEach((el) => {
    el.classList.toggle('active', el.dataset.tab === tab);
  });
  document.getElementById('page-task').classList.toggle('show', tab === 'task');
  document.getElementById('page-cal').classList.toggle('show', tab === 'cal');
  document.getElementById('page-done').classList.toggle('show', tab === 'done');

  if (tab === 'cal') renderCalendar();
  if (tab === 'done') renderDone();
}

function renderAll() {
  document.getElementById('fSort').value = settings.sortKey || 'deadline';
  rebuildTitleFilter();
  renderTasks();
  if (currentTab === 'done') renderDone();
  if (currentTab === 'cal') renderCalendar();
}

// ================================================================
// Service Worker 登録
// ================================================================
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              showToast('新しいバージョンが利用可能です', {
                actionLabel: '更新',
                onAction: () => window.location.reload(),
                duration: 8000,
              });
            }
          });
        });
      })
      .catch((err) => console.warn('SW registration failed:', err));
  });
}

// ================================================================
// イベントバインディング＆起動
// ================================================================
function bindEvents() {
  // Header actions
  document.getElementById('themeToggleBtn').addEventListener('click', cycleTheme);
  document.getElementById('notifBtn').addEventListener('click', openNotifModal);
  document.getElementById('masterBtn').addEventListener('click', () => {
    renderMasterList();
    openModal('masterModal');
  });
  document.getElementById('ieBtn').addEventListener('click', () => {
    document.getElementById('exportSection').style.display = 'none';
    document.getElementById('importSection').style.display = 'none';
    document.getElementById('importBox').value = '';
    openModal('ieModal');
  });
  document.getElementById('authActionBtn').addEventListener('click', async () => {
    if (getCurrentUser()) {
      const ok = await showConfirm({
        title: 'ログアウト',
        message: 'ログアウトしますか？',
        confirmText: 'ログアウト',
      });
      if (ok) {
        await signOutUser();
        showToast('ログアウトしました', { duration: 2200 });
      }
    } else if (isInLocalMode()) {
      try {
        await signInWithGoogle();
        showToast('Googleアカウントでログインしました', { type: 'success' });
      } catch (e) {
        showToast(`ログインに失敗しました: ${e.message}`, { type: 'danger' });
      }
    } else {
      try {
        await signInWithGoogle();
      } catch (e) {
        showToast(`ログインに失敗しました: ${e.message}`, { type: 'danger' });
      }
    }
  });

  // Login screen
  document.getElementById('googleSignInBtn').addEventListener('click', async () => {
    try {
      await signInWithGoogle();
    } catch (e) {
      showToast(`ログインに失敗しました: ${e.message}`, { type: 'danger' });
    }
  });
  document.getElementById('localModeBtn').addEventListener('click', () => {
    enterLocalMode();
    showToast('オフライン（ローカル保存）モードで開始しました', { type: 'success' });
  });

  // Tabs
  document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Summary quick filters
  document.querySelectorAll('.stat-pill[data-qfilter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.dataset.qfilter;
      quickFilter = quickFilter === q ? '' : q;
      renderTasks();
    });
  });

  // Task add & filters
  document.getElementById('addTaskBtn').addEventListener('click', () => openTaskModal(null));
  document.getElementById('fText').addEventListener('input', renderTasks);
  document.getElementById('fTextClear').addEventListener('click', () => {
    document.getElementById('fText').value = '';
    renderTasks();
  });
  document.getElementById('fTitle').addEventListener('change', renderTasks);
  document.getElementById('fRepeat').addEventListener('change', renderTasks);
  document.getElementById('fSort').addEventListener('change', () => {
    settings.sortKey = document.getElementById('fSort').value;
    scheduleSave();
    renderTasks();
  });
  document.getElementById('filterResetBtn').addEventListener('click', () => {
    document.getElementById('fText').value = '';
    document.getElementById('fTitle').value = '';
    document.getElementById('fRepeat').value = '';
    quickFilter = '';
    renderTasks();
  });

  // Done filters
  document.getElementById('fDoneText').addEventListener('input', renderDone);
  document.getElementById('fDoneTextClear').addEventListener('click', () => {
    document.getElementById('fDoneText').value = '';
    renderDone();
  });
  document.getElementById('fDoneSort').addEventListener('change', renderDone);

  // Delegated card actions (Task list, Done list, Calendar detail)
  const handleCardClick = (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;
    if (action === 'complete') completeTask(id);
    else if (action === 'edit') openTaskModal(id);
    else if (action === 'delete') deleteTask(id);
    else if (action === 'move-up') moveTask(id, -1);
    else if (action === 'move-down') moveTask(id, 1);
    else if (action === 'uncomplete') uncomplete(id);
    else if (action === 'delete-done') deleteDone(id);
  };
  document.getElementById('taskList').addEventListener('click', handleCardClick);
  document.getElementById('doneList').addEventListener('click', handleCardClick);
  document.getElementById('calDetailBody').addEventListener('click', handleCardClick);

  // Calendar navigation & cell selection
  document.getElementById('calPrevBtn').addEventListener('click', () => {
    calMonth--;
    if (calMonth < 0) {
      calMonth = 11;
      calYear--;
    }
    selectedCalDate = null;
    document.getElementById('calDetail').style.display = 'none';
    renderCalendar();
  });
  document.getElementById('calNextBtn').addEventListener('click', () => {
    calMonth++;
    if (calMonth > 11) {
      calMonth = 0;
      calYear++;
    }
    selectedCalDate = null;
    document.getElementById('calDetail').style.display = 'none';
    renderCalendar();
  });
  document.getElementById('calTodayBtn').addEventListener('click', () => {
    const now = new Date();
    calYear = now.getFullYear();
    calMonth = now.getMonth();
    selectedCalDate = todayStr();
    renderCalendar();
    renderCalDayDetail(selectedCalDate, true);
  });
  document.getElementById('calGrid').addEventListener('click', (e) => {
    const cell = e.target.closest('.cal-cell[data-cal-date]');
    if (!cell) return;
    const ds = cell.dataset.calDate;
    selectedCalDate = ds;
    document.querySelectorAll('.cal-cell.selected').forEach((el) => el.classList.remove('selected'));
    cell.classList.add('selected');
    renderCalDayDetail(ds, true);
  });
  document.getElementById('calAddTaskBtn').addEventListener('click', () => {
    openTaskModal(null, selectedCalDate || todayStr());
  });

  // Task Modal
  document.getElementById('inDlType').addEventListener('change', () => renderDlInputs());
  document.getElementById('saveTaskBtn').addEventListener('click', saveTask);

  // Master Modal
  document.getElementById('addMasterBtn').addEventListener('click', () => openMasterEditModal(null));
  document.getElementById('masterListEl').addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-master-edit]');
    if (editBtn) {
      openMasterEditModal(parseInt(editBtn.dataset.masterEdit, 10));
      return;
    }
    const delBtn = e.target.closest('[data-master-del]');
    if (delBtn) {
      deleteMaster(parseInt(delBtn.dataset.masterDel, 10));
    }
  });
  document.getElementById('colorSwatches').addEventListener('click', (e) => {
    const sw = e.target.closest('[data-swatch-color]');
    if (!sw) return;
    const c = sw.dataset.swatchColor;
    document.getElementById('meColor').value = c;
    document.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('selected'));
    sw.classList.add('selected');
  });
  document.getElementById('emojiPicks').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-icon]');
    if (!btn) return;
    document.getElementById('meIcon').value = btn.dataset.pickIcon;
  });
  document.getElementById('saveMasterBtn').addEventListener('click', saveMaster);

  // Import/Export Modal
  document.getElementById('doExportBtn').addEventListener('click', doExport);
  document.getElementById('copyExportBtn').addEventListener('click', copyExport);
  document.getElementById('downloadExportBtn').addEventListener('click', downloadExportFile);
  document.getElementById('showImportBtn').addEventListener('click', () => {
    document.getElementById('importSection').style.display = 'block';
    document.getElementById('exportSection').style.display = 'none';
  });
  document.getElementById('importFileInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      document.getElementById('importBox').value = String(reader.result || '');
      showToast(`「${file.name}」を読み込みました`, { duration: 2200 });
    };
    reader.readAsText(file);
  });
  document.getElementById('doImportBtn').addEventListener('click', doImport);

  // Notification Modal
  document.getElementById('notifEnabledToggle').addEventListener('change', async (e) => {
    const wantEnable = e.target.checked;
    if (wantEnable) {
      if (!isNotificationSupported()) {
        e.target.checked = false;
        showToast('このブラウザは通知に対応していません', { type: 'warning' });
        return;
      }
      const perm = await requestNotificationPermission();
      if (perm !== 'granted') {
        e.target.checked = false;
        showToast('通知の許可が得られませんでした', { type: 'warning' });
        openNotifModal();
        return;
      }
    }
    const cfg = getReminderSettings();
    cfg.enabled = wantEnable;
    saveReminderSettings(cfg);
    updateNotifIndicator();
    openNotifModal();
    if (wantEnable) {
      showToast('リマインダー通知を有効にしました', { type: 'success' });
      checkTaskReminders(tasks, masters);
    } else {
      showToast('リマインダー通知をオフにしました', { duration: 2200 });
    }
  });

  document.getElementById('notifLeadHours').addEventListener('change', (e) => {
    const cfg = getReminderSettings();
    cfg.leadHours = parseInt(e.target.value, 10) || 3;
    saveReminderSettings(cfg);
    showToast(`通知タイミングを「期限の${cfg.leadHours}時間前」に設定しました`, { duration: 2200 });
  });

  document.getElementById('testNotifBtn').addEventListener('click', async () => {
    const sent = await sendTestNotification();
    if (sent) showToast('テスト通知を送信しました', { type: 'success', duration: 2200 });
    else showToast('通知の許可が必要です', { type: 'warning' });
  });

  // Modal close buttons
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
}

// ================================================================
// アプリ起動
// ================================================================
initTheme();
initModalBackdrops();
bindEvents();
updateNotifIndicator();
registerServiceWorker();

initStorage({
  getSnapshot: () => makeSyncSnapshot(tasks, doneTasks, masters, settings),
  onSyncStatus: setSyncStatus,
  onAuthChange: updateAuthUI,
  onDataReceived: (data, { fromCache }) => {
    tasks = data.tasks;
    doneTasks = data.done;
    masters = data.masters;
    settings = data.settings || { sortKey: 'deadline', manualOrder: [] };
    if (!Array.isArray(settings.manualOrder)) settings.manualOrder = [];

    let migratedDaysDeadline = false;
    const y = yesterdayStr();
    tasks.forEach((t) => {
      if (migrateDaysDeadline(t)) migratedDaysDeadline = true;
      if (isRepeat(t)) {
        const base = t._completedUntil || y;
        t._nextDeadline = calcNext(t, base);
      }
    });

    const changed = migratedDaysDeadline || checkAutoDelAndReset();
    renderAll();
    if (!fromCache) {
      checkTaskReminders(tasks, masters);
    }
    return changed;
  },
});

// 1分毎に表示・自動削除・繰り返しリセット・リマインダー通知を更新
setInterval(() => {
  const changed = checkAutoDelAndReset();
  if (changed) writeToFirebase();
  renderAll();
  checkTaskReminders(tasks, masters);
}, 60000);
