// The fragments of packages/db/src/sql.ts: a SqlFragment is a string with a brand.
declare const sqlFragmentBrand: unique symbol;
export type SqlFragment = string & { readonly [sqlFragmentBrand]: true };

export function sql(strings: TemplateStringsArray, ...parts: readonly SqlFragment[]): SqlFragment {
  return String.raw({ raw: strings }, ...parts) as SqlFragment;
}

export function sqlParameter(position: number): SqlFragment {
  return `$${position}` as SqlFragment;
}

export function joinSql(parts: readonly SqlFragment[], separator: SqlFragment): SqlFragment {
  return parts.join(separator) as SqlFragment;
}
