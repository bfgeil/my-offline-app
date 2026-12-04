// ================================================================
// カレンダー描画・日別詳細（繰り返し未来予定プレビュー対応）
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
  getRepeatOccurrencesInMonth,
  dlLabel,
} from './utils.js';
import { svgIcon } from './icons.js';
import { state } from './state.js';
import { taskCardHTML, doneCardHTML } from './tasks.js';

function buildPreviewMapForMonth(year, month, now = new Date()) {
  const map = new Map();
  state.tasks.forEach((t) => {
    const master = getMasterForTask(state.masters, t);
    if (master.archived) return;
    const dates = getRepeatOccurrencesInMonth(t, year, month, now);
    dates.forEach((ds) => {
      if (!map.has(ds)) map.set(ds, []);
      map.get(ds).push({ ...t, _done: false, _preview: true, _previewDate: ds });
    });
  });
  return map;
}

export function getTasksForDate(ds, previewMap = null) {
  const res = [];
  const seenTaskIds = new Set();

  state.tasks.forEach((t) => {
    const master = getMasterForTask(state.masters, t);
    if (master.archived) return;
    if (getDeadline(t) === ds) {
      res.push({ ...t, _done: false, _preview: false });
      seenTaskIds.add(t.id);
    }
  });

  state.doneTasks.forEach((c) => {
    if (c.deadline === ds) res.push({ ...c, _done: true, _preview: false });
  });

  // 繰り返し未来予定プレビュー
  let previews = null;
  if (previewMap) {
    previews = previewMap.get(ds) || [];
  } else {
    const [y, m] = ds.split('-').map(Number);
    if (y && m) {
      previews = buildPreviewMapForMonth(y, m - 1).get(ds) || [];
    }
  }
  if (previews) {
    previews.forEach((p) => {
      if (!seenTaskIds.has(p.id)) {
        res.push(p);
      }
    });
  }

  return res;
}

function previewCardHTML(t) {
  const master = getMasterForTask(state.masters, t);
  const dlTime = getEffectiveDeadlineTime(t, master);
  const dlFmt = t._previewDate
    ? fmtDate(t._previewDate) + (dlTime && dlTime !== '00:00' ? ` ${dlTime}` : '')
    : '';
  const id = h(t.id);

  return `<div class="tcard preview-card" style="--card-accent:${h(master.color)}">
    <div class="tcard-head">
      <div class="tcard-head-left">
        <div class="ttitle">${h(t.event || t.title)}</div>
      </div>
      <span class="badge badge-preview">${svgIcon('repeat', 11)} 予定プレビュー</span>
    </div>
    <div class="game-tag">
      <span class="game-color-dot" style="background:${h(master.color)}"></span>
      <span>${h(master.icon)} ${h(t.title)}</span>
    </div>
    <div class="tmeta">
      <span class="dbadge upcoming">${svgIcon('clock', 12)} ${h(dlFmt)}</span>
      <span>${h(dlLabel(t))}</span>
    </div>
    ${t.memo ? `<div class="tmemo">${h(t.memo)}</div>` : ''}
    <div class="tact">
      <button type="button" class="btn btn-soft-primary btn-sm" data-action="edit" data-id="${id}">${svgIcon('edit', 13)} タスクを編集</button>
    </div>
  </div>`;
}

function isDesktopViewport() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(min-width: 960px)').matches
  );
}

export function renderCalendar() {
  const now = new Date();
  if (state.calYear == null) state.calYear = now.getFullYear();
  if (state.calMonth == null) state.calMonth = now.getMonth();
  const labelEl = document.getElementById('calLabel');
  if (labelEl) labelEl.textContent = `${state.calYear}年${state.calMonth + 1}月`;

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

  const previewMap = buildPreviewMapForMonth(state.calYear, state.calMonth, now);

  let html = WD.map(
    (d, i) => `<div class="cal-hd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}">${d}</div>`
  ).join('');
  for (let i = 0; i < sdow; i++) html += '<div class="cal-cell empty"></div>';

  for (let d = 1; d <= last.getDate(); d++) {
    const ds = toDateStr(new Date(state.calYear, state.calMonth, d));
    const isTd = ds === today;
    const isSel = ds === state.selectedCalDate;
    const dow = new Date(state.calYear, state.calMonth, d).getDay();
    const dts = getTasksForDate(ds, previewMap);
    const dnCls = dow === 0 ? 'sun' : dow === 6 ? 'sat' : '';

    const MAX_DOTS = 3;
    const visibleDts = dts.slice(0, MAX_DOTS);
    const remainCount = dts.length - MAX_DOTS;

    const dotsHtml = visibleDts
      .map((t) => {
        const master = getMasterForTask(state.masters, t);
        const dlTime = getEffectiveDeadlineTime(t, master);
        const diffMs = t._done || t._preview ? 0 : deadlineDiff(ds, dlTime, now);
        const cls = t._done
          ? 'done'
          : t._preview
            ? 'preview'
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

  const gridEl = document.getElementById('calGrid');
  if (gridEl) gridEl.innerHTML = html;

  if (state.selectedCalDate) {
    renderCalDayDetail(state.selectedCalDate, false, previewMap);
  }
}

export function renderCalDayDetail(ds, scroll = true, previewMap = null) {
  state.selectedCalDate = ds;
  const dts = getTasksForDate(ds, previewMap);
  const titleEl = document.getElementById('calDetailTitle');
  if (titleEl) titleEl.textContent = `${fmtDate(ds)} のタスク`;
  const body = document.getElementById('calDetailBody');
  if (!body) return;

  if (dts.length === 0) {
    body.innerHTML = `<div class="empty-state" style="padding:24px 16px">
      <div class="etitle">この日のタスクはありません</div>
      <div class="edesc">右上の「＋ この日に追加」からこの日付でタスクを作成できます</div>
    </div>`;
  } else {
    body.innerHTML = dts
      .map((t) =>
        t._done
          ? doneCardHTML(t)
          : t._preview
            ? previewCardHTML(t)
            : taskCardHTML(t, { showManual: false, bulkMode: false, compact: false })
      )
      .join('');
  }

  const detail = document.getElementById('calDetail');
  if (detail) {
    detail.style.display = 'block';
    if (scroll && !isDesktopViewport()) {
      detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
}
