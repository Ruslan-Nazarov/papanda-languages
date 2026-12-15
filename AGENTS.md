# Papanda app — notes for contributors

- **Expo SDK 54 / React Native 0.81.** Check the versioned docs at
  https://docs.expo.dev/versions/v54.0.0/ before using an Expo API.
- Main `zustand` store (`src/store/useStore.ts`), persisted to AsyncStorage.
  Only user data is persisted (`partialize`); the ~5 MB static word/sentence
  dataset stays in memory. Derived `words` / `sentences` are rebuilt by
  `initializeStore`, which runs from the persist `onRehydrateStorage` hook.
  Persisted types/defaults live in `progressTypes.ts`, runtime validation in
  `progressValidation.ts`, and pure catalog projections in `catalog.ts`.
  `eng` remains the legacy stable persistence key; change displayed translations
  without renaming that key. Custom words are base definitions, with edits in
  `userWordProgress`. The separate, non-persisted hydration status gates the UI.
- Main progress, reading position and study time use separate keys in
  `progressStorage`, which orders writes and retains failed snapshots for retry.
  Async import/restore must await
  `flush()` before reporting success. Never persist storage-error status itself.
  Backup version 1 has an optional `book` field (position, bookmarks, font size);
  importing an older backup without it must preserve the current reader state.
- Preserve the exercise behavior in `docs/behavior-contract.md`. In particular,
  second-clause double frames are visible even before a block is revealed. Both
  trainer layouts share `renderTokenCard`; saved manual cards stay in the AI queue.
- AI (sentence generation + explanation + word audit) goes through a Cloudflare
  Worker proxy — `gemini-proxy/` — that holds the provider API key(s)
  server-side and rate-limits per install. The Worker can forward to **Gemini**,
  **Cerebras**, or **Groq** — all OpenAI-compatible chat APIs except
  Gemini get their prompt/schema folded into a chat message, see
  `gemini-proxy/README.md`. The app only knows `EXPO_PUBLIC_GEMINI_PROXY_URL`
  (not a secret). `isGeminiConfigured()` = "is the proxy URL set". The app
  attaches an `X-Install-Id` header from `src/services/installId.ts`.
  Quotas use the `QUOTA` SQLite Durable Object binding, not Workers KV. The
  migration in `wrangler.toml` must accompany the Worker deployment. Install IDs
  identify clients but do not authenticate them; the global budget is authoritative.
  - Local: `.env` (git-ignored) → the workers.dev URL.
  - **EAS builds don't read `.env`** — add `EXPO_PUBLIC_GEMINI_PROXY_URL` as an
    EAS environment variable for `preview` and `production`.
  - Provider + model + rate limits are Worker config (`gemini-proxy/wrangler.toml`,
    `DEFAULT_PROVIDER` / `GEMINI_MODEL` / `CEREBRAS_MODEL` / `GROQ_MODEL`) —
    changeable without an app release. `generateGeminiText()` in
    `src/services/geminiClient.ts` also accepts an optional per-call `provider`
    override if a specific feature should always use a specific one.
- With no proxy URL, all AI features cleanly no-op and the Sentence Trainer runs
  on the ~170 seed sentences in `src/data/sentences.json`.
- Validation: install root and `gemini-proxy` dependencies, then `npm run check`.
  `npm run build --prefix gemini-proxy` is a dry run, not a deployment.

## Papanda design system

- Follow the current local reading theme in DESIGN_SYSTEM.md (owner direction,
  29 October 2026). The pinned kit in design-system/ is an unchanged reference.
  Use a neutral grey canvas, white surfaces, orange action with dark text,
  system typography, modest radii and the existing Ionicons outline set.
- Shared roles live in src/constants/theme.ts and src/design/papanda.ts.
  Keep source-kit manifests and licences; record local decisions in DESIGN_SYSTEM.md.
- Preserve exercise behaviour and progress handling, including double clause
  frames. Keep hidden/revealed block geometry stable, compact touch targets at
  least 44 px, readable line heights, text scaling and mobile wrapping.
  Browser viewport resizing does not test a native keyboard.
