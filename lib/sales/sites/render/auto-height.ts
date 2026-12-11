// An HTML block set to "fit its content" tells the page how tall it is: its
// sandboxed frame cannot be measured from outside. runtime.js listens, and
// asks again in case the first message came before it was ready.
export const AUTO_HEIGHT = `(function(){function s(){parent.postMessage({lpHeight:Math.ceil(document.documentElement.getBoundingClientRect().height)},"*")}new ResizeObserver(s).observe(document.documentElement);addEventListener("message",s)})()`;

export const withAutoHeight = (html: string) =>
  `<style>body{margin:0;display:flow-root}</style>${html}<script>${AUTO_HEIGHT}</script>`;
