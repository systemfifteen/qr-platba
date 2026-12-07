// Build: esbuild zbalí appku, pdf.js sa kopíruje ako samostatné súbory (načíta sa až pri PDF).
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/pdfjs/wasm", { recursive: true });
cpSync("public", "dist", { recursive: true });

const r = await build({
  entryPoints: ["src/app.js"],
  bundle: true,
  minify: true,
  format: "esm",
  target: ["es2020"],
  outfile: "dist/app.js",
  legalComments: "eof",
  metafile: true,
  logLevel: "info",
});

const pdf = "node_modules/pdfjs-dist";
cpSync(`${pdf}/build/pdf.min.mjs`, "dist/pdfjs/pdf.min.mjs");
cpSync(`${pdf}/build/pdf.worker.min.mjs`, "dist/pdfjs/pdf.worker.min.mjs");
cpSync(`${pdf}/standard_fonts`, "dist/pdfjs/standard_fonts", { recursive: true });
for (const f of ["openjpeg.wasm", "openjpeg_nowasm_fallback.js", "jbig2.wasm", "jbig2_nowasm_fallback.js", "qcms_bg.wasm", "LICENSE_OPENJPEG", "LICENSE_JBIG2", "LICENSE_QCMS", "LICENSE_PDFJS_OPENJPEG", "LICENSE_PDFJS_JBIG2", "LICENSE_PDFJS_QCMS"]) {
  try { cpSync(`${pdf}/wasm/${f}`, `dist/pdfjs/wasm/${f}`); } catch { /* nepovinné */ }
}
cpSync(`${pdf}/LICENSE`, "dist/pdfjs/LICENSE");

// cache-busting: verzia podľa obsahu app.js a styles.css
const h = (f) => createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 10);
let html = readFileSync("dist/index.html", "utf8");
html = html.replace('src="/app.js"', `src="/app.js?v=${h("dist/app.js")}"`).replace('href="/styles.css"', `href="/styles.css?v=${h("dist/styles.css")}"`);
writeFileSync("dist/index.html", html);
console.log("dist hotový");
