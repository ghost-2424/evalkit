#!/usr/bin/env node
/**
 * EvalKit CLI — evalkit score | compare | bench | demo
 * Licencia MIT — 2026 EvalKit Contributors.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateResponse, compareResponses, runBenchmark, VERSION } from "../src/evaluator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? "\x1b[" + code + "m" + s + "\x1b[0m" : String(s));
const bold = paint("1");
const dim = paint("2");
const green = paint("32");
const red = paint("31");
const amber = paint("33");
const blue = paint("34");

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) flags[a.slice(2)] = argv[++i];
      else flags[a.slice(2)] = true;
    } else positional.push(a);
  }
  return { positional, flags };
}

function readText(file) {
  if (!fs.existsSync(file)) throw new Error("No encuentro el archivo: " + file);
  return fs.readFileSync(file, "utf8");
}

function readJson(file) {
  const txt = readText(file);
  try {
    return JSON.parse(txt);
  } catch (err) {
    throw new Error("El archivo " + file + " no es JSON válido: " + err.message);
  }
}

/** Lee criterios desde --criteria archivo.json o --criteria-json '{...}'. */
function loadCriteria(flags) {
  if (flags["criteria-json"]) {
    try {
      return JSON.parse(String(flags["criteria-json"]));
    } catch (err) {
      throw new Error("--criteria-json no es JSON válido: " + err.message);
    }
  }
  if (flags.criteria) return readJson(String(flags.criteria));
  return {};
}

/** Si el argumento es un archivo existente lo lee; si no, lo usa como texto. */
function textOrFile(arg) {
  if (arg === "-") return fs.readFileSync(0, "utf8");
  if (fs.existsSync(arg) && fs.statSync(arg).isFile()) return fs.readFileSync(arg, "utf8");
  return arg;
}

function listFlag(v) {
  if (v == null || v === true) return [];
  return String(v).split(",").map((s) => s.trim()).filter(Boolean);
}

/** Permite criterios rápidos por banderas: --include, --exclude, --max-words, --min-words, --json, --keys, --citations, --structure, --context */
function applyQuickFlags(criteria, flags) {
  const c = { ...criteria };
  if (flags.include) c.mustInclude = [...(c.mustInclude || []), ...listFlag(flags.include)];
  if (flags.exclude) c.mustExclude = [...(c.mustExclude || []), ...listFlag(flags.exclude)];
  if (flags["max-words"]) c.maxWords = Number(flags["max-words"]);
  if (flags["min-words"]) c.minWords = Number(flags["min-words"]);
  if (flags["valid-json"] || flags.json) c.validJson = true;
  if (flags.keys) c.requiredKeys = [...(c.requiredKeys || []), ...listFlag(flags.keys)];
  if (flags.citations) c.hasCitations = true;
  if (flags.structure) c.hasStructure = true;
  if (flags.context) c.groundedness = textOrFile(String(flags.context));
  if (flags["pass-score"]) c.passScore = Number(flags["pass-score"]);
  return c;
}

function bar(score, width = 20) {
  const filled = Math.round((Math.max(0, Math.min(100, score)) / 100) * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

function mark(ok) {
  return ok ? green("✔") : red("✘");
}

function fmtScore(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function printChecks(checks, indent = "  ") {
  for (const k of checks) {
    console.log(indent + mark(k.passed) + " " + k.label + " " + dim("(" + fmtScore(k.score) + "/100)"));
    console.log(indent + "   " + dim(k.detail));
  }
}

function help() {
  console.log(bold("EvalKit " + VERSION) + " — evalúa y compara respuestas de IA (sin dependencias)");
  console.log("");
  console.log(bold("Uso:"));
  console.log("  evalkit score <respuesta.txt | \"texto\"> [criterios]     Puntúa una respuesta de 0 a 100");
  console.log("  evalkit compare <a.txt> <b.txt> [criterios]             Compara el Modelo A contra el Modelo B");
  console.log("  evalkit bench <suite.json> [--out reporte.md] [--json]  Ejecuta una suite de varios casos");
  console.log("  evalkit demo                                            Muestra una demostración completa");
  console.log("");
  console.log(bold("Criterios (archivo o banderas rápidas):"));
  console.log("  --criteria archivo.json     Rúbrica en JSON");
  console.log("  --criteria-json '{...}'     Rúbrica en JSON escrita directamente");
  console.log("  --include \"a, b\"            Palabras requeridas (mustInclude)");
  console.log("  --exclude \"x, y\"            Palabras prohibidas (mustExclude)");
  console.log("  --min-words N / --max-words N");
  console.log("  --json                      Exige JSON válido");
  console.log("  --keys \"clave1, clave2\"     Claves JSON obligatorias");
  console.log("  --citations / --structure   Exige citas / títulos o listas");
  console.log("  --context fuente.txt        Mide la fidelidad al contexto");
  console.log("  --json                      (en bench) imprime el resultado como JSON");
  console.log("");
  console.log("Web: https://ghost-2424.github.io/evalkit/");
}

function cmdScore(positional, flags) {
  if (!positional[0]) throw new Error("Falta la respuesta. Ejemplo: evalkit score respuesta.txt --include \"hola\"");
  const criteria = applyQuickFlags(loadCriteria(flags), flags);
  const res = evaluateResponse(textOrFile(positional[0]), criteria);
  if (flags.json || flags["json-output"]) {
    console.log(JSON.stringify(res, null, 2));
    return res.passed ? 0 : 1;
  }
  console.log(bold("EvalKit · Puntaje de la respuesta"));
  console.log("");
  const color = res.score >= 80 ? green : res.score >= 50 ? amber : red;
  console.log("  " + color(bar(res.score)) + "  " + bold(fmtScore(res.score) + "/100") + "  " + (res.passed ? green("APROBADA") : red("NO APROBADA")));
  console.log("  " + dim(res.words + " palabras"));
  console.log("");
  printChecks(res.checks);
  console.log("");
  console.log("  " + res.summary);
  return res.passed ? 0 : 1;
}

function cmdCompare(positional, flags) {
  if (!positional[0] || !positional[1]) throw new Error("Faltan respuestas. Ejemplo: evalkit compare a.txt b.txt --criteria rubrica.json");
  const criteria = applyQuickFlags(loadCriteria(flags), flags);
  const res = compareResponses(textOrFile(positional[0]), textOrFile(positional[1]), criteria);
  if (flags.json || flags["json-output"]) {
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  console.log(bold("EvalKit · Comparación A/B"));
  console.log("");
  console.log("  Modelo A  " + blue(bar(res.a.score)) + "  " + bold(fmtScore(res.a.score) + "/100") + "  " + dim(res.a.words + " palabras"));
  console.log("  Modelo B  " + amber(bar(res.b.score)) + "  " + bold(fmtScore(res.b.score) + "/100") + "  " + dim(res.b.words + " palabras"));
  console.log("");
  console.log("  " + bold("Ganador: ") + (res.winner === "Empate" ? amber("Empate") : green("Modelo " + res.winner)));
  console.log("");
  if (res.breakdown.length) {
    console.log("  " + dim("Criterio".padEnd(34) + "Modelo A   Modelo B   Mejor"));
    for (const r of res.breakdown) {
      console.log(
        "  " + r.label.padEnd(34) +
          (mark(r.aPassed) + " " + fmtScore(r.a)).padEnd(useColor ? 20 : 11) +
          (mark(r.bPassed) + " " + fmtScore(r.b)).padEnd(useColor ? 20 : 11) +
          r.better
      );
    }
    console.log("");
  }
  console.log("  " + res.explanation);
  return 0;
}

function cmdBench(positional, flags) {
  if (!positional[0]) throw new Error("Falta la suite. Ejemplo: evalkit bench examples/benchmark-es.json");
  const dataset = readJson(positional[0]);
  const res = runBenchmark(dataset);
  if (flags.out) {
    fs.writeFileSync(String(flags.out), res.report, "utf8");
  }
  if (flags.json || flags["json-output"]) {
    console.log(JSON.stringify({ summary: res.summary, results: res.results }, null, 2));
  } else {
    const s = res.summary;
    console.log(bold("EvalKit · Benchmark: " + s.name));
    console.log("");
    for (const r of res.results) {
      const icon = r.correct ? green("✔") : red("✘");
      if (r.type === "compare") {
        console.log("  " + icon + " " + r.title + dim("  [A/B]  A " + fmtScore(r.scoreA) + " · B " + fmtScore(r.scoreB) + "  → ganador: " + r.winner));
      } else {
        console.log("  " + icon + " " + r.title + dim("  " + fmtScore(r.score) + "/100  " + (r.passed ? "aprobado" : "no aprobado")));
      }
    }
    console.log("");
    console.log("  Casos: " + s.total + "   Aprobados: " + s.passed + "   Tasa de aprobación: " + bold(s.passRate + "%"));
    console.log("  Precisión (coincide con lo esperado): " + bold(s.accuracy + "%") + "   Puntaje promedio: " + s.averageScore + "/100");
    if (flags.out) console.log("  Reporte Markdown guardado en: " + flags.out);
    else if (flags.report) {
      console.log("");
      console.log(res.report);
    }
  }
  return res.summary.accuracy === 100 ? 0 : 1;
}

function cmdDemo() {
  const line = dim("─".repeat(60));
  console.log(bold(blue("EvalKit " + VERSION)) + " · demostración");
  console.log(line);

  console.log(bold("\n1) Puntuar una respuesta de soporte\n"));
  const soporte = "Hola, lamentamos el inconveniente. Puedes solicitar el reembolso desde tu cuenta en un plazo de 30 días. Si necesitas ayuda, responde a este mensaje.";
  const ev = evaluateResponse(soporte, { mustInclude: ["reembolso", "30 días"], mustExclude: ["garantizado"], minWords: 10, maxWords: 60 });
  console.log("  " + green(bar(ev.score)) + "  " + bold(fmtScore(ev.score) + "/100"));
  printChecks(ev.checks);

  console.log(bold("\n2) Comparar Modelo A vs Modelo B (salida JSON)\n"));
  const cmp = compareResponses(
    '{"nombre": "Ana", "edad": 31, "ciudad": "San Juan"}',
    'Claro, aquí tienes: nombre Ana, edad 31',
    { validJson: true, requiredKeys: ["nombre", "edad", "ciudad"] }
  );
  console.log("  Modelo A  " + blue(bar(cmp.a.score)) + "  " + fmtScore(cmp.a.score) + "/100");
  console.log("  Modelo B  " + amber(bar(cmp.b.score)) + "  " + fmtScore(cmp.b.score) + "/100");
  console.log("  " + cmp.explanation);

  console.log(bold("\n3) Ejecutar la suite de ejemplo\n"));
  const suitePath = path.join(ROOT, "examples", "benchmark-es.json");
  const bench = runBenchmark(JSON.parse(fs.readFileSync(suitePath, "utf8")));
  for (const r of bench.results) {
    const icon = r.correct ? green("✔") : red("✘");
    const extra = r.type === "compare" ? "ganador: " + r.winner : fmtScore(r.score) + "/100";
    console.log("  " + icon + " " + r.title + dim("  " + extra));
  }
  const s = bench.summary;
  console.log("");
  console.log("  Tasa de aprobación: " + bold(s.passRate + "%") + "   Precisión: " + bold(s.accuracy + "%") + "   Promedio: " + s.averageScore + "/100");
  console.log(line);
  console.log("Prueba la web interactiva: https://ghost-2424.github.io/evalkit/");
  return 0;
}

function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional.shift();
  try {
    let code = 0;
    switch (cmd) {
      case "score": code = cmdScore(positional, flags); break;
      case "compare": code = cmdCompare(positional, flags); break;
      case "bench": code = cmdBench(positional, flags); break;
      case "demo": code = cmdDemo(); break;
      case "version": case "--version": case "-v": console.log(VERSION); break;
      case undefined: if (flags.version) { console.log(VERSION); break; }
      /* fallthrough */
    case "help": case "--help": case "-h": help(); break;
      default:
        console.error("Comando desconocido: " + cmd);
        help();
        code = 2;
    }
    process.exitCode = code;
  } catch (err) {
    console.error(red("Error: ") + err.message);
    process.exitCode = 2;
  }
}

main();
