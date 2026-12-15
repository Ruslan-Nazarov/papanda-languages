<p align="center"><img src="assets/logo.png" width="180" alt="Papanda Languages"></p>
<h1 align="center">Papanda Languages</h1>
<p align="center"><b>Language is not a list of words. It is how words come together to express thought.</b></p>
<p align="center">An author-developed learning method · Interactive grammar · Real sentences</p>
<p align="center">
  <a href="https://github.com/Ruslan-Nazarov/papanda-languages/releases/download/v1.5.0/papanda-1.5.0.apk"><img alt="Android APK" src="https://img.shields.io/badge/Android-APK-F97316?style=for-the-badge&logo=android&logoColor=white"></a>
  <a href="https://github.com/Ruslan-Nazarov/papanda-languages/releases/tag/v1.5.0"><img alt="Version 1.5.0" src="https://img.shields.io/badge/version-1.5.0-374151?style=for-the-badge"></a>
  <img alt="Code license Apache 2.0" src="https://img.shields.io/badge/code-Apache%202.0-374151?style=for-the-badge">
</p>
<p align="center"><a href="README.md">Русский</a> · <b>English</b> · <a href="https://github.com/Ruslan-Nazarov/papanda-languages/issues">Feedback</a></p>

<p align="center">
  <img src="docs/screenshots/01-sentence-trainer.png" width="220" alt="Sentence Trainer" />
  <img src="docs/screenshots/03-kazakh-grammar.png" width="220" alt="Kazakh Grammar Engine" />
  <img src="docs/screenshots/04-word-constructor.png" width="220" alt="Word Constructor" />
</p>

---

## Learn a language through its structure

Papanda Languages is a mobile application by Ruslan Nazarov that develops his dialectical approach to learning foreign languages. Rather than treating vocabulary and grammar as isolated facts, the app starts with a concrete sentence, moves from the predicate to other sentence constituents, and connects word forms with grammatical markers and relationships.

**English · Italian · Spanish · German · French · Kazakh · Latin**

Kazakh is the main focus of deeper grammatical development. Feature coverage differs across languages.

## Explore the application

| Area | Features |
| --- | --- |
| Sentence analysis | Interactive sentence structure, morphemes, syntactic roles and relations |
| Words | Multilingual vocabulary cards and dictionary |
| Wink | Rapid recall practice and adaptive review |
| Reading | Study your own texts sentence by sentence and resume reading |
| Progress | iMW retention index, study history and local backups |
| Kazakh grammar | Offline morphological analysis, form synthesis, constructors, relations and grammar reference |

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/01-sentence-trainer.png" width="220" alt="Sentence breakdown" /><br />
      <strong>Sentence Breakdown</strong><br />
      <sub>Step-by-step roles, morphemes, and predicate grouping</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/02-morpheme-card.png" width="220" alt="Morpheme card" /><br />
      <strong>Morpheme Card</strong><br />
      <sub>Stem and affix breakdown with step-by-step derivation</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/03-kazakh-grammar.png" width="220" alt="Kazakh grammar engine" /><br />
      <strong>Kazakh Grammar Engine</strong><br />
      <sub>Affixes, syntactic roles, and sentence relations</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/04-word-constructor.png" width="220" alt="Word form constructor" /><br />
      <strong>Word Form Constructor</strong><br />
      <sub>Interactive switching of number, possession, and case</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/05-word-cards.png" width="220" alt="Word cards" /><br />
      <strong>Word Cards</strong><br />
      <sub>Multi-language translations and word frequency scores</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/06-wink-workout.png" width="220" alt="Wink recall workout" /><br />
      <strong>Wink</strong><br />
      <sub>Fast recall training with adaptive review intervals</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/07-reading.png" width="220" alt="Reading" /><br />
      <strong>Reading</strong><br />
      <sub>Offline passages and sentence-by-sentence breakdown</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/08-statistics.png" width="220" alt="Statistics" /><br />
      <strong>Statistics</strong><br />
      <sub>Learned words, daily analysis chart, and iMW index</sub>
    </td>
  </tr>
</table>

### From word forms to grammatical knowledge

A sentence is the starting point for investigation. Explanations connect observed forms to grammatical rules, while morphological analysis and synthesis reveal how words change. The author's book on the dialectical approach to learning foreign languages provides the methodological foundation.

## Project history

[From learning English to a system of linguistic knowledge (in Russian)](docs/HISTORY.ru.md) — the development of the author's method, books, application and Kazakh grammar engine.

## Version 1.5.0

- Seven supported languages and 240 built-in sentences.
- Local Kazakh grammar engine.
- Offline dictionary, local exercises and statistics.
- Optional AI Hub integration using a user-configured gateway URL and token.
- Public distribution separated from the author's personal study profile.

## Install on Android

Download **[papanda-1.5.0.apk](https://github.com/Ruslan-Nazarov/papanda-languages/releases/download/v1.5.0/papanda-1.5.0.apk)** (69.8 MB) directly or open the [v1.5.0 release page](https://github.com/Ruslan-Nazarov/papanda-languages/releases/tag/v1.5.0). Download only from the official project repository and verify the checksum before installation:

- **SHA-256**: `7e69e6d67e35b564e39f1bf38530aed858cb1563294e7601acf670b5954ad2de`

Back up your progress before removing a previous installation (upgrading in place over 1.4.0 preserves existing progress).

## Optional cloud AI

Local features do not require cloud AI. To connect your own AI Hub:

1. Open **Progress → Settings → AI: AI Hub Access**.
2. Enter your gateway URL (`https://.../v1`) and app token.
3. Tap **Save**. Credentials are stored using device SecureStore / Android Keystore.
4. Tap **Check** to query quota without invoking a model.

The public 1.5.0 configuration is designed not to embed gateway credentials in source or builds. Without configuration, cloud AI features are unavailable and local features remain accessible.

## Development

React Native · Expo SDK 54 · TypeScript · Zustand · SecureStore

```bash
npm install
npx expo start
```

| Verification | Command |
| --- | --- |
| Book, types and unit tests | `npm run check` |
| Web export | `npx expo export --platform web --output-dir dist-audit` |
| UI checks | `npm run check:ui` |
| Public bundle scan | `node scripts/check-public-bundle.cjs dist-audit` |

Run UI checks after web export. The public bundle scan checks for tokens, gateway URLs and personal dictionary fields; it is not a substitute for a comprehensive security audit.

## Related research

[QazCorpus](https://github.com/Ruslan-Nazarov/qazcorpus) is an independent research project exploring the representation of Kazakh linguistic knowledge and corpus data. It is not an official government resource or a replacement for the mobile app.

## License & authorship

© 2026 Ruslan Nazarov.

Source code: [Apache-2.0](LICENSE). The author's textbook, frequency dictionary and five Kazakh grammar projections are **excluded** from the Apache-2.0 code license. See [NOTICE](NOTICE) for the list and conditions.
