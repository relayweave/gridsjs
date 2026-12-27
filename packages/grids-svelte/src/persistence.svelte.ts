import type {
  Persistence,
  PersistenceState,
} from "@relayweave/grids/persistence"
import { createSubscriber } from "svelte/reactivity"

/**
 * Tracks when saving starts, finishes, fails or needs a decision. Read
 * `.current`. Takes a function so it can follow a persistence that changes.
 */
export function persistenceState<T, M>(
  source: () => Persistence<T, M>,
): { readonly current: PersistenceState<M> } {
  const watched = $derived.by(() => {
    const persistence = source()

    return {
      persistence,
      track: createSubscriber((update) => persistence.subscribe(update)),
    }
  })

  return {
    get current() {
      watched.track()

      return watched.persistence.state
    },
  }
}
