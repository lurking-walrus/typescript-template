---
paths:
  - "src/lib/ai/**"
  - "docs/setup/ai.md"
---

# AI and model access

## AI / Model Access

- Inert until `AI_MODEL` is set. All model calls go through `runText()` /
  `runObject()` in `src/lib/ai/provider.ts` — never call
  `generateText`/`generateObject` from `ai` directly.
- Model ids are `"<tier>/<model>"`: `anthropic/*` + `openai/*` (API keys,
  deployable) vs `claude-code/*` + `codex/*` (personal subscription CLIs,
  **local `next dev` only**). Setup: `docs/setup/ai.md`.
- **Anthropic/OpenAI ToS — do not break this** ([ADR-0022](../../docs/adr/0022-ai-model-access-tiers.md)):
  never weaken `assertSubscriptionModelAllowed()` /
  `assertAiDeploymentBoundary()` (`src/lib/ai/deployment-boundary.ts`) or
  their tests; never default a subscription id in deployed config; never
  top-level-import the `ai-sdk-provider-claude-code` / `ai-sdk-provider-codex-cli`
  adapters (they stay lazily loaded + in `serverExternalPackages`); never send a
  subscription OAuth token to the Anthropic/OpenAI APIs.
- User-facing AI features additionally need `<AiDisclosureNotice>` +
  `NEXT_PUBLIC_AI_FEATURES_ENABLED` (see Legal below).
