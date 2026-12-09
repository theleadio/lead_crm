// Reads a published SalesProcess page (ai.thelead.io) into a plain tree:
// sections > rows > columns > elements | rows. Run it inside the page in a
// desktop-width browser and save the result as ../src/<slug>.json. Read only.
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- evaluated as an expression
async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let y = 0; y < document.body.scrollHeight; y += 500) {
    scrollTo(0, y);
    await sleep(100);
  }
  scrollTo(0, 0);
  await sleep(1500);

  const css = (e) => getComputedStyle(e);
  const cls = (e) => (typeof e.className === "string" ? e.className : "");
  const has = (e, c) => e.classList.contains(c);
  const src = (u) =>
    (u || "").replace(
      /^https:\/\/images\.leadconnectorhq\.com\/image\/[^h]*?u_(?=https)/,
      "",
    );
  const solid = (c) =>
    c && c !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(c) ? c : "";
  const bgOf = (e) => {
    for (const x of [e, e.firstElementChild].filter(Boolean)) {
      const s = css(x);
      const img = /^url\("(.+?)"\)/.exec(s.backgroundImage);
      if (img) return { image: src(img[1]), color: solid(s.backgroundColor) };
      if (solid(s.backgroundColor)) return { color: s.backgroundColor };
    }
    return {};
  };
  const boxOf = (e) => {
    const s = css(e);
    const border =
      parseFloat(s.borderTopWidth) || (s.boxShadow !== "none" ? 1 : 0);
    return {
      ...bgOf(e),
      ...(border ? { border: true, borderColor: s.borderTopColor } : {}),
      ...(parseFloat(s.borderTopLeftRadius)
        ? { radius: parseFloat(s.borderTopLeftRadius) }
        : {}),
    };
  };
  const device = (e) =>
    has(e, "desktop-only") ? "desktop" : has(e, "mobile-only") ? "mobile" : "";

  // Inline text only: b i u a br survive; block ends become line breaks.
  const rich = (root) => {
    const go = (n) => {
      if (n.nodeType === 3)
        return n.textContent
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
      if (n.nodeType !== 1 || css(n).display === "none") return "";
      const t = n.tagName;
      if (t === "BR") return "<br>";
      let inner = [...n.childNodes].map(go).join("");
      if (!inner.trim()) return /^(P|DIV)$/.test(t) ? "<br>" : inner;
      if (t === "A") {
        const h = n.getAttribute("href") || "";
        return /^(https:|mailto:|tel:)/.test(h)
          ? `<a href="${h.replace(/"/g, "%22")}">${inner}</a>`
          : inner;
      }
      if (t === "STRONG" || t === "B") return `<b>${inner}</b>`;
      if (t === "EM" || t === "I") return `<i>${inner}</i>`;
      if (t === "U") return `<u>${inner}</u>`;
      if (/^H[1-6]$/.test(t) && n !== root) return `<b>${inner}</b><br>`;
      // A span styled as its own line (headlines in hand-written blocks).
      return /^(P|DIV|H[1-6]|LI)$/.test(t) ||
        (n !== root && css(n).display === "block")
        ? inner + "<br>"
        : inner;
    };
    return go(root)
      .replace(/\s*\n\s*/g, " ")
      .replace(/(<br>\s*){3,}/g, "<br><br>")
      .replace(/^(\s|<br>)+|(\s|<br>)+$/g, "");
  };
  const styleOf = (e) => {
    const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) if (n.textContent.trim()) break;
    const s = css(n ? n.parentElement : e);
    const block = n ? n.parentElement.closest("p,h1,h2,h3,h4,h5,h6,li,div") : e;
    return {
      size: Math.round(parseFloat(s.fontSize)),
      weight: Number(s.fontWeight) || 400,
      color: s.color,
      align: css(block || e).textAlign,
    };
  };

  // ---- hand-written HTML blocks: read the layout from what is on screen --------
  const shown = (e) => {
    const s = css(e);
    if (s.display === "contents") return true;
    if (s.display === "none" || s.visibility === "hidden") return false;
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    return s.position !== "fixed" || (r.top < 10 && r.width > 600); // a top bar, not a floating bubble
  };
  const childrenOf = (e) =>
    [...e.children]
      .filter(
        (x) =>
          !/^(script|style|noscript|svg|template|canvas)$/i.test(x.tagName) &&
          shown(x),
      )
      .flatMap((x) => (css(x).display === "contents" ? childrenOf(x) : [x]));
  const paint = (e) => {
    const s = css(e);
    const url = /url\("(.+?)"\)/.exec(s.backgroundImage);
    const grad = /gradient\(.*?(rgba?\([^)]+\))/.exec(s.backgroundImage);
    const color =
      solid(s.backgroundColor) ||
      (grad && !/,\s*0\)$/.test(grad[1]) ? grad[1] : "");
    return {
      ...(color ? { color } : {}),
      ...(url ? { image: src(url[1]) } : {}),
    };
  };
  const frameOf = (e) => ({ ...boxOf(e), ...paint(e) });
  const inlineOnly = (e) =>
    [...e.querySelectorAll("*")].every(
      (x) =>
        x.tagName === "BR" ||
        (!/^(IMG|VIDEO|IFRAME|BUTTON|INPUT|SELECT)$/.test(x.tagName) &&
          (/^inline/.test(css(x).display) || /^(H[1-6]|P)$/.test(e.tagName)) &&
          !(x.tagName === "A" && solid(css(x).backgroundColor))),
    );
  const textItem = (e, html) => {
    const style = styleOf(e);
    const tag = e.tagName;
    const kind =
      /^H[12]$/.test(tag) || style.size >= 28
        ? "heading"
        : /^H[3-6]$/.test(tag) || (style.size >= 19 && style.weight >= 600)
          ? "sub-heading"
          : "paragraph";
    return { kind, box: {}, html, style };
  };
  const walkCode = (e) => {
    const tag = e.tagName;
    const r = e.getBoundingClientRect();
    const text = (e.innerText || "").trim();
    if (tag === "IMG")
      return r.width < 24 || r.height < 24
        ? []
        : [
            {
              kind: "image",
              box: {},
              src: src(e.currentSrc || e.src),
              alt: e.alt || "",
              width: Math.round(r.width),
              height: Math.round(r.height),
              link: "",
            },
          ];
    if (tag === "VIDEO" || tag === "IFRAME") {
      const u = e.currentSrc || e.src || e.querySelector("source")?.src || "";
      return u ? [{ kind: "custom-code", box: {}, iframes: [u] }] : [];
    }
    if (tag === "DETAILS") {
      const q = e.querySelector("summary");
      const rest = [...e.childNodes]
        .filter((n) => n !== q)
        .map((n) => n.textContent.trim())
        .join(" ")
        .trim();
      return q && rest
        ? [
            {
              kind: "faq",
              box: {},
              items: [
                [
                  q.textContent.replace(/[+▸▾−×]\s*$/, "").trim(),
                  rest.replace(/&/g, "&amp;").replace(/</g, "&lt;"),
                ],
              ],
            },
          ]
        : [];
    }
    // A question button above a folded answer.
    const [q, a] = e.children;
    if (
      e.children.length === 2 &&
      /faq|accordion|qa/i.test(cls(e) + cls(e.parentElement)) &&
      q.textContent.trim().length < 200 &&
      (!shown(a) || a.getBoundingClientRect().height < 4) &&
      a.textContent.trim()
    )
      return [
        {
          kind: "faq",
          box: {},
          items: [
            [
              q.textContent.replace(/[+▸▾−×]\s*$/, "").trim(),
              a.textContent.trim().replace(/&/g, "&amp;").replace(/</g, "&lt;"),
            ],
          ],
        },
      ];
    // A box holding nothing but in-page links is a menu.
    const anchors = [...e.querySelectorAll("a")].filter(shown);
    const bare = (x) => x.replace(/\s+/g, "").toLowerCase();
    if (
      anchors.length >= 3 &&
      anchors.every((x) => (x.getAttribute("href") || "").startsWith("#")) &&
      bare(text) === bare(anchors.map((x) => x.innerText).join(""))
    )
      return [
        {
          kind: "nav-menu",
          box: {},
          items: anchors.map((x) => [
            x.innerText.trim(),
            x.getAttribute("href"),
          ]),
        },
      ];
    const s = css(e);
    if (
      (tag === "A" || tag === "BUTTON") &&
      text &&
      text.length < 80 &&
      (solid(s.backgroundColor) ||
        /gradient/.test(s.backgroundImage) ||
        parseFloat(s.borderTopWidth))
    )
      return [
        {
          kind: "button",
          box: {},
          text: text.replace(/\s+/g, " "),
          sub: "",
          href: e.getAttribute("href") || "",
          bg: paint(e).color || "",
          fg: s.color,
          size: Math.round(parseFloat(s.fontSize)),
          align: css(e.parentElement).textAlign,
        },
      ];
    if (tag === "UL" || tag === "OL") {
      const li = childrenOf(e);
      if (li.length && li.every((x) => x.tagName === "LI" && inlineOnly(x)))
        return [
          {
            kind: "bullet-list",
            box: {},
            items: li.map(rich).filter(Boolean),
            style: styleOf(li[0]),
          },
        ];
    }
    const kids = childrenOf(e);
    let items = [];
    if (!kids.length || inlineOnly(e)) {
      const html = text ? rich(e) : "";
      items = html ? [textItem(e, html)] : [];
    } else {
      // Children that sit side by side become the columns of one row.
      const groups = [];
      let last = null;
      for (const k of kids) {
        const b = k.getBoundingClientRect();
        const flowing = !/absolute|fixed/.test(css(k).position);
        if (
          flowing &&
          last &&
          b.top < last.bottom - 4 &&
          b.left >= last.right - 4
        )
          groups[groups.length - 1].push(k);
        else groups.push([k]);
        if (flowing) last = b;
      }
      const loose = (n) =>
        n.nodeType === 3 && n.textContent.trim()
          ? [
              {
                kind: "paragraph",
                box: {},
                html: n.textContent
                  .trim()
                  .replace(/&/g, "&amp;")
                  .replace(/</g, "&lt;"),
                style: styleOf(e),
              },
            ]
          : [];
      items = [...e.childNodes]
        .filter((n) => n.nodeType === 3)
        .slice(0, 1)
        .flatMap(loose);
      for (const g of groups) {
        const cols = g
          .map((k) => ({
            kind: "col",
            width: Math.round(k.getBoundingClientRect().width),
            box: frameOf(k),
            children: walkCode(k),
          }))
          .filter((c) => c.children.length);
        if (cols.length > 1) items.push({ kind: "row", box: {}, cols });
        else if (cols.length) items.push(...cols[0].children);
      }
    }
    // A coloured or bordered box keeps its fill as a one-column card.
    const frame = frameOf(e);
    if (
      items.length &&
      (frame.color || frame.border) &&
      !items.every((i) => i.kind === "row")
    )
      return [
        {
          kind: "row",
          box: {},
          cols: [
            {
              kind: "col",
              width: Math.round(r.width),
              box: frame,
              children: items,
            },
          ],
        },
      ];
    return items;
  };
  const asRows = (items) => {
    const rows = [];
    let loose = [];
    const flush = () => {
      if (loose.length)
        rows.push({
          kind: "row",
          box: {},
          cols: [{ kind: "col", width: 0, box: {}, children: loose }],
        });
      loose = [];
    };
    for (const i of items) {
      if (i.kind !== "row") loose.push(i);
      else {
        flush();
        rows.push(i);
      }
    }
    flush();
    return rows;
  };
  const codeSections = (root) => {
    let node = root;
    let back = paint(node);
    while (childrenOf(node).length === 1) {
      node = childrenOf(node)[0];
      back = { ...back, ...paint(node) };
    }
    const full = node.getBoundingClientRect().width;
    const kids = childrenOf(node);
    const stacked = kids.every(
      (k) => k.getBoundingClientRect().width > full * 0.9,
    );
    return (stacked ? kids : [node])
      .map((k, i) => {
        // Look through wrappers to find the section's own colour and content width.
        let inner = k;
        let box = { ...back, ...paint(k) };
        while (
          childrenOf(inner).length === 1 &&
          !/^(H[1-6]|P|A|BUTTON)$/.test(childrenOf(inner)[0].tagName)
        ) {
          inner = childrenOf(inner)[0];
          if (inner.getBoundingClientRect().width > full * 0.95)
            box = { ...box, ...paint(inner) };
          else break;
        }
        const narrow = [k, ...k.querySelectorAll("div")].find(
          (x) => x.getBoundingClientRect().width < full - 40,
        );
        const items = walkCode(inner);
        return {
          id: k.id || `${root.id}-${i}`,
          box,
          ...(device(root) ? { device: device(root) } : {}),
          width: Math.round((narrow || k).getBoundingClientRect().width),
          rows: asRows(items),
        };
      })
      .filter((s) => s.rows.length);
  };

  const element = (e) => {
    const c = cls(e);
    const kind =
      (/\bc-(heading|sub-heading|paragraph|rich-text|image-slider|image|button|bullet-list|svg|custom-code|nav-menu|form|faq|number-counter|countdown|social-icons|divider|video|logo-showcase|image-feature|calendar|survey|map)\b/.exec(
        c,
      ) || [])[1];
    if (!kind) return null;
    const base = {
      kind,
      id: e.id,
      ...(device(e) ? { device: device(e) } : {}),
      box: boxOf(e),
    };
    if (css(e).display === "none" && !base.device) return null;
    if (/^(heading|sub-heading|paragraph|rich-text)$/.test(kind)) {
      const body = e.querySelector(".text-output, h1, h2, h3, p") || e;
      const html = rich(body);
      return html ? { ...base, html, style: styleOf(body) } : null;
    }
    if (kind === "bullet-list") {
      const items = [...e.querySelectorAll("li")].map(rich).filter(Boolean);
      return { ...base, items, style: styleOf(e.querySelector("li") || e) };
    }
    if (kind === "image") {
      const i = e.querySelector("img");
      if (!i) return null;
      const r = i.getBoundingClientRect();
      return {
        ...base,
        src: src(i.currentSrc || i.src),
        alt: i.alt || "",
        width: Math.round(r.width),
        height: Math.round(r.height),
        link: i.closest("a")?.href || "",
      };
    }
    if (kind === "button") {
      const b = e.querySelector("button, a") || e;
      const s = css(b);
      const main =
        e.querySelector(".main-heading-button, .button-main-text") || b;
      const sub = e.querySelector(".sub-heading-button, .button-sub-text");
      return {
        ...base,
        text: main.innerText.trim().split("\n")[0],
        sub: sub?.innerText.trim() || "",
        href: e.querySelector("a[href]")?.getAttribute("href") || "",
        bg: solid(s.backgroundColor),
        fg: css(main).color,
        size: Math.round(parseFloat(css(main).fontSize)),
        align: css(e).textAlign,
      };
    }
    if (kind === "svg") {
      const svg = e.querySelector("svg");
      return svg
        ? { ...base, height: Math.round(svg.getBoundingClientRect().height) }
        : null;
    }
    if (kind === "nav-menu") {
      const items = [...e.querySelectorAll("a")]
        .map((a) => [a.innerText.trim(), a.getAttribute("href") || ""])
        .filter(([t]) => t);
      return {
        ...base,
        items: [...new Map(items.map((i) => [i[0], i])).values()],
      };
    }
    if (kind === "faq") {
      const items = [
        ...e.querySelectorAll(".hl-faq-child, .faq-item, [class*='faq-child']"),
      ]
        .map((x) => {
          const q = x.querySelector("[class*='heading'], [class*='question']");
          const a = x.querySelector(
            "[class*='panel'], [class*='answer'], [class*='content']",
          );
          return q && a
            ? [q.textContent.trim(), rich(a) || a.textContent.trim()]
            : null;
        })
        .filter(Boolean);
      return {
        ...base,
        items: [...new Map(items.map((i) => [i[0], i])).values()],
        text: e.innerText,
      };
    }
    if (kind === "form") {
      const root = e.querySelector("iframe") ? null : e;
      const labels = root
        ? [...root.querySelectorAll("label, legend, .field-label")]
            .map((x) => x.innerText.trim())
            .filter(Boolean)
        : [];
      return {
        ...base,
        labels: [...new Set(labels)],
        button:
          root
            ?.querySelector("button[type=submit], button")
            ?.innerText.trim() || "",
        iframe: e.querySelector("iframe")?.src || "",
        title: root?.querySelector("h1,h2,h3")?.innerText.trim() || "",
      };
    }
    // The page keeps this block's own code (src/<slug>.blocks.json): only its place is needed.
    if (kind === "custom-code" && window.__keepCode) return base;
    if (
      kind === "custom-code" &&
      !e.querySelector("iframe") &&
      e.innerText.trim().length > 200
    )
      return { ...base, inner: codeSections(e) };
    // everything else (custom code, counters, social icons, countdowns, video): keep what a person sees
    const imgs = [
      ...new Set(
        [...e.querySelectorAll("img")]
          .map((i) => src(i.currentSrc || i.src))
          .filter(Boolean),
      ),
    ];
    return {
      ...base,
      text: e.innerText.replace(/\n{2,}/g, "\n").trim(),
      imgs,
      iframes: [...e.querySelectorAll("iframe, video")]
        .map((f) => f.src)
        .filter(Boolean),
      links: [...e.querySelectorAll("a[href^='http'], a[href^='mailto:']")].map(
        (a) => [a.innerText.trim(), a.href],
      ),
    };
  };

  // Direct structural children of a node, skipping GHL's wrapper divs.
  const kids = (node) => {
    const out = [];
    for (const ch of node.children) {
      if (has(ch, "c-row")) out.push(row(ch));
      else if (has(ch, "c-column")) out.push(column(ch));
      else if (has(ch, "c-wrapper") && !has(ch, "c-section")) {
        const el = element(ch);
        if (el) out.push(el);
      } else out.push(...kids(ch));
    }
    return out.filter(Boolean);
  };
  const column = (e) => ({
    kind: "col",
    width: Math.round(e.getBoundingClientRect().width),
    box: boxOf(e),
    ...(device(e) ? { device: device(e) } : {}),
    children: kids(e),
  });
  const row = (e) => {
    const children = kids(e);
    return {
      kind: "row",
      box: boxOf(e),
      ...(device(e) ? { device: device(e) } : {}),
      cols: children.filter((c) => c.kind === "col"),
    };
  };

  const sections = [
    ...document.querySelectorAll(
      ".preview-container .c-section, .hl_page-preview--content .c-section",
    ),
  ]
    .filter(
      (s) => !s.closest(".hl_page-popup, #nav-menu-popup, [class*='popup']"),
    )
    .map((s) => ({
      id: s.id.replace(/^section-/, ""),
      box: bgOf(s),
      ...(device(s) ? { device: device(s) } : {}),
      width: Math.round(
        (s.querySelector(".c-row") || s).getBoundingClientRect().width,
      ),
      rows: kids(s).filter((k) => k.kind === "row"),
    }));
  // A section that is mostly one hand-written block becomes that block's own
  // sections. In a section with real columns, the block is spliced into its column.
  const leaves = (n) =>
    n.cols || n.children ? (n.cols || n.children).flatMap(leaves) : [n];
  const whole = sections.flatMap((s) => {
    const all = s.rows.flatMap(leaves);
    if (!all.some((x) => x.inner)) return [s];
    if (all.filter((x) => !x.inner).length > 2) {
      const splice = (n) => {
        if (n.cols) n.cols.forEach(splice);
        if (n.children)
          n.children = n.children.flatMap((c) =>
            c.inner ? c.inner.flatMap((x) => x.rows) : [(splice(c), c)],
          );
      };
      s.rows.forEach(splice);
      return [s];
    }
    return all.flatMap(
      (x, i) => x.inner || [{ ...s, id: `${s.id}-${i}`, rows: asRows([x]) }],
    );
  });
  const meta = (n) =>
    document.querySelector(`meta[property="og:${n}"], meta[name="${n}"]`)
      ?.content || "";
  return {
    url: location.origin + location.pathname,
    capturedAt: new Date().toISOString(),
    title: document.title,
    description: meta("description"),
    image: meta("image"),
    font: css(document.querySelector(".c-paragraph p, .c-heading h1, body"))
      .fontFamily,
    sections: whole,
  };
};
