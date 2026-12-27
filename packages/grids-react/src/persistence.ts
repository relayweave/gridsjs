"use client"

import type {
  Persistence,
  PersistenceState,
} from "@relayweave/grids/persistence"
import { useCallback, useSyncExternalStore } from "react"

/** Re-renders when saving starts, finishes, fails or needs a decision. */
export function usePersistenceState<T, M>(
  persistence: Persistence<T, M>,
): PersistenceState<M> {
  const subscribe = useCallback(
    (listener: () => void) => persistence.subscribe(listener),
    [persistence],
  )
  const read = (): PersistenceState<M> => persistence.state

  return useSyncExternalStore(subscribe, read, read)
}
