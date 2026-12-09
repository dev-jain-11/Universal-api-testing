import { formatPath, type PathSegments } from '@uatp/comparison-engine';

export interface JsonLine {
  indent: number;
  text: string;
  highlighted: boolean;
}

const MAX_LINES = 5000;

/**
 * Pretty-prints JSON into lines, marking lines whose path (or an ancestor path) differs.
 * Paths are produced by the same formatter as the comparison engine, so they line up exactly.
 */
export function jsonToLines(value: unknown, highlights: ReadonlySet<string>): { lines: JsonLine[]; truncated: boolean } {
  const lines: JsonLine[] = [];
  let truncated = false;

  const visit = (v: unknown, path: PathSegments, label: string, indent: number, comma: boolean, inherited: boolean) => {
    if (lines.length >= MAX_LINES) {
      truncated = true;
      return;
    }
    const highlighted = inherited || highlights.has(formatPath(path));
    const tail = comma ? ',' : '';
    const push = (text: string) => lines.push({ indent, text, highlighted });

    if (Array.isArray(v) || (v !== null && typeof v === 'object')) {
      const isArray = Array.isArray(v);
      const entries: Array<[string | number, unknown]> = isArray ? v.map((x, i) => [i, x]) : Object.entries(v as Record<string, unknown>);
      const [open, close] = isArray ? ['[', ']'] : ['{', '}'];
      if (entries.length === 0) return push(`${label}${open}${close}${tail}`);
      push(`${label}${open}`);
      entries.forEach(([k, child], i) => {
        visit(child, [...path, k], isArray ? '' : `${JSON.stringify(k)}: `, indent + 1, i < entries.length - 1, highlighted);
      });
      lines.push({ indent, text: `${close}${tail}`, highlighted });
      return;
    }
    push(`${label}${JSON.stringify(v)}${tail}`);
  };

  visit(value, [], '', 0, false, false);
  return { lines, truncated };
}
