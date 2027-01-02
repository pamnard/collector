import type { en } from "./locales/en.js";

type LeafPaths<T, Prefix extends string = ""> = T extends string | ((...args: never[]) => string)
  ? Prefix
  : {
      [K in keyof T & string]: LeafPaths<
        T[K],
        Prefix extends "" ? K : `${Prefix}.${K}`
      >;
    }[keyof T & string];

type ValueAtPath<T, P extends string> = P extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T
    ? ValueAtPath<T[Head], Rest>
    : never
  : P extends keyof T
    ? T[P]
    : never;

export type TranslationKey = LeafPaths<typeof en>;

export type TranslationParams<K extends TranslationKey> =
  ValueAtPath<typeof en, K> extends (params: infer P) => string ? P : never;

type NormalizeCatalog<T> = T extends string
  ? string
  : T extends (...args: infer A) => string
    ? (...args: A) => string
    : { [K in keyof T]: NormalizeCatalog<T[K]> };

export type TranslationCatalog = NormalizeCatalog<typeof en>;
