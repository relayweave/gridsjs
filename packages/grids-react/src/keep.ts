/**
 * Calls `release` once `element` has left the document, and not merely been
 * hidden. React runs an effect's cleanup both when a component goes and when a
 * Suspense or Activity boundary hides it, and only the first is the end.
 * Returns a function that cancels, for when the component is shown again.
 */
export function whenGone(element: Element, release: () => void): () => void {
  const observers: MutationObserver[] = []
  let cancelled = false

  const stop = (): void => {
    for (const observer of observers.splice(0)) observer.disconnect()
  }

  queueMicrotask(() => {
    if (cancelled) return

    if (!element.isConnected) {
      release()

      return
    }

    // Hidden, not gone: there is no later cleanup to rely on. Watch every tree
    // between the element and the document, shadow roots included.
    const gone = (): void => {
      if (element.isConnected) return
      stop()
      release()
    }

    for (let root = element.getRootNode(); ;) {
      const observer = new MutationObserver(gone)

      observer.observe(root, { childList: true, subtree: true })
      observers.push(observer)

      if (!(root instanceof ShadowRoot)) break
      root = root.host.getRootNode()
    }
  })

  return () => {
    cancelled = true
    stop()
  }
}
