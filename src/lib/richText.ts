export interface RichTextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  script?: 'sup' | 'sub';
}

interface StyleState {
  bold: boolean;
  italic: boolean;
  script?: 'sup' | 'sub';
}

const WORD_CHAR_RE = /[A-Za-z0-9]/;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR_RE.test(ch);
}

function isWhitespace(ch: string | undefined): boolean {
  return ch !== undefined && /\s/.test(ch);
}

function pushRun(out: RichTextRun[], text: string, style: StyleState): void {
  if (!text) return;
  const prev = out[out.length - 1];
  if (
    prev &&
    prev.bold === style.bold &&
    prev.italic === style.italic &&
    prev.script === style.script
  ) {
    prev.text += text;
    return;
  }
  out.push({
    text,
    bold: style.bold,
    italic: style.italic,
    ...(style.script ? { script: style.script } : {}),
  });
}

/**
 * Find the matching closing delimiter for `marker` starting at `from`.
 * Skips backslash-escaped characters. Returns the index of the closing marker or -1.
 */
function findClosingMarker(
  input: string,
  from: number,
  marker: string,
  options?: { requireWordBoundaryAfter?: boolean; disallowSpacesInside?: boolean }
): number {
  const mLen = marker.length;
  for (let i = from; i <= input.length - mLen; i++) {
    if (input[i] === '\\' && i + 1 < input.length) {
      i++;
      continue;
    }
    if (options?.disallowSpacesInside && isWhitespace(input[i])) {
      return -1;
    }
    if (input.startsWith(marker, i)) {
      if (i === from) continue; // disallow empty spans like **** or ^^
      // Closing delimiter must not be immediately preceded by whitespace
      if (isWhitespace(input[i - 1])) continue;
      // Avoid matching '**' inside '***' when searching for '**'
      if (marker === '*' && (input[i + 1] === '*' || input[i - 1] === '*')) continue;
      if (marker === '_' && (input[i + 1] === '_' || input[i - 1] === '_')) continue;
      if (marker === '**' && input[i + 2] === '*') continue;
      if (marker === '__' && input[i + 2] === '_') continue;
      if (marker === '~' && (input[i + 1] === '~' || input[i - 1] === '~')) continue;
      if (options?.requireWordBoundaryAfter && isWordChar(input[i + mLen])) continue;
      return i;
    }
  }
  return -1;
}

function parseInto(input: string, style: StyleState, out: RichTextRun[]): void {
  let i = 0;
  let literalBuf = '';
  const flushLiteral = () => {
    if (literalBuf) {
      pushRun(out, literalBuf, style);
      literalBuf = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // Backslash escape for formatting characters
    if (ch === '\\' && i + 1 < input.length && '\\*_^~'.includes(input[i + 1])) {
      literalBuf += input[i + 1];
      i += 2;
      continue;
    }

    // ***bold italic*** or ___bold italic___
    if (
      (input.startsWith('***', i) || input.startsWith('___', i)) &&
      !isWhitespace(input[i + 3])
    ) {
      const marker = input.slice(i, i + 3);
      const isUnderscore = marker[0] === '_';
      const boundaryOk = !isUnderscore || !isWordChar(input[i - 1]);
      if (boundaryOk) {
        const closeIdx = findClosingMarker(input, i + 3, marker, {
          requireWordBoundaryAfter: isUnderscore,
        });
        if (closeIdx !== -1) {
          flushLiteral();
          parseInto(
            input.slice(i + 3, closeIdx),
            { ...style, bold: true, italic: true },
            out
          );
          i = closeIdx + 3;
          continue;
        }
      }
    }

    // **bold** or __bold__
    if (
      (input.startsWith('**', i) || input.startsWith('__', i)) &&
      !isWhitespace(input[i + 2])
    ) {
      const marker = input.slice(i, i + 2);
      const isUnderscore = marker[0] === '_';
      const boundaryOk = !isUnderscore || !isWordChar(input[i - 1]);
      if (boundaryOk) {
        const closeIdx = findClosingMarker(input, i + 2, marker, {
          requireWordBoundaryAfter: isUnderscore,
        });
        if (closeIdx !== -1) {
          flushLiteral();
          parseInto(input.slice(i + 2, closeIdx), { ...style, bold: true }, out);
          i = closeIdx + 2;
          continue;
        }
      }
    }

    // *italic*
    if (ch === '*' && input[i + 1] !== '*' && !isWhitespace(input[i + 1])) {
      const closeIdx = findClosingMarker(input, i + 1, '*');
      if (closeIdx !== -1) {
        flushLiteral();
        parseInto(input.slice(i + 1, closeIdx), { ...style, italic: true }, out);
        i = closeIdx + 1;
        continue;
      }
    }

    // _italic_ (with GFM intra-word protection so BJR_03_062 stays literal)
    if (
      ch === '_' &&
      input[i + 1] !== '_' &&
      !isWhitespace(input[i + 1]) &&
      !isWordChar(input[i - 1])
    ) {
      const closeIdx = findClosingMarker(input, i + 1, '_', {
        requireWordBoundaryAfter: true,
      });
      if (closeIdx !== -1) {
        flushLiteral();
        parseInto(input.slice(i + 1, closeIdx), { ...style, italic: true }, out);
        i = closeIdx + 1;
        continue;
      }
    }

    // ^superscript^ (no whitespace inside, e.g. 10^6^, Ca^2+^)
    if (ch === '^' && !style.script && !isWhitespace(input[i + 1])) {
      const closeIdx = findClosingMarker(input, i + 1, '^', {
        disallowSpacesInside: true,
      });
      if (closeIdx !== -1) {
        flushLiteral();
        parseInto(input.slice(i + 1, closeIdx), { ...style, script: 'sup' }, out);
        i = closeIdx + 1;
        continue;
      }
    }

    // ~subscript~ (ignore ~~ and whitespace ranges like "10 ~ 20")
    if (
      ch === '~' &&
      !style.script &&
      input[i + 1] !== '~' &&
      !isWhitespace(input[i + 1])
    ) {
      const closeIdx = findClosingMarker(input, i + 1, '~', {
        disallowSpacesInside: true,
      });
      if (closeIdx !== -1) {
        flushLiteral();
        parseInto(input.slice(i + 1, closeIdx), { ...style, script: 'sub' }, out);
        i = closeIdx + 1;
        continue;
      }
    }

    literalBuf += ch;
    i++;
  }

  flushLiteral();
}

/**
 * Parse a single caption/footer line with lightweight Markdown-style inline formatting:
 * - `**bold**` / `__bold__`
 * - `*italic*` / `_italic_` (underscores respect word boundaries so `BJR_03_062` stays literal)
 * - `***bold italic***` / `___bold italic___`
 * - `^superscript^` / `~subscript~`
 * - Backslash escapes: `\*`, `\_`, `\^`, `\~`, `\\`
 */
export function parseRichTextLine(
  line: string,
  baseStyle?: { bold?: boolean; italic?: boolean }
): RichTextRun[] {
  if (!line || !line.trim()) return [];
  const runs: RichTextRun[] = [];
  parseInto(
    line,
    { bold: Boolean(baseStyle?.bold), italic: Boolean(baseStyle?.italic) },
    runs
  );
  return runs;
}

export function plainTextFromRuns(runs: RichTextRun[]): string {
  return runs.map((r) => r.text).join('');
}

export function stripRichTextMarkup(line: string): string {
  return plainTextFromRuns(parseRichTextLine(line));
}
