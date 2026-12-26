/**
 * EvalKit — evaluador y comparador A/B de respuestas de IA (sin dependencias externas).
 *
 * Incluye:
 *  - evaluateResponse(response, criteria): puntúa una respuesta de 0 a 100 con rúbricas configurables.
 *  - compareResponses(respA, respB, criteria): comparación A/B con ganador y explicación en español.
 *  - runBenchmark(dataset): ejecuta suites de varios casos y genera un reporte Markdown.
 *
 * Criterios admitidos:
 *  - mustInclude / mustExclude: palabras o frases obligatorias / prohibidas.
 *  - validJson + requiredKeys: JSON válido y claves obligatorias.
 *  - minWords / maxWords: límites de longitud.
 *  - hasCitations: exige citas o fuentes.
 *  - hasStructure: exige títulos o listas.
 *  - groundedness: fidelidad al contexto (solapamiento léxico con un texto fuente).
 *
 * Licencia MIT — 2026 EvalKit Contributors.
 */

export const VERSION = "0.1.0";

// ---------------------------------------------------------------------------
// Utilidades de texto
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(
  (
    "a al algo algunas algunos ante antes como con contra cual cuando de del desde donde dos el ella ellas ellos en entre era " +
    "eran es esa esas ese eso esos esta estaba estan este esto estos ha han hasta hay la las le les lo los mas me mi " +
    "mis mucho muy no nos o otra otras otro otros para pero poco por porque que se sea ser si sin sobre solo son su " +
    "sus tambien te tiene tienen llamado llamada dice dicho hace hecho puede pueden debe deben sido siendo estar sido todo todos tu tus un una uno unas unos y ya yo e u ni " +
    "the a an and or of to in on for with is are was were be been by at from as it its this that these those not but can will " +
    "would should could has have had do does did you your we our they their he she his her i"
  ).split(/\s+/)
);

/** Quita acentos y pasa a minúsculas. */
export function normalize(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Cuenta las palabras de un texto (separa por espacios). */
export function countWords(text) {
  const t = String(text ?? "").trim();
  if (!t) return 0;
  return t.split(/\s+/).length;
}

/** Divide un texto en palabras normalizadas (sin signos). */
export function tokenize(text) {
  return normalize(text)
    .replace(/[^a-z0-9ñ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Palabras con contenido: sin palabras vacías y de 3 letras o más (o números). */
export function contentTokens(text) {
  return tokenize(text).filter((w) => /^\d+$/.test(w) || (w.length >= 3 && !STOPWORDS.has(w)));
}

// Raíz sencilla: quita plurales (-s, -es) para que "planetas" coincida con "planeta".
function stem(word) {
  if (/^\d+$/.test(word)) return word;
  if (word.length > 4 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s")) return word.slice(0, -1);
  return word;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
}

/**
 * Busca una palabra o frase dentro de un texto.
 * - No distingue mayúsculas ni acentos.
 * - Respeta los límites de palabra ("no" no coincide con "nosotros").
 * - Tolera plurales sencillos ("reembolso" coincide con "reembolsos").
 */
export function containsPhrase(text, phrase) {
  const hay = normalize(text);
  const needle = normalize(phrase).trim();
  if (!needle) return false;
  const parts = needle.split(/\s+/).map(escapeRegExp);
  const body = parts.join("[\\s\\p{P}]+");
  const re = new RegExp("(^|[^\\p{L}\\p{N}])" + body + "(?:s|es)?(?=$|[^\\p{L}\\p{N}])", "u");
  return re.test(hay);
}

function toList(value) {
  if (value == null || value === false) return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === "string") return value.split(",").map((v) => v.trim()).filter(Boolean);
  return [String(value)];
}

function round(n, d = 1) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function quoteList(items) {
  return items.map((i) => "«" + i + "»").join(", ");
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

/** Extrae un bloque de código con JSON si existe. */
function stripCodeFence(text) {
  const fence = String.fromCharCode(96, 96, 96);
  const t = String(text ?? "");
  const start = t.indexOf(fence);
  if (start === -1) return t.trim();
  const end = t.indexOf(fence, start + 3);
  if (end === -1) return t.trim();
  let inner = t.slice(start + 3, end);
  inner = inner.replace(/^[ \t]*(?:json|JSON)[ \t]*\r?\n/, "");
  return inner.trim();
}

/** Intenta leer JSON (acepta bloques de código Markdown). */
export function parseJsonLoose(text) {
  const raw = stripCodeFence(text);
  if (!raw) return { ok: false, error: "La respuesta está vacía." };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

function hasKeyPath(obj, path) {
  const parts = String(path).split(".");
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== "object") return false;
    if (Array.isArray(cur)) {
      if (/^\d+$/.test(p) && Number(p) < cur.length) {
        cur = cur[Number(p)];
        continue;
      }
      return false;
    }
    if (!Object.prototype.hasOwnProperty.call(cur, p)) return false;
    cur = cur[p];
  }
  return true;
}

// ---------------------------------------------------------------------------
// Citas y estructura
// ---------------------------------------------------------------------------

const CITATION_PATTERNS = [
  /\[\d{1,3}\]/, // [1]
  /\[\^[^\]]+\]/, // nota al pie
  /\]\(\s*https?:\/\//i, // enlace Markdown
  /https?:\/\/\S+/i, // URL suelta
  /\((?:[^()]*\b(?:19|20)\d{2}[a-z]?[^()]*)\)/, // (García, 2021)
  /\b(?:fuente|fuentes|referencia|referencias|seg[uú]n|citado en|source|sources)\b\s*:?/i,
  /\bdoi\s*:?\s*10\.\d{4,}/i,
];

/** Devuelve true si el texto incluye alguna cita o fuente reconocible. */
export function detectCitations(text) {
  const t = String(text ?? "");
  return CITATION_PATTERNS.some((re) => re.test(t));
}

/** Analiza si el texto tiene títulos y/o listas. */
export function detectStructure(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  let headings = 0;
  let listItems = 0;
  for (const line of lines) {
    if (/^\s{0,3}#{1,6}\s+\S/.test(line)) headings++;
    else if (/^\s*\*\*[^*]+\*\*\s*:?\s*$/.test(line)) headings++;
    else if (/^\s*(?:[-*+•]|\d{1,3}[.)])\s+\S/.test(line)) listItems++;
  }
  return { headings, listItems, structured: headings > 0 || listItems >= 2 };
}

// ---------------------------------------------------------------------------
// Fidelidad al contexto (groundedness)
// ---------------------------------------------------------------------------

/**
 * Calcula qué parte de las palabras con contenido de la respuesta aparece en el contexto.
 * Devuelve un valor entre 0 y 1 y la lista de palabras no respaldadas.
 */
export function groundednessScore(response, context) {
  const resp = [...new Set(contentTokens(response).map(stem))];
  const ctx = new Set(contentTokens(context).map(stem));
  if (resp.length === 0) return { score: 0, unsupported: [], total: 0 };
  const unsupported = resp.filter((w) => !ctx.has(w));
  return { score: (resp.length - unsupported.length) / resp.length, unsupported, total: resp.length };
}

// ---------------------------------------------------------------------------
// Evaluación de una respuesta
// ---------------------------------------------------------------------------

const LABELS = {
  mustInclude: "Palabras requeridas",
  mustExclude: "Palabras prohibidas",
  validJson: "JSON válido",
  requiredKeys: "Claves JSON obligatorias",
  minWords: "Mínimo de palabras",
  maxWords: "Límite de palabras",
  hasCitations: "Citas o fuentes",
  hasStructure: "Estructura (títulos o listas)",
  groundedness: "Fidelidad al contexto",
};

function isEnabled(v) {
  return v === true || v === "true";
}

function num(v) {
  if (v == null || v === "" || v === false) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Evalúa una respuesta de IA contra una rúbrica.
 *
 * @param {string} response Texto de la respuesta.
 * @param {object} criteria Rúbrica (ver cabecera del archivo).
 * @returns {{score:number, passed:boolean, words:number, checks:Array, summary:string}}
 */
export function evaluateResponse(response, criteria = {}) {
  const text = response == null ? "" : String(response);
  const c = criteria || {};
  const weights = c.weights && typeof c.weights === "object" ? c.weights : {};
  const checks = [];
  const words = countWords(text);

  const add = (id, ratio, passed, detail, extra = {}) => {
    const w = num(weights[id]);
    checks.push({
      id,
      label: LABELS[id] || id,
      score: round(Math.max(0, Math.min(1, ratio)) * 100),
      passed: Boolean(passed),
      weight: w != null && w > 0 ? w : 1,
      detail,
      ...extra,
    });
  };

  const include = toList(c.mustInclude);
  if (include.length) {
    const found = include.filter((k) => containsPhrase(text, k));
    const missing = include.filter((k) => !found.includes(k));
    add(
      "mustInclude",
      found.length / include.length,
      missing.length === 0,
      missing.length === 0
        ? "Contiene todas las palabras requeridas: " + quoteList(include) + "."
        : "Faltan: " + quoteList(missing) + " (" + found.length + " de " + include.length + " encontradas).",
      { missing, found }
    );
  }

  const exclude = toList(c.mustExclude);
  if (exclude.length) {
    const bad = exclude.filter((k) => containsPhrase(text, k));
    add(
      "mustExclude",
      (exclude.length - bad.length) / exclude.length,
      bad.length === 0,
      bad.length === 0 ? "No usa ninguna palabra prohibida." : "Usa palabras prohibidas: " + quoteList(bad) + ".",
      { found: bad }
    );
  }

  const wantsJson = isEnabled(c.validJson) || toList(c.requiredKeys).length > 0;
  let parsed = null;
  if (wantsJson) {
    parsed = parseJsonLoose(text);
    add(
      "validJson",
      parsed.ok ? 1 : 0,
      parsed.ok,
      parsed.ok ? "La respuesta es JSON válido." : "La respuesta no es JSON válido: " + parsed.error
    );
  }

  const keys = toList(c.requiredKeys);
  if (keys.length) {
    if (!parsed || !parsed.ok) {
      add("requiredKeys", 0, false, "No se pueden revisar las claves porque el JSON no es válido.", { missing: keys });
    } else {
      const present = keys.filter((k) => hasKeyPath(parsed.value, k));
      const missing = keys.filter((k) => !present.includes(k));
      add(
        "requiredKeys",
        present.length / keys.length,
        missing.length === 0,
        missing.length === 0
          ? "Tiene todas las claves obligatorias: " + quoteList(keys) + "."
          : "Faltan las claves: " + quoteList(missing) + ".",
        { missing, found: present }
      );
    }
  }

  const minW = num(c.minWords);
  if (minW != null && minW > 0) {
    const ok = words >= minW;
    add(
      "minWords",
      ok ? 1 : words / minW,
      ok,
      ok
        ? "Tiene " + words + " palabras (mínimo " + minW + ")."
        : "Es demasiado corta: " + words + " palabras (mínimo " + minW + ")."
    );
  }

  const maxW = num(c.maxWords);
  if (maxW != null && maxW > 0) {
    const ok = words <= maxW;
    add(
      "maxWords",
      ok ? 1 : maxW / Math.max(words, 1),
      ok,
      ok
        ? "Tiene " + words + " palabras (límite " + maxW + ")."
        : "Se pasa del límite: " + words + " palabras (máximo " + maxW + ")."
    );
  }

  if (isEnabled(c.hasCitations)) {
    const ok = detectCitations(text);
    add(
      "hasCitations",
      ok ? 1 : 0,
      ok,
      ok ? "Incluye citas o fuentes." : "No incluye citas ni fuentes (por ejemplo [1], una URL o «Fuente:»)."
    );
  }

  if (isEnabled(c.hasStructure)) {
    const s = detectStructure(text);
    add(
      "hasStructure",
      s.structured ? 1 : s.listItems === 1 ? 0.5 : 0,
      s.structured,
      s.structured
        ? "Tiene estructura: " + s.headings + " título(s) y " + s.listItems + " elemento(s) de lista."
        : "No tiene títulos ni listas; usa «# Título» o viñetas «- »."
    );
  }

  let context = null;
  let minGround = 0.6;
  if (typeof c.groundedness === "string" && c.groundedness.trim()) context = c.groundedness;
  else if (c.groundedness && typeof c.groundedness === "object") {
    context = c.groundedness.context ?? c.context ?? null;
    if (num(c.groundedness.minScore) != null) minGround = num(c.groundedness.minScore);
  } else if (isEnabled(c.groundedness) && typeof c.context === "string") context = c.context;
  if (context == null && typeof c.context === "string" && c.context.trim() && c.groundedness !== false) {
    context = c.context;
  }
  if (context != null && String(context).trim()) {
    if (num(c.minGroundedness) != null) minGround = num(c.minGroundedness);
    const g = groundednessScore(text, context);
    const ok = g.score >= minGround;
    add(
      "groundedness",
      g.score,
      ok,
      "El " +
        Math.round(g.score * 100) +
        "% de las palabras clave de la respuesta aparece en el contexto (mínimo " +
        Math.round(minGround * 100) +
        "%)." +
        (g.unsupported.length ? " Sin respaldo: " + quoteList(g.unsupported.slice(0, 6)) + "." : ""),
      { unsupported: g.unsupported }
    );
  }

  const totalWeight = checks.reduce((s, k) => s + k.weight, 0);
  const score = checks.length ? round(checks.reduce((s, k) => s + k.score * k.weight, 0) / totalWeight) : 100;
  const passScore = num(c.passScore) ?? 70;
  const hardFail = checks.some((k) => !k.passed);
  const passed = checks.length === 0 ? true : !hardFail && score >= passScore;

  let summary;
  if (!checks.length) summary = "No se definieron criterios, así que no hay nada que comprobar.";
  else if (passed) summary = "Aprobada con " + score + "/100: cumple todos los criterios.";
  else {
    const failed = checks.filter((k) => !k.passed).map((k) => k.label.toLowerCase());
    summary =
      failed.length > 0
        ? "No aprobada (" + score + "/100). Falla en: " + failed.join(", ") + "."
        : "No aprobada (" + score + "/100): no llega al mínimo de " + passScore + ".";
  }

  return { score, passed, words, passScore, checks, summary };
}

// ---------------------------------------------------------------------------
// Comparación A/B
// ---------------------------------------------------------------------------

function fmt(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/**
 * Compara dos respuestas lado a lado.
 * @returns {{a:object, b:object, winner:"A"|"B"|"Empate", difference:number, explanation:string, breakdown:Array}}
 */
export function compareResponses(respA, respB, criteria = {}) {
  const a = evaluateResponse(respA, criteria);
  const b = evaluateResponse(respB, criteria);
  const diff = round(a.score - b.score);
  let winner = "Empate";
  if (Math.abs(diff) >= 0.5) winner = diff > 0 ? "A" : "B";

  const ids = [...new Set([...a.checks.map((k) => k.id), ...b.checks.map((k) => k.id)])];
  const breakdown = ids.map((id) => {
    const ca = a.checks.find((k) => k.id === id);
    const cb = b.checks.find((k) => k.id === id);
    const sa = ca ? ca.score : 0;
    const sb = cb ? cb.score : 0;
    return {
      id,
      label: (ca || cb).label,
      a: sa,
      b: sb,
      aPassed: ca ? ca.passed : false,
      bPassed: cb ? cb.passed : false,
      aDetail: ca ? ca.detail : "",
      bDetail: cb ? cb.detail : "",
      better: Math.abs(sa - sb) < 0.5 ? "Empate" : sa > sb ? "A" : "B",
    };
  });

  let explanation;
  if (winner === "Empate") {
    explanation = "Empate: el Modelo A y el Modelo B obtienen " + fmt(a.score) + "/100";
    if (a.passed === b.passed) explanation += a.passed ? " y ambos cumplen los criterios." : " y ninguno cumple todos los criterios.";
    else explanation += ".";
  } else {
    const win = winner === "A" ? a : b;
    const lose = winner === "A" ? b : a;
    const name = "Modelo " + winner;
    const other = "Modelo " + (winner === "A" ? "B" : "A");
    const advantages = breakdown.filter((r) => r.better === winner).map((r) => r.label.toLowerCase());
    explanation = "Gana el " + name + " con " + fmt(win.score) + "/100 frente a " + fmt(lose.score) + "/100 del " + other + ".";
    if (advantages.length) explanation += " Es mejor en: " + advantages.join(", ") + ".";
    if (win.passed && !lose.passed) explanation += " Además, solo el " + name + " aprueba todos los criterios.";
    else if (!win.passed && !lose.passed) explanation += " Aun así, ninguno de los dos aprueba todos los criterios.";
  }

  return {
    a: { score: a.score, passed: a.passed, words: a.words, checks: a.checks, summary: a.summary },
    b: { score: b.score, passed: b.passed, words: b.words, checks: b.checks, summary: b.summary },
    winner,
    difference: Math.abs(diff),
    breakdown,
    explanation,
  };
}

// ---------------------------------------------------------------------------
// Benchmarks (suites de varios casos)
// ---------------------------------------------------------------------------

function normalizeDataset(dataset) {
  if (Array.isArray(dataset)) return { name: "Benchmark EvalKit", cases: dataset };
  if (dataset && typeof dataset === "object" && Array.isArray(dataset.cases)) return dataset;
  throw new Error('El dataset debe ser una lista de casos o un objeto con la propiedad "cases".');
}

/**
 * Ejecuta una suite de evaluación.
 * Cada caso puede ser:
 *  - de puntuación: { id, response, criteria, expectPass? }
 *  - de comparación: { id, responseA, responseB, criteria, expectedWinner? }
 *
 * "accuracy" = porcentaje de casos cuyo resultado coincide con lo esperado
 * (expectPass / expectedWinner). Si un caso no indica lo esperado, se considera
 * correcto cuando aprueba.
 */
export function runBenchmark(dataset) {
  const data = normalizeDataset(dataset);
  const baseCriteria = data.criteria && typeof data.criteria === "object" ? data.criteria : {};
  const results = [];

  data.cases.forEach((raw, index) => {
    const kase = raw || {};
    const id = kase.id || "caso-" + (index + 1);
    const title = kase.title || kase.name || id;
    const criteria = { ...baseCriteria, ...(kase.criteria || {}) };
    const isCompare = kase.responseA !== undefined || kase.responseB !== undefined || kase.type === "compare";

    if (isCompare) {
      const cmp = compareResponses(kase.responseA ?? "", kase.responseB ?? "", criteria);
      const expected = kase.expectedWinner ?? null;
      const correct = expected != null ? cmp.winner === expected : cmp.a.passed || cmp.b.passed;
      const passed =
        cmp.winner === "A" ? cmp.a.passed : cmp.winner === "B" ? cmp.b.passed : cmp.a.passed && cmp.b.passed;
      results.push({
        id,
        title,
        type: "compare",
        scoreA: cmp.a.score,
        scoreB: cmp.b.score,
        score: Math.max(cmp.a.score, cmp.b.score),
        winner: cmp.winner,
        expectedWinner: expected,
        passed,
        correct,
        explanation: cmp.explanation,
        comparison: cmp,
      });
    } else {
      const ev = evaluateResponse(kase.response ?? "", criteria);
      const expectPass = typeof kase.expectPass === "boolean" ? kase.expectPass : null;
      const correct = expectPass != null ? ev.passed === expectPass : ev.passed;
      results.push({
        id,
        title,
        type: "score",
        score: ev.score,
        passed: ev.passed,
        expectPass,
        correct,
        summary: ev.summary,
        evaluation: ev,
      });
    }
  });

  const total = results.length;
  const passedCount = results.filter((r) => r.passed).length;
  const correctCount = results.filter((r) => r.correct).length;
  const avg = total ? round(results.reduce((s, r) => s + r.score, 0) / total) : 0;
  const summary = {
    name: data.name || "Benchmark EvalKit",
    total,
    passed: passedCount,
    failed: total - passedCount,
    correct: correctCount,
    passRate: total ? round((passedCount / total) * 100) : 0,
    accuracy: total ? round((correctCount / total) * 100) : 0,
    averageScore: avg,
  };

  const report = buildMarkdownReport(summary, results);
  return { summary, results, report };
}

function mdEscape(s) {
  return String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/** Construye el reporte Markdown de un benchmark. */
export function buildMarkdownReport(summary, results) {
  const lines = [];
  lines.push("# Reporte de EvalKit: " + summary.name);
  lines.push("");
  lines.push("| Métrica | Valor |");
  lines.push("| --- | --- |");
  lines.push("| Casos | " + summary.total + " |");
  lines.push("| Aprobados | " + summary.passed + " |");
  lines.push("| No aprobados | " + summary.failed + " |");
  lines.push("| Tasa de aprobación | " + summary.passRate + "% |");
  lines.push("| Precisión (coincide con lo esperado) | " + summary.accuracy + "% |");
  lines.push("| Puntaje promedio | " + summary.averageScore + "/100 |");
  lines.push("");
  lines.push("## Detalle por caso");
  lines.push("");
  lines.push("| Caso | Tipo | Puntaje | Resultado | Esperado | ¿Correcto? |");
  lines.push("| --- | --- | --- | --- | --- | --- |");
  for (const r of results) {
    if (r.type === "compare") {
      lines.push(
        "| " + mdEscape(r.title) + " | A/B | A " + r.scoreA + " · B " + r.scoreB + " | Ganador: " + r.winner + " | " +
          (r.expectedWinner ?? "—") + " | " + (r.correct ? "Sí" : "No") + " |"
      );
    } else {
      lines.push(
        "| " + mdEscape(r.title) + " | Puntaje | " + r.score + "/100 | " + (r.passed ? "Aprobado" : "No aprobado") + " | " +
          (r.expectPass == null ? "—" : r.expectPass ? "Aprobado" : "No aprobado") + " | " + (r.correct ? "Sí" : "No") + " |"
      );
    }
  }
  lines.push("");
  lines.push("## Observaciones");
  lines.push("");
  for (const r of results) {
    lines.push("- **" + mdEscape(r.title) + "**: " + mdEscape(r.type === "compare" ? r.explanation : r.summary));
  }
  lines.push("");
  lines.push("_Generado por EvalKit " + VERSION + " — 2026 EvalKit Contributors (MIT)._");
  lines.push("");
  return lines.join("\n");
}

export default {
  VERSION,
  evaluateResponse,
  compareResponses,
  runBenchmark,
  buildMarkdownReport,
  countWords,
  groundednessScore,
};
