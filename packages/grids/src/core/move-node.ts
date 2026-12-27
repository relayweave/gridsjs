interface StatefulParent {
  moveBefore?(node: Node, before: Node | null): void
}

const FRAGILE = "iframe, embed, object, video, audio"

/**
 * Put `node` in front of `before` without resetting what is inside it.
 *
 * Browsers with `moveBefore` keep everything: iframes, playback, focus, scroll.
 * Elsewhere, re-inserting reloads iframes and drops focus, so unless the move is
 * `required` nodes holding such state are left where they are.
 */
export function moveNode(
  parent: Element,
  node: HTMLElement,
  before: Node | null,
  { required = false } = {},
): void {
  const stateful = parent as StatefulParent
  // It only works inside one document.
  const sameTree =
    node.isConnected &&
    parent.isConnected &&
    node.ownerDocument === parent.ownerDocument

  if (stateful.moveBefore && sameTree) {
    stateful.moveBefore(node, before)

    return
  }

  const { activeElement } = node.ownerDocument
  const focused = activeElement !== null && node.contains(activeElement)

  if (!required && (focused || node.querySelector(FRAGILE))) return
  const scrolled = [...node.children]
    .filter((child) => child.scrollTop !== 0 || child.scrollLeft !== 0)
    .map((child) => [child, child.scrollLeft, child.scrollTop] as const)

  parent.insertBefore(node, before)

  for (const [child, left, top] of scrolled) child.scrollTo(left, top)

  if (focused) (activeElement as HTMLElement).focus({ preventScroll: true })
}
