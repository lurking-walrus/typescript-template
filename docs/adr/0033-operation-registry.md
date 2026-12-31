# 0033. Define every action once, in an operation registry

- Status: Accepted
- Date: 2026-12-26
- Issue: typescript-template#171 (slice 1), typescript-template#173

## Context

The web app, the API, the CLI and AI agents should all do the same things through the same
logic. Each action was written by hand in up to four places, and they had drifted: the CLI
could change your display name and the web app couldn't. Business rules sat inside server
actions, where nothing but the web app could reach them.

The generic part will be published as `@kornorg/operations` (#173), so its interface has to
suit more than the sample profile. It was checked against the needs of a larger app.

## Decision

An action is an **operation**: a name, a description, Zod input and output schemas, the role it
needs, its effect, and a plain function `(context, input) → output`.

```ts
export const signOutDevice = defineOperation({
	name: "devices.signOut",
	description: "Sign one device out of this account. …",
	role: "user",
	effect: "destructive",
	input: z.object({ id: z.string().min(1).max(64) }),
	output: z.object({ device }),
	run: async ({ actor }, { id }) => { … },
	dryRun: async ({ actor }, { id }) => { … },
});
```

`operation.run(context, input, { dryRun })` is the only way to call it. In order, it refuses a
caller who isn't signed in, validates the input, authorizes, does the work, and validates the
result. The function inside can't be reached without those steps.

| Where | What |
| --- | --- |
| [`@kornorg/operations`](https://github.com/lurking-walrus/packages/tree/main/packages/operations) | The generic part, a package pinned to an exact version (it was `src/lib/operations/`). |
| `src/operations/scope.ts` | This app's context and access rules; exports `defineOperation`. |
| `src/operations/registry.ts` | The list of every operation. |
| `src/operations/web.ts` | The Next.js side: `webContext()` and `operationAction()`. |
| `src/lib/<feature>/operations.ts` | The operations themselves. |

`src/__tests__/operations-boundary.test.ts` fails if any operation reaches Next.js or
`src/lib/cli/`, however indirectly, or if the registry can't be published (the package's
`registryProblems`).

The choices that are expensive to change later:

- **Access is a scope, not a list of roles.** `defineScope()` takes one `authorize(context, {
  role, input })` and returns a `defineOperation`. This app has one scope, "account". An app
  with workspaces adds a second whose `authorize` finds the workspace in the input, looks up
  the membership and adds it to the context. A scope says in its types what it needs from the
  input, and an operation without it doesn't compile. Role ranking stays in the app.
- **Two-factor and role checks are in the scope; ownership is in the query.** Which rows an
  account may touch is still `ownedBy()` / `assertOwnedRefs()` (ADR-0031), now inside the
  operation, so every caller gets it. `NotOwnedError` becomes `not_found`.
- **The context says who and how.** `actor` is the user id, the interface (`web`, `mobile`,
  `cli`, `token`) and the id of the session or token, never the secret. The app adds the rest.
- **`effect` is one value**: `read`, `write` or `destructive`. Two booleans could contradict
  each other.
- **A dry run is a separate function.** An operation supports it by having `dryRun`. A flag
  passed to `run` would write data the first time someone forgot to check it. A write without
  `dryRun` refuses, rather than going ahead.
- **Output is validated, and unlisted fields are dropped**, so a new column can't leak because
  a query selected it. Outputs must be describable in JSON Schema; `timestamp()` turns a `Date`
  into an ISO string.
- **Input and output are objects**, because agent tools and API bodies need that and because a
  field can then be added without breaking installed clients.
- **Errors have a code** (`OperationError`): `unauthenticated`, `two_factor_required`,
  `forbidden`, `not_found`, `conflict`, `invalid`, `rate_limited`, `unavailable`. Its message is
  written for people and reaches them, including through a server action. Any other error is a
  bug: it is logged and the caller sees a generic message.
- **Names are `resource.verb` in camelCase.** `me.setName` gives the tool `me_set_name`. The
  registry refuses two names that give the same tool.
- **Calling an operation doesn't need the registry.** Pages and actions import the operation, so
  they don't pull in every other one. The registry is for what covers all of them.

Cache invalidation is a caller's job: `operationAction(…, { revalidate })` names the pages. An
app that caches data by tag should put an `invalidate(tag)` function in its context, filled in
by each interface, so a change made through the API also clears the web app's cache.

### The API

`/api/v1` is one catch-all route over the registry (`createHttpHandler()`, mounted in
`src/lib/cli/api.ts`). An operation joins it by naming its address:
`http: { method: "DELETE", path: "/devices/{id}" }`.

- **Addresses are written, not derived from names**, so renaming an operation can't break an
  installed client, and `/me` kept its address.
- **`{id}` in the path wins over the body**, so a request can't name one record in its address
  and change another.
- **One error body**: `code`, `error`, and optionally `issues` and `hint`. `error` and `issues`
  mean what they did before; `code` and `hint` are new.
- **Lists are `{ items, nextCursor }`** with `limit` and `cursor`, from `pageInput` and
  `page()`. `registryProblems()` fails a list without them. Cursors hold a position, not an
  offset, so rows added meanwhile don't shift the pages.
- **The header `Dry-Run: true`** asks for a dry run, and the answer repeats it. A client that
  doesn't get it back knows the server ignored it and made the change. Any value other than
  true or false is refused, since reading a typo as "no" would do the thing for real.
- **`openapi.json` is committed and is what the app serves** at `/api/v1/openapi.json`, without
  sign-in. A test fails when it is out of date; `pnpm api:generate` rewrites it. It lists every
  operation with an address, admin ones too, so don't put anything secret in a description.
- Recursive schemas can't be published. Return a tree as a flat list with parent ids.

Still to come in slice 2: rate limits, idempotency keys, `409` for a stale update, and a minimum
client version. Their design is in a comment on #171.

### What may be exempt

Something that writes may stay outside the registry only for one of these reasons:

1. **It decides who is signed in**: better-auth's handler, account deletion, `/cli-auth`
   approval, and the token and revoke endpoints. There is no actor yet, or changing the actor's
   own credentials needs proof only a browser session has.
2. **The caller isn't a person using the app**: signature-checked webhooks and scheduled jobs.
3. **It is a public form** with its own bot checks, which need the visitor's address: support.

"It is only used by the web app" is not a reason. CI checks both:
`src/__tests__/operations-boundary.test.ts` holds this list and fails when a route or server
action writes outside the registry, and `cli-parity.test.ts` fails when an operation has
neither a CLI command nor a reason for having none.

## Consequences

- Adding an action is one definition plus a line in the registry. The isolation suite then
  fails until `tenant-isolation.specs.ts` says how to call it as another account.
- Signing out a device that isn't yours or is already gone is now an error, `not_found`,
  instead of `{ ok: false }`.
- `pnpm cli:remove` keeps the registry, the profile operations and the profile page.
- `/api/me` answers from the session without a query and is unchanged.
- Removing the generic part leaves the functions inside each `run`, which take ordinary
  arguments.
