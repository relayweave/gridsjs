// A Svelte component cannot be written in a `.ts` file, but its declaration can
// be loaded and used: this is what an application's own modules see.
import { Grid, GridGroup, persistenceState } from "@relayweave/grids-svelte"

export const components = [Grid, GridGroup]
export const state = persistenceState
