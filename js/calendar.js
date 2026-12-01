// ================================================================
// カレンダー描画・日別詳細
// ================================================================

import {
  WD,
  toDateStr,
  todayStr,
  deadlineDiff,
  fmtDate,
  h,
  getMasterForTask,
  getEffectiveDeadlineTime,
  getDeadline,
} from './utils.js';
import { state } from './state.js';
import { taskCardHTML, doneCardHTML } from './tasks.js';

export function getTasksForDate(ds) {
  const res = [];
  state.tasks.forEach((t) => {
    const master = getMasterForTask(state.masters, t);
    if (master.archived) return;
    if (getDeadline(t) === ds) res.push({ ...t, _done: false });
  });
  state.doneTasks.forEach((c) => {
    if (c.deadline === ds) res.push({ ...c, _done: true });
  });
  return res;
}

function isDesktopViewport() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(min-width: 960px)').matches;
}

export function renderCalendar() {
  const now = new Date();
  if (state.calYear == null) state.calYear = now.getFullYear();
  if (state.calMonth == null) state.calMonth = now.getMonth();
  document.getElementById('calLabel').textContent = `${state.calYear}年${state.calMonth + 1}月`;

  const today = todayStr(now);
  const first = new Date(state.calYear, state.calMonth, 1);
  const last = new Date(state.calYear, state.calMonth + 1, 0);
  const sdow = first.getDay();

  // PC表示時は右側の詳細パネルが空にならないよう、当月なら今日・別月なら1日を自動選択
  if (isDesktopViewport() && !state.selectedCalDate) {
    const isCurrentMonth =
      state.calYear === now.getFullYear() && state.calMonth === now.getMonth();
    state.selectedCalDate = isCurrentMonth ? today : toDateStr(first);
  }

  let html = WD.map(
    (d, i) => `<div class="cal-hd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}">${d}</div>`
  ).join('');
  for (let i = 0; i < sdow; i++) html += '<div class="cal-cell empty"></div>';

  for (let d = 1; d <= last.getDate(); d++) {
    const ds = toDateStr(new Date(state.calYear, state.calMonth, d));
    const isTd = ds === today;
    const isSel = ds === state.selectedCalDate;
    const dow = new Date(state.calYear, state.calMonth, d).getDay();
    const dts = getTasksForDate(ds);
    const dnCls = dow === 0 ? 'sun' : dow === 6 ? 'sat' : '';

    const MAX_DOTS = 3;
    const visibleDts = dts.slice(0, MAX_DOTS);
    const remainCount = dts.length - MAX_DOTS;

    const dotsHtml = visibleDts
      .map((t) => {
        const master = getMasterForTask(state.masters, t);
        const dlTime = getEffectiveDeadlineTime(t, master);
        const diffMs = t._done ? 0 : deadlineDiff(ds, dlTime, now);
        const cls = t._done
          ? 'done'
          : diffMs === null
            ? ''
            : diffMs < 0
              ? 'overdue'
              : diffMs < 86400000
                ? 'soon'
                : '';
        const label = t.event ? `${t.title} ${t.event}` : t.title;
        return `<div class="cal-dot ${cls}" style="--dot-accent:${h(master.color)}">${h(
          label
        )}</div>`;
      })
      .join('');

    const moreHtml = remainCount > 0 ? `<div class="cal-more">+${remainCount}件</div>` : '';

    html += `<div class="cal-cell${isTd ? ' today' : ''}${
      isSel ? ' selected' : ''
    }" data-cal-date="${ds}">
      <div class="cal-dn ${dnCls}">${d}</div>
      <div class="cal-dots">${dotsHtml}</div>
      ${moreHtml}
    </div>`;
  }

  document.getElementById('calGrid').innerHTML = html;

  if (state.selectedCalDate) {
    renderCalDayDetail(state.selectedCalDate, false);
  }
}

export function renderCalDayDetail(ds, scroll = true) {
  state.selectedCalDate = ds;
  const dts = getTasksForDate(ds);
  document.getElementById('calDetailTitle').textContent = `${fmtDate(ds)} のタスク`;
  const body = document.getElementById('calDetailBody');

  if (dts.length === 0) {
    body.innerHTML = `<div class="empty-state" style="padding:24px 16px">
      <div class="etitle">この日のタスクはありません</div>
      <div class="edesc">右上の「＋ この日に追加」からこの日付でタスクを作成できます</div>
    </div>`;
  } else {
    body.innerHTML = dts
      .map((t) =>
        t._done ? doneCardHTML(t) : taskCardHTML(t, { showManual: false, bulkMode: false })
      )
      .join('');
  }

  const detail = document.getElementById('calDetail');
  detail.style.display = 'block';
  if (scroll && !isDesktopViewport()) {
    detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}
