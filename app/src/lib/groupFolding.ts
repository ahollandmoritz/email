import { createSignal } from 'solid-js';

// View options › Collapse all groups / Expand all groups. The list on screen (a folder's,
// or the search results) takes the request; each one keeps which of its groups are collapsed.

const [request, setRequest] = createSignal<{ collapse: boolean; n: number } | null>(null);
let n = 0;

/** Collapse (or expand) every group of the list on screen. */
export function foldAllGroups(collapse: boolean): void {
  setRequest({ collapse, n: ++n });
}

/** The latest request (a new object each time, so the same one twice still arrives). */
export const foldRequest = request;
