import { composedParent } from "./hit.js"
import type { Point } from "./gesture.js"

const EDGE = 48
const MAX_SPEED = 18

/** Every ancestor that can scroll, innermost first, ending with the page. */
export function scrollParents(element: Element): Element[] {
  const parents: Element[] = []
  const page = element.ownerDocument.scrollingElement

  for (let node = composedParent(element); node; node = composedParent(node)) {
    if (node === page) break
    const { overflowX, overflowY } = getComputedStyle(node)

    if (/auto|scroll/.test(overflowX + overflowY)) parents.push(node)
  }

  if (page) parents.push(page)

  return parents
}

/** How fast to scroll for a position near an end of its axis. */
function speed(position: number, start: number, end: number): number {
  const edge = Math.min(EDGE, (end - start) / 4)
  const before = start + edge - position
  const after = position - (end - edge)

  if (before > 0) return -MAX_SPEED * Math.min(1, before / edge)

  return after > 0 ? MAX_SPEED * Math.min(1, after / edge) : 0
}

/** Nudge the innermost scroller whose edge the pointer is near. */
export function autoScroll(point: Point, parents: readonly Element[]): boolean {
  for (const parent of parents) {
    const page = parent === parent.ownerDocument.scrollingElement
    const box = page
      ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
      : parent.getBoundingClientRect()
    // Far outside a scroller the pointer is about something else.
    const near =
      point.x >= box.left - EDGE &&
      point.x <= box.right + EDGE &&
      point.y >= box.top - EDGE &&
      point.y <= box.bottom + EDGE

    if (!near) continue
    const left = speed(point.x, box.left, box.right)
    const top = speed(point.y, box.top, box.bottom)

    if (left === 0 && top === 0) continue
    const { scrollLeft, scrollTop } = parent

    parent.scrollBy({ left, top, behavior: "instant" })

    if (parent.scrollLeft !== scrollLeft || parent.scrollTop !== scrollTop) {
      return true
    }
  }

  return false
}
