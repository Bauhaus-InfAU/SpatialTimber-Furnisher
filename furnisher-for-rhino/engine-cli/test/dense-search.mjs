// Bundles test/dense-search.ts into the system's
// temp folder and runs it: node test/dense-search.mjs

import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));

const rawMarkdownPlugin = {
  name: "raw-markdown",
  setup(b) {
    b.onResolve({ filter: /\.md\?raw$/ }, (args) => ({
      path: resolve(args.resolveDir, args.path.replace(/\?raw$/, "")),
      namespace: "raw-md",
    }));
    b.onLoad({ filter: /.*/, namespace: "raw-md" }, (args) => ({
      contents: readFileSync(args.path, "utf8"),
      loader: "text",
    }));
  },
};

const outfile = join(tmpdir(), "furnisher-dense-search-test.cjs");
await build({
  entryPoints: [resolve(here, "dense-search.ts")],
  bundle: true,
  platform: "node",
  target: "node18",
  format: "cjs",
  outfile,
  plugins: [rawMarkdownPlugin],
  loader: { ".json": "json" },
  logLevel: "warning",
});
const r = spawnSync("node", [outfile, resolve(here, "dense-search.ts")], { stdio: "inherit" });
process.exitCode = r.status ?? 1;
