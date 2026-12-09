// Priority tag controls, shared by Prioritize (placed cards, the week, the waiting list) and the Write down
// list, so they look and behave the same everywhere: the priority button next to the title opens the
// priority menu, the one place a task's priority is changed (and where it can be deleted too).
import { QUADRANTS } from './store.js';
import { QUAD_ICON, quadrantGlyph, quadrantAxes } from './carry.js';

const TAG_OUTLINE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M3.5 11.6V4.6a1 1 0 0 1 1-1h7l8.4 8.4-8 8z"/><circle cx="7.6" cy="7.6" r="1.3"/></svg>';

/** The task's priority TAG, shown right before the title. It always opens the priority menu (placing a
 *  waiting task on the day is the separate insert icon on Prioritize). Untagged tasks show a muted tag glyph. */
export function priorityButton(ctx, task, { onDelete } = {}) {
  const { ui, i18n } = ctx;
  const shown = task.quadrant ?? task.tag; // a placed task shows the box it is in
  const glyph = shown
    ? `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">${QUAD_ICON[shown]}</svg>`
    : TAG_OUTLINE;
  const label = i18n.t('board.changePriority');
  return ui.h(
    'button',
    {
      class: `task-card__priority ${shown ? `priority-icon--${shown}` : 'task-card__priority--none'}`,
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-label': label,
      title: label,
      dataset: { focusKey: `priority:${task.id}` },
      onClick: (event) => openPriorityMenu(ctx, task, event.currentTarget, { onDelete }),
    },
    ui.h('span', { 'aria-hidden': 'true', html: glyph }),
  );
}

/** The priority menu. On a placed card it FILES the card: another priority moves it there (labelled to
 *  match), "No priority" sends it back to the waiting list. On an unplaced task it only sets the label.
 *  Beside "No priority", "Delete" (when `onDelete` is given). Picking the current one simply closes the menu. */
export function openPriorityMenu(ctx, task, anchor, { onDelete } = {}) {
  const { ui, i18n, store } = ctx;
  const placed = task.quadrant !== null;
  const items = QUADRANTS.map((quadrant) => ({
    label: quadrantAxes(ctx, quadrant),
    iconEl: quadrantGlyph(ctx, quadrant),
    onSelect: () => (placed ? fileWithTag(ctx, task, quadrant) : store.setTag(task.id, quadrant)),
  }));
  const none = {
    label: i18n.t('board.noTag'),
    icon: 'tag',
    onSelect: () => (placed ? fileWithTag(ctx, task, null) : store.setTag(task.id, null)),
  };
  items.push('-', onDelete ? { pair: [none, { label: i18n.t('common.delete'), icon: 'trash', danger: true, onSelect: onDelete }] } : none);
  ui.menu({ anchor, items });
}

/** Moves a task into `quadrant` with the matching label, or (with null) back to the waiting list with no
 *  label. A placed task stays on its own day (a day of the week may not be the open one); a waiting task
 *  goes on the open day. One undo step. */
export function fileWithTag(ctx, task, quadrant) {
  const { store } = ctx;
  const date = task.quadrant !== null && task.date ? task.date : ctx.getDate();
  store.undoable(() => {
    if (quadrant) {
      const last = store.tasksForDate(date).reduce((max, item) => Math.max(max, item.order + 1), Date.now());
      store.setQuadrant(task.id, quadrant, date);
      store.reorderTask(task.id, last);
    } else {
      if (task.done) store.toggleDone(task.id, false); // back on hold: a finished task is reopened, not hidden
      store.setQuadrant(task.id, null);
    }
    store.setTag(task.id, quadrant);
  });
}
