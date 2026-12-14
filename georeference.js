#!/usr/bin/env node

/**
 * Script de georreferenciación de anuncios del BOE mediante la Sede Electrónica del Catastro
 * Resuelve el 100% de las referencias catastrales sin límites artificiales.
 */

import fs from 'node:fs';
import path from 'node:path';
import pLimit from 'p-limit';
import { getCoordinatesFromCadastre } from './src/api/catastroClient.js';
import { logger } from './src/utils/logger.js';

const targetFile = process.argv[2];

if (!targetFile) {
  console.log('Uso: node georeference.js <ruta-al-archivo-json>');
  console.log('Ejemplo: node georeference.js output/boe_2026-10-16.json');
  process.exit(1);
}

const fullPath = path.resolve(process.cwd(), targetFile);
if (!fs.existsSync(fullPath)) {
  logger.error(`No se encontró el archivo: ${fullPath}`);
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
logger.banner('BOELIZER - Georreferenciador Masivo Catastral');
logger.info(`Procesando archivo: ${path.basename(fullPath)}`);
logger.info(`Anuncios en el archivo: ${data.results.length}`);

// 1. Recopilar todas las referencias catastrales únicas (14 caracteres)
const uniqueRefs = new Set();
for (const item of data.results) {
  for (const refObj of item.matches?.cadastralReferences || []) {
    const clean = refObj.code.replace(/[\s\-_]/g, '').toUpperCase();
    if (clean.length >= 14) {
      uniqueRefs.add(clean.slice(0, 14));
    }
  }
}

logger.info(`Referencias catastrales únicas a consultar en Catastro: ${uniqueRefs.size}`);

// 2. Consultar Catastro en paralelo con control de concurrencia y caché
const limit = pLimit(10);
const cache = new Map();
let completed = 0;
const total = uniqueRefs.size;

const tasks = Array.from(uniqueRefs).map((rc14) => {
  return limit(async () => {
    try {
      const geo = await getCoordinatesFromCadastre(rc14);
      if (geo) {
        cache.set(rc14, geo);
      }
    } catch (e) {
      // Ignorar fallos individuales
    } finally {
      completed++;
      if (completed % 10 === 0 || completed === total) {
        process.stdout.write(`\rConsultando Catastro OVC: [${completed}/${total}] (${cache.size} resueltas con éxito)...`);
      }
    }
  });
});

await Promise.all(tasks);
process.stdout.write('\r\x1b[K');
logger.success(`Consulta completada: ${cache.size} de ${total} referencias geolocalizadas con éxito.`);

// 3. Asignar las coordenadas obtenidas a cada anuncio y parcela
let totalPointsMapped = 0;

for (const item of data.results) {
  item.geolocation = [];

  for (const refObj of item.matches?.cadastralReferences || []) {
    const rc14 = refObj.code.replace(/[\s\-_]/g, '').toUpperCase().slice(0, 14);
    const geo = cache.get(rc14);
    if (geo) {
      refObj.coordinates = {
        latitude: geo.latitude,
        longitude: geo.longitude,
        address: geo.address
      };

      const alreadyAdded = item.geolocation.some(g =>
        Math.abs(g.latitude - geo.latitude) < 0.00001 &&
        Math.abs(g.longitude - geo.longitude) < 0.00001
      );

      if (!alreadyAdded) {
        item.geolocation.push({
          latitude: geo.latitude,
          longitude: geo.longitude,
          cadastralReference: refObj.code,
          address: geo.address,
          source: 'Catastro OVC'
        });
        totalPointsMapped++;
      }
    }
  }

  // Enriquecer también las parcelas tabulares si coinciden
  if (item.matches?.parcels) {
    for (const parcel of item.matches.parcels) {
      if (parcel.cadastralReference) {
        const rc14 = parcel.cadastralReference.replace(/[\s\-_]/g, '').toUpperCase().slice(0, 14);
        const geo = cache.get(rc14);
        if (geo) {
          parcel.coordinates = {
            latitude: geo.latitude,
            longitude: geo.longitude,
            address: geo.address
          };
        }
      }
    }
  }
}

// 4. Actualizar metadatos y guardar archivo
data.metadata.totalGeolocatedPoints = totalPointsMapped;
fs.writeFileSync(fullPath, JSON.stringify(data, null, 2), 'utf-8');

logger.success(`Archivo actualizado con ${totalPointsMapped} puntos geolocalizados en el mapa.`);
logger.info(`📂 Guardado en: ${fullPath}\n`);
