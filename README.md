# EvalKit

**Mide tus respuestas de IA con datos, no intuición.**

EvalKit es un evaluador y comparador A/B de respuestas de inteligencia artificial, escrito en Node.js puro y **sin dependencias externas**. Le das una respuesta y una rúbrica (palabras requeridas, formato JSON, largo, citas, fidelidad al contexto…) y te devuelve un **puntaje de 0 a 100**, qué criterios pasó o falló y una explicación clara en español.

- Web interactiva: <https://ghost-2424.github.io/evalkit/>
- Repositorio: <https://github.com/ghost-2424/evalkit>
- Licencia: MIT

> **English summary:** EvalKit is a zero-dependency Node.js library and CLI to evaluate AI responses against configurable rubrics (required/forbidden keywords, strict JSON validation with required keys, word limits, citations, structure, and lexical groundedness against a source context), compare two models side by side (A/B) with a winner and a plain-Spanish explanation, and run multi-case benchmark suites that produce pass rate, accuracy and a Markdown report.

## ¿Qué puedes hacer con EvalKit?

| Función | Qué significa para ti |
| --- | --- |
| Puntuar una respuesta | Obtienes un puntaje de 0 a 100 y el detalle de cada criterio. |
| Comparar Modelo A vs Modelo B | Ves cuál responde mejor, criterio por criterio, y quién gana. |
| Validar JSON | Comprueba que la salida sea JSON válido y tenga las claves que necesitas. |
| Fidelidad al contexto | Mide cuánto de la respuesta está respaldado por un texto fuente. |
| Benchmarks | Ejecuta muchos casos a la vez y genera un reporte Markdown para tu CI. |
| Privado y ligero | Todo corre en tu computadora, sin claves de API ni internet. |

## Inicio rápido

Necesitas [Node.js](https://nodejs.org/) 18 o superior.

~~~bash
# 01 · Clona el repositorio
git clone https://github.com/ghost-2424/evalkit.git
cd evalkit

# 02 · Ejecuta las pruebas
npm test

# 03 · Mira la demostración
npm run demo
~~~

Si quieres usar el comando `evalkit` desde cualquier carpeta:

~~~bash
npm link
evalkit demo
~~~

O sin `npm link`:

~~~bash
node bin/evalkit.js demo
~~~

## Uso desde la terminal

~~~bash
# Puntuar una respuesta (texto directo o archivo)
evalkit score "Puedes pedir el reembolso en 30 días." --include "reembolso, 30 días" --max-words 40

# Puntuar con una rúbrica en JSON
evalkit score respuesta.txt --criteria rubrica.json

# Comparar dos respuestas
evalkit compare modelo-a.txt modelo-b.txt --json --keys "nombre, edad, ciudad"

# Ejecutar una suite de benchmark y guardar el reporte
evalkit bench examples/benchmark-es.json --out reporte.md
~~~

Banderas rápidas para los criterios:

| Bandera | Criterio |
| --- | --- |
| `--include "a, b"` | Palabras requeridas (`mustInclude`) |
| `--exclude "x, y"` | Palabras prohibidas (`mustExclude`) |
| `--min-words N` / `--max-words N` | Largo mínimo / máximo |
| `--json` | Exige JSON válido (`validJson`) |
| `--keys "a, b"` | Claves JSON obligatorias (`requiredKeys`) |
| `--citations` | Exige citas o fuentes (`hasCitations`) |
| `--structure` | Exige títulos o listas (`hasStructure`) |
| `--context fuente.txt` | Fidelidad al contexto (`groundedness`) |

Usa `--json-output` para obtener el resultado en JSON (útil para scripts).

## Uso como librería

~~~js
import { evaluateResponse, compareResponses, runBenchmark } from "./src/evaluator.js";

// 1. Puntuar una respuesta
const resultado = evaluateResponse("Puedes pedir el reembolso en 30 días.", {
  mustInclude: ["reembolso", "30 días"],
  mustExclude: ["garantizado"],
  maxWords: 40,
});
console.log(resultado.score, resultado.passed, resultado.summary);

// 2. Comparar dos modelos
const comparacion = compareResponses(
  '{"nombre": "Ana", "edad": 31}',
  "Nombre: Ana, edad: 31",
  { validJson: true, requiredKeys: ["nombre", "edad"] }
);
console.log(comparacion.winner);      // "A", "B" o "Empate"
console.log(comparacion.explanation); // Explicación en español

// 3. Ejecutar un benchmark
import fs from "node:fs";
const suite = JSON.parse(fs.readFileSync("examples/benchmark-es.json", "utf8"));
const bench = runBenchmark(suite);
console.log(bench.summary.passRate, bench.summary.accuracy);
fs.writeFileSync("reporte.md", bench.report);
~~~

## Criterios disponibles

| Criterio | Tipo | Qué comprueba |
| --- | --- | --- |
| `mustInclude` | lista de textos | Que aparezcan todas las palabras o frases requeridas. |
| `mustExclude` | lista de textos | Que no aparezca ninguna palabra prohibida. |
| `validJson` | `true` | Que la respuesta sea JSON válido (acepta bloques de código). |
| `requiredKeys` | lista de textos | Que el JSON tenga esas claves (admite rutas como `usuario.nombre`). |
| `minWords` / `maxWords` | número | Que el largo esté dentro del rango. |
| `hasCitations` | `true` | Que haya citas: `[1]`, enlaces, `(Autor, 2020)` o `Fuente:`. |
| `hasStructure` | `true` | Que haya títulos (`#`) o listas. |
| `groundedness` | texto o `{ context, minScore }` | Qué parte de las palabras clave de la respuesta aparece en el contexto. |
| `weights` | objeto | Peso de cada criterio en el puntaje final. |
| `passScore` | número | Puntaje mínimo para aprobar (por defecto 70). Además, todos los criterios deben cumplirse. |

Las búsquedas de palabras no distinguen mayúsculas ni acentos, respetan palabras completas (`no` no coincide con `nosotros`) y aceptan plurales sencillos.

## Formato de una suite de benchmark

~~~json
{
  "name": "Mi suite",
  "cases": [
    {
      "id": "caso-1",
      "title": "Respuesta de soporte",
      "response": "Texto de la respuesta...",
      "criteria": { "mustInclude": ["reembolso"], "maxWords": 60 },
      "expectPass": true
    },
    {
      "id": "caso-2",
      "title": "Comparación A/B",
      "responseA": "Respuesta del modelo A",
      "responseB": "Respuesta del modelo B",
      "criteria": { "validJson": true },
      "expectedWinner": "A"
    }
  ]
}
~~~

- **Tasa de aprobación**: porcentaje de casos que aprueban la evaluación.
- **Precisión**: porcentaje de casos cuyo resultado coincide con lo esperado (`expectPass` o `expectedWinner`).

El comando `bench` termina con código 1 si la precisión no es 100 %, así puedes usarlo en CI.

## Estructura del proyecto

~~~
evalkit/
├── bin/evalkit.js              CLI
├── src/evaluator.js            Motor de evaluación
├── examples/benchmark-es.json  Suite de ejemplo en español
├── test/evaluator.test.js      Pruebas (node --test)
├── docs/index.html             Web interactiva
└── .github/workflows/ci.yml    Integración continua
~~~

## Contribuir

Lee [CONTRIBUTING.md](CONTRIBUTING.md). ¡Las ideas y mejoras son bienvenidas!

## Licencia

MIT © 2026 EvalKit Contributors. Consulta [LICENSE](LICENSE).
