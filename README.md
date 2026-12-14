# Boelizer (GeoBOE)

Visor geográfico y analizador catastral del **Boletín Oficial del Estado (BOE)**, **BOJA** (Junta de Andalucía) y **BOP de Cádiz**.

Extrae automáticamente anuncios con **referencias catastrales**, **coordenadas** (UTM y geográficas) y **tablas de parcelas/afecciones**, los georreferencia contra la Sede Electrónica del Catastro y los muestra sobre un mapa interactivo con ortofoto PNOA (IGN) y capas catastrales.

**Demo en directo (GitHub Pages):** https://alfredobp.github.io/geoboe/

![Visor geográfico Boelizer](docs/screenshot.jpg)

---

## Características

- **Visor web interactivo sin servidor (`index.html`)**: analiza cualquier fecha del BOE directamente desde el navegador consultando la API de Datos Abiertos del BOE y el servicio de coordenadas del Catastro (OVC) vía CORS.
- **Capas cartográficas oficiales**:
  - Ortofoto aérea **PNOA (IGN)**.
  - **Líneas de Catastro (WMS)** de la Dirección General del Catastro.
  - Mapa topográfico del IGN y OpenStreetMap.
- **Múltiples fuentes desde CLI (Node.js)**: soporte para **BOE**, **BOJA** y **BOP de Cádiz**.
- **Extracción y validación de referencias catastrales**:
  - Referencias de 20 caracteres (urbanas, rústicas e infraestructuras) y fincas de 14 caracteres.
  - Validación del algoritmo oficial del dígito de control del Catastro (módulo 23).
  - Desglose de parcelas rústicas (provincia, municipio, sector, polígono y parcela).
- **Extracción de coordenadas**:
  - **UTM** (X/Y con detección de huso 28–31 y datum ETRS89, ED50 o WGS84).
  - **Geográficas decimales** y **sexagesimales** (grados, minutos y segundos).
- **Extracción de tablas de expropiación**: estructura número de finca, término municipal, polígono, parcela, referencia catastral, titular y coordenadas.
- **Automatización con GitHub Actions**: actualización programada de boletines y generación automática de `output/manifest.json`.

---

## Uso del visor web

### Online (GitHub Pages)
Abre [https://alfredobp.github.io/geoboe/](https://alfredobp.github.io/geoboe/), selecciona cualquier fecha en la cabecera y pulsa **Analizar BOE**. El visor descargará el sumario, analizará las secciones III y V, resolverá las referencias en el Catastro y situará los resultados en el mapa.

También puedes arrastrar y soltar (drag & drop) cualquier archivo JSON generado por la herramienta directamente sobre la ventana del mapa.

### En local
Dado que `index.html` carga módulos ES (`<script type="module">`), ábrelo mediante un servidor HTTP local:

```bash
npx serve .
```

Y accede desde el navegador a la URL que indique el comando (normalmente `http://localhost:3000`).

---

## Uso desde línea de comandos (CLI)

Requiere **Node.js >= 18**.

```bash
npm install
```

### Ejecución básica

```bash
node index.js [fecha] [opciones]
```

| Opción | Descripción | Por defecto |
|---|---|---|
| `[date]` o `-d, --date <fecha>` | Fecha a consultar (`YYYY-MM-DD`, `YYYYMMDD` o `DD/MM/YYYY`) | Hoy |
| `-s, --source <source>` | Boletín objetivo: `boe`, `boja` o `bop-cadiz` | `boe` |
| `-o, --out <ruta>` | Ruta del archivo JSON de salida | `./output/<source>_YYYY-MM-DD.json` |
| `-c, --concurrency <num>` | Número de peticiones concurrentes | `5` |
| `--sections <sec...>` | Secciones del boletín a analizar | `III V` |
| `-g, --geo` | Georreferenciar automáticamente con la Sede del Catastro | `false` |

### Ejemplos

```bash
# Analizar y georreferenciar el BOE de una fecha
node index.js 2026-10-16 --geo

# Analizar y georreferenciar el BOJA (Junta de Andalucía)
node index.js 2024-10-16 --source boja --geo

# Analizar y georreferenciar el BOP de Cádiz
node index.js 2026-10-16 --source bop-cadiz --geo

# Georreferenciar un JSON ya generado
node georeference.js output/boe_2026-10-16.json

# Regenerar el índice output/manifest.json
npm run manifest
```

---

## Estructura del proyecto

```text
├── index.html                   # Visor geográfico interactivo (GitHub Pages)
├── index.js                     # CLI principal (BOE, BOJA, BOP Cádiz)
├── georeference.js              # Georreferenciador masivo sobre archivos JSON
├── scripts/
│   └── build-manifest.js        # Genera output/manifest.json
├── src/
│   ├── analyzer.js              # Analizador de documentos XML/HTML/PDF
│   ├── api/                     # Clientes BOE, BOJA, BOP Cádiz y Catastro OVC
│   ├── browser/
│   │   └── liveBoe.js           # Motor de análisis BOE en vivo en el navegador
│   ├── extractors/              # Extractores de catastro, coordenadas y tablas
│   └── utils/                   # Utilidades de fecha y logging
├── output/                      # Resultados JSON y manifest.json
├── test/                        # Pruebas automatizadas
└── .github/workflows/           # CI y actualización diaria automática
```

---

## Pruebas

```bash
npm test
```
