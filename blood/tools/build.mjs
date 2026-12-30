// Builds the Companion for release: node tools/build.mjs <output.exe>
//
// KLIPY_API_KEY, when set, becomes the app's key for GIF search. It is only ever written to a
// temporary copy of the sources, with a compiler cache of its own, so it can't end up in a commit.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const out = process.argv[2];
if (!out) {
  console.error("usage: node tools/build.mjs <output.exe>");
  process.exit(2);
}

const target = resolve(out);
const key = (process.env.KLIPY_API_KEY ?? "").trim();
if (key && !/^[A-Za-z0-9_-]+$/.test(key)) {
  console.error("KLIPY_API_KEY holds characters no KLIPY key has");
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), "wa-companion-"));
let code = 1;
try {
  const src = join(work, "src");
  cpSync(resolve(import.meta.dirname, ".."), src, { recursive: true });
  if (key) {
    const file = join(src, "klipy.blood");
    const empty = 'pub const APP_KEY: str = ""';
    const text = readFileSync(file, "utf8");
    if (text.split(empty).length !== 2) {
      throw new Error("klipy.blood has no empty APP_KEY to fill in");
    }
    writeFileSync(
      file,
      text.replace(empty, () => `${empty.slice(0, -1)}${key}"`),
    );
  } else {
    console.warn("KLIPY_API_KEY is not set: this build has no GIF search");
  }
  mkdirSync(dirname(target), { recursive: true });
  const env = { ...process.env };
  // The compiler has no use for the key, and its default CPU leaves out PCs without AVX2.
  delete env.KLIPY_API_KEY;
  env.BLOOD_CPU ??= "x86-64";
  const run = spawnSync(
    "blood",
    [
      "--db",
      join(work, "db"),
      "build",
      "companion.main",
      "--release",
      "-o",
      target,
    ],
    { cwd: src, env, stdio: "inherit" },
  );
  if (run.error) throw run.error;
  code = run.status ?? 1;
} catch (error) {
  console.error(error.message);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(code);
