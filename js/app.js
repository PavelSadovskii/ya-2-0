import { icon } from './icons.js';
import { todayKey, uid, WEEKDAYS, getIsoWeekday, distributeWeekdays, formatScheduleLabel } from './seed.js';
import { loadState, saveState, saveWallpaper, loadWallpaper, normalizeState } from './db.js';
import { decomposeGoalWithAI, transcribeAudioWithGemini, parseTimetableWithGemini } from './ai.js';
import { parseIcsTimetable } from './icsParser.js';
import { syncWithGist } from './gistSync.js';

const THEMES = [
  { id: 'ocean', name: 'Ночное стекло · Океан', meta: '#091224', swatch: 'linear-gradient(135deg,#091224,#132d54 60%,#38bdf8)' },
  { id: 'sunrise', name: 'Матовое стекло · Рассвет', meta: '#c7dcf5', swatch: 'linear-gradient(135deg,#c7dcf5,#f5dfd5 55%,#8db2e0)' },
  { id: 'sand', name: 'Тёплый песок и шалфей', meta: '#f4f1ea', swatch: 'linear-gradient(135deg,#f4f1ea,#e6e0d2 60%,#4e7a5b)' },
  { id: 'light', name: 'Классический iOS Light', meta: '#f2f2f7', swatch: 'linear-gradient(135deg,#f2f2f7,#ffffff 65%,#007aff)' },
  { id: 'dark', name: 'OLED Графит', meta: '#000000', swatch: 'linear-gradient(135deg,#000000,#1c1c1e 65%,#0a84ff)' }
];

const HORIZONS = [
  { id: 'day', label: 'День' },
  { id: 'week', label: 'Неделя' },
  { id: 'month', label: 'Месяц' },
  { id: 'year', label: 'Год' }
];

const SPHERE_COLORS = ['#34d399', '#38bdf8', '#a78bfa', '#fbbf24', '#fb7185', '#f97316', '#2dd4bf'];

let state = null;
let ui = {
  tab: 'today',
  todayHorizon: 'day',
  selectedWeekDay: getIsoWeekday(),
  sphereView: 'list', // list | kanban
  sphereHorizon: 'all',
  sphereFilter: 'all',
  listsSubTab: 'shopping', // shopping | checklists
  expandedGoalIds: new Set(),
  // Pomodoro state
  pomoDuration: 25 * 60,
  pomoRemaining: 25 * 60,
  pomoRunning: false,
  pomoTimerId: null,
  // Voice capture state
  voiceListening: false,
  recognition: null,
  mediaRecorder: null,
  audioChunks: []
};

// =========================================================
// BOOTSTRAP
// =========================================================
async function init() {
  injectStaticIcons();
  state = await loadState();
  await applyThemeAndWallpaper();
  bindGlobalEvents();
  registerServiceWorker();
  updateOnlineStatus();
  render();
}

function injectStaticIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon);
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('SW registration skipped:', err);
    });
  }
}

async function persist(silent = false) {
  updateHabitActivityForToday();
  await saveState(state);
  updateHeaderBadges();
  if (!silent) render();
}

function updateHabitActivityForToday() {
  const today = todayKey();
  const { percent } = computeTodayProgress();
  let level = 0;
  if (percent >= 80) level = 3;
  else if (percent >= 45) level = 2;
  else if (percent > 0) level = 1;
  state.habitLog = state.habitLog || {};
  state.habitLog[today] = level;
}

// =========================================================
// THEME & CUSTOM WALLPAPER
// =========================================================
async function applyThemeAndWallpaper() {
  const themeId = state.settings?.theme || 'ocean';
  document.documentElement.setAttribute('data-theme', themeId);
  const t = THEMES.find((x) => x.id === themeId) || THEMES[0];
  const meta = document.getElementById('metaThemeColor');
  if (meta) meta.setAttribute('content', t.meta);

  document.documentElement.style.setProperty('--wallpaper-blur', `${state.settings?.wallpaperBlur ?? 14}px`);
  document.documentElement.style.setProperty('--wallpaper-dim', String(state.settings?.wallpaperDim ?? 0.42));

  const layer = document.getElementById('customWallpaperLayer');
  const wp = await loadWallpaper();
  if (wp && state.settings?.hasCustomWallpaper) {
    layer.style.backgroundImage = `url(${wp})`;
    layer.classList.add('active');
  } else {
    layer.style.backgroundImage = '';
    layer.classList.remove('active');
  }
}

// =========================================================
// HELPERS
// =========================================================
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getSphere(id) {
  return state.spheres.find((s) => s.id === id) || { id: '', name: 'Общее', color: '#94a3b8' };
}

function getGoalActiveStage(goal) {
  const idx = Math.min(Math.max(goal.currentStageIndex || 0, 0), Math.max(goal.stages.length - 1, 0));
  return goal.stages[idx] || { label: 'Шаг 1', detail: '', cadence: 'day', sets: 1, reps: 1, unit: 'раз' };
}

function getStageSetTargets(stage) {
  if (Array.isArray(stage.setTargets) && stage.setTargets.length > 0) {
    return stage.setTargets.map((n) => Math.max(1, Number(n) || 1));
  }
  const count = Math.max(1, Number(stage.sets) || 1);
  const reps = Math.max(1, Number(stage.reps) || 1);
  return Array.from({ length: count }, () => reps);
}

function getGoalSetsForToday(goal) {
  const today = todayKey();
  const stage = getGoalActiveStage(goal);
  const targets = getStageSetTargets(stage);
  const count = targets.length;
  goal.dailyProgress = goal.dailyProgress || {};
  const arr = goal.dailyProgress[today];
  if (!Array.isArray(arr) || arr.length !== count) {
    return Array.from({ length: count }, (_, i) => Boolean(arr?.[i]));
  }
  return arr;
}

function dateOffsetInfo(daysOffset) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const isoDay = getIsoWeekday(d);
  const short = WEEKDAYS.find((w) => w.id === isoDay)?.short || '';
  return { key, isoDay, short };
}

function isGoalScheduledForDay(goal, isoDay = getIsoWeekday()) {
  const days = Array.isArray(goal.scheduleDays) ? goal.scheduleDays : [1, 2, 3, 4, 5, 6, 7];
  return days.includes(isoDay);
}

// Auto-rollover: if missed yesterday's scheduled workout and today is a rest day, carry it over to today
function getRolloverInfo(goal) {
  const todayDay = getIsoWeekday();
  if (isGoalScheduledForDay(goal, todayDay)) return null;
  const y = dateOffsetInfo(-1);
  if (!isGoalScheduledForDay(goal, y.isoDay)) return null;
  const yProg = goal.dailyProgress?.[y.key];
  const stage = getGoalActiveStage(goal);
  const needed = getStageSetTargets(stage).length;
  const yDone = Array.isArray(yProg) ? yProg.filter(Boolean).length : 0;
  if (yDone >= needed) return null;
  return { rolledFromShort: y.short, rolledFromKey: y.key };
}

function isGoalActiveToday(goal) {
  return isGoalScheduledForDay(goal, getIsoWeekday()) || Boolean(getRolloverInfo(goal));
}

function computeTodayProgress() {
  let total = 0;
  let done = 0;

  // Goals scheduled for today or auto-rolled over from yesterday
  state.goals.forEach((g) => {
    if (isGoalActiveToday(g)) {
      const sets = getGoalSetsForToday(g);
      total += sets.length;
      done += sets.filter(Boolean).length;
    }
  });

  // Rituals
  (state.rituals?.items || []).forEach((r) => {
    total += 1;
    if (r.done) done += 1;
  });

  // Day tasks
  state.tasks.filter((t) => t.horizon === 'day').forEach((t) => {
    total += 1;
    if (t.status === 'done') done += 1;
  });

  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return { done, total, percent };
}

function formatRussianDate() {
  try {
    return new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  } catch {
    return todayKey();
  }
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function updateOnlineStatus() {
  const badge = document.getElementById('offlineBadge');
  if (!badge) return;
  badge.hidden = navigator.onLine;
}

function updateHeaderBadges() {
  const inboxBadge = document.getElementById('inboxCountBadge');
  const count = (state?.inbox || []).length;
  inboxBadge.textContent = String(count);
  inboxBadge.hidden = count === 0;

  const mini = document.getElementById('pomodoroMiniLabel');
  if (ui.pomoRunning) {
    mini.textContent = formatClock(ui.pomoRemaining);
    mini.hidden = false;
  } else {
    mini.hidden = true;
  }
}

function formatClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// =========================================================
// MODAL / BOTTOM SHEET
// =========================================================
function openModal(title, html, onMount) {
  document.getElementById('modalTitle').textContent = title;
  const body = document.getElementById('modalBody');
  body.innerHTML = html;
  document.getElementById('modalBackdrop').hidden = false;
  if (onMount) onMount(body);
}

function closeModal() {
  stopVoiceIfActive();
  document.getElementById('modalBackdrop').hidden = true;
  document.getElementById('modalBody').innerHTML = '';
}

// =========================================================
// RENDER ROUTER
// =========================================================
function render() {
  updateHeaderBadges();
  document.querySelectorAll('.tab-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === ui.tab);
  });

  const titleEl = document.getElementById('pageTitle');
  const subEl = document.getElementById('pageSubtitle');
  const main = document.getElementById('appMain');

  if (ui.tab === 'today') {
    titleEl.textContent = 'Сегодня';
    const d = formatRussianDate();
    subEl.textContent = d.charAt(0).toUpperCase() + d.slice(1);
    main.innerHTML = renderTodayView();
    bindTodayEvents(main);
  } else if (ui.tab === 'goals') {
    titleEl.textContent = 'Лестница целей';
    subEl.textContent = 'Малые шаги дня и недели ведут к большим целям года';
    main.innerHTML = renderGoalsView();
    bindGoalsEvents(main);
  } else if (ui.tab === 'spheres') {
    titleEl.textContent = 'Сферы и канбан';
    subEl.textContent = 'Задачи по направлениям жизни и горизонтам';
    main.innerHTML = renderSpheresView();
    bindSpheresEvents(main);
  } else if (ui.tab === 'shopping') {
    titleEl.textContent = 'Покупки и чек-листы';
    subEl.textContent = 'Многоразовые товары в 1 тап и шаблоны списков';
    main.innerHTML = renderShoppingView();
    bindShoppingEvents(main);
  } else {
    titleEl.textContent = 'Настройки';
    subEl.textContent = 'Оформление, ИИ-помощник и синхронизация';
    main.innerHTML = renderSettingsView();
    bindSettingsEvents(main);
  }
}

// =========================================================
// VIEW 1: TODAY (with Day / Week / Month / Year horizons)
// =========================================================
function renderTodayView() {
  const { done, total, percent } = computeTodayProgress();
  const radius = 32;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (percent / 100) * circ;

  const h = ui.todayHorizon;
  const todayDay = getIsoWeekday();
  const horizonTasks = state.tasks.filter((t) => t.horizon === h);
  const scheduledTodayGoals = state.goals.filter((g) => isGoalActiveToday(g));
  const restTodayGoals = state.goals.filter((g) => !isGoalActiveToday(g));
  const selectedDayGoals = state.goals.filter((g) => isGoalScheduledForDay(g, ui.selectedWeekDay));
  const activeGoalsForHorizon = h === 'day'
    ? scheduledTodayGoals
    : h === 'week'
      ? selectedDayGoals
      : state.goals;

  const uniClassesForDay = (state.uniSchedule || [])
    .filter((c) => c.day === (h === 'week' ? ui.selectedWeekDay : todayDay))
    .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

  const today = todayKey();
  const reflection = state.reflections?.[today] || { mood: 0, note: '' };
  const selectedWeekDayInfo = WEEKDAYS.find((w) => w.id === ui.selectedWeekDay) || WEEKDAYS[0];

  return `
    <!-- Daily Progress Ring -->
    <section class="card glass-surface">
      <div class="hero-progress">
        <div class="ring-wrap">
          <svg class="ring-svg" viewBox="0 0 78 78">
            <circle class="ring-track" cx="39" cy="39" r="${radius}"></circle>
            <circle class="ring-fill" cx="39" cy="39" r="${radius}" stroke-dasharray="${circ}" stroke-dashoffset="${offset}"></circle>
          </svg>
          <div class="ring-center">${percent}%</div>
        </div>
        <div class="hero-stats">
          <h2>Фокус дня</h2>
          <p class="tabular">Выполнено ${done} из ${total} шагов по расписанию на сегодня.</p>
        </div>
      </div>
    </section>

    <!-- Horizon Switcher -->
    <div class="segmented" role="tablist">
      ${HORIZONS.map((item) => `
        <button class="seg-btn ${h === item.id ? 'active' : ''}" data-today-horizon="${item.id}">${item.label}</button>
      `).join('')}
    </div>

    ${h === 'week' ? `
      <!-- Weekly Schedule Strip -->
      <section class="card glass-surface">
        <div class="card-header">
          <div>
            <h3 class="card-title">Расписание на неделю</h3>
            <div class="card-meta">Нажмите на день недели, чтобы увидеть запланированные цели</div>
          </div>
        </div>
        <div class="week-strip">
          ${WEEKDAYS.map((w) => {
            const cnt = state.goals.filter((g) => isGoalScheduledForDay(g, w.id)).length;
            const isSel = ui.selectedWeekDay === w.id;
            const isToday = w.id === todayDay;
            return `
              <button class="week-day-btn ${isSel ? 'active' : ''}" data-pick-weekday="${w.id}">
                <span>${w.short}${isToday ? '·' : ''}</span>
                <span class="week-day-count">${cnt}</span>
              </button>
            `;
          }).join('')}
        </div>
      </section>
    ` : ''}

    ${h === 'day' || h === 'week' ? `
      <!-- University Timetable (JKU) for Day/Selected Weekday -->
      <section class="card glass-surface">
        <div class="card-header">
          <div>
            <h3 class="card-title">Пары в универе (JKU)</h3>
            <div class="card-meta">${h === 'day' ? 'Расписание на сегодня' : `Занятия на ${selectedWeekDayInfo.acc}`}</div>
          </div>
          <button class="btn sm" id="openUniImportTodayBtn">${icon('plus')} Импорт</button>
        </div>
        ${uniClassesForDay.length === 0
          ? `<div class="empty-state" style="padding:10px;">На этот день пар нет. Нажмите «Импорт», чтобы загрузить .ics из KUSSS (jku.at), фото или PDF.</div>`
          : `<div class="item-list">
              ${uniClassesForDay.map((c) => `
                <div class="row-item">
                  <span class="tag-pill accent tabular">${esc(c.startTime)}${c.endTime ? `–${esc(c.endTime)}` : ''}</span>
                  <div class="row-main">
                    <div class="row-title">${esc(c.title)}</div>
                    ${c.location ? `<div class="row-sub"><span>Ауд. ${esc(c.location)}</span></div>` : ''}
                  </div>
                  <button class="btn sm" data-uni-to-task="${c.id}">+ Задача</button>
                </div>
              `).join('')}
            </div>`}
      </section>
    ` : ''}

    <!-- Active Steps from Cascading Goals -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">${h === 'day' ? 'Запланировано на сегодня' : h === 'week' ? `План на ${selectedWeekDayInfo.acc}` : h === 'month' ? 'Фокус месяца по целям' : 'Главные цели года'}</h3>
          <div class="card-meta">${h === 'day' ? 'Только цели, стоящие в расписании на этот день недели' : h === 'week' ? 'Цели, распределённые на выбранный день недели' : 'Нажмите на цель, чтобы открыть всю лестницу'}</div>
        </div>
        <button class="btn sm" data-goto="goals">Все цели</button>
      </div>
      ${activeGoalsForHorizon.length === 0
        ? `<div class="empty-state">${h === 'day' ? 'На сегодня целей в расписании нет — день отдыха.' : `На ${selectedWeekDayInfo.acc} цели не назначены.`}</div>`
        : `<div class="item-list">
            ${activeGoalsForHorizon.map((g) => renderGoalCompactStep(g, h)).join('')}
          </div>`}
      ${h === 'day' && restTodayGoals.length > 0 ? `
        <div class="divider" style="margin:12px 0 8px;"></div>
        <div class="card-meta" style="margin-bottom:8px;">Сегодня выходной по расписанию (${restTodayGoals.length}):</div>
        <div class="item-list">
          ${restTodayGoals.map((g) => {
            const sp = getSphere(g.sphereId);
            const st = getGoalActiveStage(g);
            return `
              <div class="row-item rest-day-card">
                <span class="sphere-dot" style="background:${sp.color}"></span>
                <div class="row-main">
                  <div class="row-title">${esc(st.detail)}</div>
                  <div class="row-sub"><span>${esc(g.yearTitle)}</span> · <span>${esc(formatScheduleLabel(g.scheduleDays))}</span></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
    </section>

    ${h === 'day' ? `
      <!-- Daily Rituals -->
      <section class="card glass-surface">
        <div class="card-header">
          <div>
            <h3 class="card-title">Ежедневные ритуалы</h3>
            <div class="card-meta">Сбрасываются автоматически каждый день</div>
          </div>
          <button class="btn sm" id="addRitualBtn">${icon('plus')} Ритуал</button>
        </div>
        <div class="item-list">
          ${(state.rituals?.items || []).map((r) => `
            <div class="row-item">
              <button class="check-circle ${r.done ? 'done' : ''}" data-toggle-ritual="${r.id}" aria-label="Отметить ритуал">
                ${r.done ? icon('check') : ''}
              </button>
              <div class="row-main">
                <div class="row-title ${r.done ? 'done' : ''}">${esc(r.title)}</div>
                <div class="row-sub"><span>${r.period === 'morning' ? 'Утро' : 'Вечер'}</span></div>
              </div>
              <button class="icon-btn sm" data-del-ritual="${r.id}" aria-label="Удалить">${icon('trash')}</button>
            </div>
          `).join('')}
        </div>
      </section>
    ` : ''}

    <!-- Tasks for Selected Horizon -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">План на ${h === 'day' ? 'день' : h === 'week' ? 'неделю' : h === 'month' ? 'месяц' : 'год'}</h3>
          <div class="card-meta tabular">${horizonTasks.filter(t => t.status === 'done').length} из ${horizonTasks.length} готово</div>
        </div>
        <button class="btn sm primary" id="openNewTaskToday">${icon('plus')} Задача</button>
      </div>
      ${horizonTasks.length === 0
        ? `<div class="empty-state">Задач на этот горизонт пока нет.</div>`
        : `<div class="item-list">
            ${horizonTasks.map((t) => renderTaskRow(t)).join('')}
          </div>`}
    </section>

    ${h === 'day' ? `
      <!-- Evening Mini-Reflection -->
      <section class="card glass-surface">
        <div class="card-header">
          <div>
            <h3 class="card-title">Мини-итог дня</h3>
            <div class="card-meta">Оценка дня и одна главная победа</div>
          </div>
        </div>
        <div class="mood-row" style="margin-bottom:10px;">
          ${[1, 2, 3, 4, 5].map((n) => `
            <button class="mood-btn ${reflection.mood === n ? 'active' : ''}" data-mood="${n}">${n}</button>
          `).join('')}
        </div>
        <input id="reflectionInput" class="input" type="text" placeholder="Что сегодня получилось хорошо?" value="${esc(reflection.note)}" />
      </section>
    ` : ''}
  `;
}

function renderGoalCompactStep(goal, horizonView) {
  const sp = getSphere(goal.sphereId);
  const stage = getGoalActiveStage(goal);
  const targets = getStageSetTargets(stage);
  const sets = getGoalSetsForToday(goal);
  const doneSets = sets.filter(Boolean).length;
  const rollover = horizonView === 'day' ? getRolloverInfo(goal) : null;
  const todayActual = goal.actualLogs?.[todayKey()];
  const totalVolume = Array.isArray(todayActual)
    ? todayActual.reduce((a, b) => a + b, 0)
    : sets.reduce((sum, ok, i) => sum + (ok ? targets[i] : 0), 0);
  const targetVolume = targets.reduce((a, b) => a + b, 0);

  if (horizonView === 'month' || horizonView === 'year') {
    const pct = Math.round(((goal.currentStageIndex + 1) / Math.max(goal.stages.length, 1)) * 100);
    return `
      <div class="active-stage-box">
        <div class="goal-top">
          <div>
            <div class="goal-year-label"><span class="sphere-dot" style="background:${sp.color}"></span>${esc(sp.name)} · Ступень ${goal.currentStageIndex + 1} из ${goal.stages.length}</div>
            <div class="row-title">${esc(goal.yearTitle)}</div>
            <div class="row-sub">Сейчас: <strong>${esc(stage.detail)}</strong></div>
          </div>
          <span class="tag-pill accent tabular">${pct}%</span>
        </div>
        <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
      </div>
    `;
  }

  return `
    <div class="active-stage-box">
      <div class="goal-top">
        <div>
          <div class="goal-year-label"><span class="sphere-dot" style="background:${sp.color}"></span>Цель года: ${esc(goal.yearTitle)}</div>
          <div class="row-title">${esc(stage.detail)}</div>
          <div class="row-sub">
            <span>${esc(stage.label)}</span> · <span>${esc(formatScheduleLabel(goal.scheduleDays))}</span>
            ${rollover ? `<span class="tag-pill" style="background:var(--warning-soft);color:var(--warning);">Перенесено с ${esc(rollover.rolledFromShort)}</span>` : ''}
          </div>
        </div>
        <span class="tag-pill ${doneSets === sets.length ? 'success' : 'accent'} tabular">
          ${stage.setLabels ? `${doneSets}/${sets.length}` : `${totalVolume}/${targetVolume} ${esc(stage.unit || '')}`}
        </span>
      </div>
      <div class="sets-row">
        ${sets.map((isDone, idx) => {
          const val = Array.isArray(todayActual) ? todayActual[idx] : targets[idx];
          const lbl = stage.setLabels?.[idx] || `${val}`;
          return `
            <button class="set-btn ${isDone ? 'done' : ''}" data-goal-set="${goal.id}:${idx}">
              ${isDone ? `✓ ${esc(lbl)}` : esc(lbl)}
            </button>
          `;
        }).join('')}
      </div>
      ${!stage.setLabels ? `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <span class="card-meta">${Array.isArray(todayActual) ? `Факт записан: ${todayActual.join(' · ')}` : 'Сделали больше или меньше? Запишите факт'}</span>
          <button class="btn sm" data-log-actual="${goal.id}">Записать факт</button>
        </div>
      ` : ''}
    </div>
  `;
}

function renderTaskRow(t) {
  const sp = getSphere(t.sphereId);
  const done = t.status === 'done';
  return `
    <div class="row-item">
      <button class="check-circle ${done ? 'done' : ''}" data-toggle-task="${t.id}" aria-label="Выполнить задачу">
        ${done ? icon('check') : ''}
      </button>
      <div class="row-main">
        <div class="row-title ${done ? 'done' : ''}">${esc(t.title)}</div>
        <div class="row-sub">
          <span class="sphere-dot" style="background:${sp.color}"></span>
          <span>${esc(sp.name)}</span>
          ${t.status === 'doing' ? `<span class="tag-pill accent">В процессе</span>` : ''}
        </div>
      </div>
      <button class="icon-btn sm" data-del-task="${t.id}" aria-label="Удалить">${icon('trash')}</button>
    </div>
  `;
}

function bindTodayEvents(root) {
  root.querySelectorAll('[data-today-horizon]').forEach((btn) => {
    btn.onclick = () => {
      ui.todayHorizon = btn.dataset.todayHorizon;
      render();
    };
  });
  root.querySelectorAll('[data-pick-weekday]').forEach((btn) => {
    btn.onclick = () => {
      ui.selectedWeekDay = Number(btn.dataset.pickWeekday);
      render();
    };
  });
  root.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.onclick = () => {
      ui.tab = btn.dataset.goto;
      render();
    };
  });
  root.querySelectorAll('[data-goal-set]').forEach((btn) => {
    btn.onclick = () => {
      const [gid, idxStr] = btn.dataset.goalSet.split(':');
      toggleGoalSet(gid, Number(idxStr));
    };
  });
  root.querySelectorAll('[data-log-actual]').forEach((btn) => {
    btn.onclick = () => openLogActualModal(btn.dataset.logActual);
  });
  const uniImportToday = root.querySelector('#openUniImportTodayBtn');
  if (uniImportToday) uniImportToday.onclick = openUniImportModal;
  root.querySelectorAll('[data-uni-to-task]').forEach((btn) => {
    btn.onclick = () => {
      const cls = (state.uniSchedule || []).find((c) => c.id === btn.dataset.uniToTask);
      if (!cls) return;
      state.tasks.unshift({
        id: uid('t'),
        title: `Универ (${cls.title}): подготовиться / разобрать материал`,
        sphereId: 'sp_uni',
        horizon: 'day',
        status: 'todo',
        priority: 'normal',
        createdAt: todayKey()
      });
      showToast(`Задача по паре «${cls.title}» добавлена`);
      persist();
    };
  });

  root.querySelectorAll('[data-toggle-goal-day]').forEach((btn) => {
    btn.onclick = () => {
      const [gid, dayStr] = btn.dataset.toggleGoalDay.split(':');
      const day = Number(dayStr);
      const g = state.goals.find((x) => x.id === gid);
      if (!g) return;
      const set = new Set(Array.isArray(g.scheduleDays) ? g.scheduleDays : []);
      if (set.has(day)) set.delete(day);
      else set.add(day);
      g.scheduleDays = [...set].sort((a, b) => a - b);
      persist();
    };
  });
  root.querySelectorAll('[data-toggle-ritual]').forEach((btn) => {
    btn.onclick = () => {
      const r = state.rituals.items.find((x) => x.id === btn.dataset.toggleRitual);
      if (r) {
        r.done = !r.done;
        persist();
      }
    };
  });
  root.querySelectorAll('[data-del-ritual]').forEach((btn) => {
    btn.onclick = () => {
      state.rituals.items = state.rituals.items.filter((x) => x.id !== btn.dataset.delRitual);
      persist();
    };
  });
  const addRitualBtn = root.querySelector('#addRitualBtn');
  if (addRitualBtn) addRitualBtn.onclick = openNewRitualModal;

  const newTaskBtn = root.querySelector('#openNewTaskToday');
  if (newTaskBtn) newTaskBtn.onclick = () => openNewTaskModal(ui.todayHorizon);

  bindTaskRowActions(root);

  root.querySelectorAll('[data-mood]').forEach((btn) => {
    btn.onclick = () => {
      const today = todayKey();
      state.reflections = state.reflections || {};
      state.reflections[today] = { ...(state.reflections[today] || {}), mood: Number(btn.dataset.mood) };
      persist();
    };
  });

  const reflInput = root.querySelector('#reflectionInput');
  if (reflInput) {
    reflInput.onchange = () => {
      const today = todayKey();
      state.reflections = state.reflections || {};
      state.reflections[today] = { ...(state.reflections[today] || {}), note: reflInput.value.trim() };
      persist(true);
      showToast('Итог дня сохранён');
    };
  }
}

function toggleGoalSet(goalId, setIndex) {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return;
  const today = todayKey();
  const arr = getGoalSetsForToday(goal);
  arr[setIndex] = !arr[setIndex];
  goal.dailyProgress[today] = arr;
  persist();
}

// =========================================================
// VIEW 2: CASCADING GOALS + HABIT HEATMAP + AI DECOMPOSITION
// =========================================================
function renderGoalsView() {
  const heatmapDays = buildLast28Days();
  const streak = computeStreak();

  return `
    <!-- Actions Bar -->
    <div style="display:flex; gap:8px; flex-wrap:wrap;">
      <button class="btn primary" id="openAiGoalBtn" style="flex:1;">${icon('sparkle')} ИИ-разбор цели</button>
      <button class="btn" id="openManualGoalBtn" style="flex:1;">${icon('plus')} Новая цель</button>
    </div>

    <!-- Habit Activity Heatmap -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">Календарь регулярности</h3>
          <div class="card-meta">Последние 28 дней · Серия: <strong class="tabular">${streak} дн.</strong></div>
        </div>
      </div>
      <div class="heatmap-grid">
        ${heatmapDays.map((d) => `<div class="heat-cell ${d.level ? `l${d.level}` : ''}" title="${d.key}"></div>`).join('')}
      </div>
    </section>

    <!-- Goal Ladders -->
    ${state.goals.map((g) => renderGoalLadderCard(g)).join('')}
  `;
}

function renderGoalLadderCard(goal) {
  const sp = getSphere(goal.sphereId);
  const stage = getGoalActiveStage(goal);
  const sets = getGoalSetsForToday(goal);
  const doneSets = sets.filter(Boolean).length;
  const pct = Math.round(((goal.currentStageIndex + 1) / Math.max(goal.stages.length, 1)) * 100);
  const expanded = ui.expandedGoalIds.has(goal.id);
  const isLastStage = goal.currentStageIndex >= goal.stages.length - 1;

  return `
    <section class="card glass-surface goal-card">
      <div class="goal-top">
        <div>
          <div class="goal-year-label">
            <span class="sphere-dot" style="background:${sp.color}"></span>
            <span>${esc(sp.name)} · Цель года</span>
          </div>
          <h3 class="goal-title">${esc(goal.yearTitle)}</h3>
        </div>
        <button class="icon-btn sm" data-del-goal="${goal.id}" aria-label="Удалить цель">${icon('trash')}</button>
      </div>

      <div>
        <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--text-muted); margin-bottom:6px;">
          <span>Ступень ${goal.currentStageIndex + 1} из ${goal.stages.length}</span>
          <span class="tabular">${pct}% пути</span>
        </div>
        <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
      </div>

      <!-- Interactive Weekday Schedule -->
      <div style="display:flex; flex-direction:column; gap:6px;">
        <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; color:var(--text-muted);">
          <span>Расписание по дням</span>
          <span style="color:var(--text); font-weight:600;">${esc(formatScheduleLabel(goal.scheduleDays))}</span>
        </div>
        <div class="weekday-row">
          ${WEEKDAYS.map((w) => {
            const active = isGoalScheduledForDay(goal, w.id);
            const isToday = w.id === getIsoWeekday();
            return `
              <button class="day-pill ${active ? 'active' : ''} ${isToday ? 'today-mark' : ''}" data-toggle-goal-day="${goal.id}:${w.id}" title="${w.full}">
                ${w.short}
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Current Active Step -->
      <div class="active-stage-box">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <div>
            <div style="font-size:11.5px; color:var(--accent); font-weight:650;">Текущий шаг (${stage.cadence === 'week' ? 'на неделю' : 'на день'})</div>
            <div style="font-size:14px; font-weight:650; margin-top:2px;">${esc(stage.detail)}</div>
          </div>
          <span class="tag-pill ${doneSets === sets.length ? 'success' : 'accent'} tabular">${doneSets}/${sets.length}</span>
        </div>
        <div class="sets-row">
          ${sets.map((isDone, idx) => {
            const targets = getStageSetTargets(stage);
            const lbl = stage.setLabels?.[idx] || `${targets[idx]}`;
            return `
              <button class="set-btn ${isDone ? 'done' : ''}" data-goal-set="${goal.id}:${idx}">
                ${isDone ? `✓ ${esc(lbl)}` : esc(lbl)}
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        ${!stage.setLabels ? `<button class="btn sm" data-log-actual="${goal.id}">Записать факт</button>` : ''}
        <button class="btn sm success" data-level-up="${goal.id}" style="flex:1;">
          ${icon('arrowUp')} ${isLastStage ? 'Усилить результат (+1)' : 'Повысить уровень'}
        </button>
        <button class="btn sm" data-toggle-ladder="${goal.id}">
          ${expanded ? 'Скрыть ступени' : `Лестница (${goal.stages.length})`}
        </button>
      </div>

      ${expanded ? `
        <div class="ladder-steps">
          ${goal.stages.map((st, idx) => {
            const cls = idx < goal.currentStageIndex ? 'passed' : idx === goal.currentStageIndex ? 'current' : '';
            return `
              <div class="ladder-step ${cls}" data-select-stage="${goal.id}:${idx}" style="cursor:pointer;">
                <div>
                  <div>${idx < goal.currentStageIndex ? '✓ ' : idx === goal.currentStageIndex ? '→ ' : ''}${esc(st.label)}</div>
                  <div style="font-size:12px; opacity:0.8;">${esc(st.detail)}</div>
                </div>
                <span class="tag-pill">${st.cadence === 'week' ? 'нед' : 'день'}</span>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
    </section>
  `;
}

function buildLast28Days() {
  const out = [];
  const now = new Date();
  for (let i = 27; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ key, level: state.habitLog?.[key] || 0 });
  }
  return out;
}

function computeStreak() {
  let count = 0;
  const now = new Date();
  for (let i = 0; i < 365; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if ((state.habitLog?.[key] || 0) > 0) count++;
    else break;
  }
  return count;
}

function bindGoalsEvents(root) {
  root.querySelector('#openAiGoalBtn').onclick = openAiGoalModal;
  root.querySelector('#openManualGoalBtn').onclick = openManualGoalModal;

  root.querySelectorAll('[data-goal-set]').forEach((btn) => {
    btn.onclick = () => {
      const [gid, idxStr] = btn.dataset.goalSet.split(':');
      toggleGoalSet(gid, Number(idxStr));
    };
  });
  root.querySelectorAll('[data-log-actual]').forEach((btn) => {
    btn.onclick = () => openLogActualModal(btn.dataset.logActual);
  });
  const uniImportToday = root.querySelector('#openUniImportTodayBtn');
  if (uniImportToday) uniImportToday.onclick = openUniImportModal;
  root.querySelectorAll('[data-uni-to-task]').forEach((btn) => {
    btn.onclick = () => {
      const cls = (state.uniSchedule || []).find((c) => c.id === btn.dataset.uniToTask);
      if (!cls) return;
      state.tasks.unshift({
        id: uid('t'),
        title: `Универ (${cls.title}): подготовиться / разобрать материал`,
        sphereId: 'sp_uni',
        horizon: 'day',
        status: 'todo',
        priority: 'normal',
        createdAt: todayKey()
      });
      showToast(`Задача по паре «${cls.title}» добавлена`);
      persist();
    };
  });

  root.querySelectorAll('[data-toggle-goal-day]').forEach((btn) => {
    btn.onclick = () => {
      const [gid, dayStr] = btn.dataset.toggleGoalDay.split(':');
      const day = Number(dayStr);
      const g = state.goals.find((x) => x.id === gid);
      if (!g) return;
      const set = new Set(Array.isArray(g.scheduleDays) ? g.scheduleDays : []);
      if (set.has(day)) set.delete(day);
      else set.add(day);
      g.scheduleDays = [...set].sort((a, b) => a - b);
      persist();
    };
  });

  root.querySelectorAll('[data-level-up]').forEach((btn) => {
    btn.onclick = () => {
      const g = state.goals.find((x) => x.id === btn.dataset.levelUp);
      if (!g) return;
      const today = todayKey();
      if (g.currentStageIndex < g.stages.length - 1) {
        g.currentStageIndex += 1;
        const next = getGoalActiveStage(g);
        g.dailyProgress[today] = Array.from({ length: Math.max(1, next.sets || 1) }, () => false);
        g.levelHistory = g.levelHistory || [];
        g.levelHistory.push({ date: today, note: `Переход на ступень: ${next.detail}` });
        showToast(`Уровень повышен: ${next.detail}`);
      } else {
        const last = getGoalActiveStage(g);
        const newReps = (Number(last.reps) || 1) + 1;
        const newStage = {
          id: uid('st'),
          label: `Уровень + (${today})`,
          detail: `${last.sets} × ${newReps} ${last.unit || 'раз'}`,
          cadence: last.cadence,
          sets: last.sets,
          reps: newReps,
          unit: last.unit || 'раз'
        };
        g.stages.push(newStage);
        g.currentStageIndex = g.stages.length - 1;
        g.dailyProgress[today] = Array.from({ length: Math.max(1, newStage.sets) }, () => false);
        showToast(`Новая планка: ${newStage.detail}`);
      }
      persist();
    };
  });

  root.querySelectorAll('[data-toggle-ladder]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.toggleLadder;
      if (ui.expandedGoalIds.has(id)) ui.expandedGoalIds.delete(id);
      else ui.expandedGoalIds.add(id);
      render();
    };
  });

  root.querySelectorAll('[data-select-stage]').forEach((el) => {
    el.onclick = () => {
      const [gid, idxStr] = el.dataset.selectStage.split(':');
      const g = state.goals.find((x) => x.id === gid);
      if (!g) return;
      g.currentStageIndex = Number(idxStr);
      const st = getGoalActiveStage(g);
      g.dailyProgress[todayKey()] = Array.from({ length: Math.max(1, st.sets || 1) }, () => false);
      showToast(`Активная ступень: ${st.label}`);
      persist();
    };
  });

  root.querySelectorAll('[data-del-goal]').forEach((btn) => {
    btn.onclick = () => {
      state.goals = state.goals.filter((g) => g.id !== btn.dataset.delGoal);
      showToast('Цель удалена');
      persist();
    };
  });
}

// =========================================================
// VIEW 3: SPHERES & KANBAN
// =========================================================
function renderSpheresView() {
  const filteredTasks = state.tasks.filter((t) => {
    const okH = ui.sphereHorizon === 'all' || t.horizon === ui.sphereHorizon;
    const okS = ui.sphereFilter === 'all' || t.sphereId === ui.sphereFilter;
    return okH && okS;
  });

  return `
    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
      <div class="segmented" style="flex:1; min-width:180px;">
        <button class="seg-btn ${ui.sphereView === 'list' ? 'active' : ''}" data-sview="list">По сферам</button>
        <button class="seg-btn ${ui.sphereView === 'kanban' ? 'active' : ''}" data-sview="kanban">Канбан</button>
      </div>
      <button class="btn sm" id="addSphereBtn">${icon('plus')} Сфера</button>
      <button class="btn sm primary" id="addTaskSphereBtn">${icon('plus')} Задача</button>
    </div>

    <!-- Horizon filter -->
    <div class="segmented">
      <button class="seg-btn ${ui.sphereHorizon === 'all' ? 'active' : ''}" data-shorizon="all">Все</button>
      ${HORIZONS.map((h) => `
        <button class="seg-btn ${ui.sphereHorizon === h.id ? 'active' : ''}" data-shorizon="${h.id}">${h.label}</button>
      `).join('')}
    </div>

    <!-- Sphere filter chips -->
    <div class="chip-wrap">
      <button class="chip-btn" data-sfilter="all" style="${ui.sphereFilter === 'all' ? 'background:var(--accent-soft);border-color:var(--accent);color:var(--accent);' : ''}">Все сферы</button>
      ${state.spheres.map((sp) => `
        <button class="chip-btn" data-sfilter="${sp.id}" style="${ui.sphereFilter === sp.id ? 'background:var(--accent-soft);border-color:var(--accent);color:var(--accent);' : ''}">
          <span class="sphere-dot" style="background:${sp.color}"></span>
          ${esc(sp.name)}
        </button>
      `).join('')}
    </div>

    ${ui.sphereView === 'kanban'
      ? renderKanbanBoard(filteredTasks)
      : renderSphereGroupedList(filteredTasks)}
  `;
}

function renderSphereGroupedList(tasks) {
  const spheresToShow = ui.sphereFilter === 'all'
    ? state.spheres
    : state.spheres.filter((s) => s.id === ui.sphereFilter);

  return spheresToShow.map((sp) => {
    const spTasks = tasks.filter((t) => t.sphereId === sp.id);
    const spGoals = state.goals.filter((g) => g.sphereId === sp.id);
    return `
      <section class="card glass-surface">
        <div class="card-header">
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="sphere-dot" style="background:${sp.color}; width:10px; height:10px;"></span>
            <h3 class="card-title">${esc(sp.name)}</h3>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            ${sp.id === 'sp_uni' ? `<button class="btn sm" data-open-uni-import="1">Импорт JKU / Фото</button>` : ''}
            <span class="card-meta tabular">${spGoals.length} цел. · ${spTasks.length} зад.</span>
          </div>
        </div>

        ${spGoals.length > 0 ? `
          <div class="item-list" style="margin-bottom:10px;">
            ${spGoals.map((g) => {
              const st = getGoalActiveStage(g);
              return `
                <div class="row-item" style="background:var(--accent-soft); border-color:transparent;">
                  <div class="row-main">
                    <div class="row-title">${esc(g.yearTitle)}</div>
                    <div class="row-sub">Активный шаг: <strong>${esc(st.detail)}</strong></div>
                  </div>
                  <button class="btn sm" data-goto-goals="1">Открыть</button>
                </div>
              `;
            }).join('')}
          </div>
        ` : ''}

        ${spTasks.length === 0
          ? `<div class="empty-state" style="padding:10px;">В этой сфере пока нет задач для выбранного горизонта.</div>`
          : `<div class="item-list">${spTasks.map((t) => renderTaskRow(t)).join('')}</div>`}
      </section>
    `;
  }).join('');
}

function renderKanbanBoard(tasks) {
  const cols = [
    { id: 'todo', title: 'К выполнению' },
    { id: 'doing', title: 'В процессе' },
    { id: 'done', title: 'Готово' }
  ];

  return `
    <div class="kanban-grid">
      ${cols.map((col) => {
        const list = tasks.filter((t) => t.status === col.id);
        return `
          <div class="kanban-col glass-surface" data-kanban-col="${col.id}">
            <div class="card-header" style="margin-bottom:4px;">
              <h3 class="card-title" style="font-size:14px;">${col.title}</h3>
              <span class="tag-pill tabular">${list.length}</span>
            </div>
            ${list.length === 0
              ? `<div class="empty-state" style="padding:14px 6px;">Пусто</div>`
              : list.map((t) => {
                  const sp = getSphere(t.sphereId);
                  const hLabel = HORIZONS.find((x) => x.id === t.horizon)?.label || '';
                  return `
                    <div class="kanban-card" draggable="true" data-drag-task="${t.id}">
                      <div class="row-title ${t.status === 'done' ? 'done' : ''}">${esc(t.title)}</div>
                      <div class="row-sub">
                        <span class="sphere-dot" style="background:${sp.color}"></span>
                        <span>${esc(sp.name)}</span>
                        <span class="tag-pill">${hLabel}</span>
                      </div>
                      <div class="kanban-actions">
                        <div style="display:flex; gap:4px;">
                          ${col.id !== 'todo' ? `<button class="btn sm" data-move-task="${t.id}:${col.id === 'done' ? 'doing' : 'todo'}">←</button>` : ''}
                          ${col.id !== 'done' ? `<button class="btn sm" data-move-task="${t.id}:${col.id === 'todo' ? 'doing' : 'done'}">→</button>` : ''}
                        </div>
                        <button class="icon-btn sm" data-del-task="${t.id}" aria-label="Удалить">${icon('trash')}</button>
                      </div>
                    </div>
                  `;
                }).join('')}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function bindSpheresEvents(root) {
  root.querySelectorAll('[data-sview]').forEach((btn) => {
    btn.onclick = () => {
      ui.sphereView = btn.dataset.sview;
      render();
    };
  });
  root.querySelectorAll('[data-shorizon]').forEach((btn) => {
    btn.onclick = () => {
      ui.sphereHorizon = btn.dataset.shorizon;
      render();
    };
  });
  root.querySelectorAll('[data-sfilter]').forEach((btn) => {
    btn.onclick = () => {
      ui.sphereFilter = btn.dataset.sfilter;
      render();
    };
  });
  root.querySelector('#addSphereBtn').onclick = openNewSphereModal;
  root.querySelector('#addTaskSphereBtn').onclick = () => openNewTaskModal(ui.sphereHorizon === 'all' ? 'day' : ui.sphereHorizon);

  root.querySelectorAll('[data-goto-goals]').forEach((btn) => {
    btn.onclick = () => {
      ui.tab = 'goals';
      render();
    };
  });
  root.querySelectorAll('[data-open-uni-import]').forEach((btn) => {
    btn.onclick = openUniImportModal;
  });

  bindTaskRowActions(root);

  // Kanban quick move buttons (touch-friendly for iPhone XR)
  root.querySelectorAll('[data-move-task]').forEach((btn) => {
    btn.onclick = () => {
      const [id, nextStatus] = btn.dataset.moveTask.split(':');
      const task = state.tasks.find((t) => t.id === id);
      if (task) {
        task.status = nextStatus;
        persist();
      }
    };
  });

  // Kanban desktop Drag & Drop
  let draggedId = null;
  root.querySelectorAll('[data-drag-task]').forEach((card) => {
    card.addEventListener('dragstart', () => {
      draggedId = card.dataset.dragTask;
    });
  });
  root.querySelectorAll('[data-kanban-col]').forEach((col) => {
    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      col.classList.add('drag-over');
    });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      if (!draggedId) return;
      const task = state.tasks.find((t) => t.id === draggedId);
      if (task) {
        task.status = col.dataset.kanbanCol;
        draggedId = null;
        persist();
      }
    });
  });
}

function bindTaskRowActions(root) {
  root.querySelectorAll('[data-toggle-task]').forEach((btn) => {
    btn.onclick = () => {
      const task = state.tasks.find((t) => t.id === btn.dataset.toggleTask);
      if (!task) return;
      task.status = task.status === 'done' ? 'todo' : 'done';
      persist();
    };
  });
  root.querySelectorAll('[data-del-task]').forEach((btn) => {
    btn.onclick = () => {
      state.tasks = state.tasks.filter((t) => t.id !== btn.dataset.delTask);
      persist();
    };
  });
}

// =========================================================
// VIEW 4: REUSABLE SHOPPING & CHECKLISTS
// =========================================================
function renderShoppingView() {
  return `
    <div class="segmented">
      <button class="seg-btn ${ui.listsSubTab === 'shopping' ? 'active' : ''}" data-list-tab="shopping">Покупки</button>
      <button class="seg-btn ${ui.listsSubTab === 'checklists' ? 'active' : ''}" data-list-tab="checklists">Чек-листы</button>
    </div>

    ${ui.listsSubTab === 'shopping' ? renderShoppingPanel() : renderChecklistsPanel()}
  `;
}

function renderShoppingPanel() {
  const active = state.shopping.filter((i) => i.active);
  const catalog = state.shopping.filter((i) => !i.active);

  // Group active items by category
  const grouped = {};
  active.forEach((item) => {
    const cat = item.category || 'Продукты';
    grouped[cat] = grouped[cat] || [];
    grouped[cat].push(item);
  });

  return `
    <!-- Quick Add Shopping Item -->
    <section class="card glass-surface">
      <form id="addShopForm" style="display:flex; flex-direction:column; gap:8px;">
        <div class="inline-add">
          <input id="shopNameInput" class="input" type="text" placeholder="Добавить товар (напр. Творог)" required />
          <button class="btn primary" type="submit">${icon('plus')}</button>
        </div>
        <div class="chip-wrap" id="shopCatPicker">
          ${['Продукты', 'Дом', 'Аптека', 'Другое'].map((c, idx) => `
            <label class="chip-btn" style="padding:5px 10px; font-size:12px;">
              <input type="radio" name="shopCat" value="${c}" ${idx === 0 ? 'checked' : ''} style="margin:0 4px 0 0;" />
              ${c}
            </label>
          `).join('')}
        </div>
      </form>
    </section>

    <!-- Active Shopping List -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">Актуальные покупки</h3>
          <div class="card-meta">Нажмите на кружок, когда купите — товар вернётся в каталог ниже</div>
        </div>
        <span class="tag-pill accent tabular">${active.length}</span>
      </div>
      ${active.length === 0
        ? `<div class="empty-state">Список актуальных покупок пуст. Нажмите на нужные товары в блоке «Часто покупаю» ниже.</div>`
        : Object.entries(grouped).map(([cat, items]) => `
            <div class="section-label" style="margin:8px 0 6px;">${esc(cat)}</div>
            <div class="item-list" style="margin-bottom:8px;">
              ${items.map((item) => `
                <div class="row-item">
                  <button class="check-circle" data-mark-bought="${item.id}" aria-label="Отметить купленным"></button>
                  <div class="row-main"><div class="row-title">${esc(item.name)}</div></div>
                  <button class="icon-btn sm" data-del-shop="${item.id}" aria-label="Удалить навсегда">${icon('trash')}</button>
                </div>
              `).join('')}
            </div>
          `).join('')}
    </section>

    <!-- Reusable Catalog -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">Часто покупаю · вернуть в 1 тап</h3>
          <div class="card-meta">Нажмите на товар, чтобы снова сделать его актуальным</div>
        </div>
      </div>
      ${catalog.length === 0
        ? `<div class="empty-state">Все товары сейчас в актуальном списке.</div>`
        : `<div class="chip-wrap">
            ${catalog.map((item) => `
              <button class="chip-btn" data-reactivate-shop="${item.id}">
                + ${esc(item.name)}
              </button>
            `).join('')}
          </div>`}
    </section>
  `;
}

function renderChecklistsPanel() {
  return `
    <div style="display:flex; justify-content:flex-end;">
      <button class="btn primary sm" id="newChecklistBtn">${icon('plus')} Новый чек-лист</button>
    </div>

    ${state.checklists.map((cl) => {
      const done = cl.items.filter((i) => i.done).length;
      return `
        <section class="card glass-surface">
          <div class="card-header">
            <div>
              <h3 class="card-title">${esc(cl.title)}</h3>
              <div class="card-meta tabular">${done} из ${cl.items.length} отмечено</div>
            </div>
            <div style="display:flex; gap:6px;">
              <button class="btn sm" data-reset-cl="${cl.id}" title="Сбросить галочки">${icon('refresh')} Сброс</button>
              <button class="icon-btn sm" data-del-cl="${cl.id}" aria-label="Удалить">${icon('trash')}</button>
            </div>
          </div>
          <div class="item-list" style="margin-bottom:10px;">
            ${cl.items.map((it) => `
              <div class="row-item">
                <button class="check-circle ${it.done ? 'done' : ''}" data-toggle-cli="${cl.id}:${it.id}">
                  ${it.done ? icon('check') : ''}
                </button>
                <div class="row-main"><div class="row-title ${it.done ? 'done' : ''}">${esc(it.text)}</div></div>
                <button class="icon-btn sm" data-del-cli="${cl.id}:${it.id}">${icon('x')}</button>
              </div>
            `).join('')}
          </div>
          <form class="inline-add" data-add-cli-form="${cl.id}">
            <input class="input" type="text" placeholder="Добавить пункт..." required />
            <button class="btn sm" type="submit">${icon('plus')}</button>
          </form>
        </section>
      `;
    }).join('')}
  `;
}

function bindShoppingEvents(root) {
  root.querySelectorAll('[data-list-tab]').forEach((btn) => {
    btn.onclick = () => {
      ui.listsSubTab = btn.dataset.listTab;
      render();
    };
  });

  const shopForm = root.querySelector('#addShopForm');
  if (shopForm) {
    shopForm.onsubmit = (e) => {
      e.preventDefault();
      const input = root.querySelector('#shopNameInput');
      const name = input.value.trim();
      if (!name) return;
      const cat = shopForm.querySelector('input[name="shopCat"]:checked')?.value || 'Продукты';
      const existing = state.shopping.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        existing.active = true;
        existing.category = cat;
      } else {
        state.shopping.unshift({ id: uid('sh'), name, category: cat, active: true });
      }
      input.value = '';
      persist();
    };
  }

  root.querySelectorAll('[data-mark-bought]').forEach((btn) => {
    btn.onclick = () => {
      const item = state.shopping.find((x) => x.id === btn.dataset.markBought);
      if (item) {
        item.active = false;
        showToast(`«${item.name}» перенесено в «Часто покупаю»`);
        persist();
      }
    };
  });

  root.querySelectorAll('[data-reactivate-shop]').forEach((btn) => {
    btn.onclick = () => {
      const item = state.shopping.find((x) => x.id === btn.dataset.reactivateShop);
      if (item) {
        item.active = true;
        persist();
      }
    };
  });

  root.querySelectorAll('[data-del-shop]').forEach((btn) => {
    btn.onclick = () => {
      state.shopping = state.shopping.filter((x) => x.id !== btn.dataset.delShop);
      persist();
    };
  });

  // Checklists events
  const newClBtn = root.querySelector('#newChecklistBtn');
  if (newClBtn) newClBtn.onclick = openNewChecklistModal;

  root.querySelectorAll('[data-reset-cl]').forEach((btn) => {
    btn.onclick = () => {
      const cl = state.checklists.find((x) => x.id === btn.dataset.resetCl);
      if (cl) {
        cl.items.forEach((i) => { i.done = false; });
        showToast('Галочки сброшены — список готов к использованию');
        persist();
      }
    };
  });

  root.querySelectorAll('[data-del-cl]').forEach((btn) => {
    btn.onclick = () => {
      state.checklists = state.checklists.filter((x) => x.id !== btn.dataset.delCl);
      persist();
    };
  });

  root.querySelectorAll('[data-toggle-cli]').forEach((btn) => {
    btn.onclick = () => {
      const [cid, iid] = btn.dataset.toggleCli.split(':');
      const cl = state.checklists.find((x) => x.id === cid);
      const it = cl?.items.find((x) => x.id === iid);
      if (it) {
        it.done = !it.done;
        persist();
      }
    };
  });

  root.querySelectorAll('[data-del-cli]').forEach((btn) => {
    btn.onclick = () => {
      const [cid, iid] = btn.dataset.delCli.split(':');
      const cl = state.checklists.find((x) => x.id === cid);
      if (cl) {
        cl.items = cl.items.filter((x) => x.id !== iid);
        persist();
      }
    };
  });

  root.querySelectorAll('[data-add-cli-form]').forEach((form) => {
    form.onsubmit = (e) => {
      e.preventDefault();
      const cl = state.checklists.find((x) => x.id === form.dataset.addCliForm);
      const input = form.querySelector('input');
      const text = input.value.trim();
      if (cl && text) {
        cl.items.push({ id: uid('cli'), text, done: false });
        input.value = '';
        persist();
      }
    };
  });
}

// =========================================================
// VIEW 5: SETTINGS (Themes, Wallpaper, Gemini AI, GitHub Gist Sync, Backup)
// =========================================================
function renderSettingsView() {
  const s = state.settings;
  const lastSync = s.lastSyncAt ? new Date(s.lastSyncAt).toLocaleString('ru-RU') : 'ещё не выполнялась';

  return `
    <!-- Themes & Custom Wallpaper -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">Оформление и обои</h3>
          <div class="card-meta">Выберите стиль стекла или загрузите своё фото на фон</div>
        </div>
      </div>
      <div class="theme-grid" style="margin-bottom:14px;">
        ${THEMES.map((t) => `
          <button class="theme-swatch ${s.theme === t.id ? 'active' : ''}" data-pick-theme="${t.id}">
            <span class="swatch-preview" style="background:${t.swatch}"></span>
            <span style="font-size:12px; font-weight:600;">${t.name}</span>
          </button>
        `).join('')}
      </div>

      <div class="divider"></div>
      <div style="display:flex; flex-direction:column; gap:10px; margin-top:10px;">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <label class="btn sm" style="cursor:pointer;">
            Загрузить фото на фон
            <input id="wallpaperFile" type="file" accept="image/*" hidden />
          </label>
          ${s.hasCustomWallpaper ? `<button class="btn sm danger" id="clearWallpaperBtn">Убрать фото</button>` : ''}
        </div>
        ${s.hasCustomWallpaper ? `
          <div class="field">
            <label class="field-label">Размытие фона (${s.wallpaperBlur ?? 14}px)</label>
            <input id="blurRange" type="range" min="0" max="28" value="${s.wallpaperBlur ?? 14}" />
          </div>
        ` : ''}
      </div>
    </section>

    <!-- Gemini AI Settings -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">ИИ-помощник (Gemini API)</h3>
          <div class="card-meta">Для декомпозиции целей в лестницу и расшифровки голоса. Ключ хранится только на этом устройстве.</div>
        </div>
      </div>
      <div class="field" style="margin-bottom:10px;">
        <label class="field-label">Gemini API Key</label>
        <input id="geminiKeyInput" class="input" type="password" placeholder="AIza..." value="${esc(s.geminiApiKey || '')}" />
      </div>
      <button class="btn sm primary" id="saveGeminiBtn">Сохранить ключ</button>
    </section>

    <!-- GitHub Gist Private Sync -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">Синхронизация iPhone ↔ MacBook</h3>
          <div class="card-meta">Через ваш приватный GitHub Gist · Последняя: ${esc(lastSync)}</div>
        </div>
      </div>
      <div class="field" style="margin-bottom:10px;">
        <label class="field-label">GitHub Personal Access Token (достаточно права gist)</label>
        <input id="ghTokenInput" class="input" type="password" placeholder="ghp_... или github_pat_..." value="${esc(s.githubToken || '')}" />
      </div>
      ${s.gistId ? `<div class="card-meta" style="margin-bottom:10px;">Gist ID: <code>${esc(s.gistId)}</code></div>` : ''}
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn sm primary" id="syncAutoBtn">${icon('cloud')} Синхронизировать</button>
        <button class="btn sm" id="syncPushBtn">Отправить в облако</button>
        <button class="btn sm" id="syncPullBtn">Загрузить из облака</button>
      </div>
    </section>

    <!-- Offline Backup -->
    <section class="card glass-surface">
      <div class="card-header">
        <div>
          <h3 class="card-title">Локальная резервная копия</h3>
          <div class="card-meta">Все данные хранятся оффлайн в памяти телефона (IndexedDB)</div>
        </div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn sm" id="exportJsonBtn">Скачать бэкап (JSON)</button>
        <label class="btn sm" style="cursor:pointer;">
          Восстановить из JSON
          <input id="importJsonFile" type="file" accept="application/json" hidden />
        </label>
      </div>
    </section>

    <!-- iPhone XR Install Tip -->
    <section class="card glass-surface">
      <h3 class="card-title" style="margin-bottom:6px;">Установка на iPhone XR</h3>
      <p class="card-meta" style="line-height:1.5; margin:0;">
        Откройте ссылку GitHub Pages в <strong>Safari</strong> → нажмите кнопку <strong>«Поделиться»</strong> внизу экрана → выберите <strong>«На экран Домой»</strong>. После первого открытия приложение кэшируется и работает полностью оффлайн, даже в авиарежиме.
      </p>
    </section>
  `;
}

function bindSettingsEvents(root) {
  root.querySelectorAll('[data-pick-theme]').forEach((btn) => {
    btn.onclick = async () => {
      state.settings.theme = btn.dataset.pickTheme;
      await applyThemeAndWallpaper();
      persist();
    };
  });

  const wpFile = root.querySelector('#wallpaperFile');
  if (wpFile) {
    wpFile.onchange = () => {
      const file = wpFile.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        await saveWallpaper(String(reader.result));
        state.settings.hasCustomWallpaper = true;
        await applyThemeAndWallpaper();
        showToast('Фото-фон установлен');
        persist();
      };
      reader.readAsDataURL(file);
    };
  }

  const clearWp = root.querySelector('#clearWallpaperBtn');
  if (clearWp) {
    clearWp.onclick = async () => {
      await saveWallpaper('');
      state.settings.hasCustomWallpaper = false;
      await applyThemeAndWallpaper();
      showToast('Обои сброшены');
      persist();
    };
  }

  const blurRange = root.querySelector('#blurRange');
  if (blurRange) {
    blurRange.oninput = () => {
      state.settings.wallpaperBlur = Number(blurRange.value);
      document.documentElement.style.setProperty('--wallpaper-blur', `${state.settings.wallpaperBlur}px`);
    };
    blurRange.onchange = () => persist(true);
  }

  root.querySelector('#saveGeminiBtn').onclick = () => {
    state.settings.geminiApiKey = root.querySelector('#geminiKeyInput').value.trim();
    showToast('Gemini API Key сохранён локально');
    persist(true);
  };

  const runSync = async (mode) => {
    const token = root.querySelector('#ghTokenInput').value.trim();
    state.settings.githubToken = token;
    await persist(true);
    const pill = document.getElementById('syncStatusPill');
    pill.textContent = 'Синхронизация...';
    pill.className = 'status-pill';
    pill.hidden = false;
    try {
      const res = await syncWithGist(state, mode);
      state = normalizeState(res.state);
      await saveState(state);
      await applyThemeAndWallpaper();
      pill.textContent = res.action === 'pulled' ? 'Обновлено из облака' : 'Сохранено в облако';
      pill.className = 'status-pill ok';
      showToast(res.action === 'pulled' ? 'Данные загружены из приватного Gist' : 'Данные отправлены в приватный Gist');
      render();
    } catch (err) {
      pill.textContent = 'Ошибка синхронизации';
      pill.className = 'status-pill warn';
      showToast(err.message || 'Ошибка синхронизации');
    }
  };

  root.querySelector('#syncAutoBtn').onclick = () => runSync('auto');
  root.querySelector('#syncPushBtn').onclick = () => runSync('push');
  root.querySelector('#syncPullBtn').onclick = () => runSync('pull');

  root.querySelector('#exportJsonBtn').onclick = () => {
    const copy = structuredClone(state);
    copy.settings.geminiApiKey = '';
    copy.settings.githubToken = '';
    const blob = new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ya-2-0-backup-${todayKey()}.json`;
    a.click();
    showToast('Файл бэкапа скачан');
  };

  const importFile = root.querySelector('#importJsonFile');
  if (importFile) {
    importFile.onchange = () => {
      const f = importFile.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          const keepKeys = {
            geminiApiKey: state.settings.geminiApiKey,
            githubToken: state.settings.githubToken
          };
          state = normalizeState(parsed);
          state.settings.geminiApiKey = state.settings.geminiApiKey || keepKeys.geminiApiKey;
          state.settings.githubToken = state.settings.githubToken || keepKeys.githubToken;
          await saveState(state);
          await applyThemeAndWallpaper();
          showToast('Данные восстановлены из бэкапа');
          render();
        } catch {
          showToast('Некорректный JSON-файл');
        }
      };
      reader.readAsText(f);
    };
  }
}

// =========================================================
// MODALS: NEW TASK, SPHERE, RITUAL, CHECKLIST, MANUAL GOAL, AI GOAL
// =========================================================
function openNewTaskModal(defaultHorizon = 'day') {
  openModal('Новая задача', `
    <form id="newTaskForm" style="display:flex; flex-direction:column; gap:12px;">
      <div class="field">
        <label class="field-label">Что нужно сделать?</label>
        <input name="title" class="input" type="text" placeholder="Например: Смонтировать ролик" required autofocus />
      </div>
      <div class="form-grid">
        <div class="field">
          <label class="field-label">Сфера</label>
          <select name="sphereId" class="select">
            ${state.spheres.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field-label">Горизонт</label>
          <select name="horizon" class="select">
            ${HORIZONS.map((h) => `<option value="${h.id}" ${h.id === defaultHorizon ? 'selected' : ''}>${h.label}</option>`).join('')}
          </select>
        </div>
      </div>
      <button class="btn primary full" type="submit">Добавить задачу</button>
    </form>
  `, (body) => {
    body.querySelector('#newTaskForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const title = String(fd.get('title') || '').trim();
      if (!title) return;
      state.tasks.unshift({
        id: uid('t'),
        title,
        sphereId: String(fd.get('sphereId')),
        horizon: String(fd.get('horizon')),
        status: 'todo',
        priority: 'normal',
        createdAt: todayKey()
      });
      closeModal();
      showToast('Задача добавлена');
      persist();
    };
  });
}

function openNewSphereModal() {
  openModal('Новая сфера жизни', `
    <form id="newSphereForm" style="display:flex; flex-direction:column; gap:12px;">
      <div class="field">
        <label class="field-label">Название сферы</label>
        <input name="name" class="input" type="text" placeholder="Например: Английский или Карьера" required autofocus />
      </div>
      <div class="field">
        <label class="field-label">Цвет акцента</label>
        <div class="chip-wrap">
          ${SPHERE_COLORS.map((c, i) => `
            <label class="chip-btn" style="padding:8px 10px;">
              <input type="radio" name="color" value="${c}" ${i === 0 ? 'checked' : ''} style="margin-right:4px;" />
              <span class="sphere-dot" style="background:${c}; width:12px; height:12px;"></span>
            </label>
          `).join('')}
        </div>
      </div>
      <button class="btn primary full" type="submit">Создать сферу</button>
    </form>
  `, (body) => {
    body.querySelector('#newSphereForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const name = String(fd.get('name') || '').trim();
      if (!name) return;
      state.spheres.push({
        id: uid('sp'),
        name,
        color: String(fd.get('color') || '#38bdf8')
      });
      closeModal();
      showToast(`Сфера «${name}» добавлена`);
      persist();
    };
  });
}

function openNewRitualModal() {
  openModal('Новый ежедневный ритуал', `
    <form id="newRitualForm" style="display:flex; flex-direction:column; gap:12px;">
      <div class="field">
        <label class="field-label">Действие</label>
        <input name="title" class="input" type="text" placeholder="Например: Контрастный душ" required autofocus />
      </div>
      <div class="field">
        <label class="field-label">Время дня</label>
        <select name="period" class="select">
          <option value="morning">Утро</option>
          <option value="evening">Вечер</option>
        </select>
      </div>
      <button class="btn primary full" type="submit">Добавить ритуал</button>
    </form>
  `, (body) => {
    body.querySelector('#newRitualForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const title = String(fd.get('title') || '').trim();
      if (!title) return;
      state.rituals.items.push({
        id: uid('r'),
        title,
        period: String(fd.get('period') || 'morning'),
        done: false
      });
      closeModal();
      persist();
    };
  });
}

function openNewChecklistModal() {
  openModal('Новый шаблон чек-листа', `
    <form id="newClForm" style="display:flex; flex-direction:column; gap:12px;">
      <div class="field">
        <label class="field-label">Название</label>
        <input name="title" class="input" type="text" placeholder="Например: Еженедельная уборка" required autofocus />
      </div>
      <div class="field">
        <label class="field-label">Пункты (каждый с новой строки)</label>
        <textarea name="items" class="textarea" placeholder="Пропылесосить&#10;Полить цветы&#10;Разобрать рабочий стол"></textarea>
      </div>
      <button class="btn primary full" type="submit">Создать чек-лист</button>
    </form>
  `, (body) => {
    body.querySelector('#newClForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const title = String(fd.get('title') || '').trim();
      if (!title) return;
      const lines = String(fd.get('items') || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      state.checklists.unshift({
        id: uid('cl'),
        title,
        items: lines.map((text) => ({ id: uid('cli'), text, done: false }))
      });
      closeModal();
      persist();
    };
  });
}

function openManualGoalModal() {
  let selectedDays = distributeWeekdays(3);

  openModal('Новая лестница целей', `
    <form id="manualGoalForm" style="display:flex; flex-direction:column; gap:12px;">
      <div class="field">
        <label class="field-label">Большая цель на год</label>
        <input name="yearTitle" class="input" type="text" placeholder="Например: Подтягиваться 20 раз за подход" required autofocus />
      </div>
      <div class="form-grid">
        <div class="field">
          <label class="field-label">Сфера</label>
          <select name="sphereId" class="select">
            ${state.spheres.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field-label">Ритм стартового шага</label>
          <select name="cadence" class="select">
            <option value="day">По дням расписания</option>
            <option value="week">Еженедельно</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label class="field-label">Сколько раз в неделю? (распределится автоматически)</label>
        <div class="freq-row" id="goalFreqRow">
          ${[1, 2, 3, 4, 5, 7].map((n) => `
            <button type="button" class="freq-btn ${n === 3 ? 'active' : ''}" data-freq="${n}">${n === 7 ? 'Каждый день' : `${n}×/нед`}</button>
          `).join('')}
        </div>
        <div class="weekday-row" id="goalDaysPicker" style="margin-top:4px;"></div>
      </div>
      <div class="field">
        <label class="field-label">Стартовая ступень (сейчас)</label>
        <input name="startDetail" class="input" type="text" placeholder="Например: 5 подходов × 4 раза" required />
      </div>
      <div class="form-grid">
        <div class="field">
          <label class="field-label">Кол-во подходов/шагов</label>
          <input name="sets" class="input" type="number" min="1" max="12" value="5" />
        </div>
        <div class="field">
          <label class="field-label">Повторений за шаг</label>
          <input name="reps" class="input" type="number" min="1" max="500" value="4" />
        </div>
      </div>
      <div class="field">
        <label class="field-label">Промежуточные ступени (опционально, с новой строки)</label>
        <textarea name="midSteps" class="textarea" placeholder="Месяц 2: 5 × 6 раз&#10;Месяц 6: 3 × 12 раз"></textarea>
      </div>
      <button class="btn primary full" type="submit">Создать лестницу цели</button>
    </form>
  `, (body) => {
    const picker = body.querySelector('#goalDaysPicker');
    const freqRow = body.querySelector('#goalFreqRow');

    const renderDaysPicker = () => {
      picker.innerHTML = WEEKDAYS.map((w) => `
        <button type="button" class="day-pill ${selectedDays.includes(w.id) ? 'active' : ''}" data-pick-day="${w.id}">${w.short}</button>
      `).join('');
      picker.querySelectorAll('[data-pick-day]').forEach((btn) => {
        btn.onclick = () => {
          const d = Number(btn.dataset.pickDay);
          if (selectedDays.includes(d)) selectedDays = selectedDays.filter((x) => x !== d);
          else selectedDays = [...selectedDays, d].sort((a, b) => a - b);
          freqRow.querySelectorAll('.freq-btn').forEach((fb) => {
            fb.classList.toggle('active', Number(fb.dataset.freq) === selectedDays.length);
          });
          renderDaysPicker();
        };
      });
    };

    freqRow.querySelectorAll('[data-freq]').forEach((btn) => {
      btn.onclick = () => {
        const n = Number(btn.dataset.freq);
        selectedDays = distributeWeekdays(n);
        freqRow.querySelectorAll('.freq-btn').forEach((fb) => fb.classList.toggle('active', fb === btn));
        renderDaysPicker();
      };
    });

    renderDaysPicker();

    body.querySelector('#manualGoalForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const yearTitle = String(fd.get('yearTitle') || '').trim();
      const startDetail = String(fd.get('startDetail') || '').trim();
      if (!yearTitle || !startDetail) return;
      const cadence = String(fd.get('cadence') || 'day');
      const sets = Math.max(1, Number(fd.get('sets')) || 1);
      const reps = Math.max(1, Number(fd.get('reps')) || 1);
      const midLines = String(fd.get('midSteps') || '').split('\n').map((s) => s.trim()).filter(Boolean);
      const scheduleDays = selectedDays.length ? [...selectedDays] : distributeWeekdays(3);

      const stages = [
        { id: uid('st'), label: 'Ступень 1 · Старт', detail: startDetail, cadence, sets, reps, unit: 'раз' },
        ...midLines.map((line, i) => ({
          id: uid('st'),
          label: `Ступень ${i + 2}`,
          detail: line,
          cadence,
          sets,
          reps: reps + (i + 1) * 2,
          unit: 'раз'
        })),
        { id: uid('st'), label: 'Цель года', detail: yearTitle, cadence, sets: 1, reps: reps * sets, unit: 'раз' }
      ];

      state.goals.unshift({
        id: uid('g'),
        sphereId: String(fd.get('sphereId')),
        yearTitle,
        horizon: cadence,
        scheduleDays,
        currentStageIndex: 0,
        stages,
        dailyProgress: { [todayKey()]: Array.from({ length: sets }, () => false) },
        levelHistory: [{ date: todayKey(), note: `Старт: ${startDetail} (${formatScheduleLabel(scheduleDays)})` }]
      });
      closeModal();
      showToast(`Цель добавлена в расписание: ${formatScheduleLabel(scheduleDays)}`);
      persist();
    };
  });
}

function openAiGoalModal() {
  let generatedPlan = null;

  openModal('ИИ-разбор цели (Gemini)', `
    <div style="display:flex; flex-direction:column; gap:12px;">
      <div class="field">
        <label class="field-label">Опишите цель своими словами</label>
        <textarea id="aiGoalInput" class="textarea" placeholder="Например: Хочу через год пробегать 10 км без остановки или выучить разговорный английский"></textarea>
      </div>
      <div class="form-grid">
        <div class="field">
          <label class="field-label">Текущая точка</label>
          <input id="aiCurrentInput" class="input" type="text" placeholder="Сейчас бегаю 1–2 км" />
        </div>
        <div class="field">
          <label class="field-label">Сфера</label>
          <select id="aiSphereSelect" class="select">
            ${state.spheres.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
          </select>
        </div>
      </div>
      <button id="aiRunBtn" class="btn primary full">${icon('sparkle')} Построить лестницу шагов</button>
      <div id="aiResultArea"></div>
    </div>
  `, (body) => {
    const runBtn = body.querySelector('#aiRunBtn');
    const resultArea = body.querySelector('#aiResultArea');

    runBtn.onclick = async () => {
      const goalText = body.querySelector('#aiGoalInput').value.trim();
      const currentLevel = body.querySelector('#aiCurrentInput').value.trim();
      const sphereId = body.querySelector('#aiSphereSelect').value;
      const sphereName = getSphere(sphereId).name;

      if (!goalText) {
        showToast('Напишите вашу цель');
        return;
      }

      runBtn.disabled = true;
      runBtn.textContent = 'ИИ строит план...';
      resultArea.innerHTML = '';

      try {
        generatedPlan = await decomposeGoalWithAI({
          apiKey: state.settings.geminiApiKey,
          goalText,
          currentLevel,
          sphereName
        });

        const aiDays = Array.isArray(generatedPlan.scheduleDays) && generatedPlan.scheduleDays.length
          ? generatedPlan.scheduleDays.map(Number).filter((d) => d >= 1 && d <= 7)
          : distributeWeekdays(3);

        resultArea.innerHTML = `
          <div class="active-stage-box" style="margin-top:4px;">
            <div style="font-size:12px; color:var(--accent); font-weight:650;">Предложенная лестница · ${esc(formatScheduleLabel(aiDays))}</div>
            <div style="font-size:15px; font-weight:650;">${esc(generatedPlan.yearTitle)}</div>
            <div class="ladder-steps">
              ${generatedPlan.stages.map((st, idx) => `
                <div class="ladder-step ${idx === 0 ? 'current' : ''}">
                  <div>
                    <div>${esc(st.label)}</div>
                    <div style="font-size:12px; opacity:0.85;">${esc(st.detail)}</div>
                  </div>
                  <span class="tag-pill">${st.cadence === 'week' ? 'нед' : 'день'}</span>
                </div>
              `).join('')}
            </div>
            <button id="aiAcceptBtn" class="btn primary full">Добавить лестницу и расписание в план</button>
          </div>
        `;

        resultArea.querySelector('#aiAcceptBtn').onclick = () => {
          const stages = generatedPlan.stages.map((st) => ({
            id: uid('st'),
            label: st.label || 'Ступень',
            detail: st.detail || '',
            cadence: st.cadence === 'week' ? 'week' : 'day',
            sets: Math.max(1, Number(st.sets) || 1),
            reps: Math.max(1, Number(st.reps) || 1),
            unit: st.unit || 'раз',
            ...(Array.isArray(st.setLabels) && st.setLabels.length ? { setLabels: st.setLabels } : {})
          }));

          state.goals.unshift({
            id: uid('g'),
            sphereId,
            yearTitle: generatedPlan.yearTitle || goalText,
            horizon: stages[0].cadence,
            scheduleDays: aiDays,
            currentStageIndex: 0,
            stages,
            dailyProgress: { [todayKey()]: Array.from({ length: stages[0].sets }, () => false) },
            levelHistory: [{ date: todayKey(), note: `ИИ-план: ${stages[0].detail} (${formatScheduleLabel(aiDays)})` }]
          });

          (generatedPlan.starterTasks || []).forEach((t) => {
            if (t.title) {
              state.tasks.unshift({
                id: uid('t'),
                title: t.title,
                sphereId,
                horizon: ['day', 'week', 'month', 'year'].includes(t.horizon) ? t.horizon : 'week',
                status: 'todo',
                priority: 'normal',
                createdAt: todayKey()
              });
            }
          });

          closeModal();
          showToast('Лестница целей и задачи добавлены!');
          persist();
        };
      } catch (err) {
        resultArea.innerHTML = `<div class="row-item" style="color:var(--danger); font-size:13px;">${esc(err.message)}</div>`;
      } finally {
        runBtn.disabled = false;
        runBtn.innerHTML = `${icon('sparkle')} Построить лестницу шагов`;
      }
    };
  });
}

// =========================================================
// ACTUAL RESULT LOGGING + ADAPTIVE TARGET AUTO-ADJUSTMENT
// =========================================================
function computeAdaptedTargets(actuals, planned) {
  const actualSum = actuals.reduce((a, b) => a + b, 0);
  const plannedSum = planned.reduce((a, b) => a + b, 0);
  let next;
  let direction = 'same';

  if (actualSum > plannedSum) {
    direction = 'up';
    // Beat plan -> gently push next session upward (+1 on first half, keep realistic descending curve)
    next = actuals.map((v, i) => v + (i < Math.ceil(actuals.length / 2) ? 1 : 0));
  } else if (actualSum < plannedSum) {
    direction = 'down';
    // Did less than plan -> calibrate next session smoothly to actual + 1 (capped at old plan)
    next = actuals.map((v, i) => Math.max(1, Math.min(planned[i], v + 1)));
  } else {
    next = [...planned];
  }

  // Enforce realistic non-increasing fatigue curve: set[i] >= set[i+1]
  for (let i = 1; i < next.length; i++) {
    if (next[i] > next[i - 1]) next[i] = next[i - 1];
  }
  return { next, direction, actualSum, plannedSum };
}

function openLogActualModal(goalId) {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return;
  const stage = getGoalActiveStage(goal);
  const planned = getStageSetTargets(stage);
  const today = todayKey();
  const existing = goal.actualLogs?.[today];
  const initial = Array.isArray(existing) && existing.length === planned.length ? existing : planned;

  openModal('Записать фактический результат', `
    <form id="actualLogForm" style="display:flex; flex-direction:column; gap:12px;">
      <div class="card-meta" style="line-height:1.45;">
        Цель: <strong>${esc(goal.yearTitle)}</strong><br/>
        План сейчас: <strong>${planned.join(' · ')} ${esc(stage.unit || 'раз')}</strong>
      </div>
      <div style="display:grid; grid-template-columns:repeat(${Math.min(planned.length, 5)}, 1fr); gap:8px;">
        ${initial.map((val, i) => `
          <div class="field">
            <label class="field-label" style="text-align:center;">Подх. ${i + 1}</label>
            <input name="set_${i}" class="input tabular" type="number" min="0" max="999" value="${val}" style="text-align:center; padding:10px 6px;" required />
          </div>
        `).join('')}
      </div>
      <label class="row-item" style="cursor:pointer;">
        <input type="checkbox" name="autoAdapt" checked style="width:18px; height:18px;" />
        <div class="row-main">
          <div class="row-title" style="font-size:13px;">Автоматически адаптировать следующую цель</div>
          <div class="row-sub">Если сделали больше — планка вырастет; если меньше — мягко снизится под ваш реальный темп.</div>
        </div>
      </label>
      <button class="btn primary full" type="submit">Сохранить факт</button>
    </form>
  `, (body) => {
    body.querySelector('#actualLogForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const actuals = planned.map((_, i) => Math.max(0, Number(fd.get(`set_${i}`)) || 0));
      const autoAdapt = fd.get('autoAdapt') === 'on';

      goal.actualLogs = goal.actualLogs || {};
      goal.actualLogs[today] = actuals;
      goal.dailyProgress = goal.dailyProgress || {};
      goal.dailyProgress[today] = actuals.map((v) => v > 0);

      const { next, direction, actualSum } = computeAdaptedTargets(actuals, planned);
      if (autoAdapt && direction !== 'same') {
        stage.setTargets = next;
        stage.sets = next.length;
        stage.reps = next[0];
        stage.detail = `${next.join(' · ')} ${stage.unit || 'раз'}`;
        // Also gently nudge the next stage in the ladder if it exists and has setTargets
        const nextStage = goal.stages[goal.currentStageIndex + 1];
        if (nextStage && Array.isArray(nextStage.setTargets) && nextStage.setTargets.length === next.length) {
          const delta = direction === 'up' ? 1 : -1;
          nextStage.setTargets = nextStage.setTargets.map((v, idx) => Math.max(next[idx] + 1, v + delta));
          nextStage.detail = `${nextStage.setTargets.join(' · ')} ${nextStage.unit || 'раз'}`;
        }
        goal.levelHistory = goal.levelHistory || [];
        goal.levelHistory.push({
          date: today,
          note: `Факт: ${actuals.join(' · ')} (${actualSum}) → новый план: ${next.join(' · ')}`
        });
        showToast(direction === 'up'
          ? `Отлично (${actualSum})! План повышен: ${next.join(' · ')}`
          : `Факт записан (${actualSum}). План адаптирован: ${next.join(' · ')}`);
      } else {
        showToast(`Факт сохранён: ${actuals.join(' · ')} (${actualSum})`);
      }

      closeModal();
      persist();
    };
  });
}

// =========================================================
// UNIVERSITY TIMETABLE IMPORT (JKU .ics / Photo / PDF / Manual)
// =========================================================
function openUniImportModal() {
  let previewEvents = [];

  openModal('Расписание универа (JKU / Фото / PDF)', `
    <div style="display:flex; flex-direction:column; gap:14px;">
      <!-- 1. JKU .ics File Import (Offline) -->
      <div class="active-stage-box">
        <div style="font-size:13.5px; font-weight:650;">1. Файл .ics из KUSSS (jku.at) — оффлайн</div>
        <div class="card-meta" style="line-height:1.45;">
          В KUSSS (<code>kusss.jku.at</code> → <em>My Calendar / Mein Kalender</em>) скачайте расписание в формате <code>.ics</code> и загрузите сюда — пары распознаются мгновенно без интернета.
        </div>
        <label class="btn sm primary" style="cursor:pointer; align-self:flex-start;">
          Выбрать .ics файл
          <input id="uniIcsFile" type="file" accept=".ics,text/calendar" hidden />
        </label>
      </div>

      <!-- 2. Photo / Screenshot / PDF via Gemini AI -->
      <div class="active-stage-box">
        <div style="font-size:13.5px; font-weight:650;">2. Фото, скриншот или PDF расписания (ИИ)</div>
        <div class="card-meta" style="line-height:1.45;">
          Загрузите скриншот или PDF с сайта JKU — Gemini распознает предметы, дни недели, время и аудитории.
        </div>
        <label class="btn sm" style="cursor:pointer; align-self:flex-start;">
          ${icon('sparkle')} Выбрать фото или PDF
          <input id="uniMediaFile" type="file" accept="image/*,application/pdf" hidden />
        </label>
      </div>

      <div id="uniPreviewArea"></div>

      <!-- 3. Manual Add Class -->
      <div class="divider"></div>
      <form id="uniManualForm" style="display:flex; flex-direction:column; gap:8px;">
        <div style="font-size:13px; font-weight:650;">Или добавить пару вручную</div>
        <input name="title" class="input" type="text" placeholder="Название курса (напр. Algorithms & Data Structures)" required />
        <div class="form-grid">
          <select name="day" class="select">
            ${WEEKDAYS.map((w) => `<option value="${w.id}">${w.full}</option>`).join('')}
          </select>
          <input name="startTime" class="input" type="time" value="08:30" />
        </div>
        <input name="location" class="input" type="text" placeholder="Аудитория (напр. HS 1 / Science Park 2)" />
        <button class="btn sm" type="submit">${icon('plus')} Добавить пару</button>
      </form>

      ${(state.uniSchedule || []).length > 0 ? `
        <div class="divider"></div>
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span class="section-label" style="margin:0;">Загруженные пары (${state.uniSchedule.length})</span>
          <button class="btn sm danger" id="clearUniBtn">Очистить все</button>
        </div>
        <div class="item-list">
          ${state.uniSchedule.map((c) => {
            const w = WEEKDAYS.find((x) => x.id === c.day)?.short || '';
            return `
              <div class="row-item">
                <span class="tag-pill accent">${w} ${esc(c.startTime)}</span>
                <div class="row-main">
                  <div class="row-title">${esc(c.title)}</div>
                  ${c.location ? `<div class="row-sub">${esc(c.location)}</div>` : ''}
                </div>
                <button class="icon-btn sm" data-del-uni="${c.id}">${icon('x')}</button>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
    </div>
  `, (body) => {
    const previewArea = body.querySelector('#uniPreviewArea');

    const renderPreview = () => {
      if (!previewEvents.length) {
        previewArea.innerHTML = '';
        return;
      }
      previewArea.innerHTML = `
        <div class="active-stage-box">
          <div style="font-size:12.5px; color:var(--accent); font-weight:650;">Найдено пар: ${previewEvents.length}</div>
          <div class="item-list" style="max-height:180px; overflow-y:auto;">
            ${previewEvents.map((ev) => {
              const w = WEEKDAYS.find((x) => x.id === ev.day)?.short || '';
              return `<div class="row-item" style="padding:7px 10px;"><span class="tag-pill">${w} ${esc(ev.startTime)}</span><div class="row-main"><div class="row-title" style="font-size:13px;">${esc(ev.title)}</div></div></div>`;
            }).join('')}
          </div>
          <button id="confirmUniImportBtn" class="btn primary full">Импортировать ${previewEvents.length} пар в расписание</button>
        </div>
      `;
      previewArea.querySelector('#confirmUniImportBtn').onclick = () => {
        state.uniSchedule = state.uniSchedule || [];
        previewEvents.forEach((ev) => {
          state.uniSchedule.push({ id: uid('uni'), ...ev });
        });
        closeModal();
        showToast(`Импортировано пар: ${previewEvents.length}`);
        persist();
      };
    };

    const icsInput = body.querySelector('#uniIcsFile');
    icsInput.onchange = () => {
      const f = icsInput.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const parsed = parseIcsTimetable(String(reader.result || ''));
        if (!parsed.length) {
          previewArea.innerHTML = `<div class="row-item" style="color:var(--danger); font-size:13px;">В файле .ics не найдено событий VEVENT.</div>`;
        } else {
          previewEvents = parsed;
          renderPreview();
        }
      };
      reader.readAsText(f);
    };

    const mediaInput = body.querySelector('#uniMediaFile');
    mediaInput.onchange = async () => {
      const f = mediaInput.files?.[0];
      if (!f) return;
      previewArea.innerHTML = `<div class="row-item" style="font-size:13px;">ИИ распознаёт расписание...</div>`;
      try {
        previewEvents = await parseTimetableWithGemini({ apiKey: state.settings.geminiApiKey, file: f });
        renderPreview();
      } catch (err) {
        previewArea.innerHTML = `<div class="row-item" style="color:var(--danger); font-size:13px;">${esc(err.message)}</div>`;
      }
    };

    body.querySelector('#uniManualForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const title = String(fd.get('title') || '').trim();
      if (!title) return;
      state.uniSchedule = state.uniSchedule || [];
      state.uniSchedule.push({
        id: uid('uni'),
        title,
        day: Number(fd.get('day')) || 1,
        startTime: String(fd.get('startTime') || '08:30'),
        endTime: '',
        location: String(fd.get('location') || '').trim()
      });
      showToast(`Пара «${title}» добавлена`);
      persist();
      openUniImportModal();
    };

    const clearBtn = body.querySelector('#clearUniBtn');
    if (clearBtn) {
      clearBtn.onclick = () => {
        state.uniSchedule = [];
        showToast('Расписание универа очищено');
        persist();
        openUniImportModal();
      };
    }

    body.querySelectorAll('[data-del-uni]').forEach((btn) => {
      btn.onclick = () => {
        state.uniSchedule = (state.uniSchedule || []).filter((c) => c.id !== btn.dataset.delUni);
        persist();
        openUniImportModal();
      };
    });
  });
}

// =========================================================
// QUICK VOICE INBOX MODAL
// =========================================================
function openInboxModal() {
  const renderInboxContent = (body) => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    body.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; gap:10px; padding:6px 0;">
        <button id="voiceToggleBtn" class="voice-btn ${ui.voiceListening ? 'recording' : ''}" aria-label="Голосовой ввод">
          ${icon('mic')}
        </button>
        <div id="voiceStatusText" class="card-meta" style="text-align:center;">
          ${ui.voiceListening ? 'Слушаю... нажмите ещё раз, чтобы остановить' : SpeechRec ? 'Нажмите на микрофон для диктовки в текст' : 'Нажмите микрофон (или введите ниже)'}
        </div>
      </div>

      <form id="inboxForm" class="inline-add">
        <input id="inboxInput" class="input" type="text" placeholder="Быстрая мысль, задача или покупка..." />
        <button class="btn primary" type="submit">Сохранить</button>
      </form>

      <div class="divider"></div>
      <div class="section-label">Неразобранное (${state.inbox.length})</div>
      ${state.inbox.length === 0
        ? `<div class="empty-state">Инбокс пуст — все мысли разобраны.</div>`
        : `<div class="item-list">
            ${state.inbox.map((item) => `
              <div class="active-stage-box" style="gap:8px;">
                <div class="row-title">${esc(item.text)}</div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button class="btn sm primary" data-inbox-to-task="${item.id}:day">В дела (День)</button>
                  <button class="btn sm" data-inbox-to-task="${item.id}:week">На неделю</button>
                  <button class="btn sm" data-inbox-to-shop="${item.id}">В покупки</button>
                  <button class="icon-btn sm" data-del-inbox="${item.id}" style="margin-left:auto;">${icon('trash')}</button>
                </div>
              </div>
            `).join('')}
          </div>`}
    `;

    const voiceBtn = body.querySelector('#voiceToggleBtn');
    const statusEl = body.querySelector('#voiceStatusText');
    const inputEl = body.querySelector('#inboxInput');

    voiceBtn.onclick = () => handleVoiceCapture(voiceBtn, statusEl, inputEl);

    body.querySelector('#inboxForm').onsubmit = (e) => {
      e.preventDefault();
      const text = inputEl.value.trim();
      if (!text) return;
      state.inbox.unshift({ id: uid('in'), text, createdAt: todayKey() });
      persist(true);
      renderInboxContent(body);
    };

    body.querySelectorAll('[data-inbox-to-task]').forEach((btn) => {
      btn.onclick = () => {
        const [id, horizon] = btn.dataset.inboxToTask.split(':');
        const item = state.inbox.find((x) => x.id === id);
        if (!item) return;
        state.tasks.unshift({
          id: uid('t'),
          title: item.text,
          sphereId: state.spheres[0]?.id || '',
          horizon,
          status: 'todo',
          priority: 'normal',
          createdAt: todayKey()
        });
        state.inbox = state.inbox.filter((x) => x.id !== id);
        showToast('Перенесено в задачи');
        persist();
        renderInboxContent(body);
      };
    });

    body.querySelectorAll('[data-inbox-to-shop]').forEach((btn) => {
      btn.onclick = () => {
        const item = state.inbox.find((x) => x.id === btn.dataset.inboxToShop);
        if (!item) return;
        state.shopping.unshift({ id: uid('sh'), name: item.text, category: 'Продукты', active: true });
        state.inbox = state.inbox.filter((x) => x.id !== item.id);
        showToast('Добавлено в актуальные покупки');
        persist();
        renderInboxContent(body);
      };
    });

    body.querySelectorAll('[data-del-inbox]').forEach((btn) => {
      btn.onclick = () => {
        state.inbox = state.inbox.filter((x) => x.id !== btn.dataset.delInbox);
        persist(true);
        renderInboxContent(body);
      };
    });
  };

  openModal('Быстрый инбокс', '', renderInboxContent);
}

async function handleVoiceCapture(voiceBtn, statusEl, inputEl) {
  if (ui.voiceListening) {
    stopVoiceIfActive();
    voiceBtn.classList.remove('recording');
    statusEl.textContent = 'Запись остановлена';
    return;
  }

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    try {
      const rec = new SpeechRec();
      rec.lang = 'ru-RU';
      rec.interimResults = true;
      rec.continuous = false;
      ui.recognition = rec;
      ui.voiceListening = true;
      voiceBtn.classList.add('recording');
      statusEl.textContent = 'Слушаю... говорите';

      rec.onresult = (event) => {
        const transcript = Array.from(event.results).map((r) => r[0].transcript).join(' ').trim();
        inputEl.value = transcript;
      };
      rec.onerror = (e) => {
        statusEl.textContent = `Ошибка микрофона (${e.error}). Можно ввести текст вручную или через диктовку клавиатуры iPhone.`;
        ui.voiceListening = false;
        voiceBtn.classList.remove('recording');
      };
      rec.onend = () => {
        ui.voiceListening = false;
        voiceBtn.classList.remove('recording');
        if (inputEl.value.trim()) statusEl.textContent = 'Готово! Нажмите «Сохранить»';
      };
      rec.start();
      return;
    } catch (_) {}
  }

  // Fallback: record audio and transcribe via Gemini API if configured
  if (navigator.mediaDevices?.getUserMedia && state.settings.geminiApiKey) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      ui.mediaRecorder = mr;
      ui.audioChunks = [];
      ui.voiceListening = true;
      voiceBtn.classList.add('recording');
      statusEl.textContent = 'Запись аудио для расшифровки ИИ... нажмите ещё раз для стопа';

      mr.ondataavailable = (e) => { if (e.data.size > 0) ui.audioChunks.push(e.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        ui.voiceListening = false;
        voiceBtn.classList.remove('recording');
        statusEl.textContent = 'ИИ расшифровывает голос...';
        try {
          const blob = new Blob(ui.audioChunks, { type: mr.mimeType || 'audio/mp4' });
          const text = await transcribeAudioWithGemini({ apiKey: state.settings.geminiApiKey, blob });
          inputEl.value = text;
          statusEl.textContent = 'Расшифровано! Нажмите «Сохранить»';
        } catch (err) {
          statusEl.textContent = err.message;
        }
      };
      mr.start();
      return;
    } catch (_) {}
  }

  statusEl.textContent = 'Используйте микрофон на клавиатуре iPhone или подключите Gemini API Key для аудио-расшифровки.';
}

function stopVoiceIfActive() {
  ui.voiceListening = false;
  try { ui.recognition?.stop(); } catch (_) {}
  try { if (ui.mediaRecorder?.state === 'recording') ui.mediaRecorder.stop(); } catch (_) {}
}

// =========================================================
// POMODORO FOCUS TIMER MODAL
// =========================================================
function openPomodoroModal() {
  const renderPomo = (body) => {
    body.innerHTML = `
      <div class="segmented">
        <button class="seg-btn ${ui.pomoDuration === 1500 ? 'active' : ''}" data-pomo-min="25">25 мин</button>
        <button class="seg-btn ${ui.pomoDuration === 900 ? 'active' : ''}" data-pomo-min="15">15 мин</button>
        <button class="seg-btn ${ui.pomoDuration === 300 ? 'active' : ''}" data-pomo-min="5">5 мин</button>
      </div>
      <div id="pomoClock" class="pomodoro-clock">${formatClock(ui.pomoRemaining)}</div>
      <div style="display:flex; gap:8px;">
        <button id="pomoToggleBtn" class="btn primary full">${ui.pomoRunning ? 'Пауза' : 'Старт фокуса'}</button>
        <button id="pomoResetBtn" class="btn">Сброс</button>
      </div>
    `;

    body.querySelectorAll('[data-pomo-min]').forEach((btn) => {
      btn.onclick = () => {
        clearInterval(ui.pomoTimerId);
        ui.pomoRunning = false;
        ui.pomoDuration = Number(btn.dataset.pomoMin) * 60;
        ui.pomoRemaining = ui.pomoDuration;
        updateHeaderBadges();
        renderPomo(body);
      };
    });

    body.querySelector('#pomoToggleBtn').onclick = () => {
      if (ui.pomoRunning) {
        clearInterval(ui.pomoTimerId);
        ui.pomoRunning = false;
      } else {
        ui.pomoRunning = true;
        ui.pomoTimerId = setInterval(() => {
          ui.pomoRemaining -= 1;
          updateHeaderBadges();
          const clock = document.getElementById('pomoClock');
          if (clock) clock.textContent = formatClock(Math.max(0, ui.pomoRemaining));
          if (ui.pomoRemaining <= 0) {
            clearInterval(ui.pomoTimerId);
            ui.pomoRunning = false;
            ui.pomoRemaining = ui.pomoDuration;
            updateHeaderBadges();
            showToast('Сессия фокуса завершена!');
          }
        }, 1000);
      }
      updateHeaderBadges();
      renderPomo(body);
    };

    body.querySelector('#pomoResetBtn').onclick = () => {
      clearInterval(ui.pomoTimerId);
      ui.pomoRunning = false;
      ui.pomoRemaining = ui.pomoDuration;
      updateHeaderBadges();
      renderPomo(body);
    };
  };

  openModal('Таймер фокуса', '', renderPomo);
}

// =========================================================
// GLOBAL EVENTS
// =========================================================
function bindGlobalEvents() {
  document.getElementById('bottomNav').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-item');
    if (!btn) return;
    ui.tab = btn.dataset.tab;
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('openInboxBtn').onclick = openInboxModal;
  document.getElementById('openPomodoroBtn').onclick = openPomodoroModal;
  document.getElementById('modalCloseBtn').onclick = closeModal;
  document.getElementById('modalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modalBackdrop') closeModal();
  });

  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);
}

init();
