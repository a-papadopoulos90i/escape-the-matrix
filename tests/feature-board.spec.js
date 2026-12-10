import { test, expect, asPro } from './fixtures.js';
import path from 'node:path';

// Stages 4 & 5 — board, quadrant menus, fast-organize popover and the timer (SPEC §2, §8 items 6–11).
const UI_KEY = 'escape-the-matrix:ui';
const DOC_KEY = 'escape-the-matrix:v1';
const DAY = '2026-03-11';
const SHOTS = process.env.SCREENSHOT_DIR ?? path.join(process.cwd(), 'test-results', 'board-screenshots');

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shiftDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const formatShort = (d) => `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const nextWeekday = (from, weekday) => {
  let d = shiftDays(from, 7);
  while (d.getDay() !== weekday) d = shiftDays(d, 1);
  return d;
};

const task = (id, title, quadrant, extra = {}) => ({
  id, title, date: DAY, quadrant, order: Number(id.slice(2)), done: false, doneAt: null, createdAt: 'x', updatedAt: 'x', timer: null, ...extra,
});
const SORTED = () => [
  task('t_1', 'Marketing Order A5', 'do'),
  task('t_2', 'Invoice Send', 'delegate'),
  task('t_3', 'Make - Excel Report', 'plan'),
];

function seed(page, { tasks, stage = 3, date = DAY, settings = {} }) {
  const doc = {
    version: 1,
    updatedAt: '2026-03-11T08:00:00.000Z',
    settings: { showWeekends: false, bannerDismissed: true, tipsSeen: { 1: true, 2: true, 3: true, 4: true, 5: true }, ...settings },
    tasks,
  };
  return page.addInitScript(
    ({ uiKey, docKey, ui, doc }) => {
      if (sessionStorage.getItem('seeded')) return; // init scripts re-run on reload: seed once per tab
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(uiKey, JSON.stringify({ savedAt: Date.now(), ...ui }));
      localStorage.setItem(docKey, JSON.stringify(doc));
    },
    { uiKey: UI_KEY, docKey: DOC_KEY, ui: { selectedDate: date, stage, calendarMonth: date.slice(0, 7) }, doc },
  );
}

function collectErrors(page) {
  const errors = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

const panel = (page) => page.locator('#stage .panel:not(.panel--ghost)');
const quadrant = (page, q) => panel(page).locator(`.quadrant--${q}`);
const card = (page, title) => panel(page).locator('.task-card', { hasText: title });
const popover = (page) => page.locator('.popover--task');
const bar = (page) => page.locator('.timer-bar');
const readDoc = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), DOC_KEY);
/** Saves are debounced (~150 ms): wait until the persisted doc satisfies `predicate`. */
const waitForSaved = (page, predicate) => expect.poll(async () => predicate(await readDoc(page))).toBe(true);
const taskById = (doc, id) => doc.tasks.find((t) => t.id === id);

/** Postpone: Levelix's own month grid in the ⏩ popover; step months until the day is there, then pick it. */
async function pickInPostpone(page, key) {
  const picker = page.locator('.popover--task .day-picker--inline');
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  for (let i = 0; i < 36 && (await picker.locator(`[data-day="${key}"]`).count()) === 0; i += 1) {
    await picker.getByRole('button', { name: key > today ? 'Next month' : 'Previous month' }).click();
  }
  await picker.locator(`[data-day="${key}"]`).first().click();
}

async function openPopover(page, title) {
  await card(page, title).locator('.task-card__title').click();
  await expect(popover(page)).toBeVisible();
}

/** The clock on a card opens the popover straight on the timer picker. */
async function openTimer(page, title) {
  await card(page, title).locator('.task-card__clock').click();
  await expect(popover(page).locator('.timer-picker__stopwatch')).toBeVisible();
}

/** The ⏩ on a card opens the schedule picker (Next day + a calendar to postpone). */
async function openSchedule(page, title) {
  await card(page, title).locator('.task-card__forward').click();
  await expect(popover(page).locator('.schedule-picker__nextday')).toBeVisible();
}

test('stage 4 shows the labelled quadrants, cards with checkbox + clock, and the waiting list', async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page, { tasks: [...SORTED(), task('t_4', 'Loose end', null)] });
  await page.goto('/');
  await expect(panel(page).locator('.stage-title')).toHaveText('Place them by priority');
  await expect(panel(page).locator('.quadrant__label')).toHaveText(['Do now', 'Schedule', 'Delegate', 'Drop']);
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveText(['Marketing Order A5']);
  await expect(quadrant(page, 'plan').locator('.task-card')).toHaveText(['Make - Excel Report']);
  await expect(quadrant(page, 'delegate').locator('.task-card')).toHaveText(['Invoice Send']);
  await expect(quadrant(page, 'delete').locator('.task-card')).toHaveCount(0);
  const first = card(page, 'Marketing Order A5');
  await expect(first.locator('.task-card__check')).not.toBeChecked();
  await expect(first.locator('.task-card__clock--idle svg')).toBeVisible();
  await expect(panel(page).locator('.quadrant__add')).toHaveCount(4);
  await expect(panel(page).locator('.quadrant__more')).toHaveCount(0);

  const waiting = panel(page).locator('.waiting');
  await expect(waiting.locator('.waiting__label')).toHaveText('Waiting list (1)');
  await expect(waiting.locator('.waiting-card')).toHaveText(/Loose end/);
  await expect(waiting.locator('.waiting-place')).toHaveCount(0); // the priority is changed from its icon only

  // The menu TAGS a waiting task: it never files it into a quadrant.
  await waiting.locator('.task-card__priority').click();
  await page.locator('.popover--menu .menu__item').nth(0).click(); // Urgent / Important
  await expect(waiting.locator('.task-card__priority')).toHaveClass(/priority-icon--do/);
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveText(['Marketing Order A5']); // not moved
  await expect(waiting.locator('.waiting-card')).toHaveText(/Loose end/);
  await waitForSaved(page, (doc) => taskById(doc, 't_4').tag === 'do' && taskById(doc, 't_4').quadrant === null);

  // "No priority" clears the label; beside it, "Delete" deletes the task (with Undo).
  await waiting.locator('.task-card__priority').click();
  await expect(page.locator('.popover--menu .menu__pair')).toHaveText(/No priority\s*\/\s*Delete/);
  await page.locator('.popover--menu .menu__pair-left').click();
  await expect(waiting.locator('.task-card__priority')).toHaveClass(/task-card__priority--none/);
  await waiting.locator('.task-card__priority').click();
  await page.locator('.popover--menu .menu__pair-right').click();
  await expect(waiting.locator('.waiting-card')).toHaveCount(0);
  await page.locator('.toast__action', { hasText: 'Undo' }).last().click();
  await expect(waiting.locator('.waiting-card')).toHaveText(/Loose end/);
  expect(errors).toEqual([]);
});

test('a waiting task has its own checkbox: ticking it done removes it from the global backlog', async ({ page }) => {
  await seed(page, { tasks: [...SORTED(), task('t_9', 'Water the plants', null)] });
  await page.goto('/');
  const wcard = panel(page).locator('.waiting-card', { hasText: 'Water the plants' });
  await expect(wcard.locator('.task-card__check')).toHaveCount(1);
  await wcard.locator('.task-card__check').click(); // done → it leaves the backlog (kept until placed, done or deleted)
  await expect(panel(page).locator('.waiting-card', { hasText: 'Water the plants' })).toHaveCount(0);
  await waitForSaved(page, (doc) => taskById(doc, 't_9').done === true && taskById(doc, 't_9').quadrant === null);
});

test('ticking a task strikes it through, sinks it to the bottom, persists and updates the day bar', async ({ page }) => {
  await seed(page, { tasks: [...SORTED(), task('t_5', 'Call supplier', 'do')] });
  await page.goto('/');
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveText(['Marketing Order A5', 'Call supplier']);
  await card(page, 'Marketing Order A5').locator('.task-card__check').check();
  const done = card(page, 'Marketing Order A5');
  await expect(done).toHaveClass(/task-card--done/);
  await expect(done.locator('.task-card__title')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveText(['Call supplier', 'Marketing Order A5']);

  await waitForSaved(page, (doc) => taskById(doc, 't_1').done);
  await page.reload();
  await expect(card(page, 'Marketing Order A5').locator('.task-card__check')).toBeChecked();
  await card(page, 'Marketing Order A5').locator('.task-card__check').uncheck();
  await expect(card(page, 'Marketing Order A5')).not.toHaveClass(/task-card--done/);
});

test('the footer + adds a task straight into the quadrant (no more "…" menu)', async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page, { tasks: SORTED() });
  await page.goto('/');

  // Each quadrant has a single "+" and no "…" menu.
  await expect(panel(page).locator('.quadrant__add')).toHaveCount(4);
  await expect(panel(page).locator('.quadrant__more')).toHaveCount(0);

  // + opens an inline row; Enter commits and keeps a fresh row; Escape closes it.
  await quadrant(page, 'delete').locator('.quadrant__add').click();
  const input = quadrant(page, 'delete').locator('.task-card__input');
  await expect(input).toBeFocused();
  await input.fill('Sort old emails');
  await input.press('Enter');
  await expect(quadrant(page, 'delete').locator('.task-card:not(.task-card--new)')).toHaveText(['Sort old emails']);
  await expect(quadrant(page, 'delete').locator('.task-card__input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(quadrant(page, 'delete').locator('.task-card__input')).toHaveCount(0);
  await expect
    .poll(async () => (await readDoc(page)).tasks.filter((t) => !t.deleted).map((t) => t.title).sort())
    .toEqual(['Invoice Send', 'Make - Excel Report', 'Marketing Order A5', 'Sort old emails']);
  expect(errors).toEqual([]);
});

const centre = async (loc) => {
  const b = await loc.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** Presses on `grab`, drags past the lift threshold and drops on `target`. */
async function dragTo(page, grab, target) {
  const from = await centre(grab);
  const to = await centre(target);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

test('the card title opens rename in place; the ⏩ opens the schedule picker', async ({ page }) => {
  await asPro(page);
  const errors = collectErrors(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await expect(panel(page).locator('.stage-title')).toHaveText('Place them by priority');

  // Title → rename box directly (no action row).
  await card(page, 'Marketing Order A5').locator('.task-card__title').click();
  const input = popover(page).locator('textarea');
  await expect(input).toBeFocused();
  await expect(popover(page).locator('.action-btn')).toHaveCount(0);
  await input.fill('Marketing Order A6');
  await input.press('Enter');
  await expect(popover(page)).toHaveCount(0);
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveText(['Marketing Order A6']);

  // ⏩ on the card → schedule picker: "Next day" on top, a calendar to postpone below.
  await openSchedule(page, 'Marketing Order A6');
  await expect(popover(page).locator('.schedule-picker__nextday')).toBeFocused();
  const month = popover(page).locator('.day-picker--inline');
  await expect(month).toBeVisible(); // Levelix's own month, not the browser's date field
  await expect(month.locator(`[data-day="${DAY}"]`).first()).toHaveClass(/is-selected/); // it opens on the task's own day, in green
  await expect(month.locator(`[data-day="${DAY}"]`).first()).toHaveClass(/is-past/); // a day gone by: faded, still pickable
  expect(errors).toEqual([]);
});

test('on the board the tag menu files the card: a priority moves it there, "No priority" sends it back to the waiting list', async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page, { tasks: SORTED() });
  await page.goto('/');
  const tagBtn = () => card(page, 'Marketing Order A5').locator('.task-card__priority');

  await tagBtn().click();
  await page.getByRole('menuitem', { name: 'Not Urgent / Important', exact: true }).click();
  await expect(quadrant(page, 'plan').locator('.task-card', { hasText: 'Marketing Order A5' })).toHaveCount(1);
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveCount(0);
  await expect(tagBtn()).toHaveClass(/priority-icon--plan/);
  await waitForSaved(page, (doc) => taskById(doc, 't_1').quadrant === 'plan' && taskById(doc, 't_1').tag === 'plan');

  await tagBtn().click();
  await page.getByRole('menuitem', { name: 'No priority' }).click();
  await expect(panel(page).locator('.waiting-card', { hasText: 'Marketing Order A5' })).toHaveCount(1);
  await expect(quadrant(page, 'plan').locator('.task-card', { hasText: 'Marketing Order A5' })).toHaveCount(0);
  await waitForSaved(page, (doc) => taskById(doc, 't_1').quadrant === null && taskById(doc, 't_1').tag === null);
  expect(errors).toEqual([]);
});

test('in the waiting list, the insert arrow puts a card on the day in its tag\'s quadrant; untagged ones ask which', async ({ page }) => {
  const errors = collectErrors(page);
  await seed(page, { tasks: [...SORTED(), task('t_wait', 'Book the venue', null, { tag: 'delegate' }), task('t_bare', 'Loose idea', null, { tag: null })] });
  await page.goto('/');
  const waiting = (title) => panel(page).locator('.waiting-card', { hasText: title });

  // The arrow sits at the right end, where the ✕ was: tick, tag icon, title, arrow.
  const order = await waiting('Book the venue').evaluate((card) => [...card.children].map((el) => el.className.split(' ')[0]));
  expect(order).toEqual(['task-card__done', 'task-card__priority', 'task-card__title', 'task-card__insert']);

  await expect(waiting('Book the venue').locator('.task-card__insert')).toHaveAttribute('aria-label', 'Put on this day in Delegate');
  await waiting('Book the venue').locator('.task-card__insert').click();
  await expect(quadrant(page, 'delegate').locator('.task-card', { hasText: 'Book the venue' })).toHaveCount(1);
  await expect(waiting('Book the venue')).toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0); // no menu — it moved at once
  await waitForSaved(page, (doc) => taskById(doc, 't_wait').quadrant === 'delegate' && taskById(doc, 't_wait').tag === 'delegate');

  // The tag icon only opens the menu, and nothing in it is disabled: picking the current label just closes it.
  await waiting('Loose idea').locator('.task-card__priority').click();
  await expect(page.getByRole('menuitem', { name: 'No priority' })).toBeEnabled();
  await page.getByRole('menuitem', { name: 'No priority' }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(waiting('Loose idea')).toHaveCount(1);

  // An untagged card's arrow asks for a priority, then puts the task there.
  await waiting('Loose idea').locator('.task-card__insert').click();
  await page.getByRole('menuitem', { name: 'Urgent / Important', exact: true }).click();
  await expect(quadrant(page, 'do').locator('.task-card', { hasText: 'Loose idea' })).toHaveCount(1);
  await waitForSaved(page, (doc) => taskById(doc, 't_bare').quadrant === 'do' && taskById(doc, 't_bare').tag === 'do');
  expect(errors).toEqual([]);
});

test('Repeat: a task dragged in stays for good, the arrow sends a copy to the day, and the counters follow', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0)); // today = DAY
  await seed(page, { tasks: [task('t_gym', 'Gym session', null, { tag: 'do' })] });
  await page.goto('/');
  const section = panel(page).locator('.repeat');
  await expect(section).toContainText('Repeat (0)');

  // Drag it out of the waiting list into the Repeat section.
  const card = panel(page).locator('.waiting-card', { hasText: 'Gym session' });
  const from = await centre(card.locator('.task-card__title'));
  const to = await centre(section.locator('.repeat__label'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await expect(section.locator('.repeat-card', { hasText: 'Gym session' })).toHaveCount(1);
  await expect(section).toContainText('Repeat (1)');
  await expect(panel(page).locator('.waiting .waiting-card', { hasText: 'Gym session' })).toHaveCount(0); // gone from the waiting list itself
  await waitForSaved(page, (doc) => taskById(doc, 't_gym').repeat === true);

  // The arrow sends a COPY to the day; the standing task stays in the section.
  await section.locator('.repeat-card').locator('.task-card__insert').click();
  await expect(quadrant(page, 'do').locator('.task-card', { hasText: 'Gym session' })).toHaveCount(1);
  await expect(section.locator('.repeat-card', { hasText: 'Gym session' })).toHaveCount(1);
  await expect(section.locator('.repeat-score__hit')).toHaveText('0');

  // Ticking the copy counts a day done; unticking takes it back.
  await quadrant(page, 'do').locator('.task-card', { hasText: 'Gym session' }).locator('.task-card__check').check();
  await expect(section.locator('.repeat-score__hit')).toHaveText('1');
  await expect(section.locator('.repeat-score__miss')).toHaveText('0');
  await panel(page).locator('.repeat').screenshot({ path: path.join(SHOTS, 'repeat-section.png') });
  await quadrant(page, 'do').locator('.task-card', { hasText: 'Gym session' }).locator('.task-card__check').uncheck();
  await expect(section.locator('.repeat-score__hit')).toHaveText('0');
  await waitForSaved(page, (doc) => taskById(doc, 't_gym').hits === 0);
});

test('Repeat: a copy left unfinished on a day that has passed counts a miss and clears away', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0)); // today = DAY
  await seed(page, {
    tasks: [
      task('t_read', 'Read 20 pages', null, { tag: 'plan', repeat: true, hits: 2, misses: 0 }),
      task('t_copy', 'Read 20 pages', 'plan', { date: '2026-03-09', repeatOf: 't_read' }),
    ],
  });
  await page.goto('/');
  const section = panel(page).locator('.repeat');
  await expect(section.locator('.repeat-score__miss')).toHaveText('1');
  await expect(section.locator('.repeat-score__hit')).toHaveText('2');
  await waitForSaved(page, (doc) => taskById(doc, 't_read').misses === 1 && taskById(doc, 't_copy').deleted === true);
});

test('the timer picker writes the time in by hand: tap "Tracked so far", type it, save', async ({ page }) => {
  await asPro(page);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  const clock = () => card(page, 'Marketing Order A5').locator('.task-card__clock');

  await openTimer(page, 'Marketing Order A5');
  await popover(page).locator('.timer-picker__tracked').click();
  const field = popover(page).locator('.timer-picker__tracked-input');
  await expect(field).toBeFocused();

  await field.fill('nonsense');
  await popover(page).getByRole('button', { name: 'Save' }).click();
  await expect(field).toHaveAttribute('aria-invalid', 'true'); // nothing is written from a typo

  await field.fill('1:30:00');
  await popover(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast', { hasText: 'Time set to 1:30:00' })).toBeVisible();
  await expect(clock()).toHaveText('1:30:00');
  await waitForSaved(page, (doc) => Math.round(taskById(doc, 't_1').timer?.elapsedSec ?? 0) === 5400);

  // Re-opening shows what is on the clock now, ready to be corrected again.
  await openTimer(page, 'Marketing Order A5');
  await expect(popover(page).locator('.timer-picker__tracked')).toContainText('Tracked so far: 1:30:00');
});

test('the tracked time, cleared and saved, becomes 0', async ({ page }) => {
  await asPro(page);
  const timer = { mode: 'stopwatch', durationSec: 0, startedAt: null, elapsedSec: 1259, baseSec: 0, running: false, stoppedAt: '2026-03-11T09:00:00.000Z' };
  await seed(page, { tasks: [task('t_1', 'Marketing Order A5', 'do', { timer })], stage: 3 });
  await page.goto('/');
  await openTimer(page, 'Marketing Order A5');
  await popover(page).locator('.timer-picker__tracked').click();
  const input = popover(page).locator('.timer-picker__tracked-input');
  await expect(input).toHaveValue('20:59');
  await input.fill('');
  await popover(page).getByRole('button', { name: 'Save' }).click();
  await expect(popover(page)).toHaveCount(0);
  await expect(page.locator('.toast', { hasText: 'Time set to 00:00' })).toBeVisible();
  await waitForSaved(page, (doc) => (taskById(doc, 't_1').timer?.elapsedSec ?? 0) + (taskById(doc, 't_1').timer?.baseSec ?? 0) === 0);
});

test('a countdown that ran out offers a new timer, not "Continue", and the next one adds to the time', async ({ page }) => {
  await asPro(page);
  await page.setViewportSize({ width: 1280, height: 1000 });
  const spent = { mode: 'countdown', durationSec: 300, startedAt: null, elapsedSec: 311, baseSec: 0, running: false, stoppedAt: '2026-03-11T08:00:00.000Z', alarmedAt: '2026-03-11T08:00:00.000Z' };
  await seed(page, { tasks: [task('t_timed', 'Φίλτρα νερού', 'do', { timer: spent })] });
  await page.goto('/');
  const clock = () => card(page, 'Φίλτρα νερού').locator('.task-card__clock');
  await expect(clock()).toHaveText('05:11');

  await clock().click();
  const popover = page.locator('.popover');
  await expect(popover).toContainText('Tracked so far: 05:11');
  await expect(popover.locator('.timer-picker__continue')).toHaveCount(0); // nothing left to continue

  // A fresh countdown runs its own five minutes and adds them on top of the 5:11 already tracked.
  await popover.getByRole('button', { name: '5', exact: true }).click();
  await expect(page.locator('.timer-bar')).toBeVisible();
  await expect(page.locator('.timer-bar')).not.toContainText("Time's up");
  await expect(clock()).toHaveText(/^0[45]:[0-5]\d$/); // counting down from 5:00 again
  await waitForSaved(page, (doc) => taskById(doc, 't_timed').timer.baseSec === 311);
});

test('the free plan stops at 100 tasks, finished ones included: only deleting makes room again', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const many = Array.from({ length: 100 }, (_, i) => task(`t_f${i}`, `Task ${i + 1}`, null, {}));
  await seed(page, { tasks: many });
  await page.goto('/');
  const input = panel(page).locator('.quick-add .dump__input');

  await input.fill('One too many');
  await input.press('Enter');
  await expect(page.locator('.toast', { hasText: 'Free holds 100 tasks, finished ones included' })).toBeVisible();
  await expect(panel(page).locator('.waiting .task-card__title', { hasText: 'One too many' })).toHaveCount(0);

  // Ticking one off keeps it in the history — still full. Deleting one makes room.
  await panel(page).locator('.waiting .task-card[data-id="t_f0"] .task-card__check').click();
  await expect(panel(page).locator('.waiting .task-card')).toHaveCount(99);
  await input.fill('Still too many');
  await input.press('Enter');
  await expect(panel(page).locator('.waiting .task-card__title', { hasText: 'Still too many' })).toHaveCount(0);
  await panel(page).locator('.waiting .task-card[data-id="t_f1"] .task-card__priority').click();
  await page.locator('.popover--menu .menu__pair-right').click(); // Delete, beside No priority
  await expect(panel(page).locator('.waiting .task-card')).toHaveCount(98);
  await input.fill('Now it fits');
  await input.press('Enter');
  await expect(panel(page).locator('.waiting .task-card__title', { hasText: 'Now it fits' })).toHaveCount(1);
});

test('the waiting list starts folded behind its heading and opens on click (remembered per browser)', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('levelix:keepWaitingDefault')) return;
    sessionStorage.setItem('levelix:keepWaitingDefault', '1');
    localStorage.removeItem('levelix:waitingOpen');
    localStorage.removeItem('levelix:repeatOpen');
  });
  await page.setViewportSize({ width: 1280, height: 1000 });
  await seed(page, { tasks: [...SORTED(), task('t_wait', 'Book the venue', null, { tag: 'delegate' })] });
  await page.goto('/');
  const toggle = () => panel(page).locator('.waiting .fold-toggle');

  await expect(toggle()).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle()).toHaveText('Waiting list (1)');
  // Repeat folds the same way, with its own memory.
  const repeatToggle = () => panel(page).locator('.repeat .fold-toggle');
  await expect(repeatToggle()).toHaveAttribute('aria-expanded', 'false');
  await repeatToggle().click();
  await expect(repeatToggle()).toHaveAttribute('aria-expanded', 'true');
  await expect(panel(page).locator('.waiting-card')).toHaveCount(0);
  await expect(panel(page).locator('.waiting__sort')).toHaveCount(0);
  await panel(page).locator('.waiting').screenshot({ path: path.join(SHOTS, 'waiting-folded.png') });

  await toggle().click();
  await expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  await expect(panel(page).locator('.waiting-card', { hasText: 'Book the venue' })).toHaveCount(1);
  await panel(page).locator('.waiting').screenshot({ path: path.join(SHOTS, 'waiting-open.png') });

  await page.reload();
  await expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  await expect(panel(page).locator('.repeat .fold-toggle')).toHaveAttribute('aria-expanded', 'true');
  await toggle().click();
  await expect(panel(page).locator('.waiting .waiting-card')).toHaveCount(0);
});

test('pulling unfinished work forward keeps the priority it was in', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0)); // today = Wed 11 Mar 2026 (= DAY)
  await seed(page, { tasks: [task('t_old', 'Old report', 'delegate', { date: '2026-03-09', tag: 'delegate' })] });
  await page.goto('/');

  await panel(page).getByRole('button', { name: 'Pull it here' }).click();
  const pulled = quadrant(page, 'delegate').locator('.task-card', { hasText: 'Old report' });
  await expect(pulled).toHaveCount(1); // not dropped into the waiting list any more
  await expect(pulled.locator('.attempt-badge')).toHaveText('×2');
  await expect(panel(page).locator('.waiting-card', { hasText: 'Old report' })).toHaveCount(0);

  // The old day keeps the history of what was left undone (it never reaches Reminders).
  await panel(page).locator('.stage-nav__day-arrow').first().click();
  await panel(page).locator('.stage-nav__day-arrow').first().click();
  await expect(panel(page).locator('.stage-nav__day-label')).toHaveText('Mon 9 Mar');
  await expect(panel(page).locator('.task-card--record', { hasText: 'Old report' })).toHaveCount(1);
  await expect(panel(page).locator('.record-label')).toHaveText('Pulled to Wed 11 Mar');
  await waitForSaved(page, (doc) => doc.tasks.some((task) => task.title === 'Old report' && task.date === DAY && task.quadrant === 'delegate' && task.tag === 'delegate'));
});

test('the record left behind brings the task back when you tap it', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0)); // today = Wed 11 Mar 2026 (= DAY)
  await seed(page, { tasks: [task('t_old', 'Old report', 'delegate', { date: '2026-03-09', tag: 'delegate' })] });
  await page.goto('/');
  await panel(page).getByRole('button', { name: 'Pull it here' }).click();
  await expect(quadrant(page, 'delegate').locator('.task-card', { hasText: 'Old report' })).toHaveCount(1);

  // Back on the day it came from, the record is a button that brings it back.
  await panel(page).locator('.stage-nav__day-arrow').first().click();
  await panel(page).locator('.stage-nav__day-arrow').first().click();
  await expect(panel(page).locator('.stage-nav__day-label')).toHaveText('Mon 9 Mar');
  await panel(page).locator('.task-card--record', { hasText: 'Old report' }).click();

  await expect(page.locator('.toast', { hasText: 'Brought back to Mon 9 Mar' })).toBeVisible();
  await expect(panel(page).locator('.task-card--record')).toHaveCount(0);
  const back = quadrant(page, 'delegate').locator('.task-card', { hasText: 'Old report' });
  await expect(back).toHaveCount(1);
  await expect(back.locator('.attempt-badge')).toHaveCount(0); // the attempt it cost is given back
  await waitForSaved(page, (doc) => {
    const live = doc.tasks.filter((item) => !item.deleted && item.title === 'Old report');
    return live.length === 1 && live[0].date === '2026-03-09' && live[0].quadrant === 'delegate';
  });
});

test('once the task is finished, the record of a pulled day is locked', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0)); // today = Wed 11 Mar 2026
  await seed(page, { tasks: [task('t_old', 'Old report', 'delegate', { date: '2026-03-09', tag: 'delegate' })] });
  await page.goto('/');
  await panel(page).getByRole('button', { name: 'Pull it here' }).click();
  await quadrant(page, 'delegate').locator('.task-card', { hasText: 'Old report' }).locator('.task-card__check').check();

  await panel(page).locator('.stage-nav__day-arrow').first().click();
  await panel(page).locator('.stage-nav__day-arrow').first().click();
  const record = panel(page).locator('.task-card--record', { hasText: 'Old report' });
  await expect(record).toHaveClass(/is-locked/);
  await expect(record).toHaveAttribute('title', 'Finished — this day keeps the record as it is');

  await record.click(); // nothing happens: a finished job's history is not rewritten
  await expect(record).toHaveCount(1);
  await expect(page.locator('.toast', { hasText: 'Brought back' })).toHaveCount(0);
});

test('"Pull them here" is offered only on the real today, for unfinished work from the days before it', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0)); // today = Wed 11 Mar 2026 (= DAY)
  await seed(page, { tasks: [...SORTED(), task('t_old', 'Old report', 'do', { date: '2026-03-09' })] });
  await page.goto('/');
  const strip = () => panel(page).locator('.carry-strip');
  const dayLabel = () => panel(page).locator('.stage-nav__day-label');

  await expect(strip()).toHaveCount(1); // today: offers the 9 Mar leftover
  await expect(strip()).toContainText('Mon 9 Mar');

  await panel(page).locator('.stage-nav__day-arrow').last().click(); // Thu 12 Mar — not today yet
  await expect(dayLabel()).toHaveText('Thu 12 Mar');
  await expect(strip()).toHaveCount(0);
  await page.locator('#stepper .step').nth(1).click(); // Write down for that future day: no pull list either
  await expect(panel(page).locator('.dump__carry .carry-strip__pull')).toHaveCount(0);
  await expect(panel(page).locator('.stage-nav__day-label')).toHaveText('Thu 12 Mar'); // Write down only names the day…
  await expect(panel(page).locator('.stage-nav__day-arrow')).toHaveCount(0); // …no arrows to change it there
  await page.locator('#stepper .step').nth(2).click();

  await panel(page).locator('.stage-nav__day-arrow').first().click();
  await panel(page).locator('.stage-nav__day-arrow').first().click(); // Tue 10 Mar — a past day
  await expect(dayLabel()).toHaveText('Tue 10 Mar');
  await expect(strip()).toHaveCount(0);

  await panel(page).locator('.stage-nav__day-arrow').last().click(); // back on today
  await expect(strip()).toHaveCount(1);
});

test('clicking the day label opens a month picker: flip months, pick a day, jump back to today, use the keyboard', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0)); // today = Wed 11 Mar 2026 (= DAY)
  await seed(page, { tasks: SORTED() });
  await page.goto('/');
  const dayLabel = () => panel(page).locator('.stage-nav__day-label');
  const picker = page.getByRole('dialog', { name: 'Choose a date' });

  await dayLabel().click();
  await expect(picker).toBeVisible();
  await expect(picker.locator('.day-picker__title')).toHaveText('March 2026');
  await expect(picker.getByRole('button', { name: 'Wednesday, 11 March 2026' })).toHaveAttribute('aria-pressed', 'true');
  await expect(picker.getByRole('button', { name: 'Wednesday, 11 March 2026' })).toBeFocused();
  await picker.screenshot({ path: path.join(SHOTS, 'day-picker.png') });

  await picker.getByRole('button', { name: 'Next month' }).click();
  await expect(picker.locator('.day-picker__title')).toHaveText('April 2026');
  await picker.getByRole('button', { name: 'Friday, 17 April 2026' }).click();
  await expect(picker).toHaveCount(0);
  await expect(dayLabel()).toHaveText('Fri 17 Apr');

  await dayLabel().click();
  await expect(picker.locator('.day-picker__title')).toHaveText('April 2026');
  await picker.getByRole('button', { name: 'Today' }).click();
  await expect(dayLabel()).toHaveText('Wed 11 Mar');

  await dayLabel().click();
  await page.keyboard.press('ArrowDown'); // a week later
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(dayLabel()).toHaveText('Thu 19 Mar');

  await dayLabel().click();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(dayLabel()).toHaveText('Thu 19 Mar');
});

test('quick add between the matrix and the waiting list: typed tasks land in the waiting list and the field keeps focus', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0));
  await seed(page, { tasks: SORTED() });
  await page.goto('/');
  const form = panel(page).locator('.quick-add');
  await expect(form).toContainText('Don’t let anything interrupt you');

  const input = form.getByRole('textbox', { name: "What's on your mind?" });
  await input.fill('Call the plumber');
  await input.press('Enter');
  await expect(panel(page).locator('.waiting .task-card', { hasText: 'Call the plumber' })).toHaveCount(1);
  await expect(input).toHaveValue('');
  // It sits after the matrix and before the waiting list.
  const order = await panel(page).locator('.board').evaluate((board) => [...board.children].map((el) => el.className.split(' ')[0]));
  expect(order.indexOf('matrix')).toBeLessThan(order.indexOf('quick-add'));
  expect(order.indexOf('quick-add')).toBeLessThan(order.indexOf('waiting'));
  await expect(input).toBeFocused();
  await input.pressSequentially('Buy stamps');
  await form.getByRole('button', { name: 'Add' }).click();
  await expect(panel(page).locator('.waiting .task-card', { hasText: 'Buy stamps' })).toHaveCount(1);
  await expect(panel(page).locator('.waiting .task-card__title')).toHaveText(['Buy stamps', 'Call the plumber']); // latest entry on top
  await expect(page.locator('#stepper .step.is-current')).toHaveAttribute('aria-label', /Prioritize/); // typing arrows did not switch tabs
  await panel(page).locator('.board').screenshot({ path: path.join(SHOTS, 'quick-add.png') });
});

test('the waiting list sorts newest first, oldest first or by priority, and remembers the choice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const waitingTask = (id, title, tag, createdAt) => task(id, title, null, { tag, createdAt, updatedAt: createdAt });
  await seed(page, {
    tasks: [
      waitingTask('w_old', 'Old idea', null, '2026-03-01T08:00:00.000Z'),
      waitingTask('w_mid', 'Book dentist', 'plan', '2026-03-05T08:00:00.000Z'),
      waitingTask('w_new', 'Pay the bill', 'do', '2026-03-10T08:00:00.000Z'),
      waitingTask('w_drop', 'Sort old mail', 'delete', '2026-03-08T08:00:00.000Z'),
    ],
  });
  await page.goto('/');
  const titles = () => panel(page).locator('.waiting .task-card__title');
  const sortButton = panel(page).locator('.waiting__sort');

  await expect(sortButton).toHaveText('Newest first');
  await expect(titles()).toHaveText(['Pay the bill', 'Sort old mail', 'Book dentist', 'Old idea']);

  await sortButton.click();
  await page.getByRole('menuitem', { name: 'Oldest first' }).click();
  await expect(titles()).toHaveText(['Old idea', 'Book dentist', 'Sort old mail', 'Pay the bill']);

  await sortButton.click();
  await page.getByRole('menuitem', { name: 'By priority' }).click();
  await expect(sortButton).toHaveText('By priority');
  await expect(titles()).toHaveText(['Pay the bill', 'Book dentist', 'Sort old mail', 'Old idea']); // Do now, Schedule, Drop, no label
  await panel(page).locator('.waiting__head').screenshot({ path: path.join(SHOTS, 'waiting-sort.png') });

  await page.reload();
  await expect(panel(page).locator('.waiting__sort')).toHaveText('By priority');
});

test('a dragged waiting-list card looks like the quadrant card it will become', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await seed(page, { tasks: [...SORTED(), task('t_wait', 'Book the venue', null, { tag: 'delegate' })] });
  await page.goto('/');
  const waitingCard = panel(page).locator('.waiting-card', { hasText: 'Book the venue' });
  const placedWidth = (await quadrant(page, 'do').locator('.task-card').first().boundingBox()).width;
  const waitingWidth = (await waitingCard.boundingBox()).width;
  expect(waitingWidth).toBeGreaterThan(placedWidth + 100); // the waiting list is much wider

  await waitingCard.scrollIntoViewIfNeeded();
  const from = await centre(waitingCard.locator('.task-card__title'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y - 40, { steps: 4 });
  const ghost = await page.locator('.board-ghost').boundingBox();
  expect(Math.abs(ghost.width - placedWidth)).toBeLessThanOrEqual(2);
  // Same shape as a placed card: one row high, with the placed card's controls — not the waiting row's.
  const placedHeight = (await quadrant(page, 'do').locator('.task-card').first().boundingBox()).height;
  expect(Math.abs(ghost.height - placedHeight)).toBeLessThanOrEqual(2);
  expect(await page.locator('.board-ghost').evaluate((el) => [...el.children].map((child) => child.className.split(' ')[0]))).toEqual([
    'task-card__done',
    'task-card__priority',
    'task-card__title',
    'task-card__actions',
  ]);
  // The grabbed point stays under the pointer.
  expect(from.x + 20).toBeGreaterThanOrEqual(ghost.x);
  expect(from.x + 20).toBeLessThanOrEqual(ghost.x + ghost.width);
  await page.screenshot({ path: path.join(SHOTS, 'drag-ghost.png'), clip: { x: 100, y: 150, width: 1000, height: 800 } });
  await page.mouse.up();
});

test('a card drags into another quadrant; the red ✕ deletes it with undo', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');

  // Drag "Marketing Order A5" from DO into PLAN (press on the title, move past the threshold, drop).
  const from = await centre(card(page, 'Marketing Order A5').locator('.task-card__title'));
  const to = await centre(quadrant(page, 'plan'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await expect(quadrant(page, 'plan')).toHaveClass(/is-drop-target/);
  await page.mouse.up();
  await expect(quadrant(page, 'plan').locator('.task-card')).toHaveText(['Make - Excel Report', 'Marketing Order A5']);
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveCount(0);
  // The dropped card takes the new quadrant's priority as its tag.
  await expect(card(page, 'Marketing Order A5').locator('.task-card__priority')).toHaveClass(/priority-icon--plan/);
  await waitForSaved(page, (doc) => taskById(doc, 't_1').quadrant === 'plan' && taskById(doc, 't_1').tag === 'plan');

  // A plain click on a title still opens the popover (drag did not swallow it).
  await openPopover(page, 'Invoice Send');
  await page.keyboard.press('Escape');

  // The red ✕ deletes at once, with an Undo toast.
  await card(page, 'Invoice Send').locator('.task-card__delete').click();
  await expect(card(page, 'Invoice Send')).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('Task deleted');
  await page.locator('.toast__action', { hasText: 'Undo' }).click();
  await expect(card(page, 'Invoice Send')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('▶ starts a countdown: clock live, bar visible, survives reload, pause/resume/stop', async ({ page }) => {
  await asPro(page);
  const errors = collectErrors(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await expect(bar(page)).toBeHidden();

  await openTimer(page, 'Marketing Order A5');
  await expect(popover(page).locator('.timer-picker__stopwatch')).toHaveText('Count up');
  await expect(popover(page).locator('.timer-picker__preset')).toHaveText(['5', '15', '25', '45', '60']);
  await expect(popover(page).locator('.timer-picker__custom')).toBeVisible();
  await popover(page).locator('.timer-picker__preset', { hasText: /^5$/ }).click();
  await expect(popover(page)).toHaveCount(0);

  const clock = card(page, 'Marketing Order A5').locator('.task-card__clock');
  await expect(clock).toHaveClass(/task-card__clock--running/);
  await expect(clock).toHaveText(/^0[45]:\d\d$/);
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).locator('.timer-bar__title')).toHaveText('Marketing Order A5');
  await expect(bar(page).locator('.timer-bar__time')).toHaveText(/^0[45]:\d\d$/);
  await expect(bar(page).locator('.timer-bar__pause')).toHaveAttribute('aria-label', 'Pause');
  const before = await bar(page).locator('.timer-bar__time').textContent();
  await page.waitForTimeout(1600);
  const after = await bar(page).locator('.timer-bar__time').textContent();
  expect(after < before).toBe(true);

  // Persisted: still running after a reload (and while on another stage).
  await page.reload();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).locator('.timer-bar__pause')).toHaveAttribute('aria-label', 'Pause');
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--running/);
  await page.locator('#stepper .step').nth(0).click();
  await expect(bar(page)).toBeVisible();
  await page.locator('#stepper .step').nth(2).click();

  await bar(page).locator('.timer-bar__pause').click();
  await expect(bar(page).locator('.timer-bar__pause')).toHaveAttribute('aria-label', 'Resume');
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--paused/);
  await waitForSaved(page, (doc) => taskById(doc, 't_1').timer.running === false);
  await page.reload();
  await expect(bar(page).locator('.timer-bar__pause')).toHaveAttribute('aria-label', 'Resume');
  await bar(page).locator('.timer-bar__pause').click();
  await expect(bar(page).locator('.timer-bar__pause')).toHaveAttribute('aria-label', 'Pause');

  await bar(page).locator('.timer-bar__stop').click();
  await expect(bar(page)).toBeHidden();
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--done/);
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveText(/^00:0\d$/);
  expect(errors).toEqual([]);
});

test('starting a second timer asks — in front of the picker — and can stop the first; Done ticks the task', async ({ page }) => {
  await asPro(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await openTimer(page, 'Marketing Order A5');
  await popover(page).locator('.timer-picker__stopwatch').click();
  await expect(bar(page).locator('.timer-bar__title')).toHaveText('Marketing Order A5');
  await page.keyboard.press('Escape'); // Count up keeps its picker open (it turns into Pause)

  await openTimer(page, 'Invoice Send');
  await popover(page).locator('.timer-picker__preset', { hasText: '15' }).click();
  const dialog = page.locator('[role="dialog"].modal');
  await expect(dialog).toContainText('is being timed right now');
  // The question sits above the picker it was asked from, so it can be answered.
  const layers = await page.evaluate(() => {
    const value = (selector) => Number(getComputedStyle(document.querySelector(selector)).zIndex);
    return { question: value('.modal-backdrop'), picker: value('.popover') };
  });
  expect(layers.question).toBeGreaterThan(layers.picker);

  await dialog.getByRole('button', { name: 'Stop that one' }).click();
  await expect(bar(page).locator('.timer-bar__title')).toHaveText('Invoice Send');
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--done/);

  await bar(page).locator('.timer-bar__done').click();
  await expect(bar(page)).toBeHidden();
  await expect(card(page, 'Invoice Send')).toHaveClass(/task-card--done/);
});

test('on a phone the waiting card keeps the title readable, and a card never selects its text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const long = 'Να κάνω το βιογραφικό μου έτσι ώστε να είναι κατανοητό και εύκολο για δουλειές';
  await seed(page, { tasks: [...SORTED(), task('t_long', long, null, { tag: 'plan' })] });
  await page.goto('/');

  const shape = await panel(page).locator('.waiting .waiting-card').first().evaluate((card) => {
    const box = (selector) => {
      const b = card.querySelector(selector).getBoundingClientRect();
      return { left: Math.round(b.left), width: Math.round(b.width), centre: Math.round(b.left + b.width / 2), bottom: Math.round(b.bottom), top: Math.round(b.top) };
    };
    const outer = card.getBoundingClientRect();
    return {
      centre: Math.round(outer.left + outer.width / 2),
      width: Math.round(outer.width),
      insert: box('.task-card__insert'),
      title: box('.task-card__title'),
      select: getComputedStyle(card).webkitUserSelect || getComputedStyle(card).userSelect,
    };
  });
  // The phone layout: the arrow at the right end of the top row, the title across the card below.
  expect(shape.insert.left).toBeGreaterThan(shape.centre);
  expect(shape.title.top).toBeGreaterThan(shape.insert.top);
  expect(shape.title.width).toBeGreaterThan(shape.width - 40); // the whole width, not a column of letters
  expect(Math.abs(shape.title.centre - shape.centre)).toBeLessThanOrEqual(2); // centred under it
  expect(shape.select).toBe('none'); // a press-and-drag drags, it does not select
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('the browser tab shows the running time and the task it belongs to', async ({ page }) => {
  await asPro(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  const ownTitle = await page.title();

  await openTimer(page, 'Marketing Order A5');
  await popover(page).locator('.timer-picker__stopwatch').click();
  await expect.poll(() => page.title()).toMatch(/^\d{2}:\d{2} — Marketing Order A5$/);

  await bar(page).locator('.timer-bar__pause').click(); // paused: the tab says so, with the time it stopped at
  await expect.poll(() => page.title()).toMatch(/^⏸ \d{2}:\d{2} — Marketing Order A5$/);

  await bar(page).locator('.timer-bar__stop').click(); // stopped: the tab goes back to its own name
  await expect.poll(() => page.title()).toBe(ownTitle);
});

test('the timer never plays audio or takes the play/pause keys (it stopped when headphones were used)', async ({ page }) => {
  await asPro(page);
  await page.addInitScript(() => {
    window.__mediaActions = [];
    const real = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (action, handler) => (window.__mediaActions.push(action), real(action, handler));
    window.__played = 0;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      window.__played += 1;
      return play.call(this);
    };
  });
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await openTimer(page, 'Marketing Order A5');
  await popover(page).locator('.timer-picker__stopwatch').click();
  await expect(bar(page)).toBeVisible();
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => ({ actions: window.__mediaActions, played: window.__played, state: navigator.mediaSession.playbackState }))).toEqual({ actions: [], played: 0, state: 'none' });
});

test('Count up is one green button: pressed, it turns into Pause with the time running in it, then Continue', async ({ page }) => {
  await asPro(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await openTimer(page, 'Marketing Order A5');
  const button = popover(page).locator('.timer-picker__stopwatch');
  await expect(button).toHaveText('Count up');
  await expect(button).toHaveClass(/btn-primary/); // green

  await button.click();
  await expect(popover(page)).toBeVisible(); // stays open and turns
  await expect(button).toHaveClass(/is-running/);
  await expect(button.locator('.icon--pause')).toHaveCount(1);
  await expect(button).toHaveText(/^\d{2}:\d{2}$/);
  const first = await button.textContent();
  await expect.poll(() => button.textContent(), { timeout: 4000 }).not.toBe(first); // the time ticks inside it
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--running/);

  await button.click(); // Pause
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--paused/);
  await expect(button).toHaveText(/^Continue \d{2}:\d{2}$/);
  await button.click(); // Continue
  await expect(button).toHaveClass(/is-running/);
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--running/);
});

test('"Run both" lets two tasks be timed side by side', async ({ page }) => {
  await asPro(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await openTimer(page, 'Marketing Order A5');
  await popover(page).locator('.timer-picker__stopwatch').click();
  await page.keyboard.press('Escape');

  await openTimer(page, 'Invoice Send');
  await popover(page).locator('.timer-picker__stopwatch').click();
  await page.locator('[role="dialog"].modal').getByRole('button', { name: 'Run both' }).click();
  await page.keyboard.press('Escape');

  // Both clocks keep running, and each has its own bar, one under the other (the latest on top), each with its own buttons.
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--running/);
  await expect(card(page, 'Invoice Send').locator('.task-card__clock')).toHaveClass(/task-card__clock--running/);
  const bars = page.locator('.timer-stack .timer-bar');
  await expect(bars.locator('.timer-bar__title')).toHaveText(['Invoice Send', 'Marketing Order A5']);
  await expect(page.locator('.timer-bar__step, .timer-bar__count')).toHaveCount(0); // no arrows to step between them
  // One under the other, once the new bar has slid in.
  await expect.poll(async () => { const [t, b] = [await bars.nth(0).boundingBox(), await bars.nth(1).boundingBox()]; return b.y >= t.y + t.height && Math.abs(b.x - t.x) <= 1; }).toBe(true);
  await waitForSaved(page, (doc) => doc.tasks.filter((item) => item.timer?.running).length === 2);

  await bars.nth(1).locator('.timer-bar__pause').click(); // Marketing's own Pause
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--paused/);
  await expect(card(page, 'Invoice Send').locator('.task-card__clock')).toHaveClass(/task-card__clock--running/);
  await expect(bars).toHaveCount(2); // a paused timer keeps its bar
  await page.locator('.timer-stack .timer-bar', { hasText: 'Invoice Send' }).locator('.timer-bar__stop').click(); // Invoice's own Stop
  await expect(bars).toHaveCount(1);
  await expect(bars.locator('.timer-bar__title')).toHaveText('Marketing Order A5');
});

test('on Prioritize the running timer takes the title\'s place; elsewhere it floats at the bottom', async ({ page }) => {
  await asPro(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  const header = panel(page).locator('.stage-header');
  await expect(header.locator('.stage-title')).toBeVisible();
  await openTimer(page, 'Marketing Order A5');
  await popover(page).locator('.timer-picker__stopwatch').click();

  await expect(header.locator('.timer-bar')).toBeVisible(); // in the header, where the title was
  expect((await header.locator('.stage-title').boundingBox()).width).toBeLessThanOrEqual(1); // kept for screen readers only
  const box = await bar(page).boundingBox();
  const nav = await panel(page).locator('.stage-nav').boundingBox();
  expect(box.y).toBeGreaterThan(nav.y + nav.height - 1); // under Back / the day / Back to calendar
  expect(box.y).toBeLessThan(nav.y + nav.height + 80);

  await page.locator('#stepper .step').nth(0).click(); // Calendar: the bar floats at the bottom again
  await expect(bar(page)).toBeVisible();
  await expect(page.locator('.timer-stack')).not.toHaveClass(/timer-stack--docked/);
  const floating = await bar(page).boundingBox();
  expect(floating.y + floating.height).toBeGreaterThan(page.viewportSize().height - 100);

  await page.locator('#stepper .step').nth(2).click(); // back on Prioritize: docked again
  await expect(header.locator('.timer-bar')).toBeVisible();
  await bar(page).locator('.timer-bar__stop').click();
  await expect.poll(async () => (await header.locator('.stage-title').boundingBox()).width).toBeGreaterThan(100); // the title is back
});

test('a countdown reaching 0 flashes the bar and shows "Time\'s up!"', async ({ page }) => {
  const errors = collectErrors(page);
  const timer = { mode: 'countdown', durationSec: 3, startedAt: new Date(Date.now() - 1000).toISOString(), elapsedSec: 0, running: true, stoppedAt: null };
  await seed(page, { tasks: [task('t_1', 'Marketing Order A5', 'do', { timer })], stage: 3 });
  await page.goto('/');
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toHaveClass(/timer-bar--finished/, { timeout: 6000 });
  await expect(bar(page)).toHaveClass(/timer-bar--flash/);
  await expect(bar(page).locator('.timer-bar__status')).toHaveText("Time's up!");
  await expect(bar(page).locator('.timer-bar__time')).toHaveText('00:00');
  await expect(card(page, 'Marketing Order A5').locator('.task-card__clock')).toHaveClass(/task-card__clock--finished/);
  await bar(page).locator('.timer-bar__done').click();
  await expect(card(page, 'Marketing Order A5')).toHaveClass(/task-card--done/);
  await expect(bar(page)).toBeHidden();
  expect(errors).toEqual([]);
});

test('📅 postpones to the chosen date with Undo', async ({ page }) => {
  await asPro(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  const target = shiftDays(new Date(), 3);
  await openSchedule(page, 'Make - Excel Report');
  await pickInPostpone(page, toKey(target));
  await expect(popover(page)).toHaveCount(0);
  await expect(card(page, 'Make - Excel Report')).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText(`Moved to ${formatShort(target)}`);
  await waitForSaved(page, (doc) => taskById(doc, 't_3').date === toKey(target));
  await page.locator('.toast__action', { hasText: 'Undo' }).click();
  await expect(card(page, 'Make - Excel Report')).toHaveCount(1);
});

test('📅 a task can be filed on a past day too: past days are faded but pickable', async ({ page }) => {
  await asPro(page);
  const today = toKey(new Date());
  const past = shiftDays(new Date(), -5);
  await seed(page, { tasks: SORTED().map((item) => ({ ...item, date: today })), stage: 3, date: today });
  await page.goto('/');
  await openSchedule(page, 'Invoice Send');
  const month = popover(page).locator('.day-picker--inline');
  await expect(month.locator('[aria-current="date"]')).toHaveClass(/is-today/); // today: the blue ring
  await expect(month.locator(`[data-day="${today}"]`)).toHaveClass(/is-selected/); // where it is now: green
  await pickInPostpone(page, toKey(past));
  await expect(card(page, 'Invoice Send')).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText(`Moved to ${formatShort(past)}`);
  await waitForSaved(page, (doc) => taskById(doc, 't_2').date === toKey(past));
});

const fridayTasks = (friday) => [
  { ...task('t_1', 'Marketing Order A5', 'do'), date: toKey(friday) },
  { ...task('t_2', 'Invoice Send', 'delegate'), date: toKey(friday) },
];

test('"Next day" sends a Friday task to Saturday — the very next day — with Undo', async ({ page }) => {
  await asPro(page);
  const friday = nextWeekday(new Date(), 5);
  const saturday = shiftDays(friday, 1);
  await seed(page, { tasks: fridayTasks(friday), stage: 3, date: toKey(friday) });
  await page.goto('/');
  await openSchedule(page, 'Marketing Order A5');
  await popover(page).locator('.schedule-picker__nextday').click();
  await expect(card(page, 'Marketing Order A5')).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText(`Moved to ${formatShort(saturday)}`);
  await waitForSaved(page, (doc) => taskById(doc, 't_1').date === toKey(saturday));
  await page.locator('.toast__action', { hasText: 'Undo' }).click();
  await expect(card(page, 'Marketing Order A5')).toHaveCount(1);
  await waitForSaved(page, (doc) => taskById(doc, 't_1').date === toKey(friday));
});

test('two "Undo" toasts each revert their own delete, in any order', async ({ page }) => {
  await seed(page, { tasks: [...SORTED(), task('t_5', 'Call supplier', 'do')], stage: 3 });
  await page.goto('/');
  const del = async (title) => {
    await card(page, title).locator('.task-card__delete').click(); // the red ✕ deletes at once
    await expect(card(page, title)).toHaveCount(0);
  };
  await del('Marketing Order A5');
  await del('Call supplier');
  const undos = page.locator('.toast__action', { hasText: 'Undo' });
  await expect(undos).toHaveCount(2);
  await undos.first().click(); // the older toast → the older delete
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveText(['Marketing Order A5']);
  await undos.first().click();
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveText(['Marketing Order A5', 'Call supplier']);
  await expect(undos).toHaveCount(0);
});

test('📅 postpones a task to any day, a weekend included, and it shows on the calendar', async ({ page }) => {
  await asPro(page);
  const saturday = nextWeekday(new Date(), 6);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await openSchedule(page, 'Invoice Send');
  await pickInPostpone(page, toKey(saturday));
  await expect(card(page, 'Invoice Send')).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText(`Moved to ${formatShort(saturday)}`);
  await waitForSaved(page, (doc) => taskById(doc, 't_2').date === toKey(saturday));
  await page.locator('#stepper .step').nth(0).click();
  // The calendar opens on the seeded month; step forward to the postponed Saturday's month (the
  // "Today" jump button was removed, so navigate with the month arrow).
  const satCell = panel(page).locator(`.calendar__day[data-key="${toKey(saturday)}"]`);
  for (let i = 0; i < 24 && (await satCell.count()) === 0; i += 1) {
    await panel(page).locator('[aria-label="Next month"]').click();
  }
  await expect(satCell).toHaveAttribute('title', '0 of 1 done');
});

test('the clock icon opens the timer picker directly; presets carry the "min" unit', async ({ page }) => {
  await asPro(page);
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  const clock = card(page, 'Invoice Send').locator('.task-card__clock');
  expect(await clock.evaluate((el) => el.tagName)).toBe('BUTTON');
  await clock.click();
  await expect(popover(page)).toBeVisible();
  await expect(popover(page).locator('.timer-picker__preset')).toHaveText(['5', '15', '25', '45', '60']);
  await expect(popover(page).locator('.timer-picker__unit')).toHaveText('min');
  await popover(page).locator('.timer-picker__stopwatch').click();
  await expect(bar(page)).toBeVisible();
  await card(page, 'Invoice Send').locator('.task-card__clock').click();
  await expect(popover(page).locator('.timer-picker__stopwatch')).toBeVisible('the clock always opens the timer picker');
});

test('a countdown that ran out while the page was closed alarms once after the reload', async ({ page }) => {
  const errors = collectErrors(page);
  const timer = { mode: 'countdown', durationSec: 60, startedAt: new Date(Date.now() - 120_000).toISOString(), elapsedSec: 0, running: true, stoppedAt: null };
  await seed(page, { tasks: [task('t_1', 'Marketing Order A5', 'do', { timer })], stage: 3 });
  await page.goto('/');
  await expect(bar(page)).toHaveClass(/timer-bar--finished/);
  await expect(bar(page)).toHaveClass(/timer-bar--flash/);
  await expect(bar(page).locator('.timer-bar__status')).toHaveText("Time's up!");
  await waitForSaved(page, (doc) => typeof taskById(doc, 't_1').timer.alarmedAt === 'string');
  await page.reload();
  await expect(bar(page)).toHaveClass(/timer-bar--finished/);
  await page.waitForTimeout(1500);
  await expect(bar(page)).not.toHaveClass(/timer-bar--flash/, 'already acknowledged: no second alarm');
  expect(errors).toEqual([]);
});

test('a stage change starts at the top of the page and moves focus to the new stage title', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  // A long backlog on Write down, so the page scrolls and Next is enabled.
  const many = Array.from({ length: 8 }, (_, i) => task(`t_${i + 1}`, `Task ${i + 1}`, null));
  await seed(page, { tasks: many, stage: 2, settings: { tipsSeen: { 1: true, 2: true, 3: true, 4: false } } });
  await page.goto('/');
  // Scroll well down the list first (Back / Next now sit at the top, beside the date).
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  const next = panel(page).locator('.stage-nav__next');
  await next.click();
  await expect(panel(page).locator('.stage-title')).toHaveText('Place them by priority');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(panel(page).locator('.stage-title')).toBeFocused();
  await expect(page.locator('.bubble')).toHaveCount(0); // tips were removed
});

test('keyboard: Tab stays inside the task popover, Escape closes it', async ({ page }) => {
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await openSchedule(page, 'Marketing Order A5');
  await popover(page).locator('.day-picker__foot button').focus(); // the last control (Today)
  await page.keyboard.press('Tab');
  await expect(popover(page)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement.closest('.popover--task') !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
});

test('desktop: one long quadrant does not stretch the other three', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const many = Array.from({ length: 25 }, (_, i) => task(`t_${i + 10}`, `Task ${i + 1}`, 'do'));
  await seed(page, { tasks: [...many, task('t_2', 'Invoice Send', 'delegate'), task('t_3', 'Make - Excel Report', 'plan')], stage: 3 });
  await page.goto('/');
  const heights = {};
  for (const q of ['do', 'plan', 'delegate', 'delete']) heights[q] = (await quadrant(page, q).boundingBox()).height;
  expect(heights.do).toBeGreaterThan(900);
  expect(heights.plan).toBeLessThan(400);
  expect(heights.delegate).toBeLessThan(400);
  expect(heights.delete).toBeLessThan(400);
});

test('no speech-bubble tips and no "?" button on the board (tips were removed)', async ({ page }) => {
  await seed(page, { tasks: SORTED(), stage: 3, settings: { tipsSeen: { 1: false, 2: false, 3: false, 4: false } } });
  await page.goto('/');
  await expect(page.locator('.bubble')).toHaveCount(0);
  await expect(page.locator('#tip-button')).toHaveCount(0);
});

test('mobile: no horizontal scroll with the popover and the timer bar open', async ({ page }) => {
  await asPro(page);
  await page.setViewportSize({ width: 375, height: 740 });
  await seed(page, { tasks: SORTED(), stage: 3 });
  await page.goto('/');
  await openTimer(page, 'Marketing Order A5');
  await popover(page).locator('.timer-picker__preset', { hasText: '25' }).click();
  await expect(bar(page)).toBeVisible();
  await openPopover(page, 'Invoice Send');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await popover(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await page.screenshot({ path: path.join(SHOTS, 'mobile-stage4-popover-bar.png'), fullPage: true, animations: 'disabled' });
});

for (const [label, viewport] of Object.entries({ desktop: { width: 1280, height: 900 }, mobile: { width: 375, height: 760 } })) {
  test(`screenshots (${label})`, async ({ page }) => {
    await asPro(page);
    await page.setViewportSize(viewport);
    await seed(page, { tasks: SORTED(), stage: 3 });
    await page.goto('/');
    await expect(panel(page).locator('.quadrant__label').first()).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `${label}-stage4.png`), fullPage: true, animations: 'disabled' });
    await openPopover(page, 'Marketing Order A5');
    await page.screenshot({ path: path.join(SHOTS, `${label}-stage4-popover.png`), fullPage: true, animations: 'disabled' });
    await page.keyboard.press('Escape');
    await openTimer(page, 'Marketing Order A5');
    await page.screenshot({ path: path.join(SHOTS, `${label}-stage4-picker.png`), fullPage: true, animations: 'disabled' });
    await popover(page).locator('.timer-picker__preset', { hasText: '25' }).click();
    await expect(bar(page)).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `${label}-stage4-timer.png`), fullPage: true, animations: 'disabled' });
  });
}

test('deleting pulled work leaves no record behind, and no record brings back what was deleted', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 2, 11, 9, 0, 0)); // today = Wed 11 Mar 2026
  await seed(page, { tasks: [task('t_old', 'Old report', 'delegate', { date: '2026-03-09', tag: 'delegate' })] });
  await page.goto('/');
  await panel(page).getByRole('button', { name: 'Pull it here' }).click();

  const pulled = quadrant(page, 'delegate').locator('.task-card', { hasText: 'Old report' });
  await pulled.locator('.task-card__delete').click();
  await expect(pulled).toHaveCount(0);

  // The day it was pulled from keeps nothing: the work is gone, so is its history.
  await panel(page).locator('.stage-nav__day-arrow').first().click();
  await panel(page).locator('.stage-nav__day-arrow').first().click();
  await expect(panel(page).locator('.stage-nav__day-label')).toHaveText('Mon 9 Mar');
  await expect(panel(page).locator('.task-card--record')).toHaveCount(0);
  await waitForSaved(page, (doc) => doc.tasks.every((item) => item.deleted || item.title !== 'Old report'));
});

test('a finished card dragged out of its box is reopened, not swallowed: it lands in the waiting list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await seed(page, {
    tasks: [task('t_1', 'Finished thing', 'do', { done: true, doneAt: '2026-03-11T09:00:00.000Z' }), task('t_9', 'Loose end', null)],
  });
  await page.goto('/');
  const finished = card(page, 'Finished thing');
  await expect(finished.locator('.task-card__check')).toBeChecked();

  // Dropped on the waiting list it comes back as a live item — the tick is cleared in the same move.
  await dragTo(page, finished.locator('.task-card__title'), panel(page).locator('.waiting'));
  await expect(quadrant(page, 'do').locator('.task-card')).toHaveCount(0);
  const waiting = panel(page).locator('.waiting-card', { hasText: 'Finished thing' });
  await expect(waiting).toHaveCount(1);
  await expect(waiting.locator('.task-card__check')).not.toBeChecked();
  await waitForSaved(page, (doc) => taskById(doc, 't_1').quadrant === null && taskById(doc, 't_1').done === false && taskById(doc, 't_1').doneAt === null);
});

test('"No priority" on a finished card sends it back to the waiting list, reopened', async ({ page }) => {
  await seed(page, { tasks: [task('t_1', 'Finished thing', 'do', { done: true, doneAt: '2026-03-11T09:00:00.000Z', tag: 'do' })] });
  await page.goto('/');

  await card(page, 'Finished thing').locator('.task-card__priority').click();
  await page.getByRole('menuitem', { name: 'No priority' }).click();
  const back = panel(page).locator('.waiting-card', { hasText: 'Finished thing' });
  await expect(back).toHaveCount(1);
  await expect(back.locator('.task-card__check')).not.toBeChecked();
  await waitForSaved(page, (doc) => taskById(doc, 't_1').quadrant === null && taskById(doc, 't_1').done === false);

});

test('a finished card dropped on Repeat becomes a standing task without the stale tick', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await seed(page, { tasks: [task('t_1', 'Finished thing', 'do', { done: true, doneAt: '2026-03-11T09:00:00.000Z' })] });
  await page.goto('/');

  await dragTo(page, card(page, 'Finished thing').locator('.task-card__title'), panel(page).locator('.repeat__label'));
  await expect(panel(page).locator('.repeat-card', { hasText: 'Finished thing' })).toHaveCount(1);
  await expect(panel(page).locator('.repeat')).toContainText('Repeat (1)');
  await waitForSaved(page, (doc) => taskById(doc, 't_1').repeat === true && taskById(doc, 't_1').done === false);
});

test('a waiting card: the arrow sits on the right where the ✕ was; rename opens below with the whole title, a resize corner and Delete', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const long = 'Book the venue for the spring meeting, compare three offers, ask about parking and catering, and send the shortlist to everyone by Friday';
  await seed(page, { tasks: [...SORTED(), task('t_wait', long, null, { tag: 'delegate' })] });
  await page.goto('/');
  const waitingCard = panel(page).locator('.waiting-card', { hasText: 'Book the venue' });
  await waitingCard.scrollIntoViewIfNeeded();
  await expect(waitingCard.locator('.task-card__delete')).toHaveCount(0);
  expect(await waitingCard.evaluate((el) => el.lastElementChild.className)).toMatch(/task-card__insert/);

  await waitingCard.locator('.task-card__title').click();
  const area = page.locator('.popover--rename textarea');
  await expect(area).toHaveValue(long);
  const [box, cardBox] = [await page.locator('.popover--rename').boundingBox(), await waitingCard.boundingBox()];
  expect(box.y).toBeGreaterThan(cardBox.y + cardBox.height - 2); // under the task, never above it
  expect(await area.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true); // all of it in view
  expect(await area.evaluate((el) => getComputedStyle(el).resize)).toBe('both');
  // Dragged bigger by its corner, the popover grows with the box (it never sticks out of it).
  await area.evaluate((el) => { el.style.width = '480px'; el.style.height = '160px'; });
  await expect.poll(async () => {
    const [p, a] = [await page.locator('.popover--rename').boundingBox(), await area.boundingBox()];
    return p.x + p.width >= a.x + a.width + 8 && p.y + p.height >= a.y + a.height + 8;
  }).toBe(true);
  // And smaller: it shrinks with the box, which stays as wide as the buttons (no gap beside it).
  await area.evaluate((el) => { el.style.width = '200px'; });
  await expect.poll(async () => {
    const [a, b] = [await area.boundingBox(), await page.locator('.popover--rename .task-popover__buttons').boundingBox()];
    return Math.round(a.x + a.width) === Math.round(b.x + b.width);
  }).toBe(true);

  await area.fill('Book the venue');
  await area.press('Enter');
  await expect(waitingCard.locator('.task-card__title')).toHaveText('Book the venue');

  await waitingCard.locator('.task-card__title').click();
  await page.locator('.popover--rename .task-popover__delete').click();
  await expect(panel(page).locator('.waiting-card', { hasText: 'Book the venue' })).toHaveCount(0);
  await page.locator('.toast__action', { hasText: 'Undo' }).last().click();
  await expect(panel(page).locator('.waiting-card', { hasText: 'Book the venue' })).toHaveCount(1);
});
