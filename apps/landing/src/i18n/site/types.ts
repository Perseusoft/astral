import type { SiteStrings } from "./en";

/** A catalog of any locale other than English: every key optional, objects and arrays nested the same way. */
export type DeepPartial<T> = T extends string
  ? string
  : T extends readonly (infer U)[]
    ? DeepPartial<U>[]
    : { [K in keyof T]?: DeepPartial<T[K]> };

/** What `src/i18n/site/<code>.ts` exports. A key that is absent falls back to English. */
export type SiteOverride = DeepPartial<SiteStrings>;
