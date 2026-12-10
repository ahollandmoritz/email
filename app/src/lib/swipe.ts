// Swiping a row of the message list sideways. A browser gives no "swipe" event: two fingers on a
// trackpad (any system) and one finger on a Magic Mouse both arrive as `wheel` events with a
// horizontal delta, followed on a Mac by a tail of momentum after the fingers lift. This turns
// that stream into one gesture, and decides what the person meant when they let go. (Plain
// logic, no imports: unit tested. The list does the rest: see `MessageList`.)
//
// How it decides is how phones' lists do (Android's ItemTouchHelper, iOS's swipe actions): not
// while the fingers are still moving, so a swipe can always be backed out of by slowing down or
// going back, but when they let go: it acts if the row has been taken far enough, or, counting
// the speed it was going, would have gone far enough (a quick flick needs less of a swipe than
// a slow drag). Letting go is seen as the wheel's momentum beginning (its steps shrink
// steadily), the pause after the last step, or on Windows the event Chromium sends for it. A
// swipe begun while the last one's momentum still goes on is a new one (its steps grow again).
// The same ideas as the `wheel-gestures` package's.

/** What a swipe can do to the row. */
export type SwipeAction = 'none' | 'trash' | 'archive' | 'read' | 'star';
export const SWIPE_ACTIONS: SwipeAction[] = ['trash', 'read', 'archive', 'star', 'none'];

/** How far across the row a swipe must be taken to act (a share of its width: Settings says,
 *  `swipePercent`), and how much further the row follows (so it's clear it will act). */
export const SWIPE_AT = 0.6;
const SWIPE_PAST = 0.15;
/** Letting go at speed counts for this long going on (milliseconds): a flick of 2 px/ms is
 *  taken as that much further than where it was let go. */
export const PROJECT_MS = 120;
/** But not from hardly anywhere: at least this far (the larger of a share of the width and
 *  pixels) before speed counts. */
export const FLICK_MIN = 0.15;
export const FLICK_MIN_PX = 40;
/** A gesture ends when no wheel event has come for this long (the momentum's events are
 *  closer together than that). */
export const SWIPE_QUIET_MS = 140;
/** But a sideways swipe still going (not yet let go by momentum) is waited for longer: fingers
 *  held still on a trackpad or mouse send nothing, and starting again is the same swipe. */
export const SWIPE_HOLD_MS = 450;
/** Scrolled this far (either way) before the gesture is called sideways or up-and-down. */
const DECIDE_AT = 6;
/** Steps that shrink each by a steady 1–50% in a row this many times are momentum. */
const MOMENTUM_RUN = 3;

export interface Swipe {
  /** scrolled sideways so far (the wheel's own sign: positive is what a swipe left gives where
   *  scrolling is "natural", as on a Mac) and up and down */
  x: number;
  y: number;
  /** what the gesture turned out to be, once clear: a swipe only if sideways */
  axis: 'x' | 'y' | null;
  /** it has been decided (acted, or let go short): nothing more until the next gesture */
  done: boolean;
  /** the fingers have let go: its momentum has begun, or it has stopped */
  released: boolean;
  /** this event began a gesture (a pause before it, or a new swipe over the old one's momentum) */
  began: boolean;
  /** time of its last event */
  at: number;
  /** how fast it is going sideways, pixels a millisecond (the wheel's sign), smoothed over the
   *  last few events */
  v: number;
  /** the last step's size, and how many steps in a row have each been a bit smaller */
  last: number;
  shrinking: number;
}

export const newSwipe = (): Swipe => ({ x: 0, y: 0, axis: null, done: false, released: false, began: false, at: -Infinity, v: 0, last: 0, shrinking: 0 });

/** Wheel deltas in pixels (a line is about 16, a page the height of the list). */
export function wheelPixels(e: { deltaX: number; deltaY: number; deltaMode: number }, page = 600): [number, number] {
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? page : 1;
  return [e.deltaX * k, e.deltaY * k];
}

/** The gesture after one more wheel event at time `at`: a new one if the last is over, or if
 *  this is a swipe begun over the last one's momentum (a step much larger than the last, or
 *  the other way). `fingerUp`: the event Chromium on Windows sends when the fingers lift (its
 *  sideways delta is a negative zero). */
export function swipeStep(s: Swipe, dx: number, dy: number, at: number, fingerUp = false): Swipe {
  const ended = over(s);
  const pause = at - s.at > swipeWait(s);
  const abs = Math.abs(dx);
  const again = !pause && ended && abs > 2 && (abs > Math.max(2, s.last * 2) || (s.x !== 0 && dx * s.x < 0));
  const fresh = pause || again;
  const n = fresh ? newSwipe() : { ...s };
  n.began = fresh;
  // Speed: this event's, a little weight to those before (events come 8–16 ms apart, in bursts).
  const dt = fresh ? 16 : Math.max(1, Math.min(60, at - s.at));
  const prevStep = n.last;
  n.at = at;
  if (fingerUp) {
    if (n.axis === 'x') n.released = true;
    return n;
  }
  if (n.done || n.released) {
    if (abs > 0) n.last = abs;
    return n;
  }
  n.v = n.v * 0.6 + (dx / dt) * 0.4;
  n.x += dx;
  n.y += dy;
  if (!n.axis && Math.abs(n.x) + Math.abs(n.y) >= DECIDE_AT) n.axis = Math.abs(n.x) > Math.abs(n.y) * 1.5 ? 'x' : 'y';
  if (abs > 0) {
    // Momentum: the steps now shrink, steadily, one after another.
    n.shrinking = prevStep > 0 && abs < prevStep && abs >= prevStep * 0.5 ? n.shrinking + 1 : 0;
    n.last = abs;
    if (n.axis === 'x' && n.shrinking >= MOMENTUM_RUN && Math.abs(n.x) >= DECIDE_AT) n.released = true;
  }
  return n;
}

/** How long without an event ends this gesture. */
export const swipeWait = (s: Swipe): number => (s.axis === 'x' && !over(s) ? SWIPE_HOLD_MS : SWIPE_QUIET_MS);
const over = (s: Swipe) => s.done || s.released;

/** The gesture has ended without an event to say so (a pause): it's let go. */
export const swipeLetGo = (s: Swipe): Swipe => (s.axis === 'x' && !s.done ? { ...s, released: true } : s);

/** Which way the row has gone, once the gesture is sideways. Left is a swipe left: scrolled
 *  right, the content moving with the fingers. */
export const swipeSide = (s: Swipe): 'left' | 'right' | null => (s.axis !== 'x' || s.x === 0 ? null : s.x > 0 ? 'left' : 'right');

/** How far the row is drawn from its place (negative: to the left), for a row `width` wide. */
export const swipeOffset = (s: Swipe, width: number, at = SWIPE_AT): number => {
  const max = width * Math.min(1, at + SWIPE_PAST);
  return s.axis === 'x' ? -Math.max(-max, Math.min(max, s.x)) : 0;
};

/** Gone as far as a slow swipe must (`at`, a fraction of the row). */
export const swipePast = (s: Swipe, width: number, at = SWIPE_AT): boolean => s.axis === 'x' && Math.abs(s.x) >= width * at;

/** How far toward that (0 to 1), for the bar to fill in as it goes. */
export const swipeProgress = (s: Swipe, width: number, at = SWIPE_AT): number => (s.axis === 'x' ? Math.min(1, Math.abs(s.x) / (width * at)) : 0);

/** Let go: does it act? Yes if it has gone the whole way; or, if it has gone a little way, when
 *  its speed in that direction would carry it that far. Going slow, or slowing down, it doesn't. */
export const swipeActs = (s: Swipe, width: number, at = SWIPE_AT): boolean => {
  if (s.axis !== 'x') return false;
  const far = Math.abs(s.x);
  if (far >= width * at) return true;
  if (far < Math.max(FLICK_MIN_PX, width * FLICK_MIN)) return false;
  const along = Math.max(0, s.v * Math.sign(s.x));
  return far + along * PROJECT_MS >= width * at;
};
