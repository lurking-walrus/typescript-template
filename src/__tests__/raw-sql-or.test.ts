// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the cases are source code in strings
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAst } from "vitest/node";

/**
 * Drizzle's `and()` puts no brackets around a raw `sql` piece, so
 * `and(eq(t.ownerId, me), sql`a OR b`)` means `(owner AND a) OR b`, and `b` matches
 * every owner's rows. No raw SQL may hold an OR outside brackets: use `or(…)`, or
 * bracket it inside the template.
 */

/** Whether the SQL has an OR that no brackets enclose. */
function hasBareOr(sql: string): boolean {
	// Strings, quoted names and comments may hold brackets or the word "or".
	const code = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, " ");
	let depth = 0;
	for (const [token] of code.matchAll(/[()]|\bor\b(?!\s+replace\b)/gi)) {
		if (token === "(") depth++;
		else if (token === ")") depth--;
		else if (depth === 0) return true;
	}
	return false;
}

type Node = { type: string; [key: string]: unknown };
type Template = { quasis: { value: { cooked: string } }[] };

// Each `${…}` becomes a placeholder. A template inside one is checked on its own.
const textOf = ({ quasis }: Template) => quasis.map((quasi) => quasi.value.cooked).join(" ? ");

/** The text of every `sql` template and `sql.raw` string in a source file. */
function rawSqlIn(source: string, lang: "ts" | "tsx"): string[] {
	const found: string[] = [];
	const isSql = (node: unknown) => (node as Node | undefined)?.name === "sql";
	const visit = (value: unknown) => {
		if (!value || typeof value !== "object") return;
		const node = value as Node;
		if (node.type === "TaggedTemplateExpression" && isSql(node.tag)) {
			found.push(textOf(node.quasi as Template));
		}
		if (node.type === "CallExpression") {
			const callee = node.callee as Node;
			const [argument] = node.arguments as Node[];
			if (isSql(callee.object) && (callee.property as Node).name === "raw") {
				if (argument?.type === "TemplateLiteral") {
					found.push(textOf(argument as unknown as Template));
				} else if (typeof argument?.value === "string") {
					found.push(argument.value);
				}
			}
		}
		for (const child of Object.values(node)) visit(child);
	};
	visit(parseAst(source, { lang }));
	return found;
}

describe("raw SQL", () => {
	it("never holds an OR outside brackets", () => {
		const offenders = readdirSync("src", { recursive: true, encoding: "utf8" })
			.filter((file) => /\.tsx?$/.test(file) && file !== join("db", "schema.ts"))
			.flatMap((file) =>
				rawSqlIn(readFileSync(join("src", file), "utf8"), file.endsWith("x") ? "tsx" : "ts")
					.filter(hasBareOr)
					.map((sql) => `src/${file}: ${sql.trim()}`),
			);
		expect(offenders, "Use or(…), or put brackets around the OR inside the template").toEqual([]);
	});

	const bare = (source: string) => rawSqlIn(source, "ts").some(hasBareOr);

	it("catches an OR that escapes the filters around it", () => {
		for (const source of [
			"and(eq(table.ownerId, me), sql`${table.a} = 1 OR ${table.b} = 2`);",
			"sql<boolean>`(a) or (b)`;",
			'sql.raw("a = 1 Or b = 2");',
			"sql.raw(`a = ${n} OR b`);",
			"sql`x = ${sql`a OR b`}`;",
		]) {
			expect(bare(source), source).toBe(true);
		}
	});

	it("allows an OR in brackets, and the word anywhere else", () => {
		for (const source of [
			"sql`(${table.a} = 1 OR ${table.b} = 2)`;",
			"sql`coalesce(a OR b, false)`;",
			"sql`name = 'this or that' -- or not`;",
			'sql`"or" = 1 /* or */ ORDER BY floor`;',
			"other`a OR b`;",
		]) {
			expect(bare(source), source).toBe(false);
		}
	});
});
