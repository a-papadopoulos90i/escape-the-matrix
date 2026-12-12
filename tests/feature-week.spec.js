import { test, expect, asPro } from './fixtures.js';

// Prioritize, week mode: the bar under the round buttons turns one day's matrix into the seven days of the
// week, each task on one line, filed by priority.
const UI_KEY = 'escape-the-matrix:ui';
const DOC_KEY = 'escape-the-matrix:v1';
const TODAY = '2026-03-11'; // a Wednesday: its week is Sun 8 to Sat 14 March
const NOW = new Date('2026-03-11T10:00:00');
const LONG = 'A very long task that goes on and on, far past the end of any line it could be given, so that most of it is cut off until you ask to see all of it, every last word';

const task = (id, title, quadrant, date, extra = {}) => ({
  id, title, date, quadrant, tag: quadrant, order: Number(id.slice(2)), done: false, doneAt: null, createdAt: 'x', updatedAt: 'x', timer: null, ...extra,
});
const TASKS = () => [
  task('t_1', 'Yesterday work', 'plan', '2026-03-10', { done: true, doneAt: '2026-03-10T09:00:00.000Z' }),
  task('t_2', 'Today dropped', 'delete', TODAY),
  task('t_3', LONG, 'plan', TODAY),
  task('t_4', 'Today urgent', 'do', TODAY),
  task('t_5', 'Today handed over', 'delegate', TODAY),
  task('t_6', 'Tomorrow plan', 'plan', '2026-03-12'),
  task('t_7', 'Next week', 'do', '2026-03-17'),
  task('t_8', 'Just an idea', null, TODAY),
];

async function open(page, { tasks = TASKS() } = {}) {
  await page.clock.setFixedTime(NOW);
  const doc = { version: 1, updatedAt: '2026-03-11T08:00:00.000Z', settings: { bannerDismissed: true, tipsSeen: { 1: true, 2: true, 3: true, 4: true, 5: true } }, tasks };
  await page.addInitScript(
    ({ uiKey, docKey, ui, doc }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(uiKey, JSON.stringify({ savedAt: Date.now(), ...ui }));
      localStorage.setItem(docKey, JSON.stringify(doc));
    },
    { uiKey: UI_KEY, docKey: DOC_KEY, ui: { selectedDate: TODAY, stage: 3, calendarMonth: '2026-03' }, doc },
  );
  await page.goto('/');
}

const panel = (page) => page.locator('#stage .panel:not(.panel--ghost)');
const toggle = (page) => page.locator('.week-switch');
const day = (page, key) => panel(page).locator(`.week-day[data-day="${key}"]`);
const row = (page, id) => panel(page).locator(`.week-task[data-id="${id}"]`);
const titles = (page, key) => day(page, key).locator('.week-task__title').allTextContents();
const saved = (page, id) => page.evaluate(([key, id]) => JSON.parse(localStorage.getItem(key)).tasks.find((t) => t.id === id), [DOC_KEY, id]);

test('the bar sits under the three round buttons, as wide as they are, and switches between day and week', async ({ page }) => {
  await open(page);
  await expect(toggle(page)).toHaveText('Switch to week mode');
  const [bar, fabs] = [await toggle(page).boundingBox(), await page.locator('.report-fabs').boundingBox()];
  expect(Math.abs(bar.width - fabs.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(bar.x - fabs.x)).toBeLessThanOrEqual(1);
  expect(bar.y).toBeGreaterThan(fabs.y + fabs.height);

  await toggle(page).click();
  await expect(toggle(page)).toHaveText('Switch to day mode');
  await expect(panel(page).locator('.stage-title')).toHaveText('Your week');
  await expect(panel(page).locator('.matrix')).toHaveCount(0);
  await expect(panel(page).locator('.waiting')).toBeVisible(); // the waiting list stays below
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0); // up to where the week is

  await page.reload(); // remembered
  await expect(panel(page).locator('.week')).toBeVisible();
  await toggle(page).click();
  await expect(toggle(page)).toHaveText('Switch to week mode');
  await expect(panel(page).locator('.matrix')).toBeVisible();

  await page.locator('#stepper .step').nth(1).click(); // Write down has no week
  await expect(toggle(page)).toBeHidden();
});

test('the week lists its seven days, each with its tasks by priority; the arrows step a week', async ({ page }) => {
  await open(page);
  await toggle(page).click();
  await expect(panel(page).locator('.week-day__name')).toHaveText(['Sun 8 Mar', 'Mon 9 Mar', 'Tue 10 Mar', 'Wed 11 Mar', 'Thu 12 Mar', 'Fri 13 Mar', 'Sat 14 Mar']);
  await expect(panel(page).locator('.week-day__near')).toHaveText(['Yesterday', 'Today', 'Tomorrow']);
  await expect(day(page, TODAY)).toHaveClass(/is-today/);
  expect(await titles(page, TODAY)).toEqual(['Today urgent', LONG, 'Today handed over', 'Today dropped']); // Do now, Schedule, Delegate, Drop
  expect(await titles(page, '2026-03-10')).toEqual(['Yesterday work']);
  await expect(row(page, 't_1')).toHaveClass(/is-done/);
  expect(await titles(page, '2026-03-12')).toEqual(['Tomorrow plan']);

  await expect(panel(page).locator('.stage-nav__day-label')).toHaveText('8 - 14 Mar');
  await panel(page).getByRole('button', { name: 'Next week' }).click();
  await expect(panel(page).locator('.stage-nav__day-label')).toHaveText('15 - 21 Mar');
  expect(await titles(page, '2026-03-17')).toEqual(['Next week']);
  await panel(page).getByRole('button', { name: 'Previous week' }).click();
  await day(page, '2026-03-12').locator('.week-day__name').click(); // a day's name: that day, in day mode
  await expect(panel(page).locator('.quadrant--plan .task-card')).toHaveText(/Tomorrow plan/);
  await expect(toggle(page)).toHaveText('Switch to week mode');
});

test('a task takes one line however long it is: the pointer shows the rest without moving anything, a click keeps it open', async ({ page }) => {
  await open(page);
  await toggle(page).click();
  const long = row(page, 't_3');
  const next = row(page, 't_5');
  const title = long.locator('.week-task__title');
  const heights = await panel(page).locator('.week-task').evaluateAll((rows) => rows.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1); // every task the same single line
  const cut = () => title.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  await page.mouse.move(5, 5);
  expect(await cut()).toBe(true);

  const place = () => next.evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector('.week').getBoundingClientRect().top)); // in the list, wherever it is scrolled to
  const before = await place();
  await title.hover();
  await expect.poll(cut).toBe(false);
  expect((await title.boundingBox()).height).toBeGreaterThan(40); // all of it, on as many lines as it needs
  expect(await place()).toBe(before); // nothing jumped

  await title.click();
  await page.mouse.move(5, 5);
  await expect(long).toHaveClass(/is-open/);
  expect(await cut()).toBe(false);
  expect(await place()).toBeGreaterThan(before); // open, it takes its room
  await title.click();
  await page.mouse.move(5, 5);
  await expect.poll(cut).toBe(true);
});

test('written on a day and filed in one press: a box adds it there, Enter adds to the last box; each lands in order', async ({ page }) => {
  await open(page);
  await toggle(page).click();
  const friday = day(page, '2026-03-13');
  const field = friday.getByRole('textbox', { name: 'Add a task on Fri 13 Mar' });
  await expect(friday.locator('.week-add__boxes')).toBeHidden();
  await field.fill('Hand this over');
  await friday.locator('.week-add [data-box="delegate"]').click();
  await expect.poll(() => titles(page, '2026-03-13')).toEqual(['Hand this over']);
  await expect(field).toBeFocused(); // ready for the next one
  await expect(field).toHaveValue('');

  await field.fill('This too');
  await field.press('Enter'); // the last box used
  await field.fill('First of all');
  await friday.locator('.week-add [data-box="do"]').click();
  await expect.poll(() => titles(page, '2026-03-13')).toEqual(['First of all', 'Hand this over', 'This too']);
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).tasks.filter((t) => t.title === 'This too').map((t) => [t.date, t.quadrant, t.tag]), DOC_KEY))
    .toEqual([['2026-03-13', 'delegate', 'delegate']]);
});

test('a half-written task survives a change elsewhere, with the field still in focus', async ({ page }) => {
  await open(page);
  await toggle(page).click();
  const field = day(page, '2026-03-13').locator('.week-add__input');
  await field.pressSequentially('Half wri');
  await page.evaluate(() => document.querySelector('.week-task[data-id="t_4"] .task-card__check').click()); // the week is drawn again
  await expect(row(page, 't_4')).toHaveClass(/is-done/);
  await field.focus();
  await page.keyboard.type('tten');
  await expect(field).toHaveValue('Half written');
});

const pick = async (page, id, index) => {
  await row(page, id).locator('.task-card__priority').click();
  await page.locator('.popover--menu .menu__item').nth(index).click(); // 0 Do now, 1 Schedule, 2 Delegate, 3 Drop
};

test('the priority icon refiles a task on its OWN day, and the list puts it in order; tick and delete work too', async ({ page }) => {
  await open(page);
  await toggle(page).click();
  await expect(row(page, 't_6').locator('.waiting-place')).toHaveCount(0); // no row of boxes beside the title
  await pick(page, 't_6', 0); // tomorrow's task, while today is the open day
  await expect(row(page, 't_6')).toHaveClass(/week-task--do/);
  await expect.poll(async () => (await saved(page, 't_6'))?.quadrant).toBe('do');
  expect((await saved(page, 't_6')).date).toBe('2026-03-12');

  await pick(page, 't_2', 0);
  await expect.poll(() => titles(page, TODAY)).toEqual(['Today urgent', 'Today dropped', LONG, 'Today handed over']);

  await row(page, 't_4').locator('.task-card__check').check();
  await expect(row(page, 't_4')).toHaveClass(/is-done/);
  await expect(day(page, TODAY).locator('.week-day__count')).toHaveText('1 of 4 done');
  await row(page, 't_5').hover();
  await row(page, 't_5').locator('.task-card__delete').click();
  await expect(row(page, 't_5')).toHaveCount(0);
  await page.locator('.toast__action', { hasText: 'Undo' }).last().click();
  await expect(row(page, 't_5')).toHaveCount(1);
});

test('work left on an earlier day and pulled on shows as history on its old day', async ({ page }) => {
  await open(page, { tasks: [task('t_1', 'Call the bank', 'do', '2026-03-09', { carriedTo: TODAY }), task('t_2', 'Call the bank', 'do', TODAY, { attempt: 2, carriedFrom: 't_1' }), task('t_3', 'Left behind', 'plan', '2026-03-10')] });
  await toggle(page).click();
  await expect(row(page, 't_1')).toHaveClass(/is-record/);
  await expect(row(page, 't_1').locator('button')).toHaveCount(1); // only its title, to read it
  await page.locator('.carry-strip__pull').click(); // unfinished work still comes to today from here
  await expect.poll(async () => (await titles(page, TODAY)).some((title) => title.includes('Left behind'))).toBe(true);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
  test('the week fits without sideways scroll; a tap opens a task with its controls', async ({ page }) => {
    await open(page);
    await toggle(page).tap();
    await expect(panel(page).locator('.week')).toBeVisible();
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await expect(row(page, 't_3').locator('.week-task__rename')).toBeHidden();
    await row(page, 't_3').locator('.week-task__title').tap();
    await expect(row(page, 't_3').locator('.week-task__rename')).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await row(page, 't_3').locator('.task-card__priority').tap();
    await page.locator('.popover--menu .menu__item').nth(3).tap();
    await expect(row(page, 't_3')).toHaveClass(/week-task--delete/);
    const size = await day(page, TODAY).locator('.week-add__input').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(16); // a tap on the field never zooms the page in
  });
});

/** Presses a line, drags it past the lift threshold and lets go just above (or below) `target`'s middle. */
async function drag(page, grab, target, { at = 'top' } = {}) {
  await page.setViewportSize({ width: 1280, height: 1800 }); // the whole week on screen, so both ends are under the pointer
  await page.evaluate(() => window.scrollTo(0, 0));
  const from = await grab.boundingBox();
  const to = await target.boundingBox();
  const start = { x: from.x + 110, y: from.y + from.height / 2 };
  const end = { x: to.x + 110, y: at === 'top' ? to.y + 6 : at === 'bottom' ? to.y + to.height - 6 : to.y + to.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y + 12, { steps: 3 });
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}

test('a line is dragged to another day of the week, landing where the line showed (Pro)', async ({ page }) => {
  await asPro(page);
  await open(page);
  await toggle(page).click();
  await drag(page, row(page, 't_6'), row(page, 't_3')); // tomorrow's task, just above today's Schedule task
  await expect.poll(() => titles(page, TODAY)).toEqual(['Today urgent', 'Tomorrow plan', LONG, 'Today handed over', 'Today dropped']);
  await expect.poll(async () => { const moved = await saved(page, 't_6'); return [moved.date, moved.quadrant]; }).toEqual([TODAY, 'plan']);
  expect(await titles(page, '2026-03-12')).toEqual([]);
  await page.locator('.toast__action', { hasText: 'Undo' }).last().click();
  await expect.poll(() => titles(page, '2026-03-12')).toEqual(['Tomorrow plan']);

  // Beside a task of another box, it takes that box; on an empty day, it keeps its own.
  await drag(page, row(page, 't_2'), row(page, 't_4'), { at: 'bottom' }); // Drop, under Do now
  await expect.poll(async () => (await saved(page, 't_2'))?.quadrant).toBe('do');
  expect(await titles(page, TODAY)).toEqual(['Today urgent', 'Today dropped', LONG, 'Today handed over']);
  await drag(page, row(page, 't_5'), day(page, '2026-03-14').locator('.week-day__name'), { at: 'middle' });
  await expect.poll(async () => (await saved(page, 't_5'))?.date).toBe('2026-03-14');
  expect((await saved(page, 't_5')).quadrant).toBe('delegate');
});

test('on Free a line moves within its day, but another day asks for Pro; the waiting list drops onto any day', async ({ page }) => {
  await open(page);
  await toggle(page).click();
  await drag(page, row(page, 't_6'), row(page, 't_3'));
  await expect(page.locator('.toast', { hasText: 'Dragging a task to another day is part of Pro.' })).toBeVisible();
  await expect(page.locator('.toast__action', { hasText: 'Go Pro' })).toBeVisible();
  expect((await saved(page, 't_6')).date).toBe('2026-03-12');

  await drag(page, row(page, 't_2'), row(page, 't_4')); // Drop, above Do now: same day, so free
  await expect.poll(() => titles(page, TODAY)).toEqual(['Today dropped', 'Today urgent', LONG, 'Today handed over']);

  const idea = panel(page).locator('.waiting-card[data-id="t_8"]');
  await idea.scrollIntoViewIfNeeded();
  await drag(page, idea.locator('.task-card__title'), day(page, '2026-03-13').locator('.week-day__name'), { at: 'middle' });
  await expect.poll(async () => (await saved(page, 't_8'))?.date).toBe('2026-03-13');
  expect(await titles(page, '2026-03-13')).toEqual(['Just an idea']);
});

test('day mode shows its four boxes as a square or as a list of four sections; the list is remembered', async ({ page }) => {
  await open(page);
  const switcher = panel(page).locator('.layout-switch');
  await expect(switcher.locator('[aria-pressed="true"]')).toHaveText('Boxes');
  await switcher.getByRole('button', { name: 'List' }).click();
  await expect(panel(page).locator('.matrix')).toHaveCount(0);
  const box = (q) => panel(page).locator(`.week-box--${q}`);
  await expect(panel(page).locator('.week-box .week-box__label')).toHaveText(['Do now', 'Schedule', 'Delegate', 'Drop']);
  await expect(box('plan').locator('.week-task__title')).toHaveText([LONG]);

  await box('delegate').locator('.week-add__input').fill('Ask for the keys');
  await box('delegate').locator('.week-add__input').press('Enter');
  await expect(box('delegate').locator('.week-task__title')).toHaveText(['Today handed over', 'Ask for the keys']);

  await drag(page, row(page, 't_2'), box('plan').locator('.week-day__head'), { at: 'middle' }); // Drop → top of Schedule
  await expect(box('plan').locator('.week-task__title')).toHaveText(['Today dropped', LONG]);
  await expect.poll(async () => (await saved(page, 't_2'))?.quadrant).toBe('plan');
  await drag(page, row(page, 't_2'), row(page, 't_3'), { at: 'bottom' }); // and within a box, below another
  await expect(box('plan').locator('.week-task__title')).toHaveText([LONG, 'Today dropped']);

  await page.reload();
  await expect(panel(page).locator('.week-box')).toHaveCount(4);
  await toggle(page).click(); // the week has no square or list
  await expect(panel(page).locator('.layout-switch')).toHaveCount(0);
  await toggle(page).click();
  await panel(page).locator('.layout-switch').getByRole('button', { name: 'Boxes' }).click();
  await expect(panel(page).locator('.matrix .quadrant')).toHaveCount(4);
});

test('a line never starts selecting its text, so a long press on a phone lifts it instead', async ({ page }) => {
  await open(page);
  await toggle(page).click();
  const style = await row(page, 't_3').locator('.week-task__title').evaluate((el) => {
    const s = getComputedStyle(el);
    return s.userSelect || s.webkitUserSelect; // (-webkit-touch-callout, also set, exists only in Safari)
  });
  expect(style).toBe('none');
});
