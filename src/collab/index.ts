// What an application needs around a document that several people edit: a room for it on the server, a link to that in every
// page, and what each keeps. How messages get there and where things are stored is up to the application, which has two small
// interfaces to fill in, `Connection` and `Storage`. docs/collaboration.md says what one can rely on.
export { Room, type Guest, type RoomOptions } from './room.ts';
export { Link, type LinkOptions, type LinkState, type PastMoment } from './link.ts';
export { pair, type Connection } from './connection.ts';
export { memoryStorage, type Storage } from './storage.ts';
export { indexedDbStorage } from './indexed-db.ts';
export { LIMITS, type Limits } from './limits.ts';
export type { Documents } from './documents.ts';
export type { Era, StoredEra } from './eras.ts';
