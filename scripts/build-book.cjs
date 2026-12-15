// The book's Markdown remains the source of truth. No network or AI is used.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const MarkdownIt = require('markdown-it');
const { decodeHTML } = require('entities');
const md = new MarkdownIt({ html: true });
const root = path.resolve(__dirname, '..');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const languages = [
  { code: 'method', title: 'Введение и метод', flag: '🌱', folder: null },
  { code: 'scheme', title: 'Общая схема', flag: '🧭', folder: 'standart' },
  { code: 'en', title: 'Английский', flag: '🇬🇧', folder: '1 English' },
  { code: 'de', title: 'Немецкий', flag: '🇩🇪', folder: '2 German' },
  { code: 'it', title: 'Итальянский', flag: '🇮🇹', folder: '3 Italian' },
  { code: 'fr', title: 'Французский', flag: '🇫🇷', folder: '4 French' },
  { code: 'es', title: 'Испанский', flag: '🇪🇸', folder: '5 Spanish' },
  { code: 'ru', title: 'Русский', flag: '🇷🇺', folder: '6 Russian' },
  { code: 'kz', title: 'Казахский', flag: '🇰🇿', folder: '7 Kazakh' },
];
function htmlToMarkdown(html) {
  return decodeHTML(html.replace(/<br\s*\/?\s*>/gi, '\n\n')
    .replace(/<\/(?:p|div|li)>/gi, '\n\n').replace(/<(?:strong|b)\b[^>]*>/gi, '**')
    .replace(/<\/(?:strong|b)>/gi, '**').replace(/<(?:em|i)\b[^>]*>/gi, '*')
    .replace(/<\/(?:em|i)>/gi, '*').replace(/<[^>]*>/g, '')).trim();
}
function plain(markdown) {
  const inline = tokens => tokens.map(t => t.children ? inline(t.children) :
    t.type === 'softbreak' || t.type === 'hardbreak' ? '\n' :
      t.block && t.nesting === -1 ? '\n' :
      t.type === 'html_inline' || t.type === 'html_block' ? htmlToMarkdown(t.content) :
        t.nesting === 0 ? t.content : '').join('');
  return decodeHTML(inline(md.parse(markdown, {}))).replace(/[ \t]+/g, ' ').trim();
}
function cell(markdown, colSpan = 1, rowSpan = 1, header = false) {
  return { markdown, text: plain(markdown), colSpan, rowSpan, header };
}
function htmlTable(html) {
  const rows = [];
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [];
    for (const item of row[1].matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)<\/(?:td|th)>/gi)) {
      const span = name => Math.max(1, Number(item[2].match(new RegExp(name + '\\s*=\\s*["\x27]?(\\d+)', 'i'))?.[1] || 1));
      cells.push(cell(htmlToMarkdown(item[3]), span('colspan'), span('rowspan'), item[1].toLowerCase() === 'th'));
    }
    if (cells.length) rows.push(cells);
  }
  if (!rows.length) throw new Error('Empty/unrecognized HTML table');
  return rows;
}
function markdownTable(tokens) {
  const rows = []; let row;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'tr_open') { row = []; rows.push(row); }
    if (t.type === 'th_open' || t.type === 'td_open') row.push(cell(tokens[i + 1]?.content || '', 1, 1, t.type === 'th_open'));
  }
  return rows;
}
function buildChapter(language, file, number) {
  const sourcePath = 'book/' + (language.folder ? language.folder + '/' : '') + file;
  const source = fs.readFileSync(path.join(root, sourcePath), 'utf8').replace(/\r\n/g, '\n');
  const lines = source.split('\n');
  const tokens = md.parse(source, {});
  const chapterId = `${language.code}-${number}`;
  const blocks = []; const occurrences = new Map();
  const add = block => {
    if (!block.text.trim()) return;
    const key = hash(block.kind + '\n' + block.text).slice(0, 12);
    const count = (occurrences.get(key) || 0) + 1; occurrences.set(key, count);
    blocks.push({ id: `${chapterId}-${key}-${count}`, ...block });
  };
  let cursor = 0;
  const flush = end => {
    const markdown = lines.slice(cursor, end).join('\n').trim();
    if (markdown) {
      if (language.code === 'method' && !markdown.includes('\n') && /^[А-ЯЁ][А-Яа-яЁё ,…–—-]{2,65}$/.test(markdown)) add({ kind: 'heading', level: 2, text: markdown });
      else {
        const kind = markdown.startsWith('{**Дополнение ИИ.** ') && markdown.endsWith('}') ? 'ai-note' : 'text';
        add({ kind, markdown, text: plain(markdown) });
      }
    }
    cursor = end;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.level !== 0 || !t.map) continue;
    if (t.type === 'heading_open') {
      flush(t.map[0]); add({ kind: 'heading', level: Number(t.tag.slice(1)), text: plain(tokens[i + 1].content) }); cursor = t.map[1];
    } else if (t.type === 'table_open') {
      flush(t.map[0]); const end = tokens.findIndex((v, j) => j > i && v.type === 'table_close');
      const rows = markdownTable(tokens.slice(i, end + 1));
      add({ kind: 'table', rows, text: rows.map(r => r.map(c => c.text).join(' | ')).join('\n') }); cursor = t.map[1]; i = end;
    } else if (t.type === 'html_block' && /<table\b/i.test(t.content)) {
      flush(t.map[0]);
      let at = 0;
      for (const match of t.content.matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
        const before = htmlToMarkdown(t.content.slice(at, match.index));
        if (before) add({ kind: 'text', markdown: before, text: plain(before) });
        const rows = htmlTable(match[0]);
        add({ kind: 'table', rows, text: rows.map(r => r.map(c => c.text).join(' | ')).join('\n') });
        at = match.index + match[0].length;
      }
      const tail = htmlToMarkdown(t.content.slice(at)); if (tail) add({ kind: 'text', markdown: tail, text: plain(tail) });
      cursor = t.map[1];
    } else if (t.type === 'paragraph_open' || t.type === 'bullet_list_open' || t.type === 'ordered_list_open' || t.type === 'blockquote_open') {
      flush(t.map[0]); flush(t.map[1]);
    }
  }
  flush(lines.length);
  // Footnote definitions are retained as numbered notes even without a Markdown plugin.
  for (const block of blocks) if (block.kind === 'text') {
    block.markdown = block.markdown.replace(/^\[\^(\d+)\]:/gm, '**Примечание $1.**').replace(/\[\^(\d+)\]/g, '⁽$1⁾');
    block.text = plain(block.markdown);
  }
  const hasBreakdown = value => /\[(?:подлежащее|сказуемое|определение|обстоятельство|дополнение|вопросительное слово|вопросительная частица|прямое дополнение|косвенное дополнение|дательный падеж|винительный падеж|объектное местоимени|зависимый инфинитив|модальный глагол|вспомогательный глагол|основной глагол|союз|предлог|частица|артикль)/i.test(value);
  const isItalicCaption = (markdown, text) => /^\*[^*]+\*(?:\s*\(\*[^*]+\*\))?$/.test(markdown.trim()) && !/[.?!]$/.test(text.trim()) && text.trim().length < 90;
  const isRussianTranslation = (block) => {
    if (!block || block.kind !== 'text' || language.code === 'ru') return false;
    const text = block.text.trim();
    if (!text || text.length > 220) return false;
    if (isItalicCaption(block.markdown, text)) return false;
    if (!/[а-яё]/i.test(text)) return false;
    if (language.code === 'kz' && /[әғқңөұүһі]/i.test(text)) return false;
    return true;
  };
  const cleanSentenceMarkdown = markdown => markdown.trim().replace(/^\*(?!\*)(.+)\*$/, '$1');
  const grouped = [];
  const groupedOccurrences = new Map();
  const pushGrouped = block => {
    const key = hash(block.kind + '\n' + block.text).slice(0, 12);
    const count = (groupedOccurrences.get(key) || 0) + 1; groupedOccurrences.set(key, count);
    grouped.push({ id: `${chapterId}-${key}-${count}`, ...block });
  };
  let inExamplesSection = false;
  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    if (cur.kind === 'text' && /^Заметка:?$/i.test(cur.text.trim()) && blocks[i + 1]?.kind === 'text') {
      inExamplesSection = false;
      const next = blocks[++i];
      pushGrouped({ kind: 'note', markdown: next.markdown, text: `Заметка. ${next.text}` });
      continue;
    }
    if (cur.kind === 'text' && /^Пример:?$/i.test(cur.text.trim()) && blocks[i + 1]?.kind === 'text') {
      inExamplesSection = false;
      const collected = [];
      let j = i + 1;
      while (j < blocks.length && collected.length < 3 && blocks[j].kind === 'text' &&
        !/^(?:Пример|Примеры|Заметка):?$/i.test(blocks[j].text.trim())) {
        collected.push(blocks[j]);
        j++;
      }
      const brIndex = collected.findIndex(item => hasBreakdown(item.text));
      if (brIndex !== -1) {
        const sentenceParts = collected.slice(0, brIndex).map(item => item.text);
        const sentenceMarkdown = cleanSentenceMarkdown(collected.slice(0, brIndex).map(item => item.markdown).join('\n') || collected[0].markdown);
        const breakdown = collected[brIndex].markdown;
        const after = collected[brIndex + 1];
        const translation = after && !hasBreakdown(after.text) && after.text.length <= 220 ? after.text : undefined;
        const used = brIndex + 1 + (translation ? 1 : 0);
        i += used;
        const sentence = sentenceParts.join('\n') || collected[0].text;
        const fullText = ['Пример:', sentence, plain(breakdown), translation].filter(Boolean).join(' ');
        pushGrouped({ kind: 'example', sentence, sentenceMarkdown, breakdown, ...(translation ? { translation } : {}), text: fullText });
        continue;
      }
      const sentence = collected[0].text;
      const sentenceMarkdown = cleanSentenceMarkdown(collected[0].markdown);
      const translation = collected[1] && collected[1].text.length <= 180 ? collected[1].text : undefined;
      i += 1 + (translation ? 1 : 0);
      const fullText = ['Пример:', sentence, translation].filter(Boolean).join(' ');
      pushGrouped({ kind: 'example', sentence, sentenceMarkdown, ...(translation ? { translation } : {}), text: fullText });
      continue;
    }
    if (cur.kind === 'text' && /^Примеры:?$/i.test(cur.text.trim())) {
      inExamplesSection = true;
      const { id: _oldId, ...rest } = cur;
      pushGrouped(rest);
      continue;
    }
    if (inExamplesSection) {
      if (cur.kind === 'heading' || cur.kind === 'table' ||
        (cur.kind === 'text' && /^(?:\d+\s*\\?\.\s|Примечани|Косвенные дополнения)/i.test(cur.text.trim()))) {
        inExamplesSection = false;
      } else if (cur.kind === 'ai-note') {
        const { id: _oldId, ...rest } = cur;
        pushGrouped(rest);
        continue;
      } else if (cur.kind === 'text') {
        if (isItalicCaption(cur.markdown, cur.text)) {
          const { id: _oldId, ...rest } = cur;
          pushGrouped(rest);
          continue;
        }
        const sentence = cur.text.trim();
        const sentenceMarkdown = cleanSentenceMarkdown(cur.markdown);
        const next1 = blocks[i + 1];
        if (next1?.kind === 'text' && hasBreakdown(next1.text)) {
          const breakdown = next1.markdown;
          const next2 = blocks[i + 2];
          const translation = isRussianTranslation(next2) ? next2.text.trim() : undefined;
          i += 1 + (translation ? 1 : 0);
          const fullText = [sentence, plain(breakdown), translation].filter(Boolean).join(' ');
          pushGrouped({ kind: 'example', sentence, sentenceMarkdown, breakdown, ...(translation ? { translation } : {}), text: fullText });
          continue;
        }
        const translation = isRussianTranslation(next1) ? next1.text.trim() : undefined;
        if (translation) i += 1;
        const fullText = [sentence, translation].filter(Boolean).join(' ');
        pushGrouped({ kind: 'example', sentence, sentenceMarkdown, ...(translation ? { translation } : {}), text: fullText });
        continue;
      }
    }
    const { id: _oldId, ...rest } = cur;
    pushGrouped(rest);
  }
  const title = language.code === 'method' ? 'Введение. Как пользоваться методом' :
    grouped.find(b => b.kind === 'heading')?.text || file.replace(/\.md$/, '');
  return { id: chapterId, language: language.code, number, title, sourcePath, sourceHash: hash(source), blocks: grouped };
}
const chapters = languages.flatMap(language => language.folder ?
  fs.readdirSync(path.join(root, 'book', language.folder)).filter(f => f.endsWith('.md'))
    .sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }))
    .map(file => buildChapter(language, file, Number(file.match(/^\d+/)?.[0] || 9))) : [buildChapter(language, 'preface.md', 0)]);
const output = JSON.stringify({ title: 'Как выучить много иностранных языков? Диалектический подход', author: 'Руслан Назаров',
  languages: languages.map(({ folder, ...language }) => language), chapters }, null, 2) + '\n';
const destination = path.join(root, 'src/data/book.generated.json');
if (process.argv.includes('--check')) {
  // Git may check text files out with CRLF on Windows. Compare content, not EOLs.
  if (!fs.existsSync(destination) || fs.readFileSync(destination, 'utf8').replace(/\r\n/g, '\n') !== output) throw new Error('Book data is stale. Run npm run book:build.');
} else fs.writeFileSync(destination, output);
console.log(`Book: ${chapters.length} chapters, ${chapters.reduce((n, c) => n + c.blocks.length, 0)} blocks, ${Buffer.byteLength(output)} bytes. ${process.argv.includes('--check') ? 'Verified.' : 'Built.'}`);
