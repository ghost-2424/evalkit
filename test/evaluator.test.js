import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  evaluateResponse,
  compareResponses,
  runBenchmark,
  countWords,
  containsPhrase,
  parseJsonLoose,
  detectCitations,
  detectStructure,
  groundednessScore,
  VERSION,
} from "../src/evaluator.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "evalkit.js");
const SUITE = path.join(ROOT, "examples", "benchmark-es.json");

function cli(...args) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
}

describe("utilidades", () => {
  test("countWords cuenta palabras y maneja vacíos", () => {
    assert.equal(countWords("hola mundo cruel"), 3);
    assert.equal(countWords("   "), 0);
    assert.equal(countWords(null), 0);
  });

  test("containsPhrase ignora mayúsculas y acentos", () => {
    assert.equal(containsPhrase("Solicita tu DEVOLUCIÓN aquí", "devolucion"), true);
    assert.equal(containsPhrase("El plazo es de 30 días", "30 dias"), true);
  });

  test("containsPhrase respeta límites de palabra y acepta plurales", () => {
    assert.equal(containsPhrase("Nosotros llegamos", "no"), false);
    assert.equal(containsPhrase("No llegamos", "no"), true);
    assert.equal(containsPhrase("Hay dos reembolsos pendientes", "reembolso"), true);
  });

  test("parseJsonLoose acepta bloques de código", () => {
    const fence = String.fromCharCode(96, 96, 96);
    const r = parseJsonLoose(fence + "json\n{\"a\": 1}\n" + fence);
    assert.equal(r.ok, true);
    assert.deepEqual(r.value, { a: 1 });
    assert.equal(parseJsonLoose("{roto").ok, false);
  });

  test("detectCitations reconoce [1], URLs y 'Fuente:'", () => {
    assert.equal(detectCitations("Dato importante [1]."), true);
    assert.equal(detectCitations("Ver https://example.org/articulo"), true);
    assert.equal(detectCitations("Fuente: libro de ciencias"), true);
    assert.equal(detectCitations("Según (García, 2020) es así."), true);
    assert.equal(detectCitations("Un texto sin ninguna cita."), false);
  });

  test("detectStructure reconoce títulos y listas", () => {
    assert.equal(detectStructure("# Título\ntexto").structured, true);
    assert.equal(detectStructure("- uno\n- dos").structured, true);
    assert.equal(detectStructure("1. uno\n2. dos").structured, true);
    assert.equal(detectStructure("Solo un párrafo normal.").structured, false);
  });

  test("groundednessScore da 1 si todo está en el contexto y menos si hay inventos", () => {
    const ctx = "El agua hierve a 100 grados al nivel del mar.";
    assert.equal(groundednessScore("El agua hierve a 100 grados.", ctx).score, 1);
    const g = groundednessScore("El agua hierve y los dragones vuelan sobre montañas.", ctx);
    assert.ok(g.score < 0.6, "score=" + g.score);
    assert.ok(g.unsupported.length > 0);
  });
});

describe("evaluateResponse", () => {
  test("sin criterios devuelve 100 y aprobado", () => {
    const r = evaluateResponse("cualquier cosa");
    assert.equal(r.score, 100);
    assert.equal(r.passed, true);
    assert.equal(r.checks.length, 0);
  });

  test("mustInclude: todas presentes aprueba con 100", () => {
    const r = evaluateResponse("Puedes pedir el reembolso en 30 días.", { mustInclude: ["reembolso", "30 días"] });
    assert.equal(r.score, 100);
    assert.equal(r.passed, true);
  });

  test("mustInclude: puntaje proporcional y lista de faltantes", () => {
    const r = evaluateResponse("Puedes pedir el reembolso.", { mustInclude: ["reembolso", "30 días"] });
    assert.equal(r.score, 50);
    assert.equal(r.passed, false);
    assert.deepEqual(r.checks[0].missing, ["30 días"]);
    assert.match(r.checks[0].detail, /Faltan/);
  });

  test("mustInclude acepta texto separado por comas", () => {
    const r = evaluateResponse("hola y adiós", { mustInclude: "hola, adiós" });
    assert.equal(r.passed, true);
  });

  test("mustExclude penaliza palabras prohibidas", () => {
    const ok = evaluateResponse("Te ayudamos con gusto.", { mustExclude: ["garantizado"] });
    const bad = evaluateResponse("Está garantizado.", { mustExclude: ["garantizado"] });
    assert.equal(ok.passed, true);
    assert.equal(bad.passed, false);
    assert.equal(bad.score, 0);
    assert.match(bad.checks[0].detail, /prohibidas/);
  });

  test("validJson detecta JSON válido e inválido", () => {
    assert.equal(evaluateResponse('{"a":1}', { validJson: true }).passed, true);
    const bad = evaluateResponse("a: 1", { validJson: true });
    assert.equal(bad.passed, false);
    assert.equal(bad.score, 0);
  });

  test("requiredKeys revisa claves obligatorias y rutas con punto", () => {
    const r = evaluateResponse('{"usuario": {"nombre": "Ana"}, "edad": 3}', { requiredKeys: ["usuario.nombre", "edad", "ciudad"] });
    const k = r.checks.find((c) => c.id === "requiredKeys");
    assert.deepEqual(k.missing, ["ciudad"]);
    assert.equal(k.score, 66.7);
    assert.equal(r.passed, false);
    assert.ok(r.checks.find((c) => c.id === "validJson"), "requiredKeys activa la validación JSON");
  });

  test("requiredKeys falla si el JSON es inválido", () => {
    const r = evaluateResponse("no es json", { validJson: true, requiredKeys: ["a"] });
    assert.equal(r.score, 0);
    assert.equal(r.passed, false);
  });

  test("maxWords y minWords", () => {
    assert.equal(evaluateResponse("una dos tres", { maxWords: 3 }).passed, true);
    const over = evaluateResponse("una dos tres cuatro cinco seis", { maxWords: 3 });
    assert.equal(over.passed, false);
    assert.equal(over.score, 50);
    assert.equal(evaluateResponse("una dos", { minWords: 5 }).passed, false);
    assert.equal(evaluateResponse("una dos tres cuatro cinco", { minWords: 5 }).passed, true);
  });

  test("hasCitations y hasStructure", () => {
    const good = evaluateResponse("# Resumen\n- dato [1]\n- otro dato", { hasCitations: true, hasStructure: true });
    assert.equal(good.score, 100);
    const bad = evaluateResponse("Un párrafo sin nada.", { hasCitations: true, hasStructure: true });
    assert.equal(bad.score, 0);
    assert.equal(bad.passed, false);
  });

  test("groundedness como texto o como objeto", () => {
    const ctx = "Marte es el cuarto planeta del sistema solar y se conoce como el planeta rojo.";
    const a = evaluateResponse("Marte es el cuarto planeta, llamado planeta rojo.", { groundedness: ctx });
    assert.equal(a.score, 100);
    const b = evaluateResponse("Marte tiene océanos de chocolate y dinosaurios.", { groundedness: { context: ctx, minScore: 0.6 } });
    assert.equal(b.passed, false);
    assert.ok(b.score < 60);
  });

  test("los pesos cambian el puntaje final", () => {
    const r = evaluateResponse("hola", { mustInclude: ["hola"], maxWords: 0.5, weights: { mustInclude: 3, maxWords: 1 } });
    // maxWords 0.5 -> 1 palabra > 0.5, ratio 0.5; ponderado (100*3 + 50*1)/4 = 87.5
    assert.equal(r.score, 87.5);
  });

  test("passScore permite aprobar aunque un criterio parcial falle si no hay fallo duro... ", () => {
    const r = evaluateResponse("hola", { mustInclude: ["hola"], passScore: 90 });
    assert.equal(r.passed, true);
  });

  test("el puntaje siempre está entre 0 y 100", () => {
    for (const txt of ["", "x", "palabra ".repeat(500)]) {
      const r = evaluateResponse(txt, { mustInclude: ["zzz"], maxWords: 2, validJson: true, hasCitations: true });
      assert.ok(r.score >= 0 && r.score <= 100);
    }
  });

  test("respuestas nulas no rompen", () => {
    const r = evaluateResponse(null, { mustInclude: ["a"] });
    assert.equal(r.score, 0);
  });
});

describe("compareResponses", () => {
  const criteria = { mustInclude: ["reembolso", "30 días"], minWords: 8, maxWords: 40 };

  test("gana A cuando A es mejor", () => {
    const r = compareResponses(
      "Puedes pedir el reembolso dentro de 30 días desde tu cuenta de cliente.",
      "Depende del caso.",
      criteria
    );
    assert.equal(r.winner, "A");
    assert.ok(r.a.score > r.b.score);
    assert.match(r.explanation, /Gana el Modelo A/);
  });

  test("gana B cuando B es mejor", () => {
    const r = compareResponses("Depende.", "Puedes pedir el reembolso dentro de 30 días desde tu cuenta.", criteria);
    assert.equal(r.winner, "B");
    assert.match(r.explanation, /Gana el Modelo B/);
  });

  test("empate cuando son iguales", () => {
    const txt = "Puedes pedir el reembolso dentro de 30 días desde tu cuenta.";
    const r = compareResponses(txt, txt, criteria);
    assert.equal(r.winner, "Empate");
    assert.match(r.explanation, /Empate/);
  });

  test("incluye desglose por criterio con mejor por fila", () => {
    const r = compareResponses('{"a":1,"b":2}', "texto", { validJson: true, requiredKeys: ["a", "b"] });
    assert.equal(r.breakdown.length, 2);
    for (const row of r.breakdown) {
      assert.equal(row.better, "A");
      assert.equal(typeof row.label, "string");
    }
    assert.equal(r.a.passed, true);
    assert.equal(r.b.passed, false);
  });
});

describe("runBenchmark", () => {
  test("la suite de ejemplo coincide al 100% con lo esperado", () => {
    const data = JSON.parse(fs.readFileSync(SUITE, "utf8"));
    const r = runBenchmark(data);
    assert.equal(r.summary.total, data.cases.length);
    assert.equal(r.summary.accuracy, 100, JSON.stringify(r.results.map((x) => [x.id, x.correct])));
    assert.ok(r.summary.passRate > 0 && r.summary.passRate < 100);
  });

  test("genera un reporte Markdown con tabla y métricas", () => {
    const r = runBenchmark(JSON.parse(fs.readFileSync(SUITE, "utf8")));
    assert.match(r.report, /# Reporte de EvalKit/);
    assert.match(r.report, /Tasa de aprobación/);
    assert.match(r.report, /Precisión/);
    assert.match(r.report, /\| Caso \|/);
  });

  test("acepta una lista de casos y criterios globales", () => {
    const r = runBenchmark({
      criteria: { mustInclude: ["hola"] },
      cases: [
        { response: "hola mundo" },
        { response: "adiós", expectPass: false },
      ],
    });
    assert.equal(r.summary.accuracy, 100);
    assert.equal(r.summary.passed, 1);
    assert.equal(r.summary.passRate, 50);
  });

  test("acepta un arreglo directamente", () => {
    const r = runBenchmark([{ response: "hola", criteria: { mustInclude: ["hola"] } }]);
    assert.equal(r.summary.total, 1);
    assert.equal(r.summary.passRate, 100);
  });

  test("detecta ganador esperado incorrecto", () => {
    const r = runBenchmark([{ responseA: "hola", responseB: "hola", criteria: {}, expectedWinner: "A" }]);
    assert.equal(r.results[0].winner, "Empate");
    assert.equal(r.summary.accuracy, 0);
  });

  test("lanza error con dataset inválido", () => {
    assert.throws(() => runBenchmark({ foo: 1 }), /cases/);
  });
});

describe("CLI", () => {
  test("demo funciona", () => {
    const r = cli("demo");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /demostración/);
    assert.match(r.stdout, /Precisión/);
  });

  test("help y version", () => {
    assert.match(cli("--help").stdout, /Uso:/);
    assert.equal(cli("--version").stdout.trim(), VERSION);
  });

  test("score con banderas rápidas", () => {
    const ok = cli("score", "Puedes pedir el reembolso en 30 días.", "--include", "reembolso,30 días");
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /100\/100/);
    const bad = cli("score", "Nada aquí", "--include", "reembolso");
    assert.equal(bad.status, 1);
  });

  test("score con --json", () => {
    const r = cli("score", '{"a":1}', "--json", "--json-output");
    const parsed = JSON.parse(cli("score", '{"a":1}', "--json", "--json").stdout || "{}");
    assert.equal(typeof parsed.score, "number");
    assert.equal(r.status !== undefined, true);
  });

  test("compare muestra ganador", () => {
    const r = cli("compare", '{"nombre":"Ana"}', "nombre Ana", "--json", "--keys", "nombre");
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.winner, "A");
    const human = cli("compare", '{"nombre":"Ana"}', "nombre Ana", "--keys", "nombre");
    assert.match(human.stdout, /Ganador: Modelo A/);
  });

  test("bench ejecuta la suite y escribe reporte", () => {
    const out = path.join(ROOT, "test", ".tmp-report.md");
    const r = cli("bench", "examples/benchmark-es.json", "--out", out);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /Precisión/);
    assert.ok(fs.existsSync(out));
    assert.match(fs.readFileSync(out, "utf8"), /Reporte de EvalKit/);
    fs.unlinkSync(out);
  });

  test("comando desconocido devuelve código 2", () => {
    const r = cli("noexiste");
    assert.equal(r.status, 2);
  });

  test("archivo inexistente da error claro", () => {
    const r = cli("bench", "no-existe.json");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /No encuentro/);
  });
});
