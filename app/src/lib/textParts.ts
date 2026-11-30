// Plain text as people and Claude write it: the parts of an answer fenced as code, and which
// words typed or pasted in the composer become links.

/** Text in parts: what's between ``` fence lines is code, the rest is text. A fence not closed
 *  yet (an answer still coming in) runs to the end. The blank line next to a fence goes with
 *  it, since the code block is set apart already. */
export function fencedParts(text: string): { code: boolean; text: string }[] {
  const parts: { code: boolean; text: string }[] = [];
  let code = false;
  let lines: string[] = [];
  const flush = () => {
    let t = lines.join('\n');
    if (!code) t = t.replace(/^\n+|\n+$/g, '');
    if (t || code) parts.push({ code, text: t });
    lines = [];
  };
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      flush();
      code = !code;
      continue;
    }
    lines.push(line);
  }
  flush();
  return parts;
}

/** Whether a link found in typed or pasted text is made one: not an address whose name has a
 *  `=` in it (`smtp.mailfrom=ann@example.com`, `header.i=@example.com`), which is a header's
 *  text, not an address. */
export const autoLinks = (url: string): boolean => !/^(mailto:)?[^/@:]*=[^/@]*@/i.test(url);
