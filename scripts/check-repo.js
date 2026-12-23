#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SEVERITY_SCALE_TARGETS = [
  {
    file: 'skills/pr-description/SKILL.md',
    headingRe: /^###\s+Severity Scale\s*$/,
    stopRe: /^#{1,6}\s/,
  },
  {
    file: 'agents/code-reviewer.md',
    headingRe: /^##\s+Severity and Tags\s*$/,
    stopRe: /^(?:#{1,6}\s|Every finding also has a `status`:)/,
  },
  {
    file: 'ci/reviewer.md',
    headingRe: /^##\s+Severity and Tags\s*$/,
    stopRe: /^(?:#{1,6}\s|Every finding also has a `status`:)/,
  },
];

const IGNORED_EVAL_DIRS = new Set(['results']);

// Sections of evals/README.md whose tables list eval cases.
const EVAL_CASE_SECTION_RE = /^##\s+.*\bCases\s*$/;

/**
 * Read a text file with any UTF-8 BOM removed and CRLF line endings normalized.
 */
function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

/**
 * Strip an unquoted inline YAML comment (` # ...`) from a scalar value.
 */
function stripInlineComment(raw) {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (raw[i + 1] === "'") {
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

/**
 * Unquote a YAML scalar string, validate balanced quotes, and reject plain
 * (unquoted) scalars that a real YAML parser would refuse. `opts.flow` marks
 * an item inside an inline `[...]` sequence, where `key: value` is a valid
 * single-pair mapping.
 */
function parseYamlScalar(raw, opts = {}) {
  const trimmed = stripInlineComment(raw).trim();
  if (trimmed === '') return { ok: true, value: '' };

  if (trimmed.startsWith("'")) {
    if (trimmed.length < 2 || !trimmed.endsWith("'")) {
      return { ok: false, error: `unclosed single-quoted scalar: ${trimmed}` };
    }
    const inner = trimmed.slice(1, -1);
    // Reject unescaped single quote inside single-quoted string
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === "'") {
        if (inner[i + 1] === "'") {
          i++;
        } else {
          return { ok: false, error: `unescaped single quote in scalar: ${trimmed}` };
        }
      }
    }
    return { ok: true, value: inner.replace(/''/g, "'") };
  }

  if (trimmed.startsWith('"')) {
    if (trimmed.length < 2 || !trimmed.endsWith('"')) {
      return { ok: false, error: `unclosed double-quoted scalar: ${trimmed}` };
    }
    let escaped = false;
    for (let i = 1; i < trimmed.length - 1; i++) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (trimmed[i] === '\\') {
        escaped = true;
      } else if (trimmed[i] === '"') {
        return { ok: false, error: `unescaped double quote in scalar: ${trimmed}` };
      }
    }
    if (escaped) {
      return { ok: false, error: `unclosed double-quoted scalar: ${trimmed}` };
    }
    return decodeDoubleQuoted(trimmed);
  }

  return checkPlainScalar(trimmed, opts);
}

// YAML 1.2 double-quoted escapes, besides the hex ones (\x, \u, \U).
const YAML_ESCAPES = {
  0: '\0',
  a: '\x07',
  b: '\b',
  t: '\t',
  '\t': '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
  e: '\x1b',
  ' ': ' ',
  '"': '"',
  '/': '/',
  '\\': '\\',
  N: '\u0085',
  _: '\u00a0',
  L: '\u2028',
  P: '\u2029',
};
const YAML_HEX_ESCAPE_LENGTHS = { x: 2, u: 4, U: 8 };

/**
 * Decode the escapes in a double-quoted scalar (quotes included) as YAML
 * does, and reject an escape YAML doesn't define, such as `\d`, which strict
 * parsers refuse.
 */
function decodeDoubleQuoted(quoted) {
  const inner = quoted.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] !== '\\') {
      out += inner[i];
      continue;
    }
    const code = inner[i + 1];
    if (Object.prototype.hasOwnProperty.call(YAML_ESCAPES, code)) {
      out += YAML_ESCAPES[code];
      i++;
      continue;
    }
    const hexLength = YAML_HEX_ESCAPE_LENGTHS[code] || 0;
    const hex = inner.slice(i + 2, i + 2 + hexLength);
    const point = /^[0-9A-Fa-f]+$/.test(hex) && hex.length === hexLength ? parseInt(hex, 16) : -1;
    if (point >= 0 && point <= 0x10ffff) {
      out += String.fromCodePoint(point);
      i += 1 + hexLength;
      continue;
    }
    return {
      ok: false,
      error: `invalid escape "\\${code}${hex}" in double-quoted scalar (write "\\\\" for a backslash, or single-quote the value): ${quoted}`,
    };
  }
  return { ok: true, value: out };
}

/**
 * Validate an unquoted scalar against the YAML rules that make strict
 * parsers (js-yaml, yaml, and so Claude Code) reject frontmatter.
 */
function checkPlainScalar(text, opts = {}) {
  const quoteHint = 'quote the value';
  const first = text[0];
  if ('@`%,'.includes(first)) {
    return {
      ok: false,
      error: `plain YAML scalar cannot start with "${first}" (reserved indicator); ${quoteHint}: ${text}`,
    };
  }
  if (first === '*') {
    return { ok: false, error: `YAML alias is not supported; ${quoteHint} if it is text: ${text}` };
  }
  if (first === '!') {
    return { ok: false, error: `YAML tag is not supported; ${quoteHint}: ${text}` };
  }
  if ('|>]}'.includes(first) || (opts.flow && '[{'.includes(first))) {
    return {
      ok: false,
      error: `plain YAML scalar cannot start with "${first}"; ${quoteHint}: ${text}`,
    };
  }
  if (/^[-?:](?:\s|$)/.test(text)) {
    return {
      ok: false,
      error: `plain YAML scalar cannot start with "${first} "; ${quoteHint}: ${text}`,
    };
  }
  if (!opts.flow && (/:\s/.test(text) || text.endsWith(':'))) {
    return {
      ok: false,
      error: `plain YAML scalar contains ": " or ends with ":", which YAML reads as a mapping; ${quoteHint}: ${text}`,
    };
  }
  return { ok: true, value: text };
}

/**
 * Parse an inline (flow) YAML collection such as `[Read, 'Bash']` or
 * `{ source: file, path: out.md }`, nesting allowed. Scalars stay strings;
 * a `key: value` entry inside `[...]` is a single-pair mapping, as in YAML.
 */
function parseFlowCollection(raw) {
  const text = stripInlineComment(raw).trim();
  const kind = text[0] === '{' ? 'mapping' : 'sequence';
  const fail = (msg) => ({ ok: false, error: `${msg} in inline YAML ${kind}: ${text}` });
  let pos = 0;

  const skipWs = () => {
    while (pos < text.length && /\s/.test(text[pos])) pos++;
  };

  // A quoted scalar starting at pos; returns its raw text including quotes.
  const readQuoted = () => {
    const q = text[pos];
    let j = pos + 1;
    while (j < text.length) {
      if (q === '"' && text[j] === '\\') {
        j += 2;
        continue;
      }
      if (text[j] === q) {
        if (q === "'" && text[j + 1] === "'") {
          j += 2;
          continue;
        }
        break;
      }
      j++;
    }
    if (j >= text.length) return null;
    const out = text.slice(pos, j + 1);
    pos = j + 1;
    return out;
  };

  // A plain scalar ends at `,` `[` `]` `{` `}` or at a `:` that is followed
  // by whitespace or a flow indicator.
  const readPlain = () => {
    const start = pos;
    while (pos < text.length) {
      const ch = text[pos];
      if (',[]{}'.includes(ch)) break;
      if (ch === ':' && (pos + 1 >= text.length || /[\s,\[\]{}]/.test(text[pos + 1]))) break;
      pos++;
    }
    return text.slice(start, pos).trim();
  };

  const parseScalar = () => {
    if (text[pos] === '"' || text[pos] === "'") {
      const quoted = readQuoted();
      if (quoted === null) return fail('unclosed quote');
      return parseYamlScalar(quoted, { flow: true });
    }
    const plain = readPlain();
    if (plain === '') return { ok: true, value: '', empty: true };
    return parseYamlScalar(plain, { flow: true });
  };

  let parseNode;

  // After a key, an optional `: value` pair.
  const parsePairValue = () => {
    skipWs();
    if (text[pos] !== ':') return null;
    pos++;
    skipWs();
    if (pos >= text.length || ',]}'.includes(text[pos])) return { ok: true, value: '' };
    return parseNode();
  };

  const parseCollection = (open, close) => {
    const isMap = open === '{';
    const result = isMap ? Object.create(null) : [];
    pos++; // consume the opener
    while (true) {
      skipWs();
      if (pos >= text.length) return fail(`missing closing "${close}"`);
      if (text[pos] === close) {
        pos++;
        return { ok: true, value: result };
      }
      if (text[pos] === ',') return fail('empty item');

      const entry = parseNode();
      if (!entry.ok) return entry;
      const pair = parsePairValue();
      if (pair && !pair.ok) return pair;
      if (isMap) {
        if (typeof entry.value !== 'string' || (entry.empty && !pair)) {
          return fail('malformed key');
        }
        if (Object.prototype.hasOwnProperty.call(result, entry.value)) {
          return fail(`duplicate key "${entry.value}"`);
        }
        result[entry.value] = pair ? pair.value : '';
      } else if (pair) {
        const single = Object.create(null);
        single[entry.value] = pair.value;
        result.push(single);
      } else {
        if (entry.empty) return fail('empty item');
        result.push(entry.value);
      }

      skipWs();
      if (text[pos] === ',') {
        pos++;
        continue;
      }
      if (text[pos] !== close) return fail(`missing closing "${close}"`);
    }
  };

  parseNode = () => {
    skipWs();
    if (text[pos] === '[') return parseCollection('[', ']');
    if (text[pos] === '{') return parseCollection('{', '}');
    return parseScalar();
  };

  const parsed = parseNode();
  if (!parsed.ok) return parsed;
  skipWs();
  if (pos < text.length) return fail('unexpected text after closing bracket');
  return { ok: true, value: parsed.value };
}

const KEY_LINE_RE = /^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/;
const COMPACT_KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*:(?:\s|$)/;
const SEQ_ITEM_RE = /^-(?:\s|$)/;
const BLOCK_SCALAR_RE = /^([>|])(?:([1-9])([+-]?)|([+-])([1-9]?))?(?:\s+#.*)?$/;

function indentOf(line) {
  return line.length - line.trimStart().length;
}

/**
 * Count only the leading spaces: YAML indentation is spaces, and a tab after
 * them is separation whitespace or content.
 */
function spaceIndentOf(line) {
  return line.length - line.replace(/^ +/, '').length;
}

/**
 * True when a tab follows the leading spaces, which is an error on a line
 * that opens a mapping key or sequence item.
 */
function hasTabIndent(line) {
  return line[spaceIndentOf(line)] === '\t';
}

function isInsignificant(line) {
  const t = line.trim();
  return t === '' || t.startsWith('#');
}

/**
 * Advance past blank and comment-only lines; return the next line index or -1.
 */
function nextSignificant(ctx) {
  while (ctx.i < ctx.lines.length && isInsignificant(ctx.lines[ctx.i])) ctx.i++;
  return ctx.i < ctx.lines.length ? ctx.i : -1;
}

function fmError(ctx, message, idx) {
  return { ok: false, error: `${message} (line ${idx + ctx.lineOffset})` };
}

/**
 * Parse a block mapping whose keys sit at exactly `indent` columns.
 * `path` is '' for the top level and the dotted parent path otherwise.
 */
function parseBlockMapping(ctx, indent, path) {
  const obj = Object.create(null);
  while (true) {
    const idx = nextSignificant(ctx);
    if (idx === -1) break;
    const line = ctx.lines[idx];
    if (hasTabIndent(line)) return fmError(ctx, 'YAML tab indentation not allowed', idx);
    const ind = indentOf(line);
    if (ind < indent) break;
    if (ind > indent) {
      return fmError(ctx, 'unexpected indented line without parent key', idx);
    }

    const keyMatch = line.slice(ind).match(KEY_LINE_RE);
    if (!keyMatch) {
      if (path === '') {
        return { ok: false, error: `invalid YAML frontmatter line (line ${idx + ctx.lineOffset}): ${line}` };
      }
      return fmError(ctx, `malformed nested YAML entry under "${path}"`, idx);
    }

    const key = keyMatch[1];
    const rest = keyMatch[2];
    const fullKey = path === '' ? key : `${path}.${key}`;
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      return fmError(
        ctx,
        path === '' ? `duplicate frontmatter key "${key}"` : `duplicate nested key "${fullKey}"`,
        idx
      );
    }
    if (rest.length > 0 && !/^\s/.test(rest)) {
      return fmError(
        ctx,
        path === ''
          ? `missing space after colon for key "${key}"`
          : `missing space after colon for "${fullKey}"`,
        idx
      );
    }

    ctx.i = idx + 1;
    const value = parseNodeValue(ctx, rest, indent, fullKey, idx, true);
    if (!value.ok) return value;
    obj[key] = value.value;
  }
  return { ok: true, value: obj };
}

/**
 * Parse a block sequence whose `-` markers sit at exactly `indent` columns.
 * `sharedIndent` is true when the sequence is a mapping value written at the
 * key's own indentation (`key:\n- a`), so a following key ends it.
 */
function parseBlockSequence(ctx, indent, path, sharedIndent) {
  const arr = [];
  while (true) {
    const idx = nextSignificant(ctx);
    if (idx === -1) break;
    const line = ctx.lines[idx];
    if (hasTabIndent(line)) return fmError(ctx, 'YAML tab indentation not allowed', idx);
    const ind = indentOf(line);
    if (ind < indent) break;
    const text = line.slice(ind);
    if (ind > indent || !SEQ_ITEM_RE.test(text)) {
      if (ind === indent && sharedIndent) break;
      return fmError(ctx, `malformed YAML sequence item under "${path}"`, idx);
    }

    const itemRest = text.slice(1);
    const content = itemRest.trimStart();
    const contentCol = ind + 1 + (itemRest.length - content.length);
    const itemPath = `${path}[${arr.length}]`;

    let value;
    if (COMPACT_KEY_RE.test(content)) {
      // `- key: value` opens a mapping at the column after the dash.
      ctx.lines[idx] = ' '.repeat(contentCol) + content;
      ctx.i = idx;
      value = parseBlockMapping(ctx, contentCol, itemPath);
    } else if (SEQ_ITEM_RE.test(content)) {
      // `- - a` opens a nested sequence at the column after the dash.
      ctx.lines[idx] = ' '.repeat(contentCol) + content;
      ctx.i = idx;
      value = parseBlockSequence(ctx, contentCol, itemPath, false);
    } else {
      ctx.i = idx + 1;
      value = parseNodeValue(ctx, itemRest, indent, itemPath, idx, false);
    }
    if (!value.ok) return value;
    arr.push(value.value);
  }
  return { ok: true, value: arr };
}

/**
 * Collect the lines that continue a scalar begun on line `idx`: every
 * following line that is blank or indented deeper than `parentIndent`.
 * For a plain scalar (`plain`), only spaces count as indentation and a
 * comment line ends the scalar; quoted and flow values also take a line
 * indented with a tab, as YAML allows inside them.
 */
function takeContinuation(ctx, parentIndent, plain) {
  const out = [];
  let j = ctx.i;
  let lastContent = ctx.i;
  while (j < ctx.lines.length) {
    const line = ctx.lines[j];
    if (line.trim() === '') {
      out.push('');
      j++;
      continue;
    }
    if ((plain ? spaceIndentOf(line) : indentOf(line)) <= parentIndent) break;
    if (plain && line.trim().startsWith('#')) break;
    out.push(line.trim());
    j++;
    lastContent = j;
  }
  // Leave trailing blank lines for the caller.
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  ctx.i = out.length > 0 ? lastContent : ctx.i;
  return out;
}

/**
 * Split a plain scalar line at its comment: a `#` that opens the line or
 * follows whitespace. Quotes inside a plain scalar are ordinary characters.
 */
function stripPlainComment(line) {
  const m = /(^|\s)#/.exec(line);
  if (!m) return { text: line.trim(), commented: false };
  return { text: line.slice(0, m.index).trim(), commented: true };
}

/**
 * Remove comments from the lines of a quoted or flow value. Quotes are
 * tracked across lines, so a `#` inside a multi-line quoted scalar stays
 * text; a quote opens a scalar only at the start of a token. A comment is a
 * `#` outside quotes that opens a line or follows whitespace, and it runs to
 * the end of its line, so a comment-only line becomes blank.
 */
function stripFlowComments(lines) {
  const out = [];
  let quote = null;
  for (const line of lines) {
    let end = line.length;
    let escaped = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote === '"') {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          quote = null;
        }
        continue;
      }
      if (quote === "'") {
        if (ch === "'") {
          if (line[i + 1] === "'") {
            i++;
          } else {
            quote = null;
          }
        }
        continue;
      }
      if ((ch === '"' || ch === "'") && (i === 0 || /[\s[{,:]/.test(line[i - 1]))) {
        quote = ch;
      } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
        end = i;
        break;
      }
    }
    out.push(line.slice(0, end).trimEnd());
  }
  return out;
}

/**
 * Return the index just past the closing quote of the quoted scalar that
 * opens `text`, or -1 when it never closes.
 */
function quotedScalarEnd(text) {
  const q = text[0];
  for (let j = 1; j < text.length; j++) {
    if (q === '"' && text[j] === '\\') {
      j++;
      continue;
    }
    if (text[j] === q) {
      if (q === "'" && text[j + 1] === "'") {
        j++;
        continue;
      }
      return j + 1;
    }
  }
  return -1;
}

/**
 * Fold continuation lines the way YAML folds a multi-line flow scalar:
 * a single line break becomes a space, each blank line becomes a newline.
 */
function foldLines(lines) {
  let result = '';
  for (const line of lines) {
    if (line === '') {
      result += '\n';
    } else if (result === '' || result.endsWith('\n')) {
      result += line;
    } else {
      result += ` ${line}`;
    }
  }
  return result;
}

/**
 * Fold the lines of a double-quoted scalar. Like `foldLines`, except that a
 * line ending in an escaping backslash (`\` at the end of the line) joins the
 * next line with no space, as YAML's escaped line break does.
 */
function foldDoubleQuotedLines(lines) {
  let result = '';
  let joinNext = false;
  for (let k = 0; k < lines.length; k++) {
    let line = lines[k];
    if (line === '') {
      result += '\n';
      continue;
    }
    if (!(result === '' || result.endsWith('\n') || joinNext)) result += ' ';
    const trailing = line.length - line.replace(/\\+$/, '').length;
    joinNext = trailing % 2 === 1 && k < lines.length - 1;
    if (joinNext) line = line.slice(0, -1);
    result += line;
  }
  return result;
}

/**
 * Parse a block scalar (`|` or `>`) whose header sat on line `idx`. Only
 * spaces count as its indentation; a tab after them is part of the text.
 */
function parseBlockScalar(ctx, header, parentIndent, idx) {
  const m = header.match(BLOCK_SCALAR_RE);
  const style = m[1];
  const explicitIndent = m[2] || m[5];
  const start = ctx.i;
  const raw = [];
  let j = start;
  while (j < ctx.lines.length) {
    const line = ctx.lines[j];
    if (line.trim() !== '' && spaceIndentOf(line) <= parentIndent) break;
    raw.push(line);
    j++;
  }
  ctx.i = j;

  const firstContent = raw.find((l) => l.trim() !== '');
  if (firstContent === undefined) return { ok: true, value: '' };
  const contentIndent = explicitIndent
    ? parentIndent + Number(explicitIndent)
    : spaceIndentOf(firstContent);

  const lines = [];
  for (let k = 0; k < raw.length; k++) {
    const line = raw[k];
    if (line.trim() === '') {
      lines.push('');
    } else if (spaceIndentOf(line) < contentIndent) {
      // A less-indented comment ends the scalar; the caller reads on from it.
      if (line.trim().startsWith('#')) {
        ctx.i = start + k;
        break;
      }
      return fmError(ctx, 'block scalar line is indented less than its first line', start + k);
    } else {
      lines.push(line.slice(contentIndent));
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const value = style === '|' ? lines.join('\n') : foldLines(lines);
  return { ok: true, value: value.trim() };
}

/**
 * Parse the value of a mapping key or sequence item. `rest` is the text after
 * `key:` or `-` on line `idx`; nested content must be indented deeper than
 * `parentIndent`. `isMappingValue` allows a sequence at the key's own indent.
 */
function parseNodeValue(ctx, rest, parentIndent, path, idx, isMappingValue) {
  let raw = rest.trim();

  // An anchor (`&name`) or a standard tag (`!!str`) labels the node without
  // changing the string this check compares.
  while (/^(?:&|!!)\S+(?:\s|$)/.test(raw)) {
    raw = raw.replace(/^(?:&|!!)\S+\s*/, '');
  }

  if (raw === '' || raw.startsWith('#')) {
    const next = nextSignificant(ctx);
    if (next === -1) return { ok: true, value: '' };
    const line = ctx.lines[next];
    const ind = indentOf(line);
    const text = line.slice(ind);
    if (ind > parentIndent) {
      // A tab is indentation, which YAML forbids, when the spaces before it
      // don't indent the line past its parent, or when the line opens a key
      // or sequence item; otherwise it separates the indent from a scalar.
      if (
        hasTabIndent(line) &&
        (spaceIndentOf(line) <= parentIndent || SEQ_ITEM_RE.test(text) || COMPACT_KEY_RE.test(text))
      ) {
        return fmError(ctx, 'YAML tab indentation not allowed', next);
      }
      if (SEQ_ITEM_RE.test(text)) return parseBlockSequence(ctx, ind, path, false);
      if (COMPACT_KEY_RE.test(text)) return parseBlockMapping(ctx, ind, path);
      // Anything else is a scalar that starts on the next line
      // (`description:\n  some text`), parsed as if it followed the key.
      ctx.i = next + 1;
      return parseNodeValue(ctx, text, parentIndent, path, next, isMappingValue);
    }
    if (ind === parentIndent && isMappingValue && SEQ_ITEM_RE.test(text)) {
      return parseBlockSequence(ctx, ind, path, true);
    }
    return { ok: true, value: '' };
  }

  if (raw[0] === '|' || raw[0] === '>') {
    if (!BLOCK_SCALAR_RE.test(raw)) {
      return fmError(ctx, `invalid YAML block scalar header "${raw}"`, idx);
    }
    return parseBlockScalar(ctx, raw, parentIndent, idx);
  }

  const quoted = raw[0] === '"' || raw[0] === "'";
  const flow = raw[0] === '[' || raw[0] === '{';
  const continuation = takeContinuation(ctx, parentIndent, !quoted && !flow);

  // Comments come out line by line before the lines are joined, so a comment
  // inside a multi-line collection can't swallow the lines after it, and text
  // after a closing bracket or quote is still seen (and rejected).
  if (flow) {
    const joined = stripFlowComments([raw, ...continuation])
      .filter((l) => l !== '')
      .join(' ');
    const parsed = parseFlowCollection(joined);
    return parsed.ok ? parsed : fmError(ctx, parsed.error, idx);
  }

  if (quoted) {
    const fold = raw[0] === '"' ? foldDoubleQuotedLines : foldLines;
    const joined = fold(stripFlowComments([raw, ...continuation]));
    const end = quotedScalarEnd(joined);
    if (end !== -1 && joined.slice(end).trim() !== '') {
      return fmError(ctx, `unexpected text after the quoted value of "${path}"`, idx);
    }
    const parsed = parseYamlScalar(joined);
    return parsed.ok ? parsed : fmError(ctx, parsed.error, idx);
  }

  // Plain scalar: the lines fold into one value, and a comment ends it, so
  // no text may follow a comment.
  const first = stripPlainComment(raw);
  const parts = [first.text];
  let commented = first.commented;
  for (const line of continuation) {
    if (line === '') {
      parts.push('');
      continue;
    }
    if (commented) {
      return fmError(ctx, `text follows a comment in the value of "${path}"; a comment ends a plain YAML scalar`, idx);
    }
    const next = stripPlainComment(line);
    parts.push(next.text);
    commented = next.commented;
  }
  const parsed = checkPlainScalar(foldLines(parts));
  return parsed.ok ? parsed : fmError(ctx, parsed.error, idx);
}

/**
 * Parse YAML frontmatter from a markdown file. Supports the block subset
 * plugin agents, skills, and evals use: nested mappings and sequences
 * (including `- key: value` items), plain, quoted, and multi-line scalars,
 * block scalars (`|` / `>` with chomping, indent, and comment), inline
 * `[...]` sequences, and comments. It rejects what strict YAML parsers
 * reject, such as an unquoted value containing `: `.
 */
function parseFrontmatter(content) {
  const normalized = String(content || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n');
  if (!/^---[ \t]*\n/.test(normalized)) {
    return { ok: false, error: 'missing opening frontmatter delimiter (---)' };
  }

  const lines = normalized.split('\n');
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^---[ \t]*$/.test(lines[i])) {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) {
    return { ok: false, error: 'missing closing frontmatter delimiter (---)' };
  }

  const fmLines = lines.slice(1, closeIdx);
  const ctx = { lines: fmLines, i: 0, lineOffset: 2 };
  // At indent 0 the mapping reads every line or returns an error, so no
  // line is left over.
  const parsed = parseBlockMapping(ctx, 0, '');
  if (!parsed.ok) return parsed;

  return { ok: true, data: parsed.value, body: lines.slice(closeIdx + 1).join('\n') };
}

/**
 * Compute a simple line-by-line diff between two line arrays using LCS.
 */
function diffLines(expectedLines, actualLines) {
  const m = expectedLines.length;
  const n = actualLines.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (expectedLines[i] === actualLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const out = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (expectedLines[i] === actualLines[j]) {
      out.push(`  ${expectedLines[i]}`);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push(`- ${expectedLines[i]}`);
      i++;
    } else {
      out.push(`+ ${actualLines[j]}`);
      j++;
    }
  }
  while (i < m) {
    out.push(`- ${expectedLines[i]}`);
    i++;
  }
  while (j < n) {
    out.push(`+ ${actualLines[j]}`);
    j++;
  }
  return out;
}

/**
 * 1. Check .claude-plugin/plugin.json and .claude-plugin/marketplace.json.
 */
function checkManifests(repoRoot) {
  const errors = [];
  const pluginPath = path.join(repoRoot, '.claude-plugin', 'plugin.json');
  const marketplacePath = path.join(repoRoot, '.claude-plugin', 'marketplace.json');

  let plugin = null;
  let marketplace = null;

  if (!fs.existsSync(pluginPath)) {
    errors.push('.claude-plugin/plugin.json: file not found');
  } else {
    try {
      plugin = JSON.parse(fs.readFileSync(pluginPath, 'utf8'));
      if (!plugin || typeof plugin !== 'object' || Array.isArray(plugin)) {
        errors.push('.claude-plugin/plugin.json: top-level JSON value must be an object');
        plugin = null;
      }
    } catch (err) {
      errors.push(`.claude-plugin/plugin.json: invalid JSON (${err.message})`);
    }
  }

  if (!fs.existsSync(marketplacePath)) {
    errors.push('.claude-plugin/marketplace.json: file not found');
  } else {
    try {
      marketplace = JSON.parse(fs.readFileSync(marketplacePath, 'utf8'));
      if (!marketplace || typeof marketplace !== 'object' || Array.isArray(marketplace)) {
        errors.push('.claude-plugin/marketplace.json: top-level JSON value must be an object');
        marketplace = null;
      }
    } catch (err) {
      errors.push(`.claude-plugin/marketplace.json: invalid JSON (${err.message})`);
    }
  }

  if (plugin) {
    if (typeof plugin.name !== 'string' || !plugin.name.trim()) {
      errors.push('.claude-plugin/plugin.json: missing non-empty "name" field');
    }
    if (typeof plugin.version !== 'string' || !plugin.version.trim()) {
      errors.push('.claude-plugin/plugin.json: missing non-empty "version" field');
    }
  }

  let matchedPlugin = null;
  if (marketplace) {
    if (!Array.isArray(marketplace.plugins) || marketplace.plugins.length === 0) {
      errors.push('.claude-plugin/marketplace.json: "plugins" must be a non-empty array');
    } else {
      const targetName = plugin && typeof plugin.name === 'string' ? plugin.name : null;
      if (targetName) {
        matchedPlugin = marketplace.plugins.find((p) => p && p.name === targetName) || null;
        if (!matchedPlugin) {
          errors.push(
            `.claude-plugin/marketplace.json: no plugin entry found with name "${targetName}"`
          );
        }
      } else {
        matchedPlugin = marketplace.plugins[0];
      }

      for (let idx = 0; idx < marketplace.plugins.length; idx++) {
        const entry = marketplace.plugins[idx];
        const label = `.claude-plugin/marketplace.json plugins[${idx}]${
          entry && entry.name ? ` (${entry.name})` : ''
        }`;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`${label}: entry must be an object`);
          continue;
        }
        if (entry.source !== './') {
          errors.push(
            `${label}: "source" must be "./" (found ${JSON.stringify(entry.source)})`
          );
        }
        if (typeof entry.version !== 'string' || !entry.version.trim()) {
          errors.push(`${label}: missing non-empty "version" field`);
        } else if (
          plugin &&
          typeof plugin.version === 'string' &&
          plugin.version.trim() &&
          entry.version !== plugin.version
        ) {
          errors.push(
            `${label}: version "${entry.version}" does not match .claude-plugin/plugin.json version "${plugin.version}"`
          );
        }
      }
    }

    // Also validate optional top-level or metadata.version if present
    if (
      typeof marketplace.version === 'string' &&
      plugin &&
      typeof plugin.version === 'string' &&
      marketplace.version !== plugin.version
    ) {
      errors.push(
        `.claude-plugin/marketplace.json: top-level version "${marketplace.version}" does not match .claude-plugin/plugin.json version "${plugin.version}"`
      );
    }
    if (
      marketplace.metadata &&
      typeof marketplace.metadata.version === 'string' &&
      plugin &&
      typeof plugin.version === 'string' &&
      marketplace.metadata.version !== plugin.version
    ) {
      errors.push(
        `.claude-plugin/marketplace.json: metadata.version "${marketplace.metadata.version}" does not match .claude-plugin/plugin.json version "${plugin.version}"`
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0 && plugin && matchedPlugin
        ? `v${plugin.version} (source: "${matchedPlugin.source}")`
        : null,
  };
}

/**
 * List actual agent names from agents/*.md and skill names from skills/<name>/.
 */
function listRepoComponents(repoRoot) {
  const agentsDir = path.join(repoRoot, 'agents');
  const skillsDir = path.join(repoRoot, 'skills');

  const agents = fs.existsSync(agentsDir)
    ? fs
        .readdirSync(agentsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.md'))
        .map((e) => e.name.slice(0, -3))
        .sort()
    : null;

  const skills = fs.existsSync(skillsDir)
    ? fs
        .readdirSync(skillsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort()
    : null;

  return { agents, skills };
}

/**
 * 2. Check YAML frontmatter for every agents/*.md and skills/<name>/SKILL.md.
 */
function checkComponentFrontmatter(repoRoot) {
  const errors = [];
  const { agents, skills } = listRepoComponents(repoRoot);

  if (agents === null) {
    errors.push('agents/: directory not found');
  } else if (agents.length === 0) {
    errors.push('agents/: no agent .md files found');
  } else {
    for (const agentName of agents) {
      const rel = `agents/${agentName}.md`;
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm.ok) {
        errors.push(`${rel}: ${fm.error}`);
        continue;
      }
      if (typeof fm.data.name !== 'string' || !fm.data.name.trim()) {
        errors.push(`${rel}: frontmatter missing non-empty "name"`);
      } else if (fm.data.name !== agentName) {
        errors.push(
          `${rel}: frontmatter name "${fm.data.name}" does not match filename "${agentName}"`
        );
      }
      if (typeof fm.data.description !== 'string' || !fm.data.description.trim()) {
        errors.push(`${rel}: frontmatter missing non-empty "description"`);
      }
    }
  }

  if (skills === null) {
    errors.push('skills/: directory not found');
  } else if (skills.length === 0) {
    errors.push('skills/: no skill directories found');
  } else {
    for (const skillName of skills) {
      const rel = `skills/${skillName}/SKILL.md`;
      const fullPath = path.join(repoRoot, rel);
      if (!fs.existsSync(fullPath)) {
        errors.push(`${rel}: file not found`);
        continue;
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm.ok) {
        errors.push(`${rel}: ${fm.error}`);
        continue;
      }
      if (typeof fm.data.name !== 'string' || !fm.data.name.trim()) {
        errors.push(`${rel}: frontmatter missing non-empty "name"`);
      } else if (fm.data.name !== skillName) {
        errors.push(
          `${rel}: frontmatter name "${fm.data.name}" does not match directory "${skillName}"`
        );
      }
      if (typeof fm.data.description !== 'string' || !fm.data.description.trim()) {
        errors.push(`${rel}: frontmatter missing non-empty "description"`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0 ? `${agents.length} agents, ${skills.length} skills` : null,
  };
}

/**
 * 3. Check evals/<case>/ prompt.md, graders/*.md, and evals/README.md table parity.
 */
function checkEvals(repoRoot) {
  const errors = [];
  const evalsDir = path.join(repoRoot, 'evals');
  if (!fs.existsSync(evalsDir)) {
    return { ok: false, errors: ['evals/: directory not found'], summary: null };
  }

  const caseDirs = fs
    .readdirSync(evalsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !IGNORED_EVAL_DIRS.has(e.name))
    .map((e) => e.name)
    .sort();

  let totalGraders = 0;

  for (const caseName of caseDirs) {
    const promptRel = `evals/${caseName}/prompt.md`;
    const promptPath = path.join(repoRoot, promptRel);
    if (!fs.existsSync(promptPath)) {
      errors.push(`${promptRel}: file not found`);
    } else {
      const fm = parseFrontmatter(fs.readFileSync(promptPath, 'utf8'));
      if (!fm.ok) {
        errors.push(`${promptRel}: ${fm.error}`);
      } else {
        const mt = fm.data.max_turns;
        if (typeof mt !== 'string' || !/^\d+$/.test(mt) || Number(mt) <= 0) {
          errors.push(
            `${promptRel}: frontmatter "max_turns" must be a positive integer (found ${JSON.stringify(mt)})`
          );
        }
        const tools = fm.data.allowed_tools;
        if (!Array.isArray(tools) || tools.length === 0 || tools.some((t) => !String(t).trim())) {
          errors.push(
            `${promptRel}: frontmatter "allowed_tools" must be a non-empty list`
          );
        }
      }
    }

    const gradersRel = `evals/${caseName}/graders`;
    const gradersPath = path.join(repoRoot, gradersRel);
    if (!fs.existsSync(gradersPath) || !fs.statSync(gradersPath).isDirectory()) {
      errors.push(`${gradersRel}/: directory not found`);
    } else {
      const graderFiles = fs
        .readdirSync(gradersPath, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.md'))
        .map((e) => e.name)
        .sort();
      if (graderFiles.length === 0) {
        errors.push(`${gradersRel}/: no grader .md files found`);
      }
      for (const gf of graderFiles) {
        totalGraders++;
        const gfRel = `${gradersRel}/${gf}`;
        const fm = parseFrontmatter(fs.readFileSync(path.join(gradersPath, gf), 'utf8'));
        if (!fm.ok) {
          errors.push(`${gfRel}: ${fm.error}`);
          continue;
        }
        const type = fm.data.type;
        if (typeof type !== 'string' || !type.trim()) {
          errors.push(`${gfRel}: frontmatter missing non-empty "type"`);
          continue;
        }
        if (type === 'llm') {
          const w = fm.data.weight;
          if (typeof w !== 'string' || !/^\d+(?:\.\d+)?$/.test(w) || Number(w) <= 0) {
            errors.push(
              `${gfRel}: llm grader frontmatter "weight" must be a positive number (found ${JSON.stringify(w)})`
            );
          }
        }
      }
    }
  }

  // Check evals/README.md table rows match evals/*/ directories
  const evalReadmeRel = 'evals/README.md';
  const evalReadmePath = path.join(repoRoot, evalReadmeRel);
  if (!fs.existsSync(evalReadmePath)) {
    errors.push(`${evalReadmeRel}: file not found`);
  } else {
    const lines = readText(evalReadmePath).split('\n');
    const readmeCases = [];
    const seen = new Set();

    // Only the "## ... Cases" sections list eval cases; other tables in the
    // file (grader types, flags) are not case rows.
    const caseSectionLines = [];
    let inFence = false;
    let inCaseSection = false;
    for (const line of lines) {
      if (/^```/.test(line.trim())) inFence = !inFence;
      if (!inFence && /^#{1,2}\s/.test(line)) {
        inCaseSection = EVAL_CASE_SECTION_RE.test(line);
        continue;
      }
      if (inCaseSection) caseSectionLines.push(line);
    }
    if (!lines.some((l) => EVAL_CASE_SECTION_RE.test(l))) {
      errors.push(`${evalReadmeRel}: no "## ... Cases" section with an eval case table`);
    }

    for (const name of extractFirstColumnBackticks(caseSectionLines)) {
      if (seen.has(name)) {
        errors.push(`${evalReadmeRel}: duplicate table row for eval "${name}"`);
      }
      seen.add(name);
      readmeCases.push(name);
    }

    const dirSet = new Set(caseDirs);
    for (const c of caseDirs) {
      if (!seen.has(c)) {
        errors.push(`${evalReadmeRel}: missing table row for eval case "${c}"`);
      }
    }
    for (const c of readmeCases) {
      if (!dirSet.has(c)) {
        errors.push(`${evalReadmeRel}: stale table row "${c}" has no matching evals/${c}/ directory`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0 ? `${caseDirs.length} cases, ${totalGraders} graders` : null,
  };
}

/**
 * Extract a markdown section's lines from a heading regex until the next heading of same/higher level.
 */
function extractSection(lines, headingRe, headingLevel) {
  let startIdx = -1;
  let match = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(headingRe);
    if (m) {
      startIdx = i;
      match = m;
      break;
    }
  }
  if (startIdx === -1) return null;

  const stopHeadingRe = new RegExp(`^#{1,${headingLevel}}\\s`);
  let endIdx = lines.length;
  let inFence = false;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^```/.test(lines[i].trim())) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && stopHeadingRe.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return {
    headingLine: lines[startIdx],
    match,
    lines: lines.slice(startIdx + 1, endIdx),
  };
}

/**
 * Extract backtick-quoted first-column entries from a markdown table inside a section.
 */
function extractFirstColumnBackticks(sectionLines) {
  const entries = [];
  let inFence = false;
  for (const line of sectionLines) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^\|\s*`([^`]+)`\s*\|/);
    if (m) {
      entries.push(m[1].trim());
    }
  }
  return entries;
}

/**
 * Extract direct children of `agents/` and `skills/` from README's Directory Structure code block.
 */
function extractDirectoryTreeComponents(sectionLines) {
  let inFence = false;
  let currentTopDir = null;
  const agents = [];
  const skills = [];
  let foundFence = false;

  for (const line of sectionLines) {
    if (/^```/.test(line.trim())) {
      if (!inFence) {
        inFence = true;
        foundFence = true;
        continue;
      } else {
        break; // only inspect the main repository directory tree (first code block)
      }
    }
    if (!inFence) continue;

    // Top-level entry under repo root: ├── agents/ or └── README.md
    const topMatch = line.match(/^(?:├──|└──)\s+([A-Za-z0-9_.-]+)(\/?)/);
    if (topMatch) {
      currentTopDir = topMatch[2] === '/' ? topMatch[1] : null;
      continue;
    }

    // Direct child of a top-level dir: "│   ├── foo.md" or "    └── bar/"
    if (currentTopDir === 'agents' || currentTopDir === 'skills') {
      const childMatch = line.match(/^(?:│ {3}| {4})(?:├──|└──)\s+([A-Za-z0-9_.-]+)(\/?)/);
      if (childMatch) {
        const entryName = childMatch[1];
        const isDir = childMatch[2] === '/';
        if (currentTopDir === 'agents' && !isDir && entryName.endsWith('.md')) {
          agents.push(entryName.slice(0, -3));
        } else if (currentTopDir === 'skills' && isDir) {
          skills.push(entryName);
        }
      }
    }
  }

  return { foundFence, agents, skills };
}

/**
 * 4. Check README.md lists every agent and skill in both tables and Directory Structure tree.
 */
function checkReadmeRoster(repoRoot) {
  const errors = [];
  const readmePath = path.join(repoRoot, 'README.md');
  if (!fs.existsSync(readmePath)) {
    return { ok: false, errors: ['README.md: file not found'], summary: null };
  }

  const { agents, skills } = listRepoComponents(repoRoot);
  if (agents === null || skills === null) {
    return {
      ok: false,
      errors: ['README.md: cannot verify component roster without agents/ and skills/ directories'],
      summary: null,
    };
  }

  const lines = readText(readmePath).split('\n');

  // Agents table
  const agentsSection = extractSection(lines, /^###\s+Agents(?:\s*\((\d+)\))?(?:\s|$)/, 3);
  if (!agentsSection) {
    errors.push('README.md: missing "### Agents" section');
  } else {
    if (agentsSection.match[1] !== undefined && Number(agentsSection.match[1]) !== agents.length) {
      errors.push(
        `README.md: "### Agents (${agentsSection.match[1]})" count does not match ${agents.length} agent(s) in agents/`
      );
    }
    const tableAgents = extractFirstColumnBackticks(agentsSection.lines);
    const tableSet = new Set();
    for (const a of tableAgents) {
      if (tableSet.has(a)) {
        errors.push(`README.md: Agents table has duplicate row for "${a}"`);
      }
      tableSet.add(a);
    }
    const actualSet = new Set(agents);
    for (const a of agents) {
      if (!tableSet.has(a)) {
        errors.push(`README.md: Agents table is missing agent "${a}"`);
      }
    }
    for (const a of tableSet) {
      if (!actualSet.has(a)) {
        errors.push(`README.md: Agents table lists unknown agent "${a}" (no agents/${a}.md)`);
      }
    }
  }

  // Skills table
  const skillsSection = extractSection(lines, /^###\s+Skills(?:\s*\((\d+)\))?(?:\s|$)/, 3);
  if (!skillsSection) {
    errors.push('README.md: missing "### Skills" section');
  } else {
    if (skillsSection.match[1] !== undefined && Number(skillsSection.match[1]) !== skills.length) {
      errors.push(
        `README.md: "### Skills (${skillsSection.match[1]})" count does not match ${skills.length} skill(s) in skills/`
      );
    }
    const tableSkills = extractFirstColumnBackticks(skillsSection.lines);
    const tableSet = new Set();
    for (const s of tableSkills) {
      if (tableSet.has(s)) {
        errors.push(`README.md: Skills table has duplicate row for "${s}"`);
      }
      tableSet.add(s);
    }
    const actualSet = new Set(skills);
    for (const s of skills) {
      if (!tableSet.has(s)) {
        errors.push(`README.md: Skills table is missing skill "${s}"`);
      }
    }
    for (const s of tableSet) {
      if (!actualSet.has(s)) {
        errors.push(`README.md: Skills table lists unknown skill "${s}" (no skills/${s}/)`);
      }
    }
  }

  // Directory Structure tree
  const treeSection = extractSection(lines, /^##\s+Directory Structure\s*$/, 2);
  if (!treeSection) {
    errors.push('README.md: missing "## Directory Structure" section');
  } else {
    const tree = extractDirectoryTreeComponents(treeSection.lines);
    if (!tree.foundFence) {
      errors.push('README.md: "## Directory Structure" has no fenced tree code block');
    } else {
      const treeAgentSet = new Set(tree.agents);
      const actualAgentSet = new Set(agents);
      for (const a of agents) {
        if (!treeAgentSet.has(a)) {
          errors.push(`README.md: Directory Structure tree is missing "agents/${a}.md"`);
        }
      }
      for (const a of tree.agents) {
        if (!actualAgentSet.has(a)) {
          errors.push(`README.md: Directory Structure tree lists unknown "agents/${a}.md"`);
        }
      }

      const treeSkillSet = new Set(tree.skills);
      const actualSkillSet = new Set(skills);
      for (const s of skills) {
        if (!treeSkillSet.has(s)) {
          errors.push(`README.md: Directory Structure tree is missing "skills/${s}/"`);
        }
      }
      for (const s of tree.skills) {
        if (!actualSkillSet.has(s)) {
          errors.push(`README.md: Directory Structure tree lists unknown "skills/${s}/"`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0
        ? `${agents.length} agents, ${skills.length} skills (tables + directory tree)`
        : null,
  };
}

/**
 * Extract the verbatim Severity Scale block (bullets + trailing rules paragraphs)
 * from a target markdown file.
 */
function extractSeverityScaleBlock(content, headingRe, stopRe) {
  const lines = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  let headingIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (headingRe.test(lines[i])) {
      headingIdx = i;
      break;
    }
  }
  if (headingIdx === -1) {
    return { ok: false, error: 'section heading not found' };
  }

  // A heading-like line inside a fenced example (`# comment`) does not end
  // the section.
  let endIdx = lines.length;
  let inFence = false;
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (/^\s*(?:```|~~~)/.test(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && stopRe.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  let startIdx = -1;
  for (let i = headingIdx + 1; i < endIdx; i++) {
    if (/^- /.test(lines[i])) {
      startIdx = i;
      break;
    }
  }
  if (startIdx === -1) {
    return { ok: false, error: 'no severity bullet list found under section heading' };
  }

  const blockLines = lines.slice(startIdx, endIdx);
  while (blockLines.length > 0 && blockLines[blockLines.length - 1].trim() === '') {
    blockLines.pop();
  }

  return {
    ok: true,
    startLine: startIdx + 1,
    endLine: startIdx + blockLines.length,
    lines: blockLines,
    text: blockLines.join('\n'),
  };
}

/**
 * 5. Check verbatim Severity Scale matches across pr-description, code-reviewer and the CI reviewer.
 */
function checkSeverityScale(repoRoot) {
  const errors = [];
  const extracted = [];

  for (const target of SEVERITY_SCALE_TARGETS) {
    const fullPath = path.join(repoRoot, target.file);
    if (!fs.existsSync(fullPath)) {
      errors.push(`${target.file}: file not found`);
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    const res = extractSeverityScaleBlock(content, target.headingRe, target.stopRe);
    if (!res.ok) {
      errors.push(`${target.file}: Severity Scale extraction failed (${res.error})`);
      continue;
    }
    extracted.push({ file: target.file, ...res });
  }

  if (extracted.length === SEVERITY_SCALE_TARGETS.length) {
    const canonical = extracted[0];
    for (let i = 1; i < extracted.length; i++) {
      const other = extracted[i];
      if (other.text !== canonical.text) {
        const diff = diffLines(canonical.lines, other.lines).join('\n');
        errors.push(
          `Severity Scale mismatch between ${canonical.file}:${canonical.startLine}-${canonical.endLine} (-) and ${other.file}:${other.startLine}-${other.endLine} (+):\n${diff}`
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary:
      errors.length === 0
        ? `exact match across ${SEVERITY_SCALE_TARGETS.length} files`
        : null,
  };
}

/**
 * Run all 5 repository consistency checks against repoRoot.
 */
function checkRepo(repoRoot) {
  const checks = [
    { name: 'manifests', ...checkManifests(repoRoot) },
    { name: 'components', ...checkComponentFrontmatter(repoRoot) },
    { name: 'evals', ...checkEvals(repoRoot) },
    { name: 'readme', ...checkReadmeRoster(repoRoot) },
    { name: 'severity-scale', ...checkSeverityScale(repoRoot) },
  ];

  const errors = [];
  for (const c of checks) {
    for (const err of c.errors) {
      errors.push({ check: c.name, message: err });
    }
  }

  return {
    ok: errors.length === 0,
    checks,
    errors,
  };
}

function printHelp() {
  console.log(`Usage:
  node scripts/check-repo.js [--repo <dir>] [--json] [--help]

Checks:
  1. manifests      .claude-plugin/plugin.json & marketplace.json JSON, version sync, source "./"
  2. components     YAML frontmatter (name, description) & name-path parity for agents & skills
  3. evals          prompt.md & graders/*.md frontmatter + evals/README.md table parity
  4. readme         README.md Agents/Skills tables, counts, and Directory Structure tree parity
  5. severity-scale Verbatim Severity Scale block across pr-description, code-reviewer, ci/reviewer
`);
}

function main(argv) {
  let repoRoot = path.resolve(__dirname, '..');
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      return 0;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--repo') {
      if (i + 1 >= argv.length) {
        console.error('Error: --repo requires a directory path');
        return 2;
      }
      repoRoot = path.resolve(argv[++i]);
    } else {
      console.error(`Error: unknown argument ${arg}`);
      return 2;
    }
  }

  if (!fs.existsSync(repoRoot) || !fs.statSync(repoRoot).isDirectory()) {
    console.error(`Error: repository directory not found: ${repoRoot}`);
    return 2;
  }

  const res = checkRepo(repoRoot);

  if (json) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.ok) {
    console.log(`OK: repo consistency checks passed (${res.checks.length}/${res.checks.length})`);
    for (const c of res.checks) {
      console.log(`  - ${c.name}: ${c.summary}`);
    }
  } else {
    const failedChecks = res.checks.filter((c) => !c.ok).length;
    console.error(
      `FAIL: repo consistency check found ${res.errors.length} error(s) across ${failedChecks}/${res.checks.length} check(s):`
    );
    for (const err of res.errors) {
      const indented = err.message.split('\n').join('\n    ');
      console.error(`  [${err.check}] ${indented}`);
    }
  }

  return res.ok ? 0 : 1;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  SEVERITY_SCALE_TARGETS,
  IGNORED_EVAL_DIRS,
  parseFrontmatter,
  diffLines,
  checkManifests,
  checkComponentFrontmatter,
  checkEvals,
  checkReadmeRoster,
  checkSeverityScale,
  checkRepo,
  main,
};
