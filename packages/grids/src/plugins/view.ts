/**
 * The window an element lives in. Observers, timers and events must come from
 * there, not from whichever window happens to run the code: a grid in an iframe
 * has the iframe's width, print events and scrollers.
 */
export const viewOf = (element: Element): Window & typeof globalThis =>
  element.ownerDocument.defaultView ?? window
