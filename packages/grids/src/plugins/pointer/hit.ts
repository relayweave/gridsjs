/**
 * The parent in the composed tree: a shadow root hands over to its host, so that
 * climbing from anywhere reaches the grid that contains it.
 */
export function composedParent(node: Node): Element | null {
  const parent = node.parentNode

  if (!parent) return null

  if (parent.nodeType === 1) return parent as Element

  return parent.nodeType === 11 ? ((parent as ShadowRoot).host ?? null) : null
}

/** Is `node` the `ancestor` itself, or somewhere inside it? */
export function isWithin(ancestor: Node, node: Node | null): boolean {
  for (let each = node; each; each = composedParent(each)) {
    if (each === ancestor) return true
  }

  return false
}

/**
 * Every element under a viewport point, topmost first, as if `skip` and all it
 * holds were not there. Looks inside open shadow roots, whose elements the page
 * itself only sees as their host.
 */
export function stackAt(
  root: Document | ShadowRoot,
  x: number,
  y: number,
  skip: Element,
): Element[] {
  const stack: Element[] = []

  for (const element of root.elementsFromPoint(x, y)) {
    // Some browsers report what lies outside a shadow root as well.
    if (element.getRootNode() !== root || skip.contains(element)) continue

    if (element.shadowRoot)
      stack.push(...stackAt(element.shadowRoot, x, y, skip))
    stack.push(element)
  }

  return stack
}
