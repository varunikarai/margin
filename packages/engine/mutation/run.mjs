/**
 * Mutation test: plant one small bug at a time and see whether the tests
 * notice. A bug nothing notices is a "survivor".
 *
 *   npm run mutation                  # the engine (packages/engine/src)
 *   npm run mutation -- --gate        # the approval gate (the files in GATE below)
 *   npm run mutation -- c2 relief     # only files whose name contains these; writes nothing
 *   MUTATION_WORKERS=3 npm run mutation   # fewer at once (default: all cores but two), slower and cooler
 *
 * The engine is tested in the two stages CI runs on every PR: its own tests,
 * then, for a bug they miss, the differentials against the independent Python
 * verifiers. The gate is tested with the Forge app's tests and the red team.
 * A full run writes survivors-engine.json or survivors-gate.json here;
 * docs/MEASURED.md has the counts and what the survivors are.
 *
 * Nothing in the checkout is edited: each worker runs on its own temporary
 * copy. Needs `npm ci` at the root (TypeScript and Vitest, already used by
 * the engine) and a Python with verification/requirements.txt: `.venv` at the
 * root, or the PYTHON variable. No mutation framework.
 *
 * What is mutated: comparisons, && and ||, arithmetic, !, if and ?:
 * conditions (forced true and false), numbers, booleans and the four
 * statuses. What is not: text, notes, citations, display formatting and the
 * workflow diagram's layout, which the tests pin only where they are a rule.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const SRC = join(ROOT, "packages", "engine", "src");
const FORGE = join(ROOT, "apps", "forge", "backend");
/** What decides whether Jira lets an approval or a close through, from the event to the answer. */
const GATE = ["validator.ts", "closeValidator.ts", "check.ts", "approved.ts", "ledger.ts", "core/ledger.ts", "core/run.ts", "core/change.ts", "core/verdict.ts", "core/together.ts", "core/mocWorkflow.ts"];
/** Site setup, not the gate. */
const NOT_GATE = ["test/moc-setup.test.ts", "test/setup.test.ts", "test/register-admin.test.ts", "test/register-guard.test.ts", "test/register-history.test.ts"];
const TIMEOUT_MS = 180_000;
const PYTHON = process.env.PYTHON ?? join(ROOT, ".venv", "bin", "python");
const K = ts.SyntaxKind;

const SWAP = new Map([
  [K.LessThanToken, ["<=", ">="]], [K.LessThanEqualsToken, ["<", ">"]],
  [K.GreaterThanToken, [">=", "<="]], [K.GreaterThanEqualsToken, [">", "<"]],
  [K.EqualsEqualsEqualsToken, ["!=="]], [K.ExclamationEqualsEqualsToken, ["==="]],
  [K.AmpersandAmpersandToken, ["||"]], [K.BarBarToken, ["&&"]],
  [K.PlusToken, ["-"]], [K.MinusToken, ["+"]], [K.AsteriskToken, ["/"]], [K.SlashToken, ["*"]],
]);
const STATUS = { BLOCK: "PASS", NEEDS_DATA: "PASS", NEEDS_MOC: "PASS", PASS: "BLOCK" };

const isText = (n) => ts.isStringLiteral(n) || ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n)
  || (ts.isBinaryExpression(n) && (isText(n.left) || isText(n.right)));
/** Inside a message or a formatting call, where a change alters text only. */
const DISPLAY = /^(toFixed|toExponential|toPrecision|fmt|fmtDelta|push|map|join)$/;
function inText(n) {
  for (let p = n.parent, c = n; p; c = p, p = p.parent) {
    if (ts.isTemplateSpan(p)) return true;
    if (ts.isNewExpression(p) && /Error$/.test(p.expression.getText())) return true;
    if (ts.isCallExpression(p) && p.expression !== c) {
      const f = ts.isPropertyAccessExpression(p.expression) ? p.expression.name.text : p.expression.getText();
      if (DISPLAY.test(f)) return true;
    }
    if (ts.isVariableDeclaration(p) && /(Text|Part|CITATIONS|FORMULA|_VERSION)$/.test(p.name.getText())) return true;
    if (ts.isPropertyAssignment(p) && /^(notes?|line|arithmetic|citations|title|layout|startPointLayout)$/.test(p.name.getText())) return true;
    if (ts.isStatement(p)) return false;
  }
  return false;
}

function mutantsOf(file) {
  const text = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out = [];
  const add = (node, to, what) => {
    const start = node.getStart(sf);
    const from = text.slice(start, node.end);
    if (from === to) return;
    const line = sf.getLineAndCharacterOfPosition(start).line + 1;
    out.push({ file: relative(ROOT, file), line, what, start, end: node.end, from: from.replace(/\s+/g, " ").slice(0, 90), to });
  };
  const visit = (n) => {
    if (ts.isImportDeclaration(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    if (!inText(n)) {
      if (ts.isBinaryExpression(n) && SWAP.has(n.operatorToken.kind) && !isText(n)) for (const to of SWAP.get(n.operatorToken.kind)) add(n.operatorToken, to, "operator");
      if (ts.isPrefixUnaryExpression(n) && n.operator === K.ExclamationToken) add(n, `(${n.operand.getText(sf)})`, "negation");
      if (ts.isIfStatement(n)) for (const v of ["true", "false"]) add(n.expression, v, "condition");
      if (ts.isConditionalExpression(n) && !isText(n.whenTrue) && !isText(n.whenFalse)) for (const v of ["true", "false"]) add(n.condition, v, "condition");
      if (ts.isNumericLiteral(n)) add(n, n.text === "0" ? "1" : `(${n.text} * 1.01)`, "number");
      if (n.kind === K.TrueKeyword) add(n, "false", "boolean");
      if (n.kind === K.FalseKeyword) add(n, "true", "boolean");
      if (ts.isStringLiteral(n) && STATUS[n.text]) add(n, `"${STATUS[n.text]}"`, "status");
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** True when the command exits 0. A hang counts as noticed. */
function passes(cmd, args, cwd) {
  return new Promise((done) => {
    const env = { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}`, PYTHONDONTWRITEBYTECODE: "1" };
    const p = spawn(cmd, args, { cwd, env, stdio: "ignore" });
    const t = setTimeout(() => p.kill("SIGKILL"), TIMEOUT_MS);
    p.on("error", () => { clearTimeout(t); done(false); });
    p.on("close", (code) => { clearTimeout(t); done(code === 0); });
  });
}
/** The long test timeout keeps a test that is only slow (every core is busy here) from counting as one that noticed. */
const VITEST = [join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--bail", "1", "--reporter", "dot", "--testTimeout", "60000"];
const engineTests = (dir) => passes(process.execPath, VITEST, join(dir, "packages", "engine"));
const gateTests = (dir) => passes(process.execPath, [...VITEST, ...NOT_GATE.flatMap((f) => ["--exclude", f])], join(dir, "apps", "forge"));
/** The differentials that can notice a bug in a file: a check's own and the ones built on it; every one for a shared file. */
const BUILT_ON = { c1: ["c1"], c2: ["c2", "c5", "joint"], c3: ["c3", "joint"], c4: ["c4"], c5: ["c5", "joint"], relief: ["c2", "c5", "joint"], c6: ["c6", "joint"], joint: ["joint"], magnitude: ["magnitude"] };
const DIFFERENTIALS = readdirSync(join(ROOT, "verification")).filter((f) => /^test_.*differential\.py$|^test_magnitude\.py$/.test(f));
function differentialsFor(file) {
  const own = BUILT_ON[basename(file, ".ts").split("-")[0]];
  return DIFFERENTIALS.filter((f) => !own || own.some((o) => f.startsWith(`test_${o}`))).map((f) => join("verification", f));
}
const verifierTests = (dir, files) => passes(PYTHON, ["-m", "pytest", "-x", "-q", "-p", "no:cacheprovider", ...files], dir);

const gate = process.argv.includes("--gate");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const files = (gate ? GATE.map((f) => join(FORGE, f)) : readdirSync(SRC, { recursive: true }).map(String).filter((f) => f.endsWith(".ts") && f !== "contracts.ts").map((f) => join(SRC, f)).sort())
  .filter((f) => only.length === 0 || only.some((o) => relative(ROOT, f).includes(o)));
const firstTests = gate ? gateTests : engineTests;
/** Every file git knows or would add: what a fresh clone with your edits holds. */
const CHECKOUT = spawnSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).stdout.split("\n").filter((f) => f && existsSync(join(ROOT, f)));
const all = files.flatMap(mutantsOf);
const queue = all.map((m, i) => ({ ...m, i }));
const survivors = [];
const row = (m) => `${m.file}:${m.line}  ${m.what}: ${m.from}  →  ${m.to}`;
let done = 0;
let missedFirst = 0;

/**
 * The installed packages, shared with the copy, except Margin's own: those
 * must load from the copy, or a planted bug in the engine would never run.
 */
function linkModules(dir) {
  const from = join(ROOT, "node_modules");
  const to = join(dir, "node_modules");
  mkdirSync(to);
  for (const d of readdirSync(from)) if (d !== "@margin") symlinkSync(join(from, d), join(to, d));
  mkdirSync(join(to, "@margin"));
  for (const d of readdirSync(join(from, "@margin"))) symlinkSync(join(dir, relative(ROOT, realpathSync(join(from, "@margin", d)))), join(to, "@margin", d));
  const own = join("apps", "forge", "node_modules");
  if (existsSync(join(ROOT, own))) symlinkSync(join(ROOT, own), join(dir, own));
}

async function worker() {
  const dir = mkdtempSync(join(tmpdir(), "margin-mutation-"));
  try {
    for (const f of CHECKOUT) cpSync(join(ROOT, f), join(dir, f));
    linkModules(dir);
    if (!(await firstTests(dir))) throw new Error("the tests fail before any mutation");
    if (!gate && !(await verifierTests(dir, DIFFERENTIALS.map((f) => join("verification", f))))) throw new Error(`the differential tests fail before any mutation (${PYTHON})`);
    for (let m = queue.shift(); m; m = queue.shift()) {
      const path = join(dir, m.file);
      const text = readFileSync(path, "utf8");
      writeFileSync(path, text.slice(0, m.start) + m.to + text.slice(m.end));
      if (await firstTests(dir)) {
        missedFirst++;
        if (gate || await verifierTests(dir, differentialsFor(m.file))) {
          survivors.push(m);
          console.error(row(m));
        }
      }
      writeFileSync(path, text);
      done++;
      if (done % 50 === 0) console.error(`${done}/${all.length}, ${survivors.length} survived`);
    }
  } finally {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
}

console.error(`${all.length} mutants in ${files.length} files`);
const WORKERS = Number(process.env.MUTATION_WORKERS) || Math.max(1, cpus().length - 2);
const ran = await Promise.allSettled(Array.from({ length: WORKERS }, worker));
const broken = ran.find((r) => r.status === "rejected");
if (broken) throw broken.reason;
survivors.sort((a, b) => a.i - b.i);
for (const m of survivors) console.log(row(m));
console.log(gate
  ? `the app's tests caught ${all.length - survivors.length} of ${all.length}`
  : `the engine's tests caught ${all.length - missedFirst} of ${all.length}; with the Python differentials ${all.length - survivors.length} of ${all.length}`);
if (only.length === 0) writeFileSync(join(HERE, `survivors-${gate ? "gate" : "engine"}.json`), JSON.stringify(survivors.map(({ file, line, what, from, to }) => ({ file, line, what, from, to })), null, 1) + "\n");
