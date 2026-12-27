import type { GridSettings } from "./types.js"

const SETTINGS = [
  "columns",
  "rowHeight",
  "gap",
  "packing",
  "minRows",
  "maxRows",
  "animate",
  "readonly",
  "relayout",
] as const satisfies readonly (keyof GridSettings)[]

const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  Object.getPrototypeOf(value) === Object.prototype

/**
 * Just the grid settings from a wider props object. Objects such as `gap` are
 * copied, so that one edited in place is a change next time they are compared,
 * and reading them here is what makes a reactive framework notice.
 */
export function pickSettings(props: GridSettings): GridSettings {
  return Object.fromEntries(
    SETTINGS.filter((name) => props[name] !== undefined).map((name) => {
      const value = props[name]

      return [name, plain(value) ? { ...value } : value]
    }),
  )
}

/** The same value, or plain objects holding the same values: an inline `gap`. */
function sameSetting(before: unknown, after: unknown): boolean {
  if (before === after) return true

  if (!plain(before) || !plain(after)) return false
  const keys = Object.keys(before)

  return (
    keys.length === Object.keys(after).length &&
    keys.every((key) => before[key] === after[key])
  )
}

/** Settings that differ, with removed ones reset to their default. */
export function changedSettings(
  before: GridSettings,
  after: GridSettings,
): GridSettings | undefined {
  const changed = SETTINGS.filter(
    (name) => !sameSetting(before[name], after[name]),
  )

  if (changed.length === 0) return undefined

  return Object.fromEntries(changed.map((name) => [name, after[name]]))
}
