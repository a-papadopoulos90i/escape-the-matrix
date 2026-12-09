// Prioritize, week mode: the seven days of a week (Sunday to Saturday, as in the Calendar) in one list, so
// yesterday, today and tomorrow are seen together. Every task takes ONE line, however long it is: the pointer
// over it shows the rest, a click keeps it open. A task is written on its day and filed in one press, and
// each day lists its tasks by priority: Do now, Schedule, Delegate, Drop.
// board.js owns the mode and hands in the card controls it shares (tick, clock, move, delete).
import { QUADRANTS, isRecord } from './store.js';
import { QUAD_ICON, attemptBadge, recordLabel } from './carry.js';

const MODE_KEY = 'levelix:weekMode';
const LAYOUT_KEY = 'levelix:dayLayout';
let mode = null; // this visit's choice, for when storage is blocked
let layout = null;

export function inWeekMode() {
  if (mode !== null) return mode;
  try {
    return localStorage.getItem(MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setWeekMode(on) {
  mode = on;
  try {
    localStorage.setItem(MODE_KEY, on ? '1' : '0');
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
}

/** Day mode shows the four boxes ('boxes', the matrix) or the same four as sections of a list ('list'). */
export function dayLayout() {
  if (layout !== null) return layout;
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'boxes';
  } catch {
    return 'boxes';
  }
}

export function setDayLayout(next) {
  layout = next === 'list' ? 'list' : 'boxes';
  try {
    localStorage.setItem(LAYOUT_KEY, layout);
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
}

/** The seven days of the week `key` is in, Sunday first. */
export function weekDays(dates, key) {
  const sunday = dates.addDays(key, -dates.fromKey(key).getDay());
  return Array.from({ length: 7 }, (_, i) => dates.addDays(sunday, i));
}

/** "6 - 12 Dec", or "29 Nov - 5 Dec" across two months. */
export function weekLabel(dates, key) {
  const days = weekDays(dates, key);
  const [, fromDay, fromMonth] = dates.formatShort(days[0]).split(' ');
  const [, toDay, toMonth] = dates.formatShort(days[6]).split(' ');
  return fromMonth === toMonth ? `${fromDay} - ${toDay} ${toMonth}` : `${fromDay} ${fromMonth} - ${toDay} ${toMonth}`;
}

const open = new Set(); // tasks kept open by a click
const drafts = new Map(); // day → what is half-typed on it, kept across re-renders
let box = 'do'; // where Enter files a new task: the box pressed last

const glyph = (quadrant, filled = false) =>
  `<svg viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15">${QUAD_ICON[quadrant]}</svg>`;

/** The week `ctx.getDate()` is in. `parts`: { doneControl, clockButton, scheduleButton, deleteButton, rename, roomForTask, openDay }. */
export function weekList(ctx, parts) {
  const days = weekDays(ctx.dates, ctx.getDate());
  return ctx.ui.h('div', { class: 'week' }, days.map((key) => daySection(ctx, key, parts)));
}

/** Day mode as a list: the open day's four boxes one under the other, each a section of one-line tasks,
 *  as the days are in the week. */
export function dayList(ctx, parts) {
  const key = ctx.getDate();
  const tasks = ctx.store.tasksForDate(key);
  return ctx.ui.h('div', { class: 'week week--day' }, QUADRANTS.map((quadrant) => boxSection(ctx, key, quadrant, tasks.filter((task) => task.quadrant === quadrant), parts)));
}

function boxSection(ctx, key, quadrant, tasks, parts) {
  const { ui, i18n } = ctx;
  const active = tasks.filter((task) => !isRecord(task)).length;
  const labelId = `box-${quadrant}-label`;
  return ui.h(
    'section',
    { class: `week-day week-box week-box--${quadrant}`, 'aria-labelledby': labelId, dataset: { day: key, quadrant } },
    ui.h(
      'header',
      { class: 'week-day__head' },
      ui.h('span', { class: `week-box__icon priority-icon--${quadrant}`, 'aria-hidden': 'true', html: glyph(quadrant, true) }),
      ui.h('h3', { class: 'week-box__label', id: labelId }, i18n.quadrantLabel(quadrant)),
      ui.h('span', { class: 'week-box__sub' }, i18n.quadrantName(quadrant)),
      ui.h('span', { class: 'week-day__count', 'aria-hidden': 'true' }, String(active)),
    ),
    tasks.length > 0 && ui.h('ul', { class: 'week-day__tasks' }, tasks.map((task) => (isRecord(task) ? recordRow(ctx, task) : taskRow(ctx, task, parts)))),
    addRow(ctx, key, parts, quadrant),
  );
}

function daySection(ctx, key, parts) {
  const { ui, dates, store, i18n: { t } } = ctx;
  const today = dates.todayKey();
  const near = { [dates.addDays(today, -1)]: 'week.yesterday', [today]: 'week.today', [dates.addDays(today, 1)]: 'week.tomorrow' }[key];
  const tasks = store.tasksForDate(key).filter((task) => task.quadrant !== null); // already by priority
  const { total, done } = store.statsForDate(key);
  const classes = ['week-day', key === today && 'is-today', key < today && 'is-past'].filter(Boolean).join(' ');
  return ui.h(
    'section',
    { class: classes, 'aria-label': dates.formatLong(key), dataset: { day: key } },
    ui.h(
      'header',
      { class: 'week-day__head' },
      ui.h(
        'button',
        { class: 'week-day__name', type: 'button', title: t('week.openDay', { date: dates.formatShort(key) }), dataset: { focusKey: `week-day:${key}` }, onClick: () => parts.openDay(key) },
        dates.formatShort(key),
      ),
      near && ui.h('span', { class: 'week-day__near' }, t(near)),
      total > 0 && ui.h('span', { class: 'week-day__count' }, t('day.doneOf', { done, total })),
    ),
    tasks.length > 0 && ui.h('ul', { class: 'week-day__tasks' }, tasks.map((task) => (isRecord(task) ? recordRow(ctx, task) : taskRow(ctx, task, parts)))),
    addRow(ctx, key, parts),
  );
}

/** The title on one line; pressed, the task stays open with all of it showing. */
function titleButton(ctx, task, row) {
  const { ui, i18n: { t } } = ctx;
  return ui.h(
    'button',
    {
      class: 'week-task__title',
      type: 'button',
      title: task.title,
      'aria-expanded': String(open.has(task.id)),
      'aria-label': `${task.title}: ${t('week.showAll')}`,
      dataset: { focusKey: `week-title:${task.id}` },
      onClick: (event) => {
        const now = !open.has(task.id);
        if (now) open.add(task.id);
        else open.delete(task.id);
        row().classList.toggle('is-open', now);
        event.currentTarget.setAttribute('aria-expanded', String(now));
      },
    },
    attemptBadge(ctx, task),
    task.title,
  );
}

function taskRow(ctx, task, parts) {
  const { ui, i18n } = ctx;
  const row = ui.h(
    'li',
    { class: `week-task week-task--${task.quadrant} ${task.done ? 'is-done' : ''} ${open.has(task.id) ? 'is-open' : ''}`, dataset: { id: task.id } },
    ui.h(
      'div',
      { class: 'week-task__card' },
      parts.doneControl(task),
      ui.h('span', { class: `week-task__box priority-icon--${task.quadrant}`, title: i18n.quadrantLabel(task.quadrant), 'aria-hidden': 'true', html: glyph(task.quadrant, true) }),
      titleButton(ctx, task, () => row),
      ui.h(
        'div',
        { class: 'week-task__side' },
        ui.h(
          'div',
          { class: 'week-task__boxes', role: 'group', 'aria-label': i18n.t('board.changePriority') },
          QUADRANTS.map((quadrant) => boxButton(ctx, quadrant, { active: task.quadrant === quadrant, focusKey: `week-box:${task.id}:${quadrant}`, onClick: () => file(ctx, task, quadrant) })),
        ),
        ui.h(
          'button',
          { class: 'week-task__rename', type: 'button', 'aria-haspopup': 'dialog', 'aria-label': i18n.t('board.renameTask'), title: i18n.t('board.renameTask'), dataset: { focusKey: `week-rename:${task.id}` }, onClick: (event) => parts.rename(task, event.currentTarget) },
          ui.icon('pencil', { size: 15 }),
        ),
        parts.clockButton(task),
        parts.scheduleButton(task),
        parts.deleteButton(task),
      ),
    ),
  );
  return row;
}

/** What was left undone on this day and pulled to a later one: history, nothing to press but to read it. */
function recordRow(ctx, task) {
  const { ui } = ctx;
  const row = ui.h(
    'li',
    { class: `week-task is-record ${open.has(task.id) ? 'is-open' : ''}`.trim(), dataset: { id: task.id } },
    ui.h(
      'div',
      { class: 'week-task__card' },
      ui.h('span', { class: `week-task__box priority-icon--${task.quadrant}`, 'aria-hidden': 'true', html: glyph(task.quadrant, true) }),
      titleButton(ctx, task, () => row),
      recordLabel(ctx, task),
    ),
  );
  return row;
}

function boxButton(ctx, quadrant, { active, focusKey, onClick, onMousedown }) {
  const label = ctx.i18n.quadrantLabel(quadrant);
  return ctx.ui.h('button', {
    class: `waiting-place waiting-place--${quadrant} ${active ? 'is-active' : ''}`.trim(),
    type: 'button',
    'aria-pressed': String(active),
    'aria-label': label,
    title: label,
    dataset: { focusKey, box: quadrant },
    html: glyph(quadrant),
    onClick,
    onMousedown,
  });
}

/** Files a task in another box of its OWN day (the board's menu files on the open day). One undo step. */
function file(ctx, task, quadrant) {
  if (task.quadrant === quadrant) return;
  const { store } = ctx;
  const last = store.tasksForDate(task.date).reduce((max, item) => Math.max(max, item.order + 1), Date.now());
  store.undoable(() => {
    store.setQuadrant(task.id, quadrant, task.date);
    store.reorderTask(task.id, last);
    store.setTag(task.id, quadrant);
  });
}

/** "Add a task" under each day: write it and press one of the four boxes (or Enter for the last one used).
 *  Under a box of the day's list (`fixed`), Enter files it in that box. */
function addRow(ctx, key, parts, fixed = null) {
  const { ui, store, dates, i18n } = ctx;
  const { t } = i18n;
  const draftKey = fixed ? `${key}:${fixed}` : key;
  const input = ui.h('input', {
    class: 'week-add__input',
    type: 'text',
    maxlength: 200,
    autocomplete: 'off',
    enterkeyhint: 'done',
    value: drafts.get(draftKey) ?? '',
    placeholder: t('week.add'),
    'aria-label': fixed ? t('week.addIn', { box: i18n.quadrantLabel(fixed) }) : t('week.addOn', { date: dates.formatShort(key) }),
    dataset: { focusKey: `week-add:${draftKey}` },
    onInput: () => {
      drafts.set(draftKey, input.value);
      form.classList.toggle('has-text', input.value.trim() !== '');
    },
  });
  const add = () => {
    const title = input.value.trim();
    if (!title) return;
    if (!parts.roomForTask()) return;
    drafts.delete(draftKey);
    input.value = '';
    const quadrant = fixed ?? box;
    store.addTask({ title, date: key, quadrant, tag: quadrant }); // re-renders; focus returns to the field by its key
  };
  const choose = (quadrant) => {
    box = quadrant;
    for (const button of document.querySelectorAll('.week-add [data-box]')) {
      button.classList.toggle('is-active', button.dataset.box === box);
      button.setAttribute('aria-pressed', String(button.dataset.box === box));
    }
    input.focus();
    add();
  };
  const form = ui.h(
    'form',
    { class: `week-add ${input.value.trim() ? 'has-text' : ''}`.trim(), onSubmit: (event) => (event.preventDefault(), add()) },
    ui.h('span', { class: 'week-add__icon', 'aria-hidden': 'true' }, ui.icon('plus', { size: 16 })),
    input,
    !fixed && ui.h(
      'div',
      { class: 'week-add__boxes', role: 'group', 'aria-label': t('week.addTo') },
      // Pressing a box keeps the caret in the field.
      QUADRANTS.map((quadrant) => boxButton(ctx, quadrant, { active: box === quadrant, focusKey: `week-add:${key}:${quadrant}`, onClick: () => choose(quadrant), onMousedown: (event) => event.preventDefault() })),
    ),
  );
  return form;
}
