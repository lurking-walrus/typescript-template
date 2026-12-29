# AWS SES — setup & hardening

The app sends through [`@kornorg/email`](https://github.com/lurking-walrus/packages/tree/main/packages/email),
configured in `src/lib/email/index.ts`. It uses AWS SES when `EMAIL_FROM` and `AWS_REGION` are
both set (credentials come from the SDK's default provider chain — the Lambda execution role in
deployed builds, `aws configure` profile locally). In development, with either unset, it prints
the message to the console. A production server without both, or with a placeholder sender,
refuses to start, and `sst deploy` stops without `EMAIL_FROM` (set it as a repository
*variable* for the deploy workflow).

## What the package needs, and what this template wires

| Feature | In this template | What it needs |
| --- | --- | --- |
| Sending | Wired (`src/lib/email/index.ts`) | `EMAIL_FROM`, `AWS_REGION`, `ses:SendEmail`, a verified domain (steps 1–6) |
| Support form | Wired (`src/lib/support/actions.ts`) | The `support_request` table, the visitor's address in `x-viewer-ip` (set in `sst.config.ts`), `legalConfig.supportEmail`; [Turnstile](./turnstile.md) is optional |
| Bounce and complaint route | **Not wired** | A table, a route, an SNS topic ([step 7](#7-optional-bounce-and-complaint-route)) |
| Unsubscribe route | **Not wired** | The same table, a route, a secret ([step 8](#8-optional-one-click-unsubscribe)) |
| Send at most once | **Not wired** | A table ([step 9](#9-optional-send-at-most-once)) |

Steps 7–9 are only for an app that needs them. Account email and the support form work without them.
Step 8 is required before an app sends anything a person can opt out of.

**Who does what.** Code, migrations and `sst.config.ts` changes are ordinary pull requests. These
need access to the AWS account, so **the owner does them in AWS** (or approves a workflow that does):

- verify the domain identity and set the custom MAIL FROM (steps 1–2; the DNS records themselves go
  in Cloudflare);
- request production access (step 3);
- turn on account-level suppression, and create the configuration set (step 5);
- for step 7: create the SNS topic, add the event destination, set the `SesEventsTopicArn` secret and
  subscribe the route;
- for step 8: set the `UnsubscribeSecret` secret.

The app's own IAM permission (step 4) is applied by `sst deploy`; there is nothing to create by hand.

This doc is the SES-side checklist: what to provision, and how to harden it so
a public app can't damage your sending reputation or your bill. Written to be
followed by an agent with the `aws` CLI, with console fallbacks where noted.

Throughout, `$DOMAIN` is the app's sending domain (e.g. `myapp.com`), `$APP` is the
app's name and `$AWS_REGION` is the region the app sends from. SES is regional — verify identities
in the region the app sends from, which is `us-east-1` as `sst.config.ts` ships.

## 1. Verify the sending domain (not just an address)

Verify the **domain** so any `noreply@`/`support@` address works and DKIM can
be aligned:

```bash
aws sesv2 create-email-identity --email-identity "$DOMAIN" --region "$AWS_REGION"
```

The response includes three **Easy DKIM** CNAME tokens. Publish each as DNS:

```
<token>._domainkey.$DOMAIN  CNAME  <token>.dkim.amazonses.com
```

(With Cloudflare DNS, the `cf` CLI can create these — see
[cli-reference.md](../cli-reference.md#cf--cloudflare-dns-records-sst-doesnt-manage).)
Check until `VerifiedForSendingStatus` is true:

```bash
aws sesv2 get-email-identity --email-identity "$DOMAIN" --region "$AWS_REGION" \
  --query '{verified: VerifiedForSendingStatus, dkim: DkimAttributes.Status}'
```

## 2. SPF + DMARC alignment (custom MAIL FROM)

By default SES uses `amazonses.com` as the envelope MAIL FROM, which fails
strict DMARC/SPF alignment. Set a custom MAIL FROM subdomain:

```bash
aws sesv2 put-email-identity-mail-from-attributes \
  --email-identity "$DOMAIN" \
  --mail-from-domain "mail.$DOMAIN" \
  --behavior-on-mx-failure USE_DEFAULT_VALUE \
  --region "$AWS_REGION"
```

Then publish DNS:

```
mail.$DOMAIN  MX   10 feedback-smtp.$AWS_REGION.amazonses.com
mail.$DOMAIN  TXT  "v=spf1 include:amazonses.com ~all"
```

And a DMARC policy on the root (start at `p=none`, tighten to `quarantine`
once reports look clean):

```
_dmarc.$DOMAIN  TXT  "v=DMARC1; p=none; rua=mailto:dmarc-reports@$DOMAIN"
```

## 3. Get out of the sandbox

New SES accounts are sandboxed: you can only send **to** verified addresses,
with tiny quotas. Production access is a support request (no charge):

```bash
aws sesv2 put-account-details \
  --production-access-enabled \
  --mail-type TRANSACTIONAL \
  --website-url "https://$DOMAIN" \
  --use-case-description "Transactional email for $DOMAIN: account email verification, password resets, and support-form delivery to our own support inbox. No marketing mail." \
  --region "$AWS_REGION"
```

AWS reviews it (typically <24h). Check status:

```bash
aws sesv2 get-account --region "$AWS_REGION" --query 'ProductionAccessEnabled'
```

Until approved, verify your own test inboxes as identities so dev/preview can
send to them.

## 4. Least-privilege IAM for the app

The app only ever calls `SendEmail`. `sst.config.ts` grants the deployed function
exactly that, on the identity of `EMAIL_FROM`'s domain (so verify that domain,
not a parent of it) and only with `EMAIL_FROM` as the sender. If you make a
configuration set the identity's default (step 5), first add its ARN
(`arn:aws:ses:<region>:<account id>:configuration-set/<name>`) to those resources and
deploy, or every send is refused.
For another role or user, grant the same — nothing else (no `ses:*`, no identity
management):

```json
{
	"Version": "2012-10-17",
	"Statement": [
		{
			"Effect": "Allow",
			"Action": "ses:SendEmail",
			"Resource": "arn:aws:ses:$AWS_REGION:$ACCOUNT_ID:identity/$DOMAIN",
			"Condition": {
				"StringLike": { "ses:FromAddress": "*@$DOMAIN" }
			}
		}
	]
}
```

This means a leaked app credential can only send mail *as your domain from
your account* — bad, but contained: it can't verify new identities, raise
quotas, read account state, or send as anyone else. The app-side rate limiting
on the support form (`@kornorg/email`, `src/lib/support/actions.ts`) bounds how fast the
public can make the app send.

## 5. Bounce & complaint handling (protects your reputation)

High bounce/complaint rates get SES accounts throttled or suspended. Two
cheap, console-free safeguards:

**Account-level suppression list** (auto-suppress addresses that bounce or
complain — usually on by default, make it explicit):

```bash
aws sesv2 put-account-suppression-attributes \
  --suppressed-reasons BOUNCE COMPLAINT --region "$AWS_REGION"
```

**A configuration set with CloudWatch event metrics**, made the identity default so
the sending code does not change. The IAM change in step 4 comes first:

```bash
aws sesv2 create-configuration-set --configuration-set-name "$APP-default" --region "$AWS_REGION"
aws sesv2 create-configuration-set-event-destination \
  --configuration-set-name "$APP-default" \
  --event-destination-name cloudwatch-metrics \
  --event-destination '{"Enabled":true,"MatchingEventTypes":["SEND","DELIVERY","BOUNCE","COMPLAINT","REJECT"],"CloudWatchDestination":{"DimensionConfigurations":[{"DimensionName":"ses:configuration-set","DimensionValueSource":"MESSAGE_TAG","DefaultDimensionValue":"'"$APP-default"'"}]}}' \
  --region "$AWS_REGION"
aws sesv2 put-email-identity-configuration-set-attributes \
  --email-identity "$DOMAIN" \
  --configuration-set-name "$APP-default" \
  --region "$AWS_REGION"
```

Optionally add CloudWatch alarms on the `Bounce`/`Complaint` metrics (alert
well before SES's ~5% bounce / ~0.1% complaint danger zones). These two safeguards
do not tell the app which address bounced or complained; for that, add
[step 7](#7-optional-bounce-and-complaint-route).

## 6. Verify end to end

```bash
aws sesv2 send-email \
  --from-email-address "noreply@$DOMAIN" \
  --destination "ToAddresses=you@example.com" \
  --content '{"Simple":{"Subject":{"Data":"SES smoke test"},"Body":{"Text":{"Data":"It works."}}}}' \
  --region "$AWS_REGION"
```

Then check the received mail shows **DKIM: PASS, SPF: PASS, DMARC: PASS**
(Gmail: "Show original"). Finally set `EMAIL_FROM=noreply@$DOMAIN` (the repository variable the
deploy reads) and confirm the deployed runtime has credentials for the IAM principal from step 4.
Don't add `AWS_REGION` to `sst.config.ts`: Lambda reserves the name and sets it to the function's
own region. Set it yourself only where the app runs outside Lambda, such as in `.env.local`
(see `.env.example`).

## 7. Optional: bounce and complaint route

SES publishes bounces and complaints to an SNS topic, SNS posts them to a route in the app, and the
mailer stops emailing those addresses:

- a permanent bounce stops **all** mail to the address; temporary bounces are ignored;
- a complaint stops mail sent with a `list` (step 8). Account mail a person asked for, such as a
  password reset, still goes.

**Table.** In `src/db/schema.ts`, add `emailSuppression` to the package export, then run
`pnpm db:generate` and commit the migration:

```ts
export { emailSuppression, supportRequest } from "@kornorg/email/schema";
```

**Mailer.** The route only records addresses. Nothing is held back until the mailer gets the same
store, so add it in `src/lib/email/index.ts`:

```ts
import { createMailer, drizzleSuppressionStore } from "@kornorg/email";
import { db } from "@/db";

export const suppressions = drizzleSuppressionStore(db);
// …and in makeMailer: createMailer({ …, suppressions, ...overrides })
```

A held-back message is not an error: `mailer.sendEmail` answers `{ status: "suppressed" }`, and the
template's `sendEmail` wrapper returns as usual.

The mailer now imports the database, so `src/__tests__/email.test.ts` needs a stand-in for it,
`vi.mock("@/db", () => ({ db: {} }))`, and a memory store passed to the factory (step 8 shows both).

**Route**, `src/app/api/email/events/route.ts`. Create the handler on first use: it refuses an empty
topic ARN, and `next build` imports this file without the runtime's values.

```ts
import { createSesWebhookHandler } from "@kornorg/email";
import { env } from "@/env";
import { suppressions } from "@/lib/email";

let handle: ReturnType<typeof createSesWebhookHandler> | undefined;

export function POST(request: Request) {
	handle ??= createSesWebhookHandler({
		topicArns: [env.SES_EVENTS_TOPIC_ARN ?? ""],
		suppressions,
	});
	return handle(request);
}
```

The route must be reachable without signing in (`src/proxy.ts` leaves `/api` alone). It accepts only
messages signed by SNS, from the listed topics, less than a day old, and confirms the subscription
itself.

**Settings.** Add `SES_EVENTS_TOPIC_ARN` to `src/env.ts` (`z.string().optional()`, plus its
`runtimeEnv` line). A topic ARN holds the account id, so never commit it: in `sst.config.ts`, add
`const sesEventsTopicArn = new sst.Secret("SesEventsTopicArn");` and set
`SES_EVENTS_TOPIC_ARN: sesEventsTopicArn.value` in `environment`.

**In AWS (owner).** Create the topic and point the configuration set from step 5 at it:

```bash
TOPIC_ARN=$(aws sns create-topic --name "$APP-ses-events" --region "$AWS_REGION" \
  --query TopicArn --output text)
aws sns set-topic-attributes --topic-arn "$TOPIC_ARN" --region "$AWS_REGION" \
  --attribute-name SignatureVersion --attribute-value 2
aws sesv2 create-configuration-set-event-destination \
  --configuration-set-name "$APP-default" \
  --event-destination-name app-bounces \
  --event-destination '{"Enabled":true,"MatchingEventTypes":["BOUNCE","COMPLAINT"],"SnsDestination":{"TopicArn":"'"$TOPIC_ARN"'"}}' \
  --region "$AWS_REGION"
npx sst secret set SesEventsTopicArn "$TOPIC_ARN" --stage production
```

Set the secret before the change that declares it is merged, or the deploy stops. **After** the route
is deployed, subscribe it (over HTTPS; leave raw message delivery off, because the route checks SNS's
signed envelope):

```bash
aws sns subscribe --topic-arn "$TOPIC_ARN" --protocol https \
  --notification-endpoint "https://$DOMAIN/api/email/events" --region "$AWS_REGION"
aws sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" --region "$AWS_REGION"
```

Use the app's own host if it is not `$DOMAIN`. The subscription must not still say
`PendingConfirmation`. To test, have the app email `bounce@simulator.amazonses.com` (a mailbox SES
provides for this) and check that `email_suppression` gained a row.

Keep the account-level suppression list on as well. `email_suppression` holds email addresses, so
decide what account deletion does with them; keeping a suppression is usually right.

## 8. Optional: one-click unsubscribe

Needed for anything a person can opt out of (a digest, product news), not for account email. Such a
message is sent with a `list`:

```ts
await mailer.sendEmail({ to, subject, blocks, list: "weekly-digest" });
```

It then carries the `List-Unsubscribe` one-click headers and a visible link, and is held back from
people who unsubscribed, complained or bounced. In your own `html` or `text`, `{{unsubscribeUrl}}`
places the link; otherwise it is added at the end. For marketing mail put a postal address in the
brand `footer`. The package writes those headers itself and refuses them in `headers`.

Do the table and `suppressions` parts of step 7 first (its route and AWS resources are separate).

**Secret.** At least 32 characters. Add `UNSUBSCRIBE_SECRET` to `src/env.ts`
(`z.string().min(32).optional()`, plus `runtimeEnv`), then in `sst.config.ts` add
`const unsubscribeSecret = new sst.Secret("UnsubscribeSecret");` and set
`UNSUBSCRIBE_SECRET: unsubscribeSecret.value` in `environment`. **Owner, in AWS**, before the change
is merged:

```bash
npx sst secret set UnsubscribeSecret "$(openssl rand -base64 32)" --stage production
```

**Mailer**, in the `createMailer` call. The URL must be `https` in production:

```ts
unsubscribe: env.UNSUBSCRIBE_SECRET
	? { url: `${env.NEXT_PUBLIC_APP_URL}/api/email/unsubscribe`, secret: env.UNSUBSCRIBE_SECRET }
	: undefined,
```

Without the secret, sending with a `list` throws.

**Route**, `src/app/api/email/unsubscribe/route.ts`, again created on first use:

```ts
import { createUnsubscribeHandler } from "@kornorg/email";
import { env } from "@/env";
import { suppressions } from "@/lib/email";

let handlers: ReturnType<typeof createUnsubscribeHandler> | undefined;
const handler = () => {
	handlers ??= createUnsubscribeHandler({ secret: env.UNSUBSCRIBE_SECRET ?? "", suppressions });
	return handlers;
};

export const GET = (request: Request) => handler().GET(request);
export const POST = (request: Request) => handler().POST(request);
```

It must be reachable without signing in. `POST` unsubscribes; `GET` only shows a button, because mail
scanners open every link. The link holds an encrypted token, not the address, and does not expire. If
the app keeps its own preference too, pass `onUnsubscribe`. To subscribe someone again, call
`suppressions.remove(email, { list, reason: "unsubscribe" })`.

**Rotating the secret:** pass `[new, old]` to both the mailer and the handler, and keep the old one
for as long as old messages should still unsubscribe. That takes a second setting.

**Test it** by giving the package's suite in `src/__tests__/email.test.ts` the route and a memory
store:

```ts
import { createUnsubscribeHandler } from "@kornorg/email";
import { defineEmailSuite, memorySuppressionStore } from "@kornorg/email/testing";
import { vi } from "vitest";
import { makeMailer } from "@/lib/email";

vi.hoisted(() => {
	process.env.SKIP_ENV_VALIDATION = "1";
});
vi.mock("@/db", () => ({ db: {} }));

const suppressions = memorySuppressionStore();
const secret = "test-only-secret-of-32-characters!";

defineEmailSuite({
	createMailer: (overrides) =>
		makeMailer({
			suppressions,
			unsubscribe: { url: "https://app.example/api/email/unsubscribe", secret },
			...overrides,
		}),
	unsubscribe: { ...createUnsubscribeHandler({ secret, suppressions }), suppressions },
});
```

## 9. Optional: send at most once

For a job that may run twice. Add `emailSend` to the schema export, generate the migration, pass
`ledger: drizzleSendLedger(db)` to `createMailer`, and give each send an `idempotencyKey` such as
`digest:2027-W01`. The key is scoped to the recipient. Only throttling and failed connections are
retried. If SES may have accepted a message, it is not sent again: a missed email is chosen over a
double one. A process that dies mid-send leaves its `email_send` row at `sending`. Delete old rows on
a schedule longer than any job could retry.

## Console fallbacks

Everything above is also doable at **AWS Console → Amazon SES** in the target
region: *Verified identities* (steps 1–2), *Account dashboard → Request
production access* (step 3), *Configuration sets* (steps 5 and 7). SNS topics and
subscriptions (step 7) are under **Amazon SNS**; IAM policies live in **IAM → Policies**.

## Reputation quick-reference

| Metric      | Comfortable | SES review risk |
| ----------- | ----------- | --------------- |
| Bounce rate | < 2%        | ≥ 5%            |
| Complaints  | < 0.05%     | ≥ 0.1%          |

Watch both at SES → Account dashboard, or the CloudWatch metrics from step 5.
