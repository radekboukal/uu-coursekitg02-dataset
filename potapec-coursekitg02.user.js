// ==UserScript==
// @name         Potapěč CourseKit g02 (CZ/EN)
// @namespace    http://tampermonkey.net/
// @version      1.4.1
// @updateURL    https://gist.githubusercontent.com/radekboukal/5a33d257bc0a5f06bf69d2f386077bac/raw/potapec-coursekitg02.user.js
// @downloadURL  https://gist.githubusercontent.com/radekboukal/5a33d257bc0a5f06bf69d2f386077bac/raw/potapec-coursekitg02.user.js
// @description  Local question lookup for uuCourseKit g02 JSON datasets
// @match        https://uuapp.plus4u.net/uu-coursekit-maing02/*
// @match        https://uuapp-dev.plus4u.net/uu-coursekit-maing02/*
// @match        https://uuapp.plus4u.net/uu-studyengine-maing01/*
// @match        https://uuapp-dev.plus4u.net/uu-studyengine-maing01/*
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  const VERSION = "1.4.1";
  const STORAGE_DATASET_KEY = "potapec.coursekitg02.dataset.v1";
  const STORAGE_PREFS_KEY = "potapec.coursekitg02.prefs.v1";
  const LANG_KEYS = ["cs", "en", "sk", "uk", "ru", "de", "pl", "fr", "vi"];
  const KNOWN_TYPES = new Set(["T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09"]);
  const MIN_SELECTION_LENGTH = 3;
  const FUZZY_THRESHOLD = 0.7;
  const FUZZY_LIMIT = 3;

  let questions = [];
  let dataset = { name: null, questionCount: 0, languages: [], unknownTypes: [] };
  let prefs = { lang: "auto", showBar: true, autoSearch: true, autoFill: true, hideUI: false };

  // ---------- text helpers ----------

  const stripDiacritics = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);

  // Quoted attributes can themselves contain markup, escaped quotes and > signs.
  function visibleText(source, depth = 0) {
    const tag = /<\/?([a-z][\w.-]*)((?:[^"'<>]|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')*)>/gi;
    return source.replace(tag, (_, name, attrs) => {
      // Inline formatting preserves adjacent characters, including punctuation.
      if (/^(?:Uu5RichText\.Code|Uu5Bricks\.Code|code|strong|em|b|i|u|span)$/i.test(name)) return "";
      const field = name === "Uu5RichTextBricks.Block" ? "uu5String"
        : name === "Uu5MathBricks.Expression" ? "expression"
        : ["Uu5CodeKitBricks.Code", "UU5.CodeKit.CodeViewer"].includes(name) ? "value" : null;
      if (!field || depth >= 5) return " ";
      for (const match of attrs.matchAll(/([\w.-]+)\s*=\s*(?:"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)')/g)) {
        if (match[1] !== field) continue;
        const content = (match[2] ?? match[3]).replace(/\\(["'\\])/g, "$1");
        return " " + (field === "uu5String" ? visibleText(content, depth + 1) : content) + " ";
      }
      return " ";
    }).replace(/&nbsp;/gi, " ");
  }

  // Converts a uu5string (or plain string) into a comparable lowercase form.
  function normalize(value) {
    if (typeof value !== "string") return "";
    return stripDiacritics(
      visibleText(value)
        .replace(/[\u00a0\u00ad\u200b\u200c\u200d\u2060]/g, " ")
    )
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  const tokenize = (text) => new Set(normalize(text).split(" ").filter((word) => word.length > 2));

  // Share of the selected words that also occur in the candidate task.
  function coverage(haystack, needle) {
    const needleTokens = tokenize(needle);
    const haystackTokens = tokenize(haystack);
    if (needleTokens.size < 3 || haystackTokens.size === 0) return 0;
    let hits = 0;
    needleTokens.forEach((word) => {
      if (haystackTokens.has(word)) hits += 1;
    });
    return hits / needleTokens.size;
  }

  // ---------- LSI (multi-language value) helpers ----------

  const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const isLsi = (value) => isPlainObject(value) && LANG_KEYS.some((key) => value[key] !== undefined);
  function pickLang(value, lang) {
    if (!isLsi(value)) return value;
    if (lang && value[lang] !== null && value[lang] !== undefined) return value[lang];
    for (const key of LANG_KEYS) {
      if (value[key] !== null && value[key] !== undefined) return value[key];
    }
    return null;
  }

  function textVariants(value) {
    if (typeof value === "string") return value.trim() ? [{ lang: null, text: value }] : [];
    if (!isPlainObject(value)) return [];
    return LANG_KEYS.filter((key) => typeof value[key] === "string" && value[key].trim())
      .map((key) => ({ lang: key, text: value[key] }));
  }

  function taskVariants(question) {
    const variants = textVariants(question.task);
    return variants.length ? variants : textVariants(question.name);
  }

  // ---------- rendering ----------

  function renderThumb(url) {
    const safe = escapeHtml(url);
    return (
      '<a href="' +
      safe +
      '" target="_blank" rel="noreferrer"><img src="' +
      safe +
      '" style="max-height:56px;max-width:120px;vertical-align:middle;margin:0 4px;border:1px solid #ccc;"></a>'
    );
  }

  function extractAttribute(source, attribute) {
    const pattern = new RegExp(attribute + '\\s*=\\s*["\']([^"\']+)["\']', "g");
    const values = [];
    let match = pattern.exec(source);
    while (match !== null) {
      values.push(match[1]);
      match = pattern.exec(source);
    }
    return values;
  }

  // Turns a uu5string into readable HTML: plain text plus thumbnails / icon names it referenced.
  function renderUu5String(value) {
    const source = String(value);
    const extras = [];
    extractAttribute(source, "src").forEach((url) => {
      if (/^https?:\/\//.test(url)) extras.push(renderThumb(url));
    });
    extractAttribute(source, "icon").forEach((icon) => {
      extras.push("<code>[" + escapeHtml(icon) + "]</code>");
    });
    const text = visibleText(source)
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const parts = [];
    if (text) parts.push(escapeHtml(text));
    if (extras.length) parts.push(extras.join(" "));
    return parts.length ? parts.join(" ") : "<i>(prázdné)</i>";
  }

  function questionImageUrl(question, fileOid) {
    if (!/^[0-9a-f]{32}$/i.test(question.awid ?? "")) return null;
    if (![question.bid, question.oid, fileOid].every((id) => typeof id === "string" && /^[0-9a-f]{24}$/i.test(id))) {
      return null;
    }
    const url = new URL(
      "/uu-coursekit-maing02/" + question.awid + "/question/ebc/file/getDataByBidAndOid",
      window.location.origin
    );
    url.searchParams.set("bid", question.bid);
    url.searchParams.set("oid", question.oid);
    url.searchParams.set("uuEbcData.fileOid", fileOid);
    return url.href;
  }

  function renderValue(value, lang, question) {
    const resolved = pickLang(value, lang);
    if (resolved === null || resolved === undefined) return "<i>(chybí)</i>";
    if (!isPlainObject(resolved)) return renderUu5String(resolved);

    const description = pickLang(resolved.desc ?? resolved.description, lang);
    const imageOidMap = resolved.imageOid;
    const imageOid = isPlainObject(imageOidMap)
      ? imageOidMap[lang] || Object.values(imageOidMap).find((id) => typeof id === "string" && id)
      : imageOidMap;
    const imageUrl = imageOid && questionImageUrl(question, imageOid);
    const parts = [];
    if (typeof description === "string" && description.trim()) parts.push(renderUu5String(description));
    if (imageUrl) parts.push(renderThumb(imageUrl));
    else if (typeof imageOid === "string" && imageOid) parts.push("<code>" + escapeHtml(imageOid) + "</code>");
    return parts.length ? parts.join(" ") : "<i>(obrázek)</i>";
  }

  function formatAnswer(question, lang) {
    const list = Array.isArray(question.answerList) ? question.answerList : [];
    const render = (value) => renderValue(value, lang, question);
    const indexedValue = (items, index) =>
      Array.isArray(items) && Number.isInteger(index) && index >= 0 && index < items.length
        ? render(items[index])
        : "<i>(chybí)</i>";
    const heading = (label, body) => "<b>" + label + "</b><br>" + body;
    const missing = "<i>V datasetu chybí odpověď.</i>";
    const numbered = (items) => items.map((item, i) => (i + 1) + ". " + item).join("<br>");

    switch (question.type) {
      case "T01":
      case "T02":
      case "T04":
        return heading("VYBER JEDNU:", list.length ? render(list[0]) : missing);

      case "T03":
      case "T05": {
        const indexes = question.correctAnswerIndexList;
        if (!Array.isArray(indexes)) return missing;
        if (!indexes.length) return heading("ZAŠKRTNI:", "<i>Žádná možnost.</i>");
        return heading(
          "ZAŠKRTNI:",
          indexes.map((index) => "&#10003; " + indexedValue(list, index)).join("<br>")
        );
      }

      case "T06":
        return heading(
          "SKUPINY:",
          list.length
            ? list.map((group) => Array.isArray(group)
                ? group.map(render).join(" &rsaquo; ")
                : missing
              ).join("<br>")
            : missing
        );

      case "T07":
        return heading("SEŘAĎ:", list.length ? numbered(list.map(render)) : missing);

      case "T08":
        if (typeof question.correctAnswer !== "boolean") return missing;
        return heading("ZVOL:", question.correctAnswer ? "ANO / Yes / True" : "NE / No / False");

      case "T09":
        return heading(
          "DOPLŇ:",
          list.length ? numbered(list.map((options) => indexedValue(options, 0))) : missing
        );

      default:
        return "<i>Neznámý typ otázky: " + escapeHtml(question.type) + "</i>";
    }
  }

  // ---------- dataset loading ----------

  function toQuestionList(data) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.itemList)) return data.itemList;
    if (isPlainObject(data?.itemList)) return Object.values(data.itemList);
    if (isPlainObject(data?.itemMap)) return Object.values(data.itemMap);
    return [data];
  }

  function loadQuestions(jsonString, name) {
    const parsed = JSON.parse(jsonString);
    if (Array.isArray(parsed?.testContentList) || Array.isArray(parsed?.data?.testContentList)) {
      throw new Error("Obsah spuštěného testu má promíchané odpovědi. Načti úplná data otázek.");
    }
    const records = toQuestionList(parsed);
    const nextQuestions = records.map((record) => record?.data ?? record);
    if (!nextQuestions.length || nextQuestions.some((question) =>
      !isPlainObject(question) || typeof question.type !== "string" || !taskVariants(question).length
    )) {
      throw new Error("Načti úplná data otázek g02 z question/listByBid nebo question/loadByBidAndOid.");
    }
    if (nextQuestions.some((question) =>
      ["correctAnswerIndex", "pairList", "tripletList", "correctAnswerOrder"].some((key) => key in question) ||
      question.type === "T10" || question.type === "T11"
    )) {
      throw new Error("Soubor obsahuje otázky ve formátu g01.");
    }

    const detectedTypes = new Set(nextQuestions.map((question) => question.type));
    const languages = new Set();
    nextQuestions.forEach((question) => {
      taskVariants(question).forEach((variant) => {
        if (variant.lang) languages.add(variant.lang);
      });
    });

    questions = nextQuestions;
    dataset = {
      name: name || null,
      questionCount: questions.length,
      languages: Array.from(languages),
      unknownTypes: Array.from(detectedTypes).filter((type) => !KNOWN_TYPES.has(type)),
    };
    return dataset;
  }

  function persistDataset(jsonString, name) {
    try {
      localStorage.setItem(STORAGE_DATASET_KEY, JSON.stringify({ name: name, json: jsonString }));
    } catch (e) {
      console.warn("[potapec g02] dataset not persisted (storage quota?)", e);
    }
  }

  function restoreDataset() {
    try {
      const stored = localStorage.getItem(STORAGE_DATASET_KEY);
      if (!stored) return false;
      const parsed = JSON.parse(stored);
      loadQuestions(parsed.json, parsed.name);
      return true;
    } catch (e) {
      console.warn("[potapec g02] stored dataset could not be restored", e);
      return false;
    }
  }

  function loadPrefs() {
    try {
      Object.assign(prefs, JSON.parse(localStorage.getItem(STORAGE_PREFS_KEY) || "{}"));
    } catch (e) {
      console.warn("[potapec g02] prefs could not be restored", e);
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {
      console.warn("[potapec g02] prefs not persisted", e);
    }
  }

  // ---------- matching ----------

  // Answer language: explicit preference wins, otherwise the language the task matched in.
  const answerLang = (matchedLang) => (prefs.lang === "auto" ? matchedLang : prefs.lang);

  function distinctMatches(matches) {
    const seen = new Set();
    return matches.filter(({ question, task, matchedLang }) => {
      const answer = formatAnswer(question, answerLang(matchedLang));
      const key = JSON.stringify([question.type, matchedLang, task, answer]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function findMatches(selection, includeVariants = false) {
    const needle = normalize(typeof selection === "string" ? selection.replace(/\$\d+/g, " ") : "");
    if (needle.length < MIN_SELECTION_LENGTH) return { matches: [], reason: "short" };

    const exact = [];
    const fuzzy = [];

    questions.forEach((question) => {
      let best = null;
      const variants = taskVariants(question);
      for (let i = 0; i < variants.length; i += 1) {
        const variant = variants[i];
        const hay = normalize(variant.text.replace(/\$\d+/g, " "));
        if (!hay) continue;
        const contained = hay.indexOf(needle) !== -1;
        const reverse = !contained && needle.length > 40 && hay.length > 20 && needle.indexOf(hay) !== -1;
        if (contained || reverse) {
          best = { lang: variant.lang, task: variant.text, score: 1, fuzzy: false };
          break;
        }
        const score = coverage(hay, needle);
        if (!best || score > best.score) best = { lang: variant.lang, task: variant.text, score: score, fuzzy: true };
      }
      if (!best) return;
      const match = {
        question: question,
        matchedLang: best.lang,
        task: best.task,
        score: best.score,
        fuzzy: best.fuzzy,
      };
      if (best.fuzzy) {
        if (best.score >= FUZZY_THRESHOLD) fuzzy.push(match);
      } else {
        exact.push(match);
      }
    });

    if (exact.length) return { matches: includeVariants ? exact : distinctMatches(exact), reason: "exact" };
    fuzzy.sort((a, b) => b.score - a.score);
    // The display limit must not hide a competing variant from form matching.
    return { matches: includeVariants ? fuzzy : distinctMatches(fuzzy).slice(0, FUZZY_LIMIT), reason: fuzzy.length ? "fuzzy" : "none" };
  }

  function renderMatch(match) {
    const lang = answerLang(match.matchedLang);
    const meta = [];
    const name = pickLang(match.question.name, lang);
    if (typeof name === "string") meta.push(name);
    meta.push(match.question.type);
    if (match.matchedLang) meta.push("shoda v: " + match.matchedLang);
    if (match.fuzzy) meta.push("přibližná shoda " + Math.round(match.score * 100) + " %");
    const header = '<span style="color:#666;font-size:11px;">' + escapeHtml(meta.join(" | ")) + "</span>";
    return header + "<br>" + formatAnswer(match.question, lang);
  }

  function buildAnswerHtml(selection) {
    if (!questions.length) return "Není načten dataset - otevři <b>?</b> vpravo nahoře a vyber JSON.";
    if (!selection || !selection.trim()) return "Nebyl vybrán žádný text.";

    const result = findMatches(selection);
    if (result.reason === "short") return "Vybraný text je příliš krátký.";
    if (!result.matches.length) return "Odpověď nenalezena v datasetu.";
    if (result.matches.length === 1) return renderMatch(result.matches[0]);

    const prefix = result.reason === "fuzzy" ? "Přesná shoda nenalezena, nejbližší otázky:" : "Nalezeno více shod:";
    return (
      prefix +
      "<br>" +
      result.matches
        .map((match, index) => index + 1 + ". " + renderMatch(match))
        .join("<hr style='margin:4px 0;'>")
    );
  }

  // Match the whole shuffled group before changing any control.
  const optionText = (text) => text.replace(/[\s\u200b\u00ad]+/g, " ").trim();
  const yesNo = [["yes", "ano", "áno", "true", "ja", "oui"], ["no", "ne", "nie", "false", "nein", "non"]];

  function optionMatches(row, value, lang, type) {
    const text = optionText(row.innerText ?? row.textContent);
    if (type === "T08") return yesNo[value].includes(text.toLowerCase());
    const answer = pickLang(value, lang);
    const imageId = pickLang(answer?.imageOid, lang);
    if (imageId) {
      return [...row.querySelectorAll("img")].some(img => {
        const url = URL.parse(img.currentSrc || img.src, document.baseURI);
        return url?.searchParams.get("uuEbcData.fileOid") === imageId;
      });
    }
    const source = typeof answer === "string" ? answer : pickLang(answer?.desc, lang);
    return !!text && typeof source === "string" && text === optionText(visibleText(source));
  }

  function optionControl(row, type) {
    const kind = ["T03", "T05"].includes(type) ? "checkbox" : "radio";
    const selector = 'input[type="' + kind + '"], [role="' + kind + '"]';
    const control = row.matches(selector) ? row : row.querySelector(selector);
    const clickable = el => el && (el.matches('button[type="button"], [role="button"], label, [onclick]') ||
      typeof el.onclick === "function" || getComputedStyle(el).cursor === "pointer");
    // Image checkboxes have a separate clickable box around the checkbox and picture.
    const box = type === "T05" && row.firstElementChild?.querySelector("img") ? row.firstElementChild : row;
    const target = type === "T05" && clickable(box) ? box : control || (clickable(row) ? row : null);
    const blocked = ':disabled, [aria-disabled="true"], [aria-readonly="true"], [readonly], [inert], [hidden], a, button:not([type="button"])';
    if (!target || target.closest(blocked) || control?.closest(blocked)) return null;
    const checked = control?.checked ?? (control?.getAttribute("aria-checked") === "true");
    const marked = !!row.querySelector('.uugds-check, .mdi-check, [data-icon="uugds-check"], [aria-checked="true"]');
    const readable = typeof control?.checked === "boolean" || control?.hasAttribute("aria-checked") ||
      row.hasAttribute("aria-pressed") || target.hasAttribute("aria-pressed");
    const selected = checked || marked || row.getAttribute("aria-pressed") === "true" ||
      target.getAttribute("aria-pressed") === "true";
    return { target, selected, readable };
  }

  function planGroup(rows, { question: q, matchedLang }) {
    const answers = q.type === "T08" ? [0, 1] : q.answerList;
    if (!answers?.length || rows.length !== answers.length) return null;
    const indices = q.type === "T08" ? [q.correctAnswer ? 0 : 1]
      : ["T03", "T05"].includes(q.type) ? q.correctAnswerIndexList : [0];
    if (q.type === "T08" && typeof q.correctAnswer !== "boolean") return null;
    if (!Array.isArray(indices) || !indices.length ||
      indices.some(i => !Number.isInteger(i) || i < 0 || i >= rows.length)) return null;
    const mapping = rows.map(row => answers.findIndex(a => optionMatches(row, a, matchedLang, q.type)));
    if (mapping.includes(-1) || new Set(mapping).size !== rows.length) return null;
    const controls = rows.map(row => optionControl(row, q.type));
    if (controls.some(c => !c)) return null;
    return controls.map((c, i) => ({ ...c, index: mapping[i], wanted: indices.includes(mapping[i]) }));
  }

  // T09 renders a hidden marker for each empty gap and replaces it with a
  // resizable text element after selection. The option list is shared by all gaps.
  function gapMarkers(prompt) {
    return [...prompt.querySelectorAll("*")].filter(el =>
      el.id.endsWith("-resizableElement") ||
      (!el.childElementCount && el.textContent.trim() === "INVISIBLE" && getComputedStyle(el).visibility === "hidden")
    );
  }

  let fillRun = 0;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function fillGaps(anchor, match, run) {
    const { question, matchedLang, task } = match;
    const lists = question.answerList;
    const order = [...task.matchAll(/\$(\d+)/g)].map(m => Number(m[1]) - 1);
    if (!lists?.length || order.length !== lists.length || new Set(order).size !== lists.length ||
        order.some(i => !Array.isArray(lists[i]) || !lists[i].length)) return "Neúplná data doplňovačky.";
    let prompt = anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement;
    const compact = s => normalize(s).replace(/\s/g, "");
    for (; prompt && prompt !== document.body; prompt = prompt.parentElement) {
      if (prompt.matches("form, main, article")) break;
      const markers = gapMarkers(prompt);
      if (markers.length !== lists.length || !prompt.nextElementSibling) continue;
      const range = document.createRange();
      range.selectNodeContents(prompt);
      let text = "";
      for (const marker of markers) {
        range.setEndBefore(marker);
        text += range.toString() + " ";
        range.setStartAfter(marker);
        range.setEnd(prompt, prompt.childNodes.length);
      }
      text += range.toString();
      if (compact(text) === compact(visibleText(task).replace(/\$\d+/g, " "))) break;
    }
    if (!prompt || prompt === document.body || prompt.matches("form, main, article"))
      return "Nepodařilo se rozpoznat mezery v zadání.";
    const current = () => run === fillRun && prompt.isConnected;
    const correct = (marker, i) => marker?.id.endsWith("-resizableElement") &&
      optionMatches(marker, lists[i][0], matchedLang, "T09");
    const markers = gapMarkers(prompt);
    if (markers.some((m, j) => m.id.endsWith("-resizableElement") && !correct(m, order[j])))
      return "Ponechávám odlišný ruční výběr.";

    for (const [j, i] of order.entries()) {
      if (!current()) return;
      const marker = gapMarkers(prompt)[j];
      if (correct(marker, i)) continue;
      const box = marker?.parentElement;
      if (!box || marker.textContent.trim() !== "INVISIBLE" || !optionControl(box, "T09"))
        return "Nelze aktivovat mezeru " + (i + 1) + ".";
      box.click();
      const variant = { question: { type: "T09", answerList: lists[i] }, matchedLang };
      let choice;
      for (let attempt = 0; attempt < 20 && !choice; attempt++) {
        await pause(50);
        if (!current()) return;
        const rows = [...(prompt.nextElementSibling?.children ?? [])];
        if (rows.every(row => row.getClientRects().length))
          choice = planGroup(rows, variant)?.find(c => c.wanted);
      }
      if (!choice) return "Nerozpoznaná nabídka pro mezeru " + (i + 1) + ".";
      choice.target.click();
      for (let attempt = 0; attempt < 20; attempt++) {
        await pause(50);
        if (!current()) return;
        if (correct(gapMarkers(prompt)[j], i)) break;
      }
      if (!correct(gapMarkers(prompt)[j], i)) return "Zkontroluj mezeru " + (i + 1) + ".";
    }
    return "Doplněno " + lists.length + " z " + lists.length + ". Zkontroluj větu.";
  }

  async function fillCheckboxes(group, match, plan, run) {
    // Controlled UU5 checkboxes submit the whole selection on each change.
    // Wait for the new state and resolve the next target from the updated DOM.
    const wanted = plan.filter(c => c.wanted).map(c => c.index);
    const stopped = "Výběr se nepodařilo potvrdit. Zkontroluj zaškrtnuté možnosti.";
    const confirmed = new Set(plan.filter(c => c.selected).map(c => c.index));
    for (const index of wanted) {
      if (run !== fillRun) return;
      const current = plan.find(c => c.index === index);
      if (current.selected) continue;
      if (!current.target.isConnected) return stopped;
      current.target.click();
      for (let attempt = 0; attempt < 16; attempt++) {
        await pause(attempt === 0 ? 100 : 50);
        if (run !== fillRun) return;
        if (!group.isConnected) return stopped;
        plan = planGroup([...group.children], match);
        if (!plan) continue;
        const updated = plan.find(c => c.index === index);
        if (updated.selected) confirmed.add(index);
        if (updated.selected || (!current.readable && !updated.readable && attempt >= 1)) break;
      }
      if (!plan || (current.readable && !confirmed.has(index)) ||
          plan.some(c => (c.selected && !c.wanted) || (!c.selected && confirmed.has(c.index)))) return stopped;
    }
    return plan.every(c => c.selected === c.wanted)
      ? "Zaškrtnuto " + wanted.length + " z " + wanted.length + " správných možností."
      : "Stav všech voleb nelze ověřit. Zkontroluj výběr.";
  }

  // T06 has either numbered pools (one per column) or one shuffled pool.
  // Only start from a complete, unambiguous set of available tiles.
  function groupTiles(source, groups, lang, clicked = 0) {
    const parts = [...source.children];
    const width = groups[0].length;
    const numbered = parts.length === width && parts.every((part, i) =>
      part.childElementCount === 2 && part.firstElementChild.textContent.trim().startsWith((i + 1) + "."));
    const pools = numbered ? parts.map(part => [...part.lastElementChild.children]) : [parts];
    if (pools.some(pool => pool.length !== groups.length * (numbered ? 1 : width))) return null;
    const used = new Set();
    const tiles = [];
    for (const group of groups) {
      for (const [col, answer] of group.entries()) {
        const matches = pools[numbered ? col : 0].filter(el => optionMatches(el, answer, lang, "T06"));
        if (matches.length !== 1 || used.has(matches[0]) || !matches[0].getClientRects().length) return null;
        const control = optionControl(matches[0], "T06");
        if (!control || (control.selected && tiles.length >= clicked)) return null;
        used.add(matches[0]);
        tiles.push(control.target);
      }
    }
    return tiles;
  }

  function groupRecorded(source, group, lang) {
    // The destination is before the source on narrow screens and after it on desktop.
    return [source.previousElementSibling, source.nextElementSibling].some(dest =>
      dest && [...dest.children].some(row => {
        const cells = row.firstElementChild?.children;
        return cells?.length === group.length &&
          group.every((value, i) => optionMatches(cells[i], value, lang, "T06"));
      }));
  }

  async function fillGroups(anchor, match, run) {
    const { question: { answerList: groups }, matchedLang: lang } = match;
    const width = groups?.[0]?.length;
    if (!Array.isArray(groups) || !width || width < 2 ||
        groups.some(g => !Array.isArray(g) || g.length !== width)) return "Neúplná data skupin.";
    const boundary = anchor.parentElement.closest('form, article, [role="dialog"], main');
    let source;
    for (let scope = anchor.parentElement; scope && scope !== document.body; scope = scope.parentElement) {
      const candidates = [...scope.querySelectorAll("div")].filter(el =>
        !el.contains(anchor) && (anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        !el.closest('[hidden], [inert], [aria-hidden="true"]') && groupTiles(el, groups, lang));
      if (candidates.length > 1) return "Více nabídek pro spojování. Výběr ponechán.";
      source = candidates[0];
      if (source || scope === boundary) break;
    }
    if (!source) return "Nelze přiřadit všechny položky. Zkontroluj už spojené skupiny.";
    for (const [index, group] of groups.entries()) {
      const stopped = "Potvrzeno skupin " + index + " z " + groups.length + ". Zkontroluj spojení.";
      for (let col = 0; col < width; col++) {
        if (run !== fillRun || !source.isConnected) return;
        const tiles = groupTiles(source, groups.slice(index), lang, col);
        if (!tiles) return stopped;
        tiles[col].click();
        await pause(75);
      }
      let recorded = false;
      for (let attempt = 0; attempt < 20; attempt++) {
        if (run !== fillRun || !source.isConnected) return;
        const remaining = groups.slice(index + 1);
        if (groupRecorded(source, group, lang) &&
            (remaining.length ? groupTiles(source, remaining, lang) : !source.childElementCount)) {
          recorded = true;
          break;
        }
        await pause(50);
      }
      if (!recorded) return stopped;
    }
    return "Spojeno skupin " + groups.length + " z " + groups.length + ". Zkontroluj výběr.";
  }

  // T07 keeps used tiles hidden in the source. Horizontal destinations grow
  // with each click, while vertical ones may already contain numbered slots.
  function sortingState(source, answers, lang) {
    const destination = source.nextElementSibling;
    if (!destination || source.childElementCount !== answers.length ||
        destination.childElementCount > answers.length) return null;
    const available = [...source.children].filter(el =>
      el.getClientRects().length && getComputedStyle(el).visibility === "visible");
    const count = answers.length - available.length;
    const slots = [...destination.children];
    if (slots.length < count) return null;
    for (const [i, slot] of slots.entries()) {
      const value = slot.childElementCount > 1 ? slot.lastElementChild : slot;
      if (i < count ? !optionMatches(value, answers[i], lang, "T07") : optionText(value.innerText)) return null;
    }
    const remaining = answers.slice(count);
    const mapping = available.map(el => remaining.findIndex(a => optionMatches(el, a, lang, "T07")));
    if (mapping.includes(-1) || new Set(mapping).size !== available.length) return null;
    if (!available.length) return { count };
    const next = optionControl(available[mapping.indexOf(0)], "T07");
    return next && !next.selected ? { count, target: next.target } : null;
  }

  async function fillSorting(anchor, { question, matchedLang }, run) {
    const answers = question.answerList;
    if (!Array.isArray(answers) || answers.length < 2) return "Chybí položky pro řazení.";
    const boundary = anchor.parentElement.closest('form, article, [role="dialog"], main');
    let source;
    for (let scope = anchor.parentElement; scope && scope !== document.body; scope = scope.parentElement) {
      const candidates = [...scope.querySelectorAll("div")].filter(el =>
        !el.contains(anchor) && (anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        el.parentElement.childElementCount === 2 && el.getClientRects().length &&
        !el.closest('[hidden], [inert], [aria-hidden="true"]') && sortingState(el, answers, matchedLang));
      if (candidates.length > 1) return "Nalezeno více seznamů pro řazení.";
      source = candidates[0];
      if (source || scope === boundary) break;
    }
    if (!source) return "Zkontroluj nabídku a pořadí už vložených položek.";
    let state = sortingState(source, answers, matchedLang);
    while (state.target) {
      const expected = state.count + 1;
      state.target.click();
      for (let attempt = 0; attempt < 20; attempt++) {
        await pause(50);
        if (run !== fillRun || !source.isConnected) return;
        state = sortingState(source, answers, matchedLang);
        if (state?.count === expected) break;
      }
      if (state?.count !== expected) return "Nelze potvrdit pořadí na pozici " + expected + ".";
    }
    return "Seřazeno " + state.count + " z " + answers.length + ". Zkontroluj pořadí.";
  }

  async function preselect(run) {
    const selection = window.getSelection();
    const anchor = selection?.anchorNode;
    if (!anchor || selection.isCollapsed || bottomAnswerDiv.contains(anchor) || helpContainer.contains(anchor))
      return "Označ zadání otázky přímo v kurzu.";
    const result = findMatches(String(selection).replace(/\bINVISIBLE\b/g, " "), true);
    const resolveByOptions = result.reason !== "exact" || distinctMatches(result.matches).length !== 1;
    if (!resolveByOptions) {
      const first = result.matches[0];
      if (first.question.type === "T06") return fillGroups(anchor, first, run);
      if (first.question.type === "T07") return fillSorting(anchor, first, run);
      if (first.question.type === "T09") return fillGaps(anchor, first, run);
    }
    // Generic yes/no controls cannot distinguish two different questions.
    const candidates = result.matches.filter(({ question }) =>
      ["T01", "T02", "T03", "T04", "T05"].includes(question.type) ||
      (!resolveByOptions && question.type === "T08"));
    if (!candidates.length) return "Označ delší část zadání pro jednoznačnou shodu.";

    // Stay close to the selected prompt, never search the whole document.
    const boundary = anchor.parentElement.closest('form, article, [role="dialog"], main') || document.body;
    let scope = anchor.parentElement;
    for (let depth = 0; scope && scope !== document.body && depth < 12; depth++, scope = scope.parentElement) {
      const plans = [];
      for (const group of scope.querySelectorAll("div, fieldset, ul, ol, section")) {
        if (group.contains(anchor) || group.childElementCount < 2 || group.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
        if (!(anchor.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        const rows = [...group.children];
        if (!rows.every(row => row.getClientRects().length)) continue;
        const compatible = [];
        for (const match of candidates) {
          const plan = planGroup(rows, match);
          if (plan) compatible.push({ group, match, plan });
        }
        if (!compatible.length) continue;
        if (distinctMatches(compatible.map(c => c.match)).length !== 1)
          return "Stejná nabídka odpovídá více variantám. Výběr ponechán.";
        plans.push(compatible[0]);
      }
      if (plans.length > 1) return "Nalezeno více formulářů. Výběr ponechán.";
      if (!plans.length) {
        if (scope === boundary) break;
        continue;
      }
      const { group, match, plan } = plans[0];
      if (resolveByOptions && barVisible()) answerText.innerHTML = "Rozpoznáno podle možností.<br>" + renderMatch(match);
      if (plan.some(c => c.selected && !c.wanted)) return "Nejdřív zruš odlišný ruční výběr.";
      if (["T03", "T05"].includes(match.question.type)) return fillCheckboxes(group, match, plan, run);
      for (const c of plan) {
        if (c.wanted && !c.selected) {
          if (!c.target.isConnected) return "Formulář se změnil. Zkontroluj výběr.";
          c.target.click();
        }
      }
      return "Zkontroluj výběr ve formuláři.";
    }
    return "Možnosti se nepodařilo jednoznačně přiřadit.";
  }

  // ---------- UI ----------

  const createElement = (tag, attributes, text) => {
    const element = document.createElement(tag);
    Object.entries(attributes || {}).forEach(([key, value]) => element.setAttribute(key, value));
    if (text) element.textContent = text;
    return element;
  };

  const bottomAnswerDiv = createElement("div", {
    style:
      "position:fixed;bottom:0;left:0;width:100%;background:#f8f8f8;border-top:1px solid #ccc;padding:8px 10px;z-index:9998;overflow-y:auto;max-height:45vh;font-size:13px;line-height:1.4;",
  });
  const refreshButton = createElement("button", { style: "margin-right:8px;cursor:pointer;font-size:14px;" }, "Hledat");
  const langSelect = createElement("select", { style: "margin-right:8px;font-size:12px;" });
  [
    ["auto", "Auto (jazyk shody)"],
    ["cs", "Čeština"],
    ["en", "English"],
    ["sk", "Slovenčina"],
  ].forEach((option) => langSelect.append(createElement("option", { value: option[0] }, option[1])));
  const statusSpan = createElement("span", { style: "color:#666;font-size:11px;margin-right:8px;" });
  const answerText = createElement("span");

  const versionLabel = createElement("strong", { style: "margin-right:8px;font-size:12px;" }, "Potapěč v" + VERSION);
  const fillButton = createElement("button", { type: "button", style: "margin-right:8px;cursor:pointer;" }, "Předvybrat");
  const fillStatus = createElement("span", { role: "status", style: "font-size:12px;" });
  fillButton.onmousedown = event => event.preventDefault();
  fillButton.onclick = async () => {
    const run = ++fillRun;
    clearTimeout(selectionTimer);
    showAnswer();
    fillStatus.textContent = "Předvybírám…";
    const message = await preselect(run);
    if (run === fillRun) fillStatus.textContent = message || "";
  };
  bottomAnswerDiv.append(versionLabel, refreshButton, fillButton, langSelect, statusSpan, fillStatus, createElement("br"), answerText);
  document.body.appendChild(bottomAnswerDiv);

  const helpContainer = createElement("div", { style: "position:fixed;top:10px;right:10px;z-index:9999;" });
  const helpButton = createElement(
    "button",
    {
      style:
        "width:30px;height:30px;border-radius:50%;background:#007BFF;color:white;font-size:16px;border:none;cursor:pointer;margin-top:30px;",
    },
    "?"
  );
  const helpPanel = createElement("div", {
    style:
      "display:none;padding:10px;margin-top:5px;background:white;border:1px solid #ccc;box-shadow:0 2px 5px rgba(0,0,0,0.3);max-width:320px;font-size:12px;",
  });
  const fileInstruction = createElement("p", { style: "margin:0 0 6px 0;" }, "Načti JSON s otázkami uuCourseKit g02:");
  const fileInput = createElement("input", { type: "file", accept: "application/json" });
  const clearButton = createElement("button", { style: "margin-top:6px;cursor:pointer;" }, "Zapomenout dataset");
  const toggleDisplay = createElement("input", { type: "checkbox", id: "potapecG02BarToggle" });
  const toggleLabel = createElement("label", { for: "potapecG02BarToggle" }, " Zobrazovat lištu s odpovědí");
  const autoSearchToggle = createElement("input", { type: "checkbox", id: "potapecG02AutoToggle" });
  const autoSearchLabel = createElement("label", { for: "potapecG02AutoToggle" }, " Hledat automaticky při výběru textu");
  const autoFillToggle = createElement("input", { type: "checkbox", id: "potapecG02FillToggle" });
  const autoFillLabel = createElement("label", { for: "potapecG02FillToggle" }, " Předvybrat po označení zadání myší");
  const hint = createElement(
    "p",
    { style: "margin:8px 0 0 0;color:#666;" },
    "Označ zadání myší. Ctrl+F7 skryje nebo zobrazí rozhraní. Ctrl+F8 přepne automatiku i bez lišty. Výběr zkontroluj a odešli ručně."
  );

  helpPanel.append(
    fileInstruction,
    fileInput,
    createElement("br"),
    clearButton,
    createElement("br"),
    toggleDisplay,
    toggleLabel,
    createElement("br"),
    autoSearchToggle,
    autoSearchLabel,
    createElement("br"),
    autoFillToggle,
    autoFillLabel,
    hint
  );
  helpContainer.append(helpButton, helpPanel);
  document.body.appendChild(helpContainer);

  function updateStatus() {
    if (!questions.length) {
      statusSpan.textContent = "dataset: nenačten";
      return;
    }
    const languages = dataset.languages.length ? dataset.languages.join("/") : "bez LSI";
    statusSpan.textContent =
      "dataset: " + (dataset.name || "?") + " | " + dataset.questionCount + " otázek | " + languages;
  }

  const barVisible = () => !prefs.hideUI && prefs.showBar;

  function applyPrefs() {
    helpContainer.style.display = prefs.hideUI ? "none" : "block";
    if (prefs.hideUI) helpPanel.style.display = "none";
    langSelect.value = prefs.lang;
    toggleDisplay.checked = prefs.showBar;
    autoSearchToggle.checked = prefs.autoSearch;
    autoFillToggle.checked = prefs.autoFill;
    bottomAnswerDiv.style.display = barVisible() ? "block" : "none";
  }

  function showAnswer() {
    if (!barVisible()) return;
    fillStatus.textContent = "";
    const selection = window.getSelection ? String(window.getSelection()) : "";
    answerText.innerHTML = buildAnswerHtml(selection);
  }

  refreshButton.onclick = showAnswer;

  langSelect.onchange = () => {
    prefs.lang = langSelect.value;
    savePrefs();
    showAnswer();
  };

  toggleDisplay.onchange = () => {
    prefs.showBar = toggleDisplay.checked;
    savePrefs();
    applyPrefs();
    showAnswer();
  };

  autoFillToggle.onchange = () => {
    prefs.autoFill = autoFillToggle.checked;
    if (!prefs.autoFill) {
      ++fillRun;
      fillStatus.textContent = "";
    }
    savePrefs();
  };

  autoSearchToggle.onchange = () => {
    prefs.autoSearch = autoSearchToggle.checked;
    savePrefs();
  };

  fileInput.onchange = (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (loaded) => {
      const json = String(loaded.target.result);
      try {
        loadQuestions(json, file.name);
        persistDataset(json, file.name);
        updateStatus();
        answerText.innerHTML =
          "Dataset <b>" +
          escapeHtml(file.name) +
          "</b> načten: " +
          dataset.questionCount +
          " otázek, jazyky: " +
          escapeHtml(dataset.languages.join(", ") || "bez LSI") +
          ".";
      } catch (e) {
        console.error("[potapec g02] dataset load failed", e);
        answerText.innerHTML = "Chyba při načítání JSON: " + escapeHtml(e.message);
      }
    };
    reader.readAsText(file);
  };

  clearButton.onclick = () => {
    questions = [];
    dataset = { name: null, questionCount: 0, languages: [], unknownTypes: [] };
    try {
      localStorage.removeItem(STORAGE_DATASET_KEY);
    } catch (e) {
      console.warn("[potapec g02] dataset not removed from storage", e);
    }
    updateStatus();
    answerText.innerHTML = "Dataset zapomenut.";
  };

  helpButton.onclick = () => {
    helpPanel.style.display = helpPanel.style.display === "none" ? "block" : "none";
  };

  const isEditable = (target) =>
    !!target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].indexOf(target.tagName) !== -1);

  window.addEventListener("keydown", e => {
    if (e.defaultPrevented || e.isComposing || !e.ctrlKey ||
        e.altKey || e.shiftKey || e.metaKey ||
        !["F7", "F8"].includes(e.key)) return;

    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;

    if (e.key === "F7") {
      prefs.hideUI = !prefs.hideUI;
      applyPrefs();
      savePrefs();
      if (prefs.autoSearch) showAnswer();
    } else {
      autoFillToggle.checked = !prefs.autoFill;
      autoFillToggle.onchange();
      fillStatus.textContent = prefs.autoFill
        ? "Automatika zapnuta."
        : "Automatika vypnuta.";
    }
  }, true);

  document.addEventListener("keydown", (event) => {
    if (prefs.hideUI || event.key !== ";" || isEditable(event.target)) return;
    toggleDisplay.checked = !toggleDisplay.checked;
    toggleDisplay.onchange();
  });

  document.addEventListener("mousedown", (event) => {
    if (prefs.hideUI || event.button !== 1) return;
    event.preventDefault();
    toggleDisplay.checked = !toggleDisplay.checked;
    toggleDisplay.onchange();
  });

  let selectionTimer = null;
  let lastSelection = "";
  let selecting = false;
  document.addEventListener("mousedown", event => {
    ++fillRun;
    selecting = event.button === 0 && !isEditable(event.target) &&
      !bottomAnswerDiv.contains(event.target) && !helpContainer.contains(event.target);
  }, true);
  document.addEventListener("mouseup", event => {
    const started = selecting;
    selecting = false;
    if (!started || event.button !== 0 || !prefs.autoFill || !questions.length) return;
    const selection = window.getSelection();
    if (selection.isCollapsed || !String(selection).trim()) return;
    const run = fillRun;
    const text = String(selection);
    clearTimeout(selectionTimer);
    setTimeout(() => {
      if (run !== fillRun || !prefs.autoFill || String(window.getSelection()) !== text) return;
      lastSelection = text.trim();
      fillButton.click();
    }, 100);
  }, true);
  document.addEventListener("selectionchange", () => {
    if (!barVisible() || !prefs.autoSearch || (selecting && prefs.autoFill)) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      const selection = window.getSelection ? String(window.getSelection()).trim() : "";
      if (!barVisible() || !selection || selection === lastSelection) return;
      lastSelection = selection;
      showAnswer();
    }, 300);
  });

  loadPrefs();
  applyPrefs();
  restoreDataset();
  updateStatus();

  // Exposed for debugging from the browser console.
  window.potapecG02 = {
    loadQuestions: loadQuestions,
    findMatches: findMatches,
    formatAnswer: formatAnswer,
    buildAnswerHtml: buildAnswerHtml,
    normalize: normalize,
    pickLang: pickLang,
    get questions() {
      return questions;
    },
    get dataset() {
      return dataset;
    },
  };

  console.log("[potapec g02] multilang answer finder " + VERSION + " loaded");
})();
