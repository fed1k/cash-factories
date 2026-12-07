#!/usr/bin/env node
/**
 * Converts Claude Code session logs (~/.claude/projects/<project>/*.jsonl) into readable Markdown:
 * user prompts, assistant replies and a one-line summary of each tool call, in order.
 *
 *   node tools/export-ai-history.mjs <session.jsonl> [more.jsonl ...] > docs/ai-history/claude-code.md
 *
 * Privacy: <system-reminder> blocks (injected context) are dropped and e-mail addresses are redacted,
 * because the brief forbids personal data in the published AI history. Thinking blocks are skipped.
 */
import fs from 'node:fs';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('usage: node tools/export-ai-history.mjs <session.jsonl> [...]');
  process.exit(1);
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const clean = (s) =>
  String(s)
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<local-command-[a-z]+>[\s\S]*?<\/local-command-[a-z]+>/g, '')
    .replace(/<command-[a-z]+>[\s\S]*?<\/command-[a-z]+>/g, '')
    .replace(EMAIL, '[email redacted]')
    .trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n) + ` … [+${s.length - n} chars]` : s);

function toolSummary(name, input = {}) {
  const i = input;
  switch (name) {
    case 'Write':
      return `Write \`${i.file_path}\` (${(i.content ?? '').split('\n').length} lines)`;
    case 'Edit':
      return `Edit \`${i.file_path}\``;
    case 'Read':
      return `Read \`${i.file_path}\``;
    case 'Bash':
    case 'PowerShell':
      return `${name}: \`${cut(clean(i.command ?? ''), 300).replace(/\n/g, ' ')}\`${i.description ? ` — ${i.description}` : ''}`;
    default:
      return `${name} ${cut(clean(JSON.stringify(i)), 300)}`;
  }
}

const out = ['# AI work history (Claude Code)', '', 'Exported from Claude Code session logs. Tool calls are summarised; tool outputs are truncated.', ''];
for (const file of files) {
  out.push(`## Session \`${file.split(/[\\/]/).pop()}\``, '');
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type !== 'user' && e.type !== 'assistant') continue;
    if (e.isMeta || e.isCompactSummary) continue;
    const content = e.message?.content;
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
    const time = e.timestamp ? ` <sub>${e.timestamp.replace('T', ' ').slice(0, 19)}</sub>` : '';

    if (e.type === 'user') {
      const text = blocks.filter((b) => b.type === 'text').map((b) => clean(b.text)).filter(Boolean).join('\n\n');
      if (text) out.push(`### 👤 User${time}`, '', text, '');
      for (const b of blocks.filter((b) => b.type === 'tool_result')) {
        const raw = Array.isArray(b.content) ? b.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : String(b.content ?? '');
        const body = cut(clean(raw), 600);
        if (body) out.push('<details><summary>tool result</summary>', '', '```', body.replace(/```/g, "'''"), '```', '</details>', '');
      }
    } else {
      for (const b of blocks) {
        if (b.type === 'text' && clean(b.text)) out.push(`### 🤖 Claude${time}`, '', clean(b.text), '');
        if (b.type === 'tool_use') out.push(`- 🔧 ${toolSummary(b.name, b.input)}`, '');
      }
    }
  }
}
process.stdout.write(out.join('\n'));
