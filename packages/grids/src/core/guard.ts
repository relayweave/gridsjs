/**
 * Report an error from someone else's callback without letting it stop us. It
 * still reaches the console, `window.onerror` and error trackers.
 */
export function report(error: unknown): void {
  if (typeof reportError === "function") reportError(error)
  else {
    queueMicrotask(() => {
      throw error
    })
  }
}

/** Run a callback we do not control, with a result to use if it throws. */
export function attempt<R>(run: () => R, otherwise: R): R {
  try {
    return run()
  } catch (error) {
    report(error)

    return otherwise
  }
}
