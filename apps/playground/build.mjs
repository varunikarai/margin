/**
 * Build the playground into one self-contained file, dist/index.html: the
 * engine, the demo plant and the page script inlined, so it opens from disk
 * or from any static host with no server and no network calls.
 *
 *   node build.mjs            build once
 *   node build.mjs --serve    build, rebuild on change, serve on http://localhost:5180
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const HERE = dirname(fileURLToPath(import.meta.url));

const OPTIONS = {
  entryPoints: [join(HERE, "src/main.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  legalComments: "none",
  write: false,
  logLevel: "warning",
};

/** Put the CSS and the bundle into the page template. */
export async function assemble(js) {
  const [template, css] = await Promise.all([
    readFile(join(HERE, "src/index.html"), "utf8"),
    readFile(join(HERE, "src/style.css"), "utf8"),
  ]);
  // A "</script" inside the bundle would end the inline script early.
  const safeJs = js.replace(/<\/script/gi, "<\\/script");
  // Function replacers: a "$" in the bundle must not be read as a replacement pattern.
  return template.replace("/*__CSS__*/", () => css).replace("//__JS__", () => safeJs);
}

/** Build to `outDir` (default dist/) and return the path and size of the page. */
export async function build(outDir = join(HERE, "dist")) {
  const result = await esbuild.build(OPTIONS);
  const js = result.outputFiles[0].text;
  const html = await assemble(js);
  await mkdir(outDir, { recursive: true });
  const file = join(outDir, "index.html");
  await writeFile(file, html);
  return { file, bytes: Buffer.byteLength(html), jsBytes: Buffer.byteLength(js) };
}

async function serve() {
  const port = Number(process.env.PORT ?? 5180);
  const outDir = join(HERE, "dist");
  const ctx = await esbuild.context({
    ...OPTIONS,
    plugins: [
      {
        name: "assemble",
        setup(b) {
          b.onEnd(async (r) => {
            if (r.errors.length || !r.outputFiles?.[0]) return;
            await mkdir(outDir, { recursive: true });
            await writeFile(join(outDir, "index.html"), await assemble(r.outputFiles[0].text));
            console.log(`rebuilt ${new Date().toLocaleTimeString()}`);
          });
        },
      },
    ],
  });
  await ctx.watch();
  createServer(async (req, res) => {
    try {
      const html = await readFile(join(outDir, "index.html"));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(html);
    } catch {
      res.writeHead(503).end("building…");
    }
  }).listen(port, "127.0.0.1", () => console.log(`Margin playground on http://localhost:${port}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--serve")) await serve();
  else {
    const { file, bytes, jsBytes } = await build();
    console.log(`${file}: ${(bytes / 1024).toFixed(1)} KiB (script ${(jsBytes / 1024).toFixed(1)} KiB)`);
  }
}
