# Papanda Languages

[Русская версия](README.md)

**Papanda Languages** is a mobile language-learning app (Expo / React Native) supporting seven languages (English, Italian, Spanish, German, French, Kazakh, and Latin), focused on sentence structure analysis, morpheme breakdown, syntactic relations, and spaced repetition.

> **Release 1.5.0** — single public distribution. Neither the repository nor the APK contains embedded API tokens, gateway URLs, or personal study history.

## Key Features

- **Sentence Trainer** — clause and role breakdown (predicate, subject, object, attributes, circumstances), morpheme segmentation, and syntactic relations.
- **Words & Wink** — multi-language vocabulary cards and fast recall training with adaptive review intervals.
- **Kazakh Grammar Engine** — offline morphological analyzer, form synthesis, constructors, relations, and grammar reference.
- **Reading & Custom Texts** — sentence-by-sentence splitting and study of user-provided texts with saved progress.
- **Statistics & Backups** — retention index (iMW), study history charts, and local export/import backups.
- **Offline First** — all local analyzers, 240 built-in sentences, dictionary, and statistics work without internet access.

## Connecting Cloud AI (Optional)

Starting with 1.5.0, the AI Hub gateway URL and app token are **never embedded** in source code or builds:

1. Open **Progress → Settings → AI: AI Hub Access** in the app.
2. Enter your AI Hub gateway URL (`https://.../v1`) and app token.
3. Tap **Save** (stored in device `SecureStore` / Android Keystore).
4. Tap **Check** to run a free quota check without invoking any model.

Without a configured gateway and token, cloud AI features report that AI is unavailable while all offline features continue working normally.

## Development & Verification

```bash
npm install
npx expo start
```

Key commands:
- `npm run check` — verifies the textbook build, TypeScript types (`tsc`), and unit tests.
- `npx expo export --platform web --output-dir dist-audit` + `npm run check:ui` — exports the web bundle and runs Puppeteer UI checks.
- `node scripts/check-public-bundle.cjs dist-audit` — scans a bundle for tokens, gateway URLs, or personal dictionary fields.

## License & Authorial Materials

- Source code is licensed under **Apache-2.0** (see [LICENSE](LICENSE)).
- Authorial educational datasets and materials (the five Kazakh grammar projection files `src/data/kazakh-grammar/*.json`, the anonymized frequency dictionary `src/data/words.json`, and `book/` / `src/data/book.generated.json`) are **excluded** from the Apache-2.0 code license — see [NOTICE](NOTICE).
