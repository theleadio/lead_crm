// Pure pieces of the WATI template list, safe for the browser: the type, and
// the placeholder helpers. The server-side fetching lives in templates.ts.

export type WatiTemplate = {
  name: string;
  language: string;
  category: string;
  header: string | null;
  body: string;
  footer: string | null;
  // The variables to fill, in order: {{webinar}} gives "webinar", {{1}} "1".
  params: string[];
};

// {{name}} placeholders in a text, first-seen order, no repeats.
export function placeholders(text: string): string[] {
  const seen: string[] = [];
  for (const m of text.matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g))
    if (!seen.includes(m[1])) seen.push(m[1]);
  return seen;
}

// The text with each {{name}} replaced; a name with no value stays visible.
export function fillTemplate(
  text: string,
  values: Record<string, string>,
): string {
  return text.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (all, n: string) =>
    values[n]?.trim() ? values[n].trim() : all,
  );
}
