/**
 * Whether focus is on `element` or anywhere inside it, shadow trees included.
 * (`:focus-within` says the same, but not every DOM implements it.)
 */
export function holdsFocus(element: Element): boolean {
  const root = element.getRootNode() as Partial<DocumentOrShadowRoot>

  return element.contains(root.activeElement ?? null)
}
