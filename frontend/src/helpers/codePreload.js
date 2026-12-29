// Asks for code before the main bundle has arrived and can ask for it itself:
// the player page's own files on a direct visit, and the Ukrainian dictionary
// for whoever reads it. Used by vite.config.js; the script goes into index.html.

export const codePreloadScript = ({ player, ukrainian }) => `(function () {
  var files = location.pathname.indexOf("/player/") === 0 ? ${JSON.stringify(player)} : [];
  try {
    if (location.pathname.indexOf("/ua/") === 0 || (localStorage.getItem("lang") || sessionStorage.getItem("visitLanguage")) === "ua") {
      files = files.concat(${JSON.stringify(ukrainian)});
    }
  } catch (e) {
    // Storage can be refused; the page asks for the words itself then.
  }
  files.forEach(function (file) {
    var link = document.createElement("link");
    link.rel = "modulepreload";
    link.crossOrigin = "";
    link.href = "/" + file;
    document.head.appendChild(link);
  });
})();`;

const withImports = (bundle, chunk, seen = new Set()) => {
  if (!chunk || seen.has(chunk.fileName)) return seen;
  seen.add(chunk.fileName);
  chunk.imports.forEach((fileName) => withImports(bundle, bundle[fileName], seen));
  return seen;
};

// The files a lazily loaded module needs beyond those `entry` loads anyway.
export const ownChunks = (bundle, entry, module) => {
  const chunk = Object.values(bundle).find((item) =>
    item.type === "chunk" && item.facadeModuleId?.replace(/\\/g, "/").endsWith(module));
  if (!chunk) throw new Error(`code preload: ${module} has no chunk of its own in this build`);
  const loaded = withImports(bundle, entry);
  return [...withImports(bundle, chunk)].filter((fileName) => !loaded.has(fileName));
};
