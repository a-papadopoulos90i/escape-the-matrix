// Stage 3 — "Place them by priority": the working board (SPEC §2): labelled coloured quadrants holding task cards
// (checkbox · title · clock), a "…" menu per quadrant, the day's waiting list under the matrix,
// the strip that pulls unfinished tasks in from earlier days, and the fast-organize popover
// (timer / postpone / next day) opened from a task title or its clock.
import * as timer from '../timer.js';
import { QUADRANTS, isRecord } from '../store.js';
import { carryStrip, attemptBadge, recordLabel, dayNav, dayGrid, QUAD_ICON, quadrantAxes, quadrantGlyph } from '../carry.js';
import { fileWithTag, priorityButton } from '../tags.js';
import { canAddTask } from '../plan.js';
import { isPro, onPlanChange, openPlans, proGate, proVeil } from '../pro-lock.js';
import { matchesSearch } from '../search.js';
import { parseTime } from '../report.js';
import { dayLayout, dayList, inWeekMode, setDayLayout, setWeekMode, weekDays, weekLabel, weekList } from '../week.js';

const PRESET_MINUTES = [5, 15, 25, 45, 60];
const TIP_ROOM = 150; // px free beside the matrix needed to put the "Done mark" bubble on the left
const narrowScreen = window.matchMedia('(max-width: 639px)');
const DRAG_THRESHOLD = 6; // px of movement before a press becomes a drag
const LONG_PRESS_MS = 250; // touch: hold this long (still) to lift a card
const SCROLL_EDGE = 56; // px from the viewport edge where a drag auto-scrolls
const SCROLL_STEP = 10;

function quadrantIcon(quadrant) {
  return ctx.ui.h('span', {
    class: `quadrant__icon quadrant__icon--${quadrant}`,
    'aria-hidden': 'true',
    html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18">${QUAD_ICON[quadrant]}</svg>`,
  });
}

let ctx = null;
let root = null; // .stage-body
let boardEl = null; // strip + matrix + quick add + waiting list, re-rendered on every task change
let quickAdd = null; // the one quick-add form, kept across renders so a half-typed task survives
let unsubscribe = null;
let stopPlan = null;
let popoverView = null; // what the open task popover shows: { id, view, focusKey }
let adding = null; // quadrant with an open "add task" row
let popover = null; // open task popover
let drag = null; // active card drag
let suppressClick = false; // swallow the click that follows a completed drag

// ---------- Lifecycle ----------

/** Day mode (the matrix of one day) or week mode (the seven days in a list): the bar under the round buttons. */
export const weekMode = inWeekMode;

export function toggleWeek() {
  setWeekMode(!inWeekMode());
  ctx?.refresh();
}

/** In week mode the arrows step a whole week, and picking a day goes to its week. */
function weekNav() {
  const { t } = ctx.i18n;
  const step = (days) => () => ctx.setDate(ctx.dates.addDays(ctx.getDate(), days));
  return { ...dayNav(ctx), label: weekLabel(ctx.dates, ctx.getDate()), onPrev: step(-7), onNext: step(7), prevLabel: t('week.prev'), nextLabel: t('week.next') };
}

/** A day's name pressed in the week: that day, in day mode. */
function openDay(key) {
  const same = key === ctx.getDate();
  setWeekMode(false);
  if (same) ctx.refresh();
  else ctx.setDate(key);
}

export function mount(container, nextCtx) {
  ctx = nextCtx;
  const { ui, i18n } = ctx;
  // Back leads to Write down — unless this day was opened from the calendar, then straight back there.
  const nav = ui.stageNav({ onBack: () => ctx.goTo(ctx.returnsToCalendar() ? 1 : 2), onNext: () => ctx.goTo(1), nextLabel: i18n.t('nav.backToCalendar'), day: inWeekMode() ? weekNav() : dayNav(ctx) });
  boardEl = ui.h('div', {
    class: 'board',
    onPointerdown: onPointerDown,
    onPointermove: onPointerMove,
    onPointerup: onPointerUp,
    onPointercancel: onPointerCancel,
    onContextmenu: onContextMenu,
  });
  boardEl.addEventListener('touchmove', onTouchMove, { passive: false }); // must be cancelable
  boardEl.addEventListener('click', onClickCapture, true); // swallow the post-drag click
  quickAdd = quickAddForm();
  const header = ui.stageHeader({ stage: 3, title: i18n.t(inWeekMode() ? 'week.title' : 'stage.3.title') });
  root = ui.h('div', { class: 'stage-body' }, nav, header, boardEl);
  container.append(root);
  timer.dock(header); // a running timer takes the title's place here
  ctx.store.settleRepeats(ctx.dates.todayKey()); // days that passed with a repeat copy unfinished count a miss
  render();
  unsubscribe = ctx.store.subscribe(onStoreChange);
  stopPlan = onPlanChange(onPlan);
}

/** Pro arriving (or ending) shows at once: the board is drawn again, and an open timer or move picker
 *  opens again on its new card, unlocked. */
function onPlan() {
  const open = popover ? popoverView : null;
  render();
  if (!open) return;
  const anchor = boardEl?.querySelector(`[data-focus-key="${CSS.escape(open.focusKey)}"]`);
  if (anchor) openTaskPopover(open.id, anchor, { view: open.view });
  else closePopover();
}

export function unmount() {
  timer.undock();
  endDrag();
  closePopover();
  unsubscribe?.();
  unsubscribe = null;
  stopPlan?.();
  stopPlan = null;
  adding = null;
  quickAdd = null;
  boardEl = null;
  root = null;
  ctx = null;
}

function onStoreChange(doc, { reason }) {
  if (reason === 'setSetting') return; // tips seen / banner / weekends do not change the board
  if (timer.isTimerReason(reason)) refreshClocks();
  else render();
}

// ---------- Rendering ----------

function currentTasks() {
  return ctx.store.tasksForDate(ctx.getDate());
}

function findTask(id) {
  return ctx.store.findTask(id);
}

function render() {
  closePopover();
  endDrag(); // a remote change mid-drag would detach the dragged card
  const focusKey = focusedKey();
  const week = inWeekMode();
  const tasks = currentTasks();
  const waiting = sortWaiting(ctx.store.waitingTasks()); // the global backlog, shared by every day
  // Unfinished work is pulled to today: in the week, whenever today is one of its days.
  const today = ctx.dates.todayKey();
  const pullTo = week && weekDays(ctx.dates, ctx.getDate()).includes(today) ? today : ctx.getDate();
  const parts = { doneControl, priorityButton: (task) => priorityButton(ctx, task, { onDelete: () => deleteTasks([task]) }), clockButton, scheduleButton, deleteButton, rename: (task, anchor) => openTaskPopover(task.id, anchor), roomForTask, openDay };
  const plan = week ? weekList(ctx, parts) : dayLayout() === 'list' ? dayList(ctx, parts) : matrix(tasks.filter((task) => task.quadrant !== null));
  boardEl.replaceChildren(
    ...[week ? null : layoutSwitch(), carryStrip(ctx, pullTo), plan, quickAdd, repeatPanel(ctx.store.repeatTasks()), waiting.length ? waitingPanel(waiting) : null].filter(Boolean),
  );
  markTipAnchor();
  restoreFocus(focusKey);
}

/** Over the day: its four boxes as a square (the matrix) or one under the other as a list. */
function layoutSwitch() {
  const { ui, i18n: { t } } = ctx;
  const current = dayLayout();
  const option = (value, iconName, label) =>
    ui.h(
      'button',
      {
        class: `layout-switch__option ${current === value ? 'is-active' : ''}`.trim(),
        type: 'button',
        'aria-pressed': String(current === value),
        dataset: { layout: value, focusKey: `layout:${value}` },
        onClick: () => {
          if (dayLayout() === value) return;
          setDayLayout(value);
          render();
        },
      },
      ui.icon(iconName, { size: 16 }),
      label,
    );
  return ui.h('div', { class: 'layout-switch', role: 'group', 'aria-label': t('board.layout') }, option('boxes', 'grid', t('board.layoutBoxes')), option('list', 'list', t('board.layoutList')));
}

/** Between the matrix and the waiting list: jot down whatever comes up without leaving the board.
 *  The task lands in the waiting list below, for this day. */
function quickAddForm() {
  const { ui, i18n } = ctx;
  const { t } = i18n;
  const input = ui.h('input', {
    class: 'dump__input',
    type: 'text',
    maxlength: 200,
    autocomplete: 'off',
    enterkeyhint: 'done',
    placeholder: t('dump.whatsOnYourMind'),
    'aria-label': t('dump.whatsOnYourMind'),
    dataset: { focusKey: 'quick-add' },
  });
  const onSubmit = (event) => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    input.value = '';
    if (!roomForTask()) return;
    ctx.store.addTask({ title, date: ctx.getDate() }); // re-renders; focus returns to the field by its key
  };
  return ui.h(
    'section',
    { class: 'quick-add', 'aria-label': t('board.quickAddLabel') },
    ui.h('p', { class: 'quick-add__slogan' }, t('board.quickAdd')),
    ui.h(
      'form',
      { class: 'dump__add', onSubmit },
      ui.h('span', { class: 'dump__add-icon', 'aria-hidden': 'true', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' }),
      input,
      ui.h('button', { class: 'btn btn-primary dump__add-btn', type: 'submit' }, ui.icon('plus', { size: 16 }), t('dump.add')),
    ),
  );
}

/** Timer-only changes: update every clock in place so open popovers and the tip keep their anchors. */
function refreshClocks() {
  for (const el of boardEl.querySelectorAll('.task-card__clock')) {
    const task = findTask(el.dataset.timerId);
    if (task) timer.renderClock(el, task);
  }
}

function matrix(tasks) {
  return ctx.ui.h(
    'div',
    { class: 'matrix board__matrix' },
    QUADRANTS.map((quadrant) => quadrantPanel(quadrant, tasks.filter((task) => task.quadrant === quadrant))),
  );
}

function quadrantPanel(quadrant, tasks) {
  const { ui, i18n } = ctx;
  const labelId = `quadrant-${quadrant}-label`;
  // The footer is a single "+" that adds a task straight into this quadrant (owner request:
  // the old "…" menu is gone).
  const add = ui.h(
    'button',
    {
      class: 'btn-icon quadrant__add',
      type: 'button',
      'aria-label': i18n.t('board.addTask'),
      title: i18n.t('board.addTask'),
      dataset: { focusKey: `addbtn:${quadrant}` },
      onClick: () => startAdding(quadrant),
    },
    ui.icon('plus', { size: 22 }),
  );
  const active = tasks.filter((task) => !isRecord(task)).length;
  return ui.h(
    'section',
    { class: `quadrant quadrant--${quadrant}`, 'aria-labelledby': labelId, dataset: { quadrant } },
    ui.h(
      'header',
      { class: 'quadrant__head' },
      quadrantIcon(quadrant),
      ui.h(
        'div',
        { class: 'quadrant__heading' },
        ui.h('h3', { class: 'quadrant__label', id: labelId }, i18n.quadrantLabel(quadrant)),
        ui.h('p', { class: 'quadrant__sub' }, i18n.quadrantName(quadrant)),
      ),
      ui.h('span', { class: 'quadrant__count', 'aria-hidden': 'true' }, String(active)),
    ),
    ui.h('div', { class: 'quadrant__body' }, tasks.map(taskCard), adding === quadrant && addRow(quadrant)),
    ui.h('div', { class: 'quadrant__footer' }, add),
  );
}

/** The round "done mark" checkbox — shared by board cards and waiting cards (a task is completed
 *  the same way in any of the five categories). */
function doneControl(task) {
  const { ui, i18n } = ctx;
  const check = ui.h('input', {
    class: 'task-card__check',
    type: 'checkbox',
    checked: task.done,
    'aria-label': task.title,
    title: i18n.t(task.done ? 'board.markUndone' : 'board.markDone'),
    dataset: { focusKey: `check:${task.id}` },
    onChange: (event) => ctx.store.toggleDone(task.id, event.currentTarget.checked),
  });
  return ui.h('label', { class: 'task-card__done' }, check);
}

/** The clock opens the popover straight on the timer picker (stopwatch / countdown). */
function clockButton(task) {
  const clock = ctx.ui.h('button', {
    class: 'task-card__clock',
    type: 'button',
    'aria-haspopup': 'dialog',
    dataset: { timerId: task.id, focusKey: `clock:${task.id}` },
    onClick: (event) => openTaskPopover(task.id, event.currentTarget, { view: 'timer' }),
  });
  timer.renderClock(clock, task);
  return clock;
}

function taskCard(task) {
  if (isRecord(task)) return recordCard(task);
  const { ui } = ctx;
  const clock = clockButton(task);
  return ui.h(
    'div',
    { class: `task-card ${task.done ? 'task-card--done' : ''}`.trim(), dataset: { id: task.id } },
    doneControl(task),
    priorityButton(ctx, task, { onDelete: () => deleteTasks([task]) }),
    titleButton(task),
    ui.h('div', { class: 'task-card__actions' }, clock, scheduleButton(task), deleteButton(task)),
  );
}

/** ⏩ between the clock and the ✕: opens the schedule picker (next day + postpone), the way the
 *  clock opens the timer picker. */
function scheduleButton(task) {
  return ctx.ui.h(
    'button',
    {
      class: 'task-card__forward',
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-label': ctx.i18n.t('popover.nextDay'),
      title: ctx.i18n.t('schedule.title'),
      dataset: { focusKey: `fwd:${task.id}` },
      onClick: (event) => openTaskPopover(task.id, event.currentTarget, { view: 'schedule' }),
    },
    ctx.ui.icon('clock', { size: 16 }), // the card's scheduling button: next day / postpone
  );
}

/** Small red ✕ at the far right of a card: deletes the task at once (with an Undo toast). */
function deleteButton(task) {
  return ctx.ui.h(
    'button',
    {
      class: 'task-card__delete',
      type: 'button',
      'aria-label': `${ctx.i18n.t('board.deleteTask')}: ${task.title}`,
      title: ctx.i18n.t('board.deleteTask'),
      dataset: { focusKey: `del:${task.id}` },
      onClick: () => deleteTasks([task]),
    },
    ctx.ui.icon('close', { size: 15 }),
  );
}

/** The title opens the popover; a task on the plan for the n-th time carries a "×n" badge. */
function titleButton(task) {
  return ctx.ui.h(
    'button',
    {
      class: 'task-card__title',
      type: 'button',
      'aria-haspopup': 'dialog',
      dataset: { focusKey: `title:${task.id}` },
      onClick: (event) => openTaskPopover(task.id, event.currentTarget, { view: 'edit' }),
    },
    attemptBadge(ctx, task),
    task.title,
  );
}

/**
 * A task pulled to a later day stays here as a record: faded red, not counted, nothing to tick
 * or start — it only shows how the day went and where the task continued.
 */
/**
 * What was left undone on this day and pulled to another one. While the work is still open, tapping it
 * brings the task back here — that is the way out of a pull made by mistake. Once the task has been
 * finished, the record is locked: history of a finished job is not rewritten.
 */
function recordCard(task) {
  const { ui, i18n, dates } = ctx;
  const chain = carriedChain(task);
  const open = Boolean(chain.last) && !chain.last.done; // no live task behind it: history only, nothing to bring back
  const label = open ? i18n.t('carry.pullBack', { date: dates.formatShort(task.date) }) : i18n.t('carry.recordLocked');
  const inner = [ui.h('span', { class: 'task-card__title task-card__title--record' }, attemptBadge(ctx, task), task.title), recordLabel(ctx, task)];
  return open
    ? ui.h(
        'button',
        { class: 'task-card task-card--record', type: 'button', dataset: { id: task.id }, title: label, 'aria-label': `${task.title} — ${label}`, onClick: () => pullBack(task, chain) },
        ...inner,
      )
    : ui.h('div', { class: 'task-card task-card--record is-locked', dataset: { id: task.id }, title: label }, ...inner);
}

/** Follows the pulls from a record: every record on the way, and the task that carries the work now. */
function carriedChain(record) {
  const tasks = ctx.store.get().tasks.filter((task) => !task.deleted);
  const records = [record];
  let current = record;
  while (true) {
    const next = tasks.find((task) => task.carriedFrom === current.id);
    if (!next || records.some((item) => item.id === next.id)) return { records, last: current === record ? null : current };
    if (next.carriedTo === null) return { records, last: next };
    records.push(next);
    current = next;
  }
}

/** Undoes a pull: the task comes back to this day, one attempt fewer, and the records make way. */
function pullBack(record, chain = carriedChain(record)) {
  const { store, dates, i18n } = ctx;
  if (!chain.last) return; // the task was deleted: its record brings nothing back
  const token = store.undoable(() => {
    store.moveTaskToDate(chain.last.id, record.date);
    store.updateTask(chain.last.id, { attempt: Math.max(1, chain.last.attempt - chain.records.length) });
    for (const item of chain.records) store.removeTask(item.id);
  });
  undoToast(i18n.t('toast.pulledBack', { date: dates.formatShort(record.date) }), token);
}

/** Inline "add task" row: Enter or blur with text commits, Escape or an empty blur discards. */
function addRow(quadrant) {
  const { ui, i18n } = ctx;
  let settled = false;
  const finish = (commit) => {
    if (settled) return;
    settled = true;
    const title = input.value.trim();
    if (commit && title) {
      // Born in a quadrant, so it carries that quadrant's label from the start.
      if (!roomForTask()) return;
      ctx.store.addTask({ title, date: ctx.getDate(), quadrant, tag: quadrant }); // the re-render opens a fresh row
      return;
    }
    adding = null;
    row.remove();
    if (!commit) boardEl.querySelector(`[data-focus-key="more:${quadrant}"]`)?.focus();
  };
  const input = ui.h('input', {
    class: 'task-card__input',
    type: 'text',
    maxlength: 200,
    placeholder: i18n.t('board.newTask'),
    'aria-label': i18n.t('board.newTask'),
    dataset: { focusKey: `add:${quadrant}` },
    onKeydown: (event) => {
      if (event.key === 'Enter') finish(true);
      else if (event.key === 'Escape') finish(false);
      else return;
      event.preventDefault();
    },
    onBlur: () => finish(true),
  });
  const row = ui.h('div', { class: 'task-card task-card--new' }, input);
  return row;
}

// ---------- Waiting list ----------

/**
 * Tasks left unplaced on stage 3 wait here, on hold for the day (SPEC §2): the owner keeps the
 * day's essentials on the board and the rest in reserve. Each can be placed, or organised from
 * its popover, at any time. Records of tasks pulled forward from here are listed too.
 */
// ---------- Waiting list order (remembered per browser) ----------

const SORT_KEY = 'levelix:waitingSort';
const SORTS = ['newest', 'oldest', 'priority'];

function waitingSort() {
  try {
    const saved = localStorage.getItem(SORT_KEY);
    return SORTS.includes(saved) ? saved : 'newest';
  } catch {
    return 'newest';
  }
}

/** Newest / oldest by creation date, or by priority label (Do now → Drop, unlabelled last; newest first within). */
function sortWaiting(tasks) {
  const newest = (a, b) => b.createdAt.localeCompare(a.createdAt) || b.order - a.order;
  const rank = (task) => (task.tag ? QUADRANTS.indexOf(task.tag) : QUADRANTS.length);
  const sort = waitingSort();
  const compare = sort === 'oldest' ? (a, b) => -newest(a, b) : sort === 'priority' ? (a, b) => rank(a) - rank(b) || newest(a, b) : newest;
  return [...tasks].sort(compare);
}

function openSortMenu(anchor) {
  const { ui, i18n } = ctx;
  const current = waitingSort();
  ui.menu({
    anchor,
    items: SORTS.map((sort) => ({
      label: i18n.t(`board.sort.${sort}`),
      iconEl: ui.h('span', { class: 'menu__check', 'aria-hidden': 'true' }, sort === current ? ui.icon('check', { size: 16 }) : null),
      onSelect: () => {
        try {
          localStorage.setItem(SORT_KEY, sort);
        } catch {
          /* storage blocked — the order applies until the next render */
        }
        render();
      },
    })),
  });
}

// The waiting list and the repeat section follow you on every day, so each stays folded behind its
// heading until opened (remembered per browser).
const OPEN_KEYS = { waiting: 'levelix:waitingOpen', repeat: 'levelix:repeatOpen' };
const openChoice = {}; // this session's choices, for when storage is blocked

function sectionOpen(name) {
  if (openChoice[name] !== undefined) return openChoice[name];
  try {
    return localStorage.getItem(OPEN_KEYS[name]) === '1';
  } catch {
    return false;
  }
}

function toggleSection(name) {
  openChoice[name] = !sectionOpen(name);
  try {
    localStorage.setItem(OPEN_KEYS[name], openChoice[name] ? '1' : '0');
  } catch {
    /* storage blocked — the choice lasts for this visit */
  }
  render();
}

/** The heading of a foldable section: a chevron plus its label. */
function foldButton(name, label, controls) {
  return ctx.ui.h(
    'button',
    {
      class: `${name}__toggle fold-toggle`,
      type: 'button',
      'aria-expanded': String(sectionOpen(name)),
      'aria-controls': controls,
      dataset: { focusKey: `${name}-toggle` },
      onClick: () => toggleSection(name),
    },
    ctx.ui.icon('chevron-down', { size: 16 }),
    label,
  );
}

// ---------- Waiting list search (Pro) ----------

let waitingQuery = ''; // kept across re-renders, for this visit

/** Accents, capitals and greeklish do not matter: "xartia" finds "Χαρτιά" (js/search.js). */
const matchesQuery = (task) => matchesSearch(task.title, waitingQuery);

/** A small search field in the waiting list's heading: the list below follows each key. On Free it shows
 *  with a lock, and pressing it asks to go Pro. */
function waitingSearch(refill) {
  const { ui, i18n } = ctx;
  if (!isPro()) {
    return ui.h(
      'button',
      {
        class: 'waiting__search is-locked',
        type: 'button',
        'aria-label': `${i18n.t('board.search')} (${i18n.t('pro.badge')})`,
        dataset: { focusKey: 'waiting-search' },
        onClick: (event) => {
          const pop = ui.popover({ anchor: event.currentTarget, content: proVeil({ onGoPro: () => pop.close() }), className: 'popover--pro', label: i18n.t('pro.locked') });
        },
      },
      ui.icon('lock', { size: 13 }),
      ui.h('span', { class: 'waiting__search-text' }, i18n.t('board.search')),
    );
  }
  return ui.h(
    'label',
    { class: 'waiting__search' },
    ui.icon('search', { size: 14 }),
    ui.h('input', {
      class: 'waiting__search-input',
      type: 'search',
      value: waitingQuery,
      placeholder: i18n.t('board.search'),
      'aria-label': i18n.t('board.searchLabel'),
      'aria-controls': 'waiting-list',
      autocomplete: 'off',
      dataset: { focusKey: 'waiting-search' },
      onInput: (event) => {
        waitingQuery = event.currentTarget.value;
        refill();
      },
      onKeydown: (event) => {
        if (event.key !== 'Escape' || !waitingQuery) return;
        event.preventDefault();
        event.currentTarget.value = waitingQuery = '';
        refill();
      },
    }),
  );
}

function waitingPanel(tasks) {
  const { ui, i18n } = ctx;
  const active = tasks.filter((task) => !isRecord(task));
  const open = sectionOpen('waiting');
  // The list is refilled in place while typing, so the search field keeps its focus and caret.
  const list = open ? ui.h('div', { class: 'waiting__list', id: 'waiting-list' }) : null;
  const refill = () => {
    if (!isPro()) waitingQuery = '';
    const shown = tasks.filter(matchesQuery);
    list.replaceChildren(...(shown.length ? shown.map(waitingCard) : [ui.h('p', { class: 'waiting__none text-muted' }, i18n.t('board.searchNone'))]));
  };
  if (list) refill();
  return ui.h(
    'section',
    { class: `waiting ${open ? '' : 'is-collapsed'}`.trim(), 'aria-labelledby': 'waiting-label' },
    ui.h(
      'div',
      { class: 'waiting__head' },
      ui.h('h3', { class: 'waiting__label', id: 'waiting-label' }, foldButton('waiting', i18n.t('board.waiting', { n: active.length }), 'waiting-list')),
      ui.h('p', { class: 'waiting__hint' }, i18n.t('board.waitingHint')),
      open && waitingSearch(refill),
      open &&
        ui.h(
          'button',
          {
            class: 'btn btn-sm waiting__sort',
            type: 'button',
            'aria-haspopup': 'menu',
            'aria-label': i18n.t('board.sort.label', { current: i18n.t(`board.sort.${waitingSort()}`) }),
            dataset: { focusKey: 'waiting-sort' },
            onClick: (event) => openSortMenu(event.currentTarget),
          },
          i18n.t(`board.sort.${waitingSort()}`),
          ui.icon('chevron-down', { size: 14 }),
        ),
    ),
    list,
  );
}

/** The free plan holds 100 open tasks; past that, adding says so and points at the plans. */
function roomForTask() {
  return canAddTask({ store: ctx.store, ui: ctx.ui, i18n: ctx.i18n, onSeePlans: ctx.showPlans });
}

const INSERT_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M5 3h14"/><path d="m18 13-6-6-6 6"/><path d="M12 7v14"/></svg>';

/** The insert arrow: puts the waiting task on the open day, in its tag's quadrant — or, untagged, asks which. */
function insertButton(task) {
  const { ui, i18n } = ctx;
  const label = task.tag ? i18n.t('board.insertAs', { label: i18n.quadrantLabel(task.tag) }) : i18n.t('board.insertPick');
  return ui.h(
    'button',
    {
      class: `task-card__insert ${task.tag ? `priority-icon--${task.tag}` : 'task-card__insert--none'}`,
      type: 'button',
      'aria-haspopup': task.tag ? null : 'menu',
      'aria-label': label,
      title: label,
      dataset: { focusKey: `insert:${task.id}` },
      onClick: (event) => (task.tag ? putOnDay(task, task.tag) : openInsertMenu(task, event.currentTarget)),
    },
    ui.h('span', { 'aria-hidden': 'true', html: INSERT_ICON }),
  );
}

function openInsertMenu(task, anchor) {
  ctx.ui.menu({
    anchor,
    items: QUADRANTS.map((quadrant) => ({ label: quadrantAxes(ctx, quadrant), iconEl: quadrantGlyph(ctx, quadrant), onSelect: () => putOnDay(task, quadrant) })),
  });
}

/** Puts the task on the open day in `quadrant`. A repeat task never leaves its section: it sends a copy. */
function putOnDay(task, quadrant, date = ctx.getDate(), order = null) {
  if (!task.repeat && date === ctx.getDate() && order === null) return fileWithTag(ctx, task, quadrant);
  if (task.repeat && !roomForTask()) return; // a copy on the day is a new open task
  const { store } = ctx;
  const place = order ?? ctx.store.tasksForDate(date).reduce((max, item) => Math.max(max, item.order + 1), Date.now());
  store.undoable(() => {
    if (task.repeat) {
      const copy = store.addTask({ title: task.title, date, quadrant, tag: quadrant, repeatOf: task.id });
      store.reorderTask(copy.id, place);
      return;
    }
    store.setQuadrant(task.id, quadrant, date);
    store.reorderTask(task.id, place);
    store.setTag(task.id, quadrant);
  });
}

/** Standing tasks that never leave the list: drag one in to make it repeat, out to stop. Each keeps a
 *  green count of the days it was done and a red count of the days it was not. */
function repeatPanel(tasks) {
  const { ui, i18n } = ctx;
  const open = sectionOpen('repeat');
  return ui.h(
    'section',
    { class: `repeat ${open ? '' : 'is-collapsed'}`.trim(), 'aria-labelledby': 'repeat-label' },
    ui.h(
      'div',
      { class: 'repeat__head' },
      ui.h('h3', { class: 'repeat__label', id: 'repeat-label' }, foldButton('repeat', i18n.t('board.repeat', { n: tasks.length }), 'repeat-list')),
      ui.h('p', { class: 'repeat__hint' }, i18n.t(tasks.length ? 'board.repeatHint' : 'board.repeatEmpty')),
    ),
    open && tasks.length ? ui.h('div', { class: 'repeat__list', id: 'repeat-list' }, tasks.map(repeatCard)) : null,
  );
}

function repeatCard(task) {
  const { ui } = ctx;
  return ui.h(
    'div',
    { class: 'task-card waiting-card repeat-card', dataset: { id: task.id } },
    priorityButton(ctx, task, { onDelete: () => deleteTasks([task]) }),
    repeatScore(task),
    titleButton(task),
    insertButton(task),
  );
}

/** green = days done, red = days missed. */
function repeatScore(task) {
  const { ui, i18n } = ctx;
  const label = i18n.t('board.repeatScore', { hits: task.hits, misses: task.misses });
  return ui.h(
    'span',
    { class: 'repeat-score', title: label, 'aria-label': label },
    ui.h('span', { class: 'repeat-score__hit' }, String(task.hits)),
    ui.h('span', { class: 'repeat-score__miss' }, String(task.misses)),
  );
}

function waitingCard(task) {
  if (isRecord(task)) return recordCard(task);
  const { ui } = ctx;
  // A waiting task is completed like any other (its own checkbox). The insert arrow right after it puts the
  // task on this day in its tag's quadrant; the tag icon opens the priority menu (label, or delete).
  return ui.h(
    'div',
    { class: `task-card waiting-card ${task.done ? 'task-card--done' : ''}`.trim(), dataset: { id: task.id } },
    doneControl(task),
    priorityButton(ctx, task, { onDelete: () => deleteTasks([task]) }),
    titleButton(task),
    insertButton(task), // on the right, where the ✕ was: delete is in the priority menu and in rename
  );
}

// ---------- Tip anchor ----------

/**
 * The "Done mark ✅" bubble points at the first checkbox from the free space left of the matrix,
 * as on the design board. Without that space the shell shows it under the stage header instead,
 * where it hides nothing.
 */
function markTipAnchor() {
  if (narrowScreen.matches) return;
  const card = boardEl.querySelector('.board__matrix .task-card:not(.task-card--new):not(.task-card--record)');
  if (!card) return;
  const room = (root.clientWidth - boardEl.querySelector('.matrix').offsetWidth) / 2;
  if (room < TIP_ROOM) return;
  const anchor = card.querySelector('.task-card__check');
  anchor.dataset.tipAnchor = '';
  anchor.dataset.tipTail = 'right';
}

// ---------- Focus bookkeeping across re-renders ----------

function focusedKey() {
  const el = document.activeElement;
  return root?.contains(el) ? (el.dataset.focusKey ?? null) : null;
}

function restoreFocus(key) {
  if (key) boardEl.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

// ---------- Add a task straight into a quadrant (the footer "+") ----------

function startAdding(quadrant) {
  adding = quadrant;
  render();
  boardEl.querySelector(`[data-focus-key="add:${quadrant}"]`)?.focus();
}

// ---------- Undoable batch actions ----------

/** Each toast reverts its own step (`token` from store.undoable), even with several toasts open. */
function undoToast(message, token, extra = []) {
  if (!token) return;
  ctx.ui.toast(message, { actions: [...extra, { label: ctx.i18n.t('toast.undo'), onClick: () => ctx.store.undo(token) }] });
}

function nextVisibleDay(fromKey) {
  // "Next day" means the next day — Saturday and Sunday included. (It used to skip the weekend, which
  // made a Saturday task land on Monday and look lost.)
  return ctx.dates.addDays(fromKey, 1);
}

/** Moves tasks to another day. Every day (weekends included) is shown on the calendar, so a moved
 *  task is always reachable. */
function moveTasks(tasks, dateKey) {
  const { store, dates, i18n } = ctx;
  const token = store.undoable(() => tasks.forEach((task) => store.moveTaskToDate(task.id, dateKey)));
  // Where it went is one tap away, so a moved task is never lost.
  undoToast(i18n.t('toast.movedTo', { date: dates.formatShort(dateKey) }), token, [
    { label: i18n.t('toast.openDay'), onClick: () => ctx.setDate(dateKey) },
  ]);
}


function deleteTasks(tasks) {
  const { store, i18n } = ctx;
  const token = store.undoable(() => tasks.forEach((task) => store.removeTask(task.id)));
  undoToast(tasks.length === 1 ? i18n.t('toast.deleted') : i18n.t('toast.deletedMany', { n: tasks.length }), token);
}

// ---------- Task popover ("fast organize": timer · postpone · next day, plus edit / move / delete) ----------

function closePopover() {
  popover?.close();
  popover = null;
}

// Every card action has its own control: the clock opens the timer, the ⏩ opens the schedule
// picker (next day + postpone), the ✕ deletes, and the title opens rename. So the popover simply
// shows whichever of those three panels was requested.
function openTaskPopover(id, anchor, { view = 'edit' } = {}) {
  closePopover();
  const task = findTask(id);
  if (!task) return;
  popoverView = { id, view, focusKey: anchor.dataset.focusKey ?? '' };
  const body = ctx.ui.h('div', { class: 'task-popover' });
  // Rename opens under the task, so the whole title reads top to bottom (the page scrolls to it).
  popover = ctx.ui.popover({ anchor, content: body, className: `popover--task${view === 'edit' ? ' popover--rename' : ''}`, label: task.title, below: view === 'edit', onClose: () => { popover = null; } });
  if (view === 'timer') showTimerPicker(task, body);
  else if (view === 'schedule') showSchedulePicker(task, body);
  else showEdit(task, body);
  // The timer and moving a task to another day are Pro: on Free the picker shows, and pressing an option asks to go Pro.
  if (view !== 'edit' && !isPro()) lockPopover(body);
}

function lockPopover(body) {
  body.replaceChildren(proGate({ content: [...body.childNodes], onGoPro: closePopover }));
  popover?.reposition();
}

/** Swaps the popover content, re-positions it and focuses `focusEl`. */
function showView(body, children, focusEl) {
  body.replaceChildren(...children);
  popover?.reposition();
  focusEl?.focus();
  if (focusEl instanceof HTMLInputElement && focusEl.type === 'text') focusEl.select();
}

/** The picker title doubles as the rename control: click it to edit; `back` re-opens this picker
 *  after saving/cancelling. */
function editableTitle(task, body, back) {
  const { ui, i18n } = ctx;
  return ui.h(
    'button',
    { class: 'task-popover__title task-popover__title--edit', type: 'button', title: i18n.t('board.renameTask'), 'aria-label': i18n.t('board.renameTask'), onClick: () => showEdit(task, body, back) },
    ui.h('span', { class: 'task-popover__title-text' }, task.title),
    ui.h('span', {
      class: 'task-popover__pencil',
      'aria-hidden': 'true',
      html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    }),
  );
}

function sendToNextDay(task) {
  closePopover();
  moveTasks([task], nextVisibleDay(task.date));
}

/** Moves the task to the end of another quadrant (or the waiting list when quadrant is null);
 *  one undo reverts both changes. */
function moveToQuadrant(task, quadrant) {
  const { store } = ctx;
  const last = currentTasks().reduce((max, item) => Math.max(max, item.order + 1), Date.now());
  store.undoable(() => {
    store.setQuadrant(task.id, quadrant, ctx.getDate()); // placing a backlog task assigns it to this day
    store.reorderTask(task.id, last);
    // Dropped into a quadrant, the card takes that priority as its tag (quadrant to quadrant too).
    // Dropped back on the waiting list it keeps its tag, so one tap on the icon files it again.
    if (quadrant) store.setTag(task.id, quadrant);
  });
}

// ---------- Drag & drop (Pointer Events): grab a card and drop it in another quadrant ----------
// A plain click still opens the popover / toggles the checkbox; a press past the threshold (or a
// touch long-press) lifts the card. Controls (checkbox, clock, ✕, menus) never start a drag.

/** The click that immediately follows a completed drag is swallowed so it does not open a popover. */
function onClickCapture(event) {
  if (suppressClick) {
    event.stopPropagation();
    event.preventDefault();
  }
}

/** The card a pointer press should drag, or null (records, add-rows and controls are not draggable). */
function draggableCardAt(target) {
  const row = target.closest('.week-task');
  if (row) {
    if (row.classList.contains('is-record') || row.classList.contains('board-ghost')) return null;
    return target.closest('.task-card__check, .task-card__priority, .week-task__rename, .task-card__clock, .task-card__forward, .task-card__delete') ? null : row;
  }
  const card = target.closest('.task-card');
  if (!card || card.classList.contains('task-card--new') || card.classList.contains('task-card--record')) return null;
  if (target.closest('.task-card__check, .task-card__priority, .task-card__insert, .task-card__clock, .task-card__forward, .task-card__delete, .quadrant__add, .waiting-place, .fold-toggle')) return null;
  return card;
}

function onPointerDown(event) {
  if (event.button !== 0 || !event.isPrimary || drag) return;
  const card = draggableCardAt(event.target);
  if (!card) return;
  const touch = event.pointerType === 'touch';
  drag = {
    card,
    id: card.dataset.id,
    pointerId: event.pointerId,
    touch,
    startX: event.clientX,
    startY: event.clientY,
    lastX: event.clientX,
    lastY: event.clientY,
    offsetX: 0,
    offsetY: 0,
    active: false,
    ghost: null,
    target: null,
    raf: 0,
    press: 0,
  };
  if (!touch) return; // capture is taken only once a drag actually starts (in liftCard), so a
  // plain click still lands on the title/checkbox and opens the popover / toggles.
  // Touch: lift after a still press so a plain swipe still scrolls the page.
  drag.press = setTimeout(() => {
    if (!drag || drag.active) return;
    liftCard(drag);
    positionGhost(drag);
  }, LONG_PRESS_MS);
}

function onPointerMove(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  drag.lastX = event.clientX;
  drag.lastY = event.clientY;
  if (!drag.active) {
    if (Math.hypot(drag.lastX - drag.startX, drag.lastY - drag.startY) < DRAG_THRESHOLD) return;
    if (drag.touch) return endDrag(); // moved before the long press: a scroll, not a drag
    liftCard(drag);
  }
  positionGhost(drag);
  setDropTarget(drag, targetAt(drag.lastX, drag.lastY));
}

/** While a card is lifted the page must not scroll under the finger. */
function onTouchMove(event) {
  if (drag?.active && event.cancelable) event.preventDefault();
}

/** A touch drag begins with a long press, so the browser's long-press menu must not open. */
function onContextMenu(event) {
  if (drag?.touch) event.preventDefault();
}

function onPointerUp(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const { id, active, target, slot } = drag;
  endDrag();
  if (!active) return; // a plain press: the click handler takes over
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  if (target?.classList.contains('week-day')) dropOnDay(id, target, slot);
  else if (target) dropOnto(id, target);
}

function onPointerCancel(event) {
  if (drag && event.pointerId === drag.pointerId) endDrag();
}

function positionGhost(current) {
  current.ghost.style.transform = `translate(${current.lastX - current.offsetX}px, ${current.lastY - current.offsetY}px)`;
}

/** Turns the press into a drag: a fixed ghost follows the pointer, the original card dims. */
function liftCard(current) {
  const rect = current.card.getBoundingClientRect();
  // A wide waiting-list card is dragged as the piece it becomes once dropped: a quadrant card, in a
  // quadrant's width, with the grabbed point kept under the pointer.
  const row = current.card.classList.contains('week-task');
  const width = row ? rect.width : Math.min(rect.width, quadrantCardWidth() ?? rect.width);
  const task = findTask(current.card.dataset.id);
  const asPlaced = task && !isRecord(task) && current.card.classList.contains('waiting-card') && quadrantCardWidth() !== null;
  current.offsetX = (current.startX - rect.left) * (width / rect.width);
  const ghost = asPlaced ? taskCard({ ...task, quadrant: task.tag ?? 'do' }) : current.card.cloneNode(true);
  // A line of the week or of the day's list is dragged as that line.
  ghost.className = row ? `${current.card.className.replace('is-open', '')} board-ghost board-ghost--row` : 'task-card board-ghost task-card--dragging';
  ghost.removeAttribute('data-id');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.style.width = `${width}px`;
  document.body.append(ghost);
  current.offsetY = Math.min(current.startY - rect.top, ghost.offsetHeight - 8);
  current.ghost = ghost;
  current.active = true;
  try {
    current.card.setPointerCapture(current.pointerId); // route moves/up here now the drag is live
  } catch {
    /* pointer already released */
  }
  window.getSelection()?.removeAllRanges(); // nothing stays selected under a lifted card
  current.card.classList.add('task-card--lifted');
  root.classList.add('board--dragging');
  current.raf = requestAnimationFrame(() => autoScroll(current));
}

/** Width of a card slot inside a quadrant (its content box), or null when there is no quadrant. */
function quadrantCardWidth() {
  const quadrant = root.querySelector('.quadrant');
  if (!quadrant) return null;
  const style = getComputedStyle(quadrant);
  return quadrant.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
}

/** The quadrant or waiting list under the pointer, or null. */
function targetAt(x, y) {
  const el = document.elementFromPoint(x, y)?.closest('.quadrant, .waiting, .repeat, .week-day');
  return el && root.contains(el) ? el : null;
}

function setDropTarget(current, target) {
  if (current.target !== target) {
    current.target?.classList.remove('is-drop-target');
    target?.classList.add('is-drop-target');
    current.target = target;
  }
  setSlot(current, target?.classList.contains('week-day') ? slotIn(target, current.lastY, current.id) : null);
}

/** Where in a day (or a box of the day's list) the dragged line would land: before or after the line
 *  nearest the pointer, or null for the end of it. */
function slotIn(section, y, id) {
  const rows = [...section.querySelectorAll('.week-task:not(.is-record)')].filter((row) => row.dataset.id !== id);
  if (!rows.length) return null;
  // The line under the pointer decides (its upper half: before it, its lower half: after it), so between
  // two boxes the task takes the box of the line it is over.
  const over = rows.find((row) => {
    const rect = row.getBoundingClientRect();
    return y >= rect.top && y <= rect.bottom;
  });
  if (over) {
    const rect = over.getBoundingClientRect();
    return { row: over, before: y < rect.top + rect.height / 2 };
  }
  const next = rows.find((row) => y < row.getBoundingClientRect().top);
  return next ? { row: next, before: true } : { row: rows.at(-1), before: false };
}

/** The line that shows where the task will land. */
function setSlot(current, slot) {
  if (current.slot?.row === slot?.row && current.slot?.before === slot?.before) return;
  current.slot?.row.classList.remove('is-drop-before', 'is-drop-after');
  slot?.row.classList.add(slot.before ? 'is-drop-before' : 'is-drop-after');
  current.slot = slot;
}

/** Drops a line on a day of the week or a box of the day's list, in the place the line showed: it takes
 *  that day and, beside other tasks, their priority (a box of the list gives its own). Another day is Pro. */
function dropOnDay(id, section, slot) {
  const task = findTask(id);
  if (!task || isRecord(task)) return;
  const { store, dates, i18n } = ctx;
  const date = section.dataset.day;
  const anchor = slot && findTask(slot.row.dataset.id);
  const quadrant = section.dataset.quadrant ?? anchor?.quadrant ?? task.quadrant ?? task.tag ?? 'do';
  const moving = !task.repeat && task.quadrant !== null && task.date !== date;
  if (moving && !isPro()) {
    ctx.ui.toast(i18n.t('week.movePro'), { actions: [{ label: i18n.t('plan.goPro'), onClick: openPlans }] });
    return;
  }
  const order = anchor ? orderBeside(section, slot, anchor, id) : null;
  if (task.repeat || task.quadrant === null) return putOnDay(task, quadrant, date, order);
  const place = order ?? store.tasksForDate(date).reduce((max, item) => Math.max(max, item.order + 1), Date.now());
  const token = store.undoable(() => {
    if (task.quadrant !== quadrant || task.date !== date) store.setQuadrant(task.id, quadrant, date);
    if (task.quadrant !== quadrant) store.setTag(task.id, quadrant);
    store.reorderTask(task.id, place);
  });
  if (moving) undoToast(i18n.t('toast.movedTo', { date: dates.formatShort(date) }), token);
}

/** An order between the line it lands beside and that line's neighbour on the other side (when that one
 *  is in the same box), so the task shows exactly where it was dropped. */
function orderBeside(section, slot, anchor, id) {
  const rows = [...section.querySelectorAll('.week-task:not(.is-record)')].filter((row) => row.dataset.id !== id);
  const neighbour = rows[rows.indexOf(slot.row) + (slot.before ? -1 : 1)];
  const other = neighbour && findTask(neighbour.dataset.id);
  if (!other || other.quadrant !== anchor.quadrant) return anchor.order + (slot.before ? -1 : 1);
  return (anchor.order + other.order) / 2;
}

/** Scrolls the page while the pointer rests near the top/bottom edge (stacked mobile layout). */
function autoScroll(current) {
  if (drag !== current) return;
  const dy = current.lastY < SCROLL_EDGE ? -SCROLL_STEP : current.lastY > window.innerHeight - SCROLL_EDGE ? SCROLL_STEP : 0;
  if (dy) {
    window.scrollBy(0, dy);
    setDropTarget(current, targetAt(current.lastX, current.lastY));
  }
  current.raf = requestAnimationFrame(() => autoScroll(current));
}

/** Drops the task into a quadrant (or back to the waiting list when dropped on the waiting panel). */
function dropOnto(id, target) {
  const task = findTask(id);
  if (!task) return;
  const { store } = ctx;
  const toRepeat = target.classList.contains('repeat');
  if (toRepeat && task.repeat) return;
  const quadrant = toRepeat || target.classList.contains('waiting') ? null : target.dataset.quadrant ?? null;
  // Dragged out of the four boxes, finished work goes back on hold: the tick is cleared in the same
  // move, so the card shows up in the list it was dropped in instead of vanishing from the day.
  const reopen = () => (quadrant === null && task.done ? store.toggleDone(task.id, false) : undefined);
  if (toRepeat) return store.undoable(() => (reopen(), store.setRepeat(task.id, true)));
  // A repeat task: out of the section, or a copy on the day it was dropped on.
  if (task.repeat) return quadrant ? putOnDay(task, quadrant) : store.undoable(() => (reopen(), store.setRepeat(task.id, false)));
  if (task.quadrant === quadrant) return;
  store.undoable(() => (reopen(), moveToQuadrant(task, quadrant)));
}

function endDrag() {
  if (!drag) return;
  const d = drag;
  drag = null;
  clearTimeout(d.press);
  cancelAnimationFrame(d.raf);
  d.ghost?.remove();
  d.target?.classList.remove('is-drop-target');
  d.slot?.row.classList.remove('is-drop-before', 'is-drop-after');
  d.card.classList.remove('task-card--lifted');
  root?.classList.remove('board--dragging');
  if (d.card.hasPointerCapture?.(d.pointerId)) d.card.releasePointerCapture(d.pointerId);
}

// ----- ▶ Stopwatch / countdown picker -----

async function beginTimer(task, options) {
  if (await timer.start(task, options)) closePopover();
}

async function resumeFromPicker(task) {
  if (await timer.resume(task)) closePopover();
}

/** "Tracked so far: 12:30" — tap it to write in by hand how long the task really took. */
function trackedButton(task, body) {
  const { ui, i18n } = ctx;
  const total = timer.tracked(task);
  const label = total > 0 ? i18n.t('timer.tracked', { time: timer.formatTime(total) }) : i18n.t('timer.trackedNone');
  return ui.h(
    'button',
    { class: 'timer-picker__tracked', type: 'button', title: i18n.t('timer.setTracked'), onClick: () => showTrackedEdit(task, body) },
    ui.h('span', null, label),
    ui.icon('pencil', { size: 13 }),
  );
}

/** One field: the time the task took. Saving it stops any running timer and closes the picker. */
function showTrackedEdit(task, body) {
  const { ui, i18n, store } = ctx;
  const input = ui.h('input', {
    class: 'timer-picker__custom timer-picker__tracked-input',
    type: 'text',
    value: timer.formatTime(timer.tracked(task)),
    'aria-label': i18n.t('timer.setTracked'),
    title: i18n.t('analysis.timeHint'),
    onKeydown: (event) => {
      if (event.key === 'Enter') save();
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      showTimerPicker(task, body);
    },
  });
  const save = () => {
    const seconds = input.value.trim() === '' ? 0 : parseTime(input.value); // cleared and saved: no time
    if (seconds === null) {
      input.setAttribute('aria-invalid', 'true');
      return input.focus();
    }
    store.setTrackedTime(task.id, seconds);
    closePopover();
    ui.toast(i18n.t('timer.trackedSaved', { time: timer.formatTime(seconds) }));
  };
  showView(
    body,
    [
      editableTitle(task, body, () => showTimerPicker(task, body)),
      ui.h('p', { class: 'timer-picker__tracked-hint text-muted' }, i18n.t('analysis.timeHint')),
      ui.h(
        'div',
        { class: 'timer-picker__tracked-row' },
        input,
        ui.h('button', { class: 'btn btn-primary', type: 'button', onClick: save }, i18n.t('common.save')),
      ),
      ui.h('button', { class: 'btn btn-sm', type: 'button', onClick: () => showTimerPicker(task, body) }, i18n.t('common.cancel')),
    ],
    input,
  );
}

function showTimerPicker(task, body) {
  const { ui, i18n } = ctx;
  const custom = ui.h('input', {
    class: 'timer-picker__custom',
    type: 'number',
    min: 1,
    max: 999,
    step: 1,
    inputmode: 'numeric',
    placeholder: i18n.t('timer.custom'),
    'aria-label': i18n.t('timer.custom'),
  });
  const startCustom = (event) => {
    event.preventDefault();
    const minutes = Number(custom.value);
    if (!Number.isInteger(minutes) || minutes < 1) return custom.reportValidity();
    beginTimer(task, { mode: 'countdown', durationSec: minutes * 60 });
  };
  // One green button for the clock: Count up when nothing is running, Pause with the time running in it
  // (as on the card) while it runs, Continue with the time when it is paused. The picker stays open and
  // turns with it. A countdown that has run out has nothing left to continue: Count up starts afresh and
  // adds to the time already on the task.
  const status = timer.clockState(task);
  const hasRunLeft = task.timer?.mode !== 'countdown' || timer.remaining(task) > 0;
  const running = status.state === 'running';
  const paused = (status.state === 'paused' || status.state === 'done') && hasRunLeft;
  const label = (text) => {
    if (running) return [ui.icon('pause', { size: 16 }), ui.h('span', { class: 'timer-picker__time' }, text)];
    if (paused) return [ui.icon('play', { size: 16 }), i18n.t('timer.continue', { time: text })];
    return [ui.icon('play', { size: 16 }), i18n.t('timer.stopwatch')];
  };
  const stopwatch = ui.h(
    'button',
    {
      class: `btn btn-primary timer-picker__stopwatch${running ? ' is-running' : ''}${paused ? ' timer-picker__continue' : ''}`,
      type: 'button',
      'aria-label': running ? `${i18n.t('timer.pause')} ${status.text}` : null,
      onClick: async () => {
        if (running) ctx.store.pauseTimer(task.id);
        else if (paused) {
          if (!(await timer.resume(task))) return;
        } else if (!(await timer.start(task, { mode: 'stopwatch' }))) return;
        const fresh = findTask(task.id);
        if (fresh && popover && body.isConnected) showTimerPicker(fresh, body);
      },
    },
    ...label(status.text),
  );
  if (running) {
    // The time inside the button ticks with the card's clock until the picker closes.
    const tick = setInterval(() => {
      const fresh = findTask(task.id);
      if (!stopwatch.isConnected || !fresh) return clearInterval(tick);
      const now = timer.clockState(fresh);
      if (now.state !== 'running') return clearInterval(tick);
      stopwatch.querySelector('.timer-picker__time').textContent = now.text;
      stopwatch.setAttribute('aria-label', `${i18n.t('timer.pause')} ${now.text}`);
      body.querySelector('.timer-picker__tracked')?.replaceWith(trackedButton(fresh, body)); // "Tracked so far" keeps up too
    }, 1000);
  }
  showView(
    body,
    [
      editableTitle(task, body, () => showTimerPicker(task, body)),
      trackedButton(task, body),
      stopwatch,
      ui.h(
        'fieldset',
        { class: 'timer-picker' },
        ui.h('legend', { class: 'timer-picker__legend' }, i18n.t('timer.countdown')),
        ui.h(
          'div',
          { class: 'timer-picker__presets', role: 'group', 'aria-label': i18n.t('timer.presets') },
          PRESET_MINUTES.map((minutes) =>
            ui.h(
              'button',
              { class: 'btn btn-sm timer-picker__preset', type: 'button', onClick: () => beginTimer(task, { mode: 'countdown', durationSec: minutes * 60 }) },
              String(minutes),
            ),
          ),
          ui.h('span', { class: 'timer-picker__unit', 'aria-hidden': 'true' }, i18n.t('timer.unit')), // "5 · 15 · 25 · 45 · 60 min"
        ),
        ui.h(
          'form',
          { class: 'timer-picker__custom-row', onSubmit: startCustom },
          custom,
          ui.h('button', { class: 'btn btn-sm btn-primary', type: 'submit' }, i18n.t('timer.start')),
        ),
      ),
    ].filter(Boolean),
    stopwatch,
  );
}

// ----- Edit title (opened by the card title) -----

/** Rename: the whole title in a box that grows with it (and has a corner to drag it bigger or smaller),
 *  Enter saves, and Delete sits on the left of Cancel / Save. */
function showEdit(task, body, back) {
  const { ui, i18n, store } = ctx;
  const fit = () => {
    if (input.scrollHeight > input.clientHeight) input.style.height = `${input.scrollHeight + 4}px`;
  };
  const input = ui.h('textarea', {
    class: 'task-popover__input task-popover__input--area',
    rows: 2,
    maxlength: 200,
    required: true,
    'aria-label': i18n.t('board.editTitle'),
    onInput: fit,
    onKeydown: (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) save(event); // a title is one line
    },
  });
  input.value = task.title;
  const save = (event) => {
    event.preventDefault();
    const title = input.value.replace(/\s+/g, ' ').trim();
    if (!title) return input.focus();
    store.updateTask(task.id, { title });
    back ? back() : closePopover();
  };
  const cancel = () => (back ? back() : closePopover());
  const remove = ui.h(
    'button',
    { class: 'btn btn-sm task-popover__delete', type: 'button', onClick: () => (closePopover(), deleteTasks([task])) },
    ui.icon('trash', { size: 15 }),
    i18n.t('common.delete'),
  );
  showView(body, [formView(save, cancel, input, i18n.t('common.save'), remove)], input);
  fit();
  popover?.reposition();
  // Dragged bigger or smaller by its corner, the box takes the popover with it.
  const follow = new ResizeObserver(() => (input.isConnected ? popover?.reposition() : follow.disconnect()));
  follow.observe(input);
  body.closest('.popover')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ----- ⏩ Schedule picker (opened by the card ⏩): "Next day" + a calendar to postpone ------
// Mirrors the timer picker: a primary button on top, then a bordered section below.
function showSchedulePicker(task, body) {
  const { ui, i18n } = ctx;
  // Postpone: Levelix's own month, any day, past ones too (faded: work can be filed where it was done).
  // The task's own day is the green circle, today the blue ring, as in the day picker above the board.
  const postpone = dayGrid(ctx, {
    selected: task.date,
    onPick: (key) => {
      closePopover();
      if (key !== task.date) moveTasks([task], key);
    },
    fadePast: true,
    className: 'day-picker--inline',
  });
  const nextDay = ui.h(
    'button',
    { class: 'btn schedule-picker__nextday', type: 'button', onClick: () => sendToNextDay(task) },
    ui.icon('forward', { size: 16 }),
    i18n.t('schedule.nextDay'),
  );
  showView(
    body,
    [
      editableTitle(task, body, () => showSchedulePicker(task, body)),
      nextDay,
      ui.h('fieldset', { class: 'schedule-picker' }, ui.h('legend', { class: 'schedule-picker__legend' }, i18n.t('schedule.postpone')), postpone.el),
    ],
    nextDay,
  );
}

/** Small form: `input` + Cancel / submit buttons. */
function formView(onSubmit, onCancel, input, submitLabel, extra = null) {
  const { ui, i18n } = ctx;
  return ui.h(
    'form',
    { class: 'task-popover__form', onSubmit },
    input,
    ui.h(
      'div',
      { class: 'task-popover__buttons' },
      extra,
      ui.h('button', { class: 'btn btn-sm', type: 'button', onClick: onCancel }, i18n.t('common.cancel')),
      ui.h('button', { class: 'btn btn-sm btn-primary', type: 'submit' }, submitLabel),
    ),
  );
}
