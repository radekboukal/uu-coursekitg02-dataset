#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const COURSEKIT_PATH = /^\/uu-coursekit-maing02\/([0-9a-f]{32})(?:\/(.*))?$/i;
const STUDYENGINE_PATH = /^\/uu-studyengine-maing01\/([0-9a-f]{32})(?:\/.*)?$/i;
const COURSEKIT_ORIGINS = new Set(["https://uuapp.plus4u.net", "https://uuapp-dev.plus4u.net"]);
const OBJECT_ID = /^[0-9a-f]{24}$/i;
const PAGE_SIZE = 100;
const QUESTION_FIELDS = ["name", "type", "task", "answerList", "correctAnswer", "correctAnswerIndexList"];

const HELP = `Použití (Node.js 22.18+): node export-coursekitg02-dataset.mjs <URI> [--out <soubor.json>] [--plus4u-login [soubor.mjs] | --devkit-root <adresář>]
Průvodce: node export-coursekitg02-dataset.mjs --wizard (uloží JSON do složky exporty)

URI může být:
  - adresa uu-coursekit-maing02. Může obsahovat bid, u stránky /branch se použije id. Jinak se exportuje hlavní větev.
  - adresa uu-studyengine-maing01 s parametrem oid (course/dashboard?oid=… nebo course/studyLesson?lessonOid=…&oid=…).
    CourseKit a větev se zjistí ze studijního materiálu (studyMaterial/loadBasicDataByOid).
Výchozí soubor: <název kurzu ze StudyEngine>.json nebo coursekitg02-<awid>-<bid>.json.

Přihlášení Plus4U:
  --plus4u-login  Volitelná cesta k přihlašovacímu modulu. Výchozí je plus4u-login.mjs vedle exportéru.
  --devkit-root  Projekt s nainstalovaným uu_appg01_devkit-common. Otevře přihlášení v prohlížeči.
  UU_COURSEKIT_TOKEN  Již získaný Plus4U token. Má přednost před přihlášením v prohlížeči.`;

const URI_ERROR = "Zadej HTTPS adresu uu-coursekit-maing02 nebo uu-studyengine-maing01 na Plus4U (prod nebo dev).";

function parseCourseUri(uri) {
  const url = URL.parse(uri);
  const match = url?.pathname.match(COURSEKIT_PATH);
  if (!match || !COURSEKIT_ORIGINS.has(url.origin) || url.username || url.password) {
    throw new Error(URI_ERROR);
  }
  const [, awid, route] = match;
  const bid = url.searchParams.get("bid") ?? (route === "branch" ? url.searchParams.get("id") : null);
  if (bid !== null && !OBJECT_ID.test(bid)) throw new Error("URI obsahuje neplatné ID větve.");
  return { baseUri: `${url.origin}/uu-coursekit-maing02/${awid}`, awid, bid };
}

// Study Engine pages (e.g. course/studyLesson) carry the study material in the "oid" parameter.
function parseStudyEngineUri(uri) {
  const url = URL.parse(uri);
  const match = url?.pathname.match(STUDYENGINE_PATH);
  if (!match || !COURSEKIT_ORIGINS.has(url.origin) || url.username || url.password) return null;
  const studyMaterialOid = url.searchParams.get("oid");
  if (studyMaterialOid === null) throw new Error("Adrese uu-studyengine-maing01 chybí parametr oid (studijní materiál).");
  if (!OBJECT_ID.test(studyMaterialOid)) throw new Error("URI obsahuje neplatné oid studijního materiálu.");
  const lessonOid = url.searchParams.get("lessonOid");
  return {
    baseUri: `${url.origin}/uu-studyengine-maing01/${match[1]}`,
    studyMaterialOid,
    lessonOid: lessonOid !== null && OBJECT_ID.test(lessonOid) ? lessonOid : null,
  };
}

function parseSourceUri(uri) {
  const studyEngine = parseStudyEngineUri(uri);
  return studyEngine ? { studyEngine } : { course: parseCourseUri(uri) };
}

// Finds the CourseKit (and its branch) a Study Engine study material points to.
async function resolveStudyMaterial(studyEngine, authorization, fetchImpl) {
  const get = commandClient(studyEngine.baseUri, authorization, fetchImpl);
  const { data } = await get("studyMaterial/loadBasicDataByOid", { oid: studyEngine.studyMaterialOid });
  if (data?.type !== "uuCourseKit") {
    throw new Error("Studijní materiál není typu uuCourseKit.");
  }
  if (typeof data.baseUri !== "string" || typeof data.materialBid !== "string" || !OBJECT_ID.test(data.materialBid)) {
    throw new Error("studyMaterial/loadBasicDataByOid nevrátil adresu CourseKitu a ID větve.");
  }
  let course;
  try {
    course = parseCourseUri(data.baseUri);
  } catch {
    throw new Error("Studijní materiál odkazuje na nepodporovanou adresu CourseKitu.");
  }
  return { ...course, bid: data.materialBid, name: typeof data.name === "string" ? data.name.trim() : "" };
}

function commandClient(baseUri, authorization, fetchImpl) {
  return async (command, params = {}) => {
    const url = new URL(command, baseUri + "/");
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await fetchImpl(url, {
      headers: { Authorization: authorization, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const codes = Object.keys(body?.uuAppErrorMap ?? {})
        .filter((code) => /^[a-z0-9/_-]{1,160}$/i.test(code));
      const details = codes.length ? " (" + codes.join(", ") + ")" : "";
      const error = new Error(`${command}: HTTP ${response.status}${details}`);
      error.requiresQuestionIds = response.status === 403 && command === "question/listByBid" &&
        codes.includes("uu-coursekit-maing02/question/listByBid/notAuthorizedToListWithoutOidList");
      throw error;
    }
    if (!body || typeof body !== "object") throw new Error(`${command}: očekáván JSON objekt.`);
    if (Object.values(body.uuAppErrorMap ?? {}).some((entry) => entry?.type === "error")) {
      throw new Error(`${command}: odpověď obsahuje chybu v uuAppErrorMap.`);
    }
    return body;
  };
}

async function listItems(get, command, bid, params, snapshot = false) {
  const itemList = [];
  let rts;
  let total;
  for (let pageIndex = 0; ; pageIndex += 1) {
    const page = await get(command, {
      ...params,
      bid,
      full: "true",
      map: "false",
      "pageInfo.pageIndex": pageIndex,
      "pageInfo.pageSize": PAGE_SIZE,
      ...(snapshot && rts ? { rts } : {}),
    });
    const info = page.pageInfo;
    if (!Array.isArray(page.itemList) || info?.pageIndex !== pageIndex ||
      !Number.isInteger(info.total) || info.total < 0 || !Number.isInteger(info.pageSize) || info.pageSize < 1) {
      throw new Error(command + ": neočekávané stránkování.");
    }
    total ??= info.total;
    if (info.total !== total || itemList.length + page.itemList.length > total ||
      (!page.itemList.length && itemList.length < total)) {
      throw new Error(command + ": neúplné nebo nekonzistentní stránkování.");
    }
    if (snapshot) rts ??= page.rts;
    itemList.push(...page.itemList);
    if (itemList.length === total) break;
    if (snapshot && (typeof rts !== "string" || !Number.isFinite(Date.parse(rts)))) {
      throw new Error(command + ": chybí rts pro konzistentní export více stránek.");
    }
  }
  return { itemList, rts };
}

async function listLessonQuestions(get, bid) {
  // Learner access permits current content only, so never pass a historical rts.
  const lessons = await listItems(get, "lesson/listByBid", bid, {});
  const ids = new Set();
  for (const lesson of lessons.itemList) {
    if (!Array.isArray(lesson?.itemList)) throw new Error("Chybí obsah lekce.");
    for (const item of lesson.itemList) {
      if (item?.type !== "question") continue;
      if (typeof item.oid !== "string" || !OBJECT_ID.test(item.oid)) throw new Error("Neplatné ID otázky v lekci.");
      ids.add(item.oid);
    }
  }
  const questions = [];
  const ordered = [...ids];
  for (let offset = 0; offset < ordered.length; offset += PAGE_SIZE) {
    const batch = ordered.slice(offset, offset + PAGE_SIZE);
    const params = Object.fromEntries(batch.map((oid, i) => [`oidList[${i}]`, oid]));
    const result = await listItems(get, "question/listByBid", bid, params);
    const byId = new Map(result.itemList.map(q => [q?.oid, q]));
    if (result.itemList.length !== batch.length || batch.some(id => !byId.has(id))) {
      throw new Error("CourseKit nevrátil přesně požadované otázky z lekcí. Export nebyl uložen.");
    }
    questions.push(...batch.map(id => byId.get(id)));
  }
  return { itemList: questions, scope: "lessons", lessonCount: lessons.itemList.length };
}

export async function exportDataset(uri, { authorization, fetchImpl = fetch }) {
  const parsed = parseSourceUri(uri);
  if (!authorization) throw new Error("Chybí autorizace Plus4U.");
  const course = parsed.course ?? (await resolveStudyMaterial(parsed.studyEngine, authorization, fetchImpl));
  const get = commandClient(course.baseUri, authorization, fetchImpl);
  const bid = course.bid ?? (await get("branch/load")).data?.id;
  if (typeof bid !== "string" || !OBJECT_ID.test(bid)) {
    throw new Error("branch/load nevrátil platné ID hlavní větve.");
  }

  const result = await listItems(get, "question/listByBid", bid, {}, true).catch(error => {
    if (!error.requiresQuestionIds) throw error;
    return listLessonQuestions(get, bid);
  });
  const { itemList: questions, ...metadata } = result;
  const itemList = [];
  const exportedIds = new Set();
  for (const question of questions) {
    if (typeof question?.oid !== "string" || !OBJECT_ID.test(question.oid) ||
      typeof question.type !== "string" || exportedIds.has(question.oid)) {
      throw new Error("question/listByBid: neúplný nebo duplicitní záznam otázky.");
    }
    exportedIds.add(question.oid);
    const questionBid = typeof question.bid === "string" && OBJECT_ID.test(question.bid) ? question.bid : bid;
    const record = { awid: course.awid, bid: questionBid, oid: question.oid };
    for (const field of QUESTION_FIELDS) {
      if (Object.hasOwn(question, field)) record[field] = question[field];
    }
    itemList.push(record);
  }
  if (!itemList.length) throw new Error("Ve vybrané větvi nejsou žádné otázky.");
  const source = { baseUri: course.baseUri, awid: course.awid, bid, ...metadata };
  if (parsed.studyEngine) {
    source.studyEngine = {
      ...(course.name && { name: course.name }),
      baseUri: parsed.studyEngine.baseUri,
      studyMaterialOid: parsed.studyEngine.studyMaterialOid,
      lessonOid: parsed.studyEngine.lessonOid,
    };
  }
  return { source, itemList };
}

async function getAuthorization(devkitRoot, loginPath) {
  if (devkitRoot && loginPath) throw new Error("Zvol jen jeden způsob přihlášení.");
  const token = process.env.UU_COURSEKIT_TOKEN?.trim();
  if (token) return /^Bearer\s/i.test(token) ? token : "Bearer " + token;
  if (!devkitRoot) {
    const login = loginPath ? pathToFileURL(resolve(loginPath)) : new URL("./plus4u-login.mjs", import.meta.url);
    const { getToken } = await import(login.href);
    const idToken = await getToken();
    if (typeof idToken !== "string" || !idToken.trim()) throw new Error("Plus4U nevrátilo token.");
    return "Bearer " + idToken.trim();
  }
  const require = createRequire(resolve(devkitRoot, "package.json"));
  let oidcModule;
  try {
    oidcModule = require.resolve("uu_appg01_devkit-common/src/scripts/oidc-client");
  } catch {
    throw new Error("V zadaném projektu se nepodařilo najít uu_appg01_devkit-common.");
  }
  const OidcClient = require(oidcModule);
  process.stderr.write("Otevírám přihlášení Plus4U v prohlížeči.\n");
  const idToken = await OidcClient.interactiveLogin();
  return "Bearer " + idToken;
}

async function promptForCourse() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("Export otázek pro Potapěče • CourseKit / StudyEngine");
    while (true) {
      const uri = (await rl.question("Vlož URL kurzu a stiskni Enter (prázdný řádek ukončí průvodce): ")).trim();
      if (!uri) return;
      try {
        parseSourceUri(uri);
        return uri;
      } catch (error) {
        console.error(error.message);
      }
    }
  } finally {
    rl.close();
  }
}

export function datasetFileStem({ studyEngine, awid, bid }) {
  const name = (studyEngine?.name ?? "").normalize("NFC").trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_");
  // Leave room for the extension and duplicate counter, without splitting UTF-8 characters.
  let stem = "";
  let bytes = 0;
  for (const char of name) {
    bytes += Buffer.byteLength(char);
    if (bytes > 220) break;
    stem += char;
  }
  stem = stem.replace(/[. ]+$/, "");
  if (!stem) return `coursekitg02-${awid}-${bid}`;
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(stem)) return "_" + stem;
  return stem;
}

async function saveDataset(dataset, { out, wizard }) {
  const directory = wizard && out === undefined ? "exporty" : ".";
  if (directory === "exporty") await mkdir(directory, { recursive: true });
  const stem = datasetFileStem(dataset.source);
  const json = JSON.stringify(dataset, null, 2) + "\n";
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? "" : ` (${i})`;
    const output = resolve(directory, out ?? `${stem}${suffix}.json`);
    try {
      await writeFile(output, json, { flag: "wx" });
      return output;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (out !== undefined) throw new Error("Soubor už existuje. Zvol jiný --out.");
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  // parseArgs requires a value for string options. Keep a following URL positional.
  const index = args.indexOf("--plus4u-login");
  if (index >= 0 && (args[index + 1] === undefined || /^(?:-|https?:\/\/)/i.test(args[index + 1]))) {
    args[index] = "--plus4u-login=";
  }
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      wizard: { type: "boolean" },
      "devkit-root": { type: "string" },
      "plus4u-login": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  if (positionals.length !== (values.wizard ? 0 : 1)) throw new Error("Zadej jedno URI kurzu nebo --wizard. Nápověda je dostupná přes --help.");
  const uri = values.wizard ? await promptForCourse() : positionals[0];
  if (values.wizard && !uri) return;
  parseSourceUri(uri);
  if (values.wizard) console.log("Spouštím export. Pokud se otevře prohlížeč, přihlas se do Plus4U.");
  const authorization = await getAuthorization(values["devkit-root"], values["plus4u-login"]?.trim());
  const dataset = await exportDataset(uri, { authorization });
  const output = await saveDataset(dataset, values);
  if (dataset.source.scope === "lessons") console.log(`Rozsah exportu omezen na otázky z lekcí (${dataset.source.lessonCount}).`);
  console.log(`Počet otázek: ${dataset.itemList.length}\nUloženo do: ${output}`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error("Export selhal. " + error.message);
    process.exitCode = 1;
  });
}
