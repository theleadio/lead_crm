// Mount points for the website's shared header and footer. The CRM does not draw
// them: the Astro site replaces each element with its own header and footer
// component, so they always match thelead.io. Pages render fine without Astro
// (the elements are empty and invisible).
//
//   <div id="lead-site-header" data-variant="full|logo"></div>   first thing in <body>
//   <div id="lead-site-footer"></div>                             last thing in <body>
//
// data-variant is "logo" on the payment (checkout) step: logo only, no menu or
// Register button. Every other step is "full".
export type ChromeVariant = "full" | "logo";

export const variantFor = (
  pageKind: "page" | "checkout" | "thank_you",
): ChromeVariant => (pageKind === "checkout" ? "logo" : "full");

export function addChromeMounts(
  html: string,
  variant: ChromeVariant,
  opts: { header?: boolean } = {},
): string {
  // A document that places its own mounts (a framed whole page, which keeps
  // the header above its frame) gets no second pair.
  if (html.includes('id="lead-site-footer"')) return html;
  // header: false for a whole-page design with its own top bar.
  const header =
    opts.header === false
      ? ""
      : `<div id="lead-site-header" data-variant="${variant}"></div>`;
  const footer = `<div id="lead-site-footer"></div>`;
  let out = html;
  const open = /<body\b[^>]*>/i.exec(out);
  out = open
    ? out.slice(0, open.index + open[0].length) +
      header +
      out.slice(open.index + open[0].length)
    : header + out;
  const close = out.toLowerCase().lastIndexOf("</body>");
  return close >= 0
    ? out.slice(0, close) + footer + out.slice(close)
    : out + footer;
}
