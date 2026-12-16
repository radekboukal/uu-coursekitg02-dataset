import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { datasetFileStem, exportDataset } from "./export-coursekitg02-dataset.mjs";

const origin = "https://uuapp.plus4u.net";
const baseUri = origin + "/uu-coursekit-maing02/" + "a".repeat(32);
const dashboard = origin + "/uu-studyengine-maing01/" + "b".repeat(32) + "/course/dashboard?oid=" + "c".repeat(24);
const bid = "d".repeat(24);
const rts = "2026-12-01T10:00:00Z";

test("restricted branch uses only current question IDs referenced by lessons", async () => {
  const refs = Array.from({ length: 105 }, (_, i) => ({ type: "question", oid: String(i).padStart(24, "0") }));
  const fetchImpl = async ({ pathname, searchParams: params }) => {
    assert.equal(params.has("rts"), false);
    const page = (itemList) => Response.json({
      rts, itemList, pageInfo: { pageIndex: 0, pageSize: 100, total: itemList.length },
    });
    if (pathname.endsWith("/lesson/listByBid")) {
      return page([{ itemList: [...refs, refs[0], { type: "knowledgeCard", oid: bid }] }]);
    }
    if (!params.has("oidList[0]")) {
      return Response.json({ uuAppErrorMap: {
        "uu-coursekit-maing02/question/listByBid/notAuthorizedToListWithoutOidList": {},
      } }, { status: 403 });
    }
    const items = [];
    while (params.has("oidList[" + items.length + "]")) {
      items.push({ oid: params.get("oidList[" + items.length + "]"), type: "T08", correctAnswer: false });
    }
    assert.ok(items.length <= 100);
    return page(items);
  };
  const data = await exportDataset(baseUri + "?bid=" + bid, { authorization: "Bearer test", fetchImpl });
  assert.deepEqual(data.itemList.map(q => q.oid), refs.map(q => q.oid));
  assert.equal(data.source.scope, "lessons");
  assert.equal(data.source.rts, undefined);
});

test("dashboard and direct branch yield the same paginated questions", async () => {
  const fetchImpl = async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer test");
    const params = url.searchParams;
    if (url.pathname.endsWith("/studyMaterial/loadBasicDataByOid")) {
      assert.equal(params.get("oid"), "c".repeat(24));
      return Response.json({ data: { type: "uuCourseKit", baseUri, materialBid: bid } });
    }
    assert.equal(url.origin + url.pathname, baseUri + "/question/listByBid");
    assert.equal(params.get("bid"), bid);
    assert.equal(params.get("full"), "true");
    const pageIndex = Number(params.get("pageInfo.pageIndex"));
    assert.equal(params.get("rts"), pageIndex ? rts : null);
    return Response.json({
      rts, pageInfo: { pageIndex, pageSize: 1, total: 2 },
      itemList: [{ oid: String(pageIndex).repeat(24), type: "T08", task: { en: "True?" }, correctAnswer: false }],
    });
  };
  const options = { authorization: "Bearer test", fetchImpl };
  const data = await exportDataset(dashboard, options);
  const direct = await exportDataset(baseUri + "/branch?id=" + bid, options);
  assert.deepEqual(data.itemList, direct.itemList);
  assert.equal(data.itemList.length, 2);
  assert.equal(data.itemList[1].correctAnswer, false);
});

test("rejects foreign material URLs before forwarding authorization", async () => {
  let calls = 0;
  await assert.rejects(exportDataset(dashboard, {
    authorization: "Bearer test",
    fetchImpl: async () => {
      calls++;
      return Response.json({ data: { type: "uuCourseKit", baseUri: "https://example.org", materialBid: bid } });
    },
  }), /nepodporovanou/);
  assert.equal(calls, 1);
});

async function loadUserscript() {
  const window = { location: { origin }, addEventListener() {} };
  vm.runInNewContext(await readFile(new URL("./potapec-coursekitg02.user.js", import.meta.url), "utf8"), {
    window, URL, localStorage: { getItem() {} },
    document: {
      body: { appendChild() {} }, addEventListener() {},
      createElement: () => ({ style: {}, setAttribute() {}, append() {} }),
    },
  });
  return window.potapecG02;
}

test("same prompt and answer collapse even when distractors differ, conflicting answers stay visible", async () => {
  const api = await loadUserscript();
  const task = "What is electric power transmission?";
  const original = { type: "T02", name: "Original", task, answerList: ["A", "B", "C"] };
  const variant = { ...original, name: "H: Original", answerList: ["A", "B", "D"] };
  api.loadQuestions(JSON.stringify([original, variant]), "sample");
  assert.equal(api.questions.length, 2);
  assert.equal(api.findMatches(task).matches.length, 1);
  assert.doesNotMatch(api.buildAnswerHtml(task), /více shod/);
  api.loadQuestions(JSON.stringify([original, variant, { ...variant, answerList: ["B", "A"] }]), "sample");
  assert.equal(api.findMatches(task).matches.length, 2);
  assert.match(api.buildAnswerHtml(task), /více shod/);
});

test("userscript reads nested rich text, math, code and numbered blanks", async () => {
  const api = await loadUserscript();
  const task = '<Uu5RichTextBricks.Block style="<uu5json/>{}" uu5String="<uu5string/>Fill $1 here"/>';
  const math = '<Uu5RichTextBricks.Block uu5String="<uu5string/><Uu5MathBricks.Expression expression=\\"O(n)\\"/>"/>';
  const code = '<UU5.CodeKit.CodeViewer value="x > 0 && x < 2"/>';
  const question = { type: "T09", task: { en: task }, answerList: [[{ en: math }], [{ en: code }]] };
  api.loadQuestions(JSON.stringify({ itemList: [question] }), "sample");
  assert.equal(api.findMatches("Fill here").matches.length, 1);
  assert.equal(api.findMatches("Fill $1 here").matches.length, 1);
  assert.match(api.formatAnswer(question, "en"), /O\(n\).*x &gt; 0 &amp;&amp; x &lt; 2/);
});

test("course filenames preserve Unicode and avoid invalid Windows and macOS paths", () => {
  const stem = name => datasetFileStem({ studyEngine: { name }, awid: "abc", bid });
  assert.equal(stem("  Český kurz: A/B ... "), "Český kurz_ A_B");
  assert.equal(stem('a<>:"/\\|?*\x01b'), "a_b");
  assert.equal(stem("NUL"), "_NUL");
  assert.equal(stem("com1.txt"), "_com1.txt");
  assert.equal(stem(".."), `coursekitg02-abc-${bid}`);
  assert.equal(stem("🚀".repeat(90)), "🚀".repeat(55));
});

test("CLI resolves login beside the exporter and wizard saves separate exports", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "coursekit test "));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, "tools"));
  const script = join(cwd, "tools", "export.mjs");
  await copyFile(new URL("./export-coursekitg02-dataset.mjs", import.meta.url), script);
  await writeFile(join(cwd, "tools", "plus4u-login.mjs"), 'export function getToken() { return "default"; }');
  await writeFile(join(cwd, "custom.mjs"), 'export function getToken() { return "custom"; }');
  await writeFile(join(cwd, "mock.mjs"), `
    globalThis.fetch = async (url, { headers }) => {
      if (headers.Authorization !== "Bearer " + process.env.EXPECTED) throw Error("wrong token");
      if (url.pathname.endsWith("/studyMaterial/loadBasicDataByOid")) {
        return Response.json({ data: {
          type: "uuCourseKit", baseUri: "${baseUri}", materialBid: "${bid}", name: "Český kurz: A/B"
        } });
      }
      return Response.json({
        itemList: [{ oid: "a".repeat(24), type: "T01" }],
        pageInfo: { pageIndex: 0, pageSize: 100, total: 1 }
      });
    };
  `);
  const uri = baseUri + "?view=detail&bid=" + bid;
  function run(args, expected = "default", token = "", input = "") {
    const result = spawnSync(process.execPath, ["--import", "./mock.mjs", script, ...args], {
      cwd, input, encoding: "utf8", timeout: 10000,
      env: { ...process.env, UU_COURSEKIT_TOKEN: token, EXPECTED: expected },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Počet otázek: 1/);
  }
  run([uri]);
  run([uri, "--plus4u-login", "", "--out", "empty.json"]);
  run([uri, "--plus4u-login", "--out", "bare.json"]);
  run(["--plus4u-login", uri, "--out", "first.json"]);
  run([uri, "--plus4u-login", "./custom.mjs", "--out", "custom.json"], "custom");
  run([uri, "--plus4u-login", "./missing.mjs", "--out", "token.json"], "env", "env");
  run([dashboard]);
  run([dashboard, "--out", "manual.json"]);
  const named = await readFile(join(cwd, "Český kurz_ A_B.json"), "utf8");
  assert.equal(await readFile(join(cwd, "manual.json"), "utf8"), named);
  for (let i = 0; i < 2; i++) run(["--wizard"], "default", "", dashboard + "\n");
  const files = await readdir(join(cwd, "exporty"));
  assert.deepEqual(files.map(f => f.normalize()).sort(), ["Český kurz_ A_B (2).json", "Český kurz_ A_B.json"]);
  const dataset = JSON.parse(await readFile(join(cwd, "exporty", files[0]), "utf8"));
  assert.equal(dataset.source.bid, bid);
});
