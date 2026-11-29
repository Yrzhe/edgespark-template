import { getTableColumns, sql, type Column, type SQL, type Table } from "drizzle-orm";

// The EdgeSpark database proxy returns each row keyed by column name. When a join
// selects two columns with the same name (drafts.id and projects.id), the later one
// overwrites the earlier and every following value shifts into the wrong field.
// Selections that join tables give every column a unique alias with these helpers.
// A left-joined table keeps its plain columns so drizzle still returns null for a
// missing row; every other table in that selection is prefixed.

export function aliased<T extends Column>(column: T, alias: string): SQL.Aliased<T["_"]["data"] | (T["_"]["notNull"] extends true ? never : null)> {
  return sql`${column}`.mapWith(column).as(alias);
}

export function prefixed<T extends Table>(table: T, prefix: string) {
  const fields: Record<string, SQL.Aliased> = {};
  for (const [key, column] of Object.entries(getTableColumns(table))) {
    fields[key] = sql`${column}`.mapWith(column).as(prefix + "_" + column.name);
  }
  return fields as { [K in keyof T["$inferSelect"]]: SQL.Aliased<T["$inferSelect"][K]> };
}
