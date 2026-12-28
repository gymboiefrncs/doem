/** The pieces of one SQL statement. Clause builders add to these; `toSql` orders them. */
export const createQueryParts = () => {
  const params: unknown[] = [];

  return {
    params,
    /** Stores a value and returns its placeholder. All request data goes through this. */
    param(value: unknown) {
      return `$${params.push(value)}`;
    },
    select: [] as string[],
    where: [] as string[],
    groupBy: [] as string[],
    orderBy: [] as string[]
  };
};

export type QueryParts = ReturnType<typeof createQueryParts>;

export const toSql = ({ select, where, groupBy, orderBy }: QueryParts, limit: number) =>
  [
    `SELECT ${select.join(", ")}`,
    "FROM events e",
    `WHERE ${where.join(" AND ")}`,
    groupBy.length ? `GROUP BY ${groupBy.join(", ")}` : "",
    orderBy.length ? `ORDER BY ${orderBy.join(", ")}` : "",
    `LIMIT ${limit}`
  ]
    .filter(Boolean)
    .join("\n");
