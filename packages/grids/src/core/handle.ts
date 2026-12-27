import type { ContentHandle, ContentResult } from "./types.js"

/** Every shape a renderer may return, as the one the grid works with. */
export function toHandle<T>(result: ContentResult<T>): ContentHandle<T> {
  return typeof result === "function" ? { destroy: result } : (result ?? {})
}
