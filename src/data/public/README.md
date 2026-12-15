# Обезличенный словарь

Metro всегда подставляет `words.public.json` вместо `src/data/words.json` при
сборке бандла (см. `metro.config.js`). Исходный файл `src/data/words.json` на
диске не изменяется, а прогресс пользователя на устройстве хранится отдельно в
`userWordProgress` и не затрагивается.

| Файл | Вместо | Почему |
|---|---|---|
| `words.public.json` | `src/data/words.json` | Обезличенная копия авторского частотного словаря: оставлены слово, переводы, значение и частоты; удалена история занятий автора (`count`, `last_shown`, `is_known_*`, `is_learned`, `knowledge_stats`, `show_stats`). Создаётся `node scripts/make-public-words.mjs`; оригинал не меняется. |
