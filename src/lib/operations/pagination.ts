import { z } from "zod/v4";
import { OperationError } from "./errors";

/**
 * Cursor pagination, the same on every list:
 *
 *   input: z.object({ ...pageInput, status: … }),
 *   output: page(item),
 *   run: async (context, { limit, cursor }) => {
 *     const after = decodeCursor(cursor, z.tuple([z.iso.datetime(), z.string()]));
 *     const rows = await …orderBy(desc(createdAt), desc(id)).limit(limit + 1);
 *     return toPage(rows, limit, (row) => [row.createdAt.toISOString(), row.id]);
 *   }
 *
 * Order by something that ends in a unique column, and put exactly those columns in the
 * cursor. Watch the precision: a Postgres `defaultNow()` keeps microseconds and a JavaScript
 * Date doesn't, so such a column skips rows unless it is rounded to milliseconds.
 *
 * A cursor is not secret or signed. It only says where to continue, so the query must still
 * be scoped to the caller.
 */
export const pageInput = {
	limit: z.number().int().min(1).max(100).default(50).describe("How many to return."),
	cursor: z
		.string()
		.max(1000)
		.optional()
		.describe("nextCursor from the previous page. Leave out for the first page."),
};

export const page = <Item extends z.ZodType>(item: Item) =>
	z.object({
		items: z.array(item),
		nextCursor: z
			.string()
			.nullable()
			.describe("Pass as cursor for the next page. Null at the end."),
	});

/** The page from `limit + 1` rows: the extra one only tells whether there is more. */
export function toPage<Row>(rows: Row[], limit: number, position: (row: Row) => unknown[]) {
	const items = rows.slice(0, limit);
	const last = items.at(-1);
	const more = rows.length > limit && last !== undefined;
	return {
		items,
		nextCursor: more
			? Buffer.from(JSON.stringify(position(last)), "utf8").toString("base64url")
			: null,
	};
}

/** The position a cursor holds, or undefined on the first page. Refuses a made-up cursor. */
export function decodeCursor<Position extends z.ZodType>(
	cursor: string | undefined,
	position: Position,
): z.output<Position> | undefined {
	if (cursor === undefined) return undefined;
	try {
		return position.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
	} catch {
		throw new OperationError("invalid", "Validation failed.", {
			issues: [{ path: "cursor", message: "This cursor isn't valid. Start from the first page." }],
		});
	}
}
