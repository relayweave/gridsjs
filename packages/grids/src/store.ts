/**
 * Reading, checking and storing layouts, without a grid and without the DOM:
 * everything a server needs. `/persistence` has all of this too.
 */
export { httpRemote, type HttpRemoteOptions } from "./persistence/http.js"
export {
  parseSnapshot,
  type ParseOptions,
  type SnapshotIssue,
  type SnapshotResult,
} from "./persistence/snapshot.js"
export {
  type CheckedRecord,
  createLayoutStore,
  LayoutError,
  type LayoutErrorKind,
  type LayoutRecord,
  type LayoutRemote,
  type LayoutStore,
  type LayoutStoreOptions,
  type RemoteContext,
  type SaveContext,
  type StoredLayout,
} from "./persistence/store.js"
export type { StandardSchema, Validator } from "./persistence/validator.js"
export type { GridSnapshot, SnapshotInput } from "./layout/types.js"
