#!/usr/bin/env node

/**
 * Genera output/manifest.json con el catálogo de todos los archivos JSON
 * disponibles en output/ para que el visor web (GitHub Pages) pueda listarlos
 * y cargar automáticamente el más reciente.
 */

import fs from 'node:fs';
import path from 'node:path';

const outputDir = path.resolve(process.cwd(), 'output');

if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

const files = fs
  .readdirSync(outputDir)
  .filter((f) => f.endsWith('.json') && f !== 'manifest.json');

const datasets = [];

for (const file of files) {
  try {
    const raw = fs.readFileSync(path.join(outputDir, file), 'utf-8');
    const json = JSON.parse(raw);
    const meta = json.metadata || {};
    const results = Array.isArray(json.results) ? json.results : [];

    let geolocatedPoints = meta.totalGeolocatedPoints || 0;
    if (!geolocatedPoints && results.length > 0) {
      for (const item of results) {
        geolocatedPoints += (item.geolocation?.length || 0) + (item.matches?.coordinates?.length || 0);
      }
    }

    datasets.push({
      file: `output/${file}`,
      filename: file,
      source: meta.source || (results[0]?.source || 'BOE'),
      date: meta.date || file.match(/\d{4}-\d{2}-\d{2}/)?.[0] || '',
      announcements: results.length,
      cadastral: meta.totalCadastralReferencesFound || 0,
      geolocated: geolocatedPoints
    });
  } catch (err) {
    console.warn(`Saltando ${file}: ${err.message}`);
  }
}

// Ordenar: fecha descendente, y a igual fecha los que tienen más anuncios primero
datasets.sort((a, b) => {
  if (b.date !== a.date) return b.date.localeCompare(a.date);
  return b.announcements - a.announcements;
});

const manifest = {
  generatedAt: new Date().toISOString(),
  count: datasets.length,
  datasets
};

const manifestPath = path.join(outputDir, 'manifest.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
console.log(`Manifest generado con ${datasets.length} archivos en ${manifestPath}`);
