# Product terms

> **DRAFT, terms-v0.1.0. Not reviewed by a lawyer. Not legal advice.**

Any product that real people sign up for, pay for or give data to needs the
documents below before it opens to the public. Internal tools, libraries and
demos with no user accounts do not.

## Required documents

| Document | Needed when | Source |
| --- | --- | --- |
| Terms of Service | Any product with users | TypeScript template `src/app/(legal)/terms`, or [templates/TERMS-OF-SERVICE.md](templates/TERMS-OF-SERVICE.md) |
| Privacy Policy | Any product that collects personal data, including email addresses and IP logs | TypeScript template `src/app/(legal)/privacy`, or [templates/PRIVACY-POLICY.md](templates/PRIVACY-POLICY.md) |
| Acceptable Use Policy | Users can post content, message others, or use AI features | TypeScript template `src/app/(legal)/acceptable-use` |
| AI disclosure | Any feature where users interact with or receive AI output | TypeScript template `src/app/(legal)/ai-disclosure` |
| Cookie policy and banner | Always; becomes a real consent control before any non-essential cookie or tracker loads | TypeScript template `src/app/(legal)/cookies` |
| Copyright (DMCA) notice | Users can upload content that other users or the public can see | Add to the Terms; register a designated agent with the US Copyright Office (small fee, renew every 3 years) |
| Data processing addendum | A business customer sends us their own users' personal data | Negotiated; get counsel for the first one |

All of them name the same legal entity, contact address and governing law,
taken from one config (the TypeScript template keeps these in
`src/content/legal/config.ts`). Governing law should be the state where the
operating entity is organized.

## Launch checklist

- [ ] Entity, contact email, privacy email and governing law filled in; no
      template placeholders left on any public page.
- [ ] Effective and last-updated dates set; `LEGAL_VERSION` bumped for any
      material change, and a decision recorded on whether existing users must
      re-accept.
- [ ] Sign-up records acceptance of the current Terms and Privacy versions
      server-side, with a timestamp.
- [ ] Privacy Policy lists what the product really collects, every processor
      and AI provider it really sends data to, and real retention periods.
- [ ] A working privacy contact that someone reads, and a way to delete an
      account (Apple requires in-app account deletion for apps that allow
      account creation).
- [ ] Subscriptions: the price, billing period, renewal and how to cancel are
      shown next to the buy button; the user ticks or clicks to agree;
      cancellation works online without a call; annual-plan reminder emails
      where state law requires them; proof of consent kept.
- [ ] Marketing email has an unsubscribe link and a postal address
      (CAN-SPAM). Text messages need prior express written consent (TCPA).
- [ ] No claims about health, money, safety or performance without evidence
      (standards: business, Claims and decisions). Testimonials and reviews
      are real and disclosed if incentivized.
- [ ] Category add-ons below are done for the product's category.
- [ ] `SECURITY.md` or a security contact is published, and the security
      checklist in the product's docs is complete.

## Category add-ons

### Health and wellness

Most consumer health apps are not covered by HIPAA (which applies to health
care providers, insurers and their business associates), but they are still
regulated:

- The FTC treats misuse of health data as an unfair practice, and its Health
  Breach Notification Rule requires notice after a breach of health app data.
- Washington's My Health My Data Act, and similar laws in other states,
  require a separate consumer health data privacy policy and opt-in consent
  before collecting health data, with a private right of action in
  Washington.
- Software that diagnoses, or recommends treatment or dosing for, a specific
  person can be a regulated medical device. Staying a "general wellness"
  product, or giving information a clinician reviews, is a design decision to
  make early. Get regulatory advice before launch.
- A disclaimer ("not medical advice, ask your clinician") is needed but does
  not cure a product whose function is diagnostic.

### Products for children or families

- COPPA applies if a service is directed to children under 13 or knowingly
  collects their data: verifiable parental consent, a children's privacy
  notice, data minimization, and no behavioral advertising. The FTC's amended
  COPPA rule tightened these duties.
- Default to parent-held accounts, with children as profiles under them.
- The template Terms say users must be 18 or older and the service is not
  directed to children. Change both for any family product.
- Several states have age-appropriate design or minors' social media laws;
  check them before launch.

### Money and personal finance

- Information and tools are fine; personalized investment advice can require
  registration as an investment adviser. Keep features educational and say so.
- Never store bank or brokerage credentials. Use an aggregator under its own
  terms, and pass through its required disclosures.
- Moving money between users can be money transmission. Use a licensed
  processor's marketplace product rather than holding funds.

### Hiring, careers and other consequential decisions

- If employers use a product to screen or rank candidates, AI hiring laws can
  apply (bias audits and candidate notices in New York City; notice duties in
  Illinois; impact assessments for high-risk AI in Colorado). For a product
  used by job seekers on their own behalf, the risk is much lower; say clearly
  who the product is for.
- Keep a human decision step and an appeal path for any automated decision
  about a person's job, credit, housing, education or health.

### B2B products

- Use a short subscription agreement or order form on top of the Terms:
  fees, term, renewal, data ownership, confidentiality, a liability cap tied
  to 12 months of fees, and a mutual indemnity for IP claims.
- Keep a public subprocessor list and a short security overview; customers
  will send security questionnaires.

### Tools that fetch or download content from other services

- Most platforms' terms forbid downloading or scraping outside their APIs,
  and getting around technical protection can violate the DMCA's
  anti-circumvention rules. Keep such tools private and for personal use, or
  build on official APIs.

### Using other companies' names

See [trademark-and-naming.md](trademark-and-naming.md): say what the product
works with, never imply endorsement, and add a "not affiliated with" line.

## Known gaps in the TypeScript template's legal pages

Proposed changes, for the owner to approve before they go into the live page
text (each one bumps `LEGAL_VERSION`):

1. Eligibility is 18+ and "not directed to children". Make the age and the
   children's paragraph config values, since family products need different
   text.
2. No copyright complaint (DMCA) section. Add one, enabled by config, for
   products with user-visible uploads.
3. Billing section: add the renewal disclosure and online cancellation
   wording that state automatic renewal laws expect, and say where to cancel.
4. The Privacy Policy's Security section points to `docs/security.md in this
   project`, which users cannot open. Replace it with a one-sentence
   description.
5. Data retention says "a reasonable period". Name real periods (for example,
   account data deleted within 30 days of a deletion request, billing records
   kept 7 years for tax).
6. Governing law defaults to Delaware. Use the state where the operating
   entity is organized.
7. Done in terms-v0.1.0: `docs/legal.md` no longer says the pages were
   reviewed by counsel.
