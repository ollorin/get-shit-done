// The language adapters a project may name in derive.adapters, by id.
import { dart } from './dart.mjs';
import { sqlAdapter } from './sql.mjs';
import { ts } from './ts.mjs';

const REGISTRY = new Map([ts, dart, sqlAdapter].map((a) => [a.id, a]));
export const DEFAULT_ADAPTERS = ['ts'];
export const adapterIds = () => [...REGISTRY.keys()];
export const adaptersOf = (ids) => ids.map((id) => REGISTRY.get(id));
