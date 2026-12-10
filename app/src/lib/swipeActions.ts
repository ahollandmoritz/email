import { localSetting, onUnlessOff } from './settings';
import { platform } from './platform';
import { SWIPE_ACTIONS, type SwipeAction } from './swipe';

// What swiping a row of the message list does (Settings › Keyboard and trackpad › Trackpad):
// whether it does anything, what each way does, and how far across the row it takes. On this
// computer, like the other choices of the window.

const valid = (fallback: SwipeAction) => (raw: unknown): SwipeAction => ((SWIPE_ACTIONS as unknown[]).includes(raw) ? (raw as SwipeAction) : fallback);

export const [swipeOn, setSwipeOn] = localSetting<boolean>('ui.swipeOn', onUnlessOff);
export const [swipeLeft, setSwipeLeft] = localSetting<SwipeAction>('ui.swipeLeft', valid('trash'));
export const [swipeRight, setSwipeRight] = localSetting<SwipeAction>('ui.swipeRight', valid('read'));

/** How far across a row a swipe must go to act, in percent: as far as the row is wide at most,
 *  and not so little that it acts at a touch. */
export const SWIPE_PERCENT = { min: 20, max: 90, step: 5, normal: 60 };
export const [swipePercent, setSwipePercent] = localSetting<number>('ui.swipePercent', (raw) =>
  typeof raw === 'number' && raw >= SWIPE_PERCENT.min && raw <= SWIPE_PERCENT.max ? raw : SWIPE_PERCENT.normal,
);

/** The wheel's sideways sign follows the system's scrolling direction, not the fingers': a Mac's
 *  "natural" scrolling moves the content with them, and so does a touchpad on Linux often
 *  enough, but Windows starts the other way. When the row moves against the fingers this turns
 *  the swipe round. Kept on this computer only (it's about its touchpad). */
export const [swipeFlip, setSwipeFlip] = localSetting<boolean>('ui.swipeFlip', (raw) => (typeof raw === 'boolean' ? raw : platform === 'windows'));
