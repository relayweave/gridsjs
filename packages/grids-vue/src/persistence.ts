import type {
  Persistence,
  PersistenceState,
} from "@relayweave/grids/persistence"
import {
  type MaybeRefOrGetter,
  type ShallowRef,
  shallowRef,
  toRaw,
  toValue,
  watchEffect,
} from "vue"

/** Tracks when saving starts, finishes, fails or needs a decision. */
export function usePersistenceState<T, M>(
  source: MaybeRefOrGetter<Persistence<T, M>>,
): Readonly<ShallowRef<PersistenceState<M>>> {
  const current = (): Persistence<T, M> => toRaw(toValue(source))
  const state = shallowRef(current().state)

  watchEffect((onCleanup) => {
    const persistence = current()

    state.value = persistence.state
    onCleanup(
      persistence.subscribe(() => {
        state.value = persistence.state
      }),
    )
  })

  return state
}
