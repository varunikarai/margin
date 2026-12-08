import { describe, expect, it } from "vitest";
import { DEMO_CHANGES } from "../backend/core/demo.ts";
import type { EquipmentHistory } from "../backend/core/graph.ts";
import { buildRecord } from "../backend/core/history.ts";
import { HISTORY_ROWS, type PackageInput, SIGN_OFF_ROLES, esc, link, packageBody, packageTitle } from "../backend/core/package.ts";
import { loadPlant } from "../backend/core/plant.ts";
import { checkRaw } from "../backend/core/run.ts";

const plant = loadPlant();
const demo = (slot: string) => structuredClone(DEMO_CHANGES.find((d) => d.slot === slot)!.change);
const AT = new Date("2026-12-04T09:30:00Z");

const graph: EquipmentHistory = {
  tag: "P-101",
  incidents: [
    {
      key: "MOC-19",
      summary: "Incident 2025-08-14: P-101 tripped on high discharge pressure",
      type: "Task",
      status: "Done",
      url: "https://site.atlassian.net/browse/MOC-19",
      date: "2025-08-14",
      why: ["linked", "names-tag"],
    },
  ],
  changes: [
    { key: "MOC-16", summary: "P-101: 260 mm impeller, vendor curve attached", type: "Task", status: "To Do", url: "https://site.atlassian.net/browse/MOC-16", date: "2026-12-01", why: ["names-tag"] },
  ],
  pages: [
    { title: "P-101 datasheet · Charge pump", url: "https://site.atlassian.net/wiki/spaces/PLANT/pages/1", kind: "confluence-page", updated: "2026-12-04" },
    { title: "MOC package · MOC-13", url: "https://site.atlassian.net/wiki/spaces/PLANT/pages/2", kind: "confluence-page" },
  ],
  failed: [],
  truncated: false,
};

function input(raw: unknown, over: Partial<PackageInput> = {}, key = "MOC-13"): PackageInput {
  const assessment = checkRaw(key, raw, plant, AT);
  const record = buildRecord({ id: `${key}:pkg`, issueKey: key, surface: "moc-package", actor: { accountId: "acc-1" }, raw, plant, assessment });
  const tag = (raw as { assetTag?: string } | undefined)?.assetTag;
  return {
    issue: { key, url: `https://site.atlassian.net/browse/${key}`, summary: "P-101: replace impeller 240 mm → 260 mm" },
    raw,
    equipment: plant.find((e) => e.tag === tag),
    assessment,
    record,
    history: [record],
    graph: { history: graph },
    requestedBy: { accountId: "acc-1" },
    ...over,
  };
}

/**
 * A small XML well-formedness check: every tag closes in order, every `&` starts
 * a known entity or a character reference, and no `<` sits inside text or an
 * attribute value. Enough to catch what would make Confluence refuse the page.
 */
function wellFormed(xml: string): string[] {
  const problems: string[] = [];
  const stack: string[] = [];
  const tag = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/y;
  let i = 0;
  while (i < xml.length) {
    const ch = xml[i]!;
    if (ch === "<") {
      tag.lastIndex = i;
      const m = tag.exec(xml);
      if (!m) {
        problems.push(`bad tag at ${i}: ${xml.slice(i, i + 40)}`);
        break;
      }
      const [, close, name, , self] = m;
      if (close) {
        const open = stack.pop();
        if (open !== name) problems.push(`</${name}> closes <${open}> at ${i}`);
      } else if (!self) {
        stack.push(name!);
      }
      for (const amp of m[3]!.matchAll(/&(?!(?:amp|lt|gt|quot|#39|#\d+);)/g)) problems.push(`bare & in attribute at ${i + (amp.index ?? 0)}`);
      i = tag.lastIndex;
      continue;
    }
    if (ch === "&" && !/^&(?:amp|lt|gt|quot|#39|#\d+);/.test(xml.slice(i, i + 8))) problems.push(`bare & at ${i}: ${xml.slice(i, i + 20)}`);
    if (ch === ">") problems.push(`bare > at ${i}`);
    i++;
  }
  if (stack.length) problems.push(`unclosed: ${stack.join(", ")}`);
  return problems;
}

/** The page as plain text, entities decoded, to read what a person sees. */
function text(xml: string): string {
  return xml
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

describe("the well-formedness checker", () => {
  it("accepts good markup and catches bad markup", () => {
    expect(wellFormed('<p>a &amp; b <a href="x?a=1&amp;b=2">x</a><br /></p>')).toEqual([]);
    expect(wellFormed("<p>a & b</p>")).not.toEqual([]);
    expect(wellFormed("<p><strong>x</p></strong>")).not.toEqual([]);
    expect(wellFormed("<p>x")).not.toEqual([]);
    expect(wellFormed('<a href="<x>">y</a>')).not.toEqual([]);
  });
});

describe("escaping", () => {
  it("escapes the five XML characters", () => {
    expect(esc(`<b> & "q" 'a'`)).toBe("&lt;b&gt; &amp; &quot;q&quot; &#39;a&#39;");
  });

  it("drops control characters XML cannot hold and keeps tabs and newlines", () => {
    expect(esc("a\u0000b\u0007c\u001Fd\te\nf")).toBe("abcd\te\nf");
  });

  it("renders null and undefined as empty text", () => {
    expect(esc(undefined)).toBe("");
    expect(esc(null)).toBe("");
  });

  it("links only http(s) URLs and escapes them", () => {
    expect(link("https://x.net/a?b=1&c=2", "A & B")).toBe('<a href="https://x.net/a?b=1&amp;c=2">A &amp; B</a>');
    expect(link("javascript:alert(1)", "x")).toBe("x");
    expect(link("data:text/html,<b>", "x")).toBe("x");
    expect(link("/relative", "x")).toBe("x");
    expect(link('https://x.net/"onmouseover="a', "x")).toBe("x");
    expect(link(undefined, "<x>")).toBe("&lt;x&gt;");
  });

  it("keeps markup typed into Jira out of the page", () => {
    const raw = demo("change-1") as { newSpec: Record<string, unknown> };
    raw.newSpec = { ...raw.newSpec, notes: `</td></tr></tbody></table><script>alert("x")</script> & <ac:structured-macro ac:name="html">` };
    const evil = '<img src=x onerror="alert(1)"> & ]]>';
    const h: EquipmentHistory = {
      ...graph,
      incidents: [{ ...graph.incidents[0]!, summary: evil, url: "javascript:alert(1)" }],
      pages: [{ title: evil, url: "https://x.net/p", kind: "remote-link", relationship: "<b>rel</b>" }],
      failed: [{ query: "q<1>", message: "m & <n>" }],
    };
    const body = packageBody(input(raw, { issue: { key: "MOC-13", url: "https://site.atlassian.net/browse/MOC-13", summary: evil }, graph: { history: h } }));
    expect(wellFormed(body)).toEqual([]);
    expect(body).not.toContain("<script");
    expect(body).not.toContain("<img");
    expect(body).not.toContain('ac:name="html"');
    expect(body).not.toContain("javascript:");
    expect(text(body)).toContain('<script>alert("x")</script>');
    expect(text(body)).toContain(evil);
  });

  it("writes a user mention only for a well-formed account id", () => {
    expect(packageBody(input(demo("change-1")))).toContain('<ri:user ri:account-id="acc-1" />');
    const bad = packageBody(input(demo("change-1"), { requestedBy: { accountId: '"><script>' } }));
    expect(bad).not.toContain("ri:user");
    expect(wellFormed(bad)).toEqual([]);
  });
});

describe("the MOC package for P-101 (BLOCK)", () => {
  const i = input(demo("change-1"));
  const body = packageBody(i);
  const t = text(body);

  it("is well-formed storage format", () => {
    expect(wellFormed(body)).toEqual([]);
  });

  it("opens with the verdict in a red panel and the next step", () => {
    expect(body.startsWith('<ac:structured-macro ac:name="warning">')).toBe(true);
    expect(t).toContain("BLOCK · approval refused");
    expect(t).toContain(i.assessment.headline);
    expect(t).toContain("Next: Do not approve.");
  });

  it("states that no language model wrote it", () => {
    expect(t).toContain("no language model wrote or computed any of it");
  });

  it("shows the change, old value from the plant record and the new value", () => {
    expect(t).toContain("P-101 · ");
    expect(t).toContain("Permanent");
    expect(t).toMatch(/Impeller diameter 240 mm 260 mm proposer/);
    expect(t).not.toContain("Approved until");
  });

  it("carries the verdict, approval and the record's full hashes", () => {
    expect(body).toContain('<ac:parameter ac:name="title">BLOCK</ac:parameter>');
    expect(t).toContain("Approval is refused");
    expect(t).toContain(i.record.changeHash);
    expect(t).toContain(i.record.plantHash);
    expect(t).toContain(i.record.engineVersion);
    expect(t).toContain("MOC-13:pkg");
    expect(t).toContain("2026-12-04 09:30 UTC");
  });

  it("lists every limit with the gauge's headroom and an EXCEEDED lozenge", () => {
    expect(i.assessment.limits.length).toBeGreaterThan(0);
    for (const l of i.assessment.limits) {
      expect(t).toContain(`${l.value.toFixed(2)} ${l.unit}`);
      expect(t).toContain(`${l.limit.toFixed(2)} ${l.unit}`);
    }
    expect(t).toMatch(/over by \d+\.\d\d barg/);
    expect(body).toContain('<ac:parameter ac:name="title">EXCEEDED</ac:parameter>');
  });

  it("gives every check its arithmetic word for word, formula version and estimate flag", () => {
    for (const c of i.assessment.checks) {
      expect(t).toContain(`${c.checkId} · `);
      if (c.formulaVersion) expect(t).toContain(`formula ${c.formulaVersion}`);
      for (const step of c.arithmetic) expect(body).toContain(`<li><code>${esc(step)}</code></li>`);
      for (const n of c.notes) expect(body).toContain(`<li>${esc(n)}</li>`);
    }
    const est = i.assessment.checks.filter((c) => c.estimate);
    expect(est.length).toBeGreaterThan(0);
    expect(t).toContain("uses an estimate");
  });

  it("includes the equipment history from the graph, without the package page itself", () => {
    expect(t).toContain("Equipment history · P-101");
    expect(body).toContain('<a href="https://site.atlassian.net/browse/MOC-19">MOC-19</a>');
    expect(t).toContain("Incidents (1)");
    expect(t).toContain("linked, names the equipment");
    expect(t).toContain("Other changes and work items (1)");
    expect(body).toContain('<a href="https://site.atlassian.net/wiki/spaces/PLANT/pages/1">P-101 datasheet · Charge pump</a>');
    expect(t).toContain("Datasheets and documents (1)");
    expect(body).not.toContain("pages/2");
  });

  it("lists the verdict history with short hashes and engine", () => {
    expect(t).toContain("6. Verdict history");
    expect(t).toContain("MOC package");
    expect(t).toContain(i.record.changeHash.slice(0, 12));
  });

  it("ends with an empty sign-off table, one row per role", () => {
    const sign = body.slice(body.indexOf("<h2>7. Sign-off</h2>"));
    for (const r of SIGN_OFF_ROLES) expect(sign).toContain(`<td><strong>${esc(r)}</strong></td><td></td><td></td><td></td><td></td>`);
    expect(t).toContain("it never approves one");
  });

  it("is deterministic: the same input gives the same page", () => {
    expect(packageBody(input(demo("change-1")))).toBe(body);
  });
});

describe("the MOC package for P-102 (NEEDS_MOC)", () => {
  const i = input(demo("change-2"), {}, "MOC-14");
  const body = packageBody(i);

  it("uses the blue panel, says approval may proceed and shows headroom", () => {
    expect(i.assessment.status).toBe("NEEDS_MOC");
    expect(body.startsWith('<ac:structured-macro ac:name="info">')).toBe(true);
    expect(text(body)).toContain("Approval may proceed");
    expect(text(body)).toMatch(/\d+\.\d\d barg headroom/);
    expect(body).toContain('<ac:parameter ac:name="title">WITHIN</ac:parameter>');
    expect(wellFormed(body)).toEqual([]);
  });
});

describe("other shapes of input", () => {
  it("prints a change field named constructor or toString under its own name, with nothing on record", () => {
    const raw = { assetTag: "P-101", newSpec: { constructor: { value: 1, unit: "m" }, toString: { value: 2, unit: "m" } } };
    const t = packageBody(input(raw));
    expect(t).not.toContain("native code");
    expect(t).not.toContain("function");
    expect(t).toMatch(/<td>constructor<\/td><td>[^<]*<\/td><td><strong>1 m<\/strong>/);
    expect(t).toMatch(/<td>toString<\/td><td>[^<]*<\/td><td><strong>2 m<\/strong>/);
  });

  it("a temporary change shows its end date", () => {
    const t = text(packageBody(input(demo("change-5"), {}, "MOC-17")));
    expect(t).toContain("Temporary");
    expect(t).toContain("Approved until 2026-12-01");
    expect(t).toContain("temporary hose bypass around E-101");
    expect(t).toContain("The change sets no design values.");
  });

  it("a vendor value names its source", () => {
    expect(text(packageBody(input(demo("change-4"), {}, "MOC-16")))).toMatch(/Shutoff head .* 100 m vendor curve/);
  });

  it("no change recorded: NEEDS_DATA, says so, still well-formed", () => {
    const body = packageBody(input(undefined, { equipment: undefined }));
    const t = text(body);
    expect(body.startsWith('<ac:structured-macro ac:name="note">')).toBe(true);
    expect(t).toContain("No change is recorded on this work item.");
    expect(t).toContain("not run (input could not be read)");
    expect(t).toContain("No check compared a value with a design limit");
    expect(wellFormed(body)).toEqual([]);
  });

  it("a change that does not parse is described, not dropped", () => {
    const t = text(packageBody(input({ assetTag: "P-101", newSpec: {} }, { equipment: undefined })));
    expect(t).toContain("The recorded change could not be read: P-101 permanent.");
  });

  it("equipment missing from the register is said plainly", () => {
    const t = text(packageBody(input({ assetTag: "X-9", newSpec: { speed: { value: 1, unit: "rpm" } } })));
    expect(t).toContain("X-9 (not in the plant register)");
  });

  it("a graph that could not be read is a notice, not an empty history", () => {
    const t = text(packageBody(input(demo("change-1"), { graph: { error: "HTTP 403" } })));
    expect(t).toContain("could not be read from the Teamwork Graph: HTTP 403.");
    expect(t).not.toContain("Incidents (");
  });

  it("a partly read graph lists what failed and says when it was cut short", () => {
    const t = text(packageBody(input(demo("change-1"), { graph: { history: { ...graph, failed: [{ query: "remote links", message: "timeout" }], truncated: true } } })));
    expect(t).toContain("remote links: timeout");
    expect(t).toContain("the first results are shown");
  });

  it("an empty graph says none recorded", () => {
    const t = text(packageBody(input(demo("change-1"), { graph: { history: { ...graph, incidents: [], changes: [], pages: [] } } })));
    expect(t).toContain("Incidents (0) None recorded.");
    expect(t).toContain("Datasheets and documents (0) None linked.");
  });

  it("shows at most HISTORY_ROWS runs and counts the rest", () => {
    const base = input(demo("change-1"));
    const many = Array.from({ length: HISTORY_ROWS + 3 }, (_, n) => ({ ...base.record, id: `r${n}` }));
    const t = text(packageBody({ ...base, history: many }));
    expect(t).toContain("3 earlier runs in the Margin panel.");
    const one = Array.from({ length: HISTORY_ROWS + 1 }, (_, n) => ({ ...base.record, id: `r${n}` }));
    expect(text(packageBody({ ...base, history: one }))).toContain("1 earlier run in the Margin panel.");
  });

  it("titles one page per work item", () => {
    expect(packageTitle("MOC-13")).toBe("MOC package · MOC-13");
    expect(packageTitle("MOC-13")).not.toBe(packageTitle("MOC-14"));
  });
});
