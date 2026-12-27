/** Controls that use the pointer themselves, so a press on them never drags. */
export const CONTROLS =
  "input,textarea,select,option,button,[contenteditable],[data-grid-no-drag]," +
  "[role=slider],[role=scrollbar],video[controls],audio[controls]"

const claimed = new WeakSet<Event>()

/** Has something nearer the pointer already taken this press? */
export const isClaimed = (event: Event): boolean => claimed.has(event)

/** Take a press, so that sources further out do not also start on it. */
export function claim(event: Event): void {
  claimed.add(event)
}

/**
 * The elements a press passed through on its way to `boundary`, nearest first.
 * Unlike `event.target` this sees inside shadow roots.
 */
export function below(event: Event, boundary: Element): Element[] {
  const path = event.composedPath()
  const end = path.indexOf(boundary)

  return path
    .slice(0, end < 0 ? undefined : end)
    .filter((node): node is Element => (node as Node).nodeType === 1)
}

/** Whether any of `elements` is a control, or opts out of dragging. */
export const onControl = (
  elements: readonly Element[],
  ignore: string,
): boolean => elements.some((element) => element.matches(ignore))

/**
 * How long a finger must rest before dragging. Where any ancestor forbids
 * panning there is nothing to scroll, so there is no need to wait.
 */
export function restFor(
  elements: readonly Element[],
  boundary: Element,
  hold: number,
): number {
  const still = [...elements, boundary].some(
    (element) => getComputedStyle(element).touchAction === "none",
  )

  return still ? 0 : hold
}
