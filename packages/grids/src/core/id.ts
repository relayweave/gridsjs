/**
 * A random id. `crypto.randomUUID` only exists on HTTPS pages, and plenty of
 * dashboards live on an intranet without it.
 */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))

  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0")).join(
    "",
  )
}
