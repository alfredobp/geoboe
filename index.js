#!/usr/bin/env node

/**
 * BOELIZER - Analizador del BOE y del BOJA (Junta de Andalucía)
 * Extrae referencias catastrales, coordenadas y afecciones de parcelas.
 */

import fs from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { normalizeDate } from './src/utils/date.js';
import { logger } from './src/utils/logger.js';
import { getDailySummary, processItemsWithConcurrency } from './src/api/boeClient.js';
import { getDailyBojaSummary } from './src/api/bojaClient.js';
import { getDailyBopCadizSummary } from './src/api/bopCadizClient.js';
import { analyzeDocument, analyzeBojaDocument, analyzeBopDocument } from './src/analyzer.js';
import { getCoordinatesFromCadastre } from './src/api/catastroClient.js';
import pLimit from 'p-limit';

const program = new Command();

program
  .name('boelizer')
  .description('Analizador del BOE, BOJA y BOP de Cádiz para extracción de referencias catastrales y coordenadas')
  .version('1.2.0')
  .argument('[date]', 'Fecha a analizar en formato YYYY-MM-DD o YYYYMMDD (por defecto hoy)')
  .option('-d, --date <date>', 'Fecha a analizar (alternativa a argumento posicional)')
  .option('-s, --source <source>', 'Fuente del boletín a analizar: "boe", "boja" o "bop-cadiz"', 'boe')
  .option('-o, --out <path>', 'Ruta o nombre del archivo JSON de salida')
  .option('-c, --concurrency <number>', 'Número de peticiones concurrentes simultáneas', '5')
  .option('--sections <sections...>', 'Secciones del boletín a analizar', ['III', 'V'])
  .option('-g, --geo', 'Georreferenciar automáticamente las referencias catastrales con la Sede Electrónica del Catastro', false)
  .action(async (positionalDate, options) => {
    try {
      const inputDate = positionalDate || options.date;
      const dateInfo = normalizeDate(inputDate);
      const concurrency = Math.max(1, parseInt(options.concurrency, 10) || 5);
      const sections = options.sections;
      const rawSource = (options.source || 'boe').toLowerCase().trim();
      const isBopCadiz = rawSource === 'bop-cadiz' || rawSource === 'bop_cadiz' || rawSource === 'cadiz';
      const isBoja = rawSource === 'boja';
      const source = isBopCadiz ? 'bop_cadiz' : (isBoja ? 'boja' : 'boe');

      let sourceName = 'BOE (Estado)';
      if (isBoja) {
        sourceName = 'BOJA (Junta de Andalucía)';
      } else if (isBopCadiz) {
        sourceName = 'BOP de Cádiz (Diputación de Cádiz)';
      }

      logger.banner(`BOELIZER - Analizador Catastral y Geográfico: ${sourceName}`);
      logger.info(`Fecha seleccionada: ${dateInfo.formatted}`);
      logger.info(`Boletín objetivo: ${isBopCadiz ? 'BOP-CÁDIZ' : source.toUpperCase()}`);
      logger.info(`Secciones objetivo: ${sections.join(', ')}`);
      logger.info(`Concurrencia: ${concurrency} hilos`);

      let summary;
      let matchingResults = [];
      const startTime = Date.now();
      let matchCount = 0;
      let totalCadastral = 0;
      let totalCoords = 0;
      let totalParcels = 0;

      // 1. Obtención y análisis según la fuente
      if (isBopCadiz) {
        logger.info('Consultando calendario y sumario oficial del BOP de Cádiz...');
        summary = await getDailyBopCadizSummary(dateInfo, sections);

        if (summary.totalItems === 0) {
          logger.warn(`No se encontraron publicaciones en el BOP de Cádiz para el ${dateInfo.formatted}.`);
          logger.dim('(Es posible que sea día no laborable, festivo o sin edición del BOP de Cádiz).');
          process.exit(0);
        }

        logger.success(`Sumario BOP Cádiz: ${summary.totalItems} publicaciones encontradas (Boletines: ${summary.bulletinNumbers.join(', ')}).`);
        logger.info('Analizando contenido de los anuncios del BOP de Cádiz...');

        let processed = 0;
        for (const item of summary.items) {
          processed++;
          const result = analyzeBopDocument(item);
          if (result) {
            matchingResults.push(result);
            matchCount++;
            totalCadastral += result.matches.cadastralCount;
            totalCoords += result.matches.coordinatesCount;
            totalParcels += result.matches.parcelsCount;

            const tags = [];
            if (result.matches.cadastralCount > 0) tags.push(`${result.matches.cadastralCount} ref. cat.`);
            if (result.matches.coordinatesCount > 0) tags.push(`${result.matches.coordinatesCount} coord.`);
            if (result.matches.parcelsCount > 0) tags.push(`${result.matches.parcelsCount} parcelas`);

            process.stdout.write(`\r\x1b[K✔ [${processed}/${summary.totalItems}] ${item.id} -> ¡Coincidencia! (${tags.join(', ')})\n`);
          } else {
            process.stdout.write(`\rProcesando: ${processed}/${summary.totalItems} analizados (${matchCount} con coincidencias)...`);
          }
        }
      } else if (isBoja) {
        logger.info('Consultando calendario y sumario oficial del BOJA...');
        summary = await getDailyBojaSummary(dateInfo, sections);

        if (summary.totalItems === 0) {
          logger.warn(`No se encontraron publicaciones en el BOJA para el ${dateInfo.formatted}.`);
          logger.dim('(Es posible que sea día no laborable, festivo o sin edición del BOJA).');
          process.exit(0);
        }

        logger.success(`Sumario BOJA: ${summary.totalItems} publicaciones encontradas (Boletines: ${summary.bulletinNumbers.join(', ')}).`);
        logger.info('Analizando contenido de los anuncios del BOJA...');

        let processed = 0;
        for (const item of summary.items) {
          processed++;
          const result = analyzeBojaDocument(item);
          if (result) {
            matchingResults.push(result);
            matchCount++;
            totalCadastral += result.matches.cadastralCount;
            totalCoords += result.matches.coordinatesCount;
            totalParcels += result.matches.parcelsCount;

            const tags = [];
            if (result.matches.cadastralCount > 0) tags.push(`${result.matches.cadastralCount} ref. cat.`);
            if (result.matches.coordinatesCount > 0) tags.push(`${result.matches.coordinatesCount} coord.`);
            if (result.matches.parcelsCount > 0) tags.push(`${result.matches.parcelsCount} parcelas`);

            process.stdout.write(`\r\x1b[K✔ [${processed}/${summary.totalItems}] ${item.id} -> ¡Coincidencia! (${tags.join(', ')})\n`);
          } else {
            process.stdout.write(`\rProcesando: ${processed}/${summary.totalItems} analizados (${matchCount} con coincidencias)...`);
          }
        }
      } else {
        // Fuente por defecto: BOE
        logger.info('Descargando sumario oficial del BOE...');
        summary = await getDailySummary(dateInfo.compact, sections);

        if (summary.totalItems === 0) {
          logger.warn(`No se encontraron publicaciones en el BOE para el ${dateInfo.formatted}.`);
          logger.dim('(Es posible que sea día no laborable, festivo o domingo sin edición de anuncios).');
          process.exit(0);
        }

        logger.success(`Sumario BOE: ${summary.totalItems} publicaciones encontradas.`);
        logger.info('Iniciando descarga y análisis de documentos...');

        matchingResults = await processItemsWithConcurrency(
          summary.items,
          concurrency,
          async (xml, item) => analyzeDocument(xml, item),
          ({ completed, total, item, result, error }) => {
            if (error) {
              logger.warn(`[${completed}/${total}] Error procesando ${item.id}: ${error.message}`);
              return;
            }

            if (result) {
              matchCount++;
              totalCadastral += result.matches.cadastralCount;
              totalCoords += result.matches.coordinatesCount;
              totalParcels += result.matches.parcelsCount;

              const tags = [];
              if (result.matches.cadastralCount > 0) tags.push(`${result.matches.cadastralCount} ref. cat.`);
              if (result.matches.coordinatesCount > 0) tags.push(`${result.matches.coordinatesCount} coord.`);
              if (result.matches.parcelsCount > 0) tags.push(`${result.matches.parcelsCount} parcelas`);

              process.stdout.write(`\r\x1b[K✔ [${completed}/${total}] ${item.id} -> ¡Coincidencia! (${tags.join(', ')})\n`);
            } else {
              process.stdout.write(`\rProcesando: ${completed}/${total} analizados (${matchCount} con coincidencias)...`);
            }
          }
        );
      }


      process.stdout.write('\r\x1b[K');
      const durationSec = ((Date.now() - startTime) / 1000).toFixed(1);

      // 2. Georreferenciación opcional con Catastro (sin límites artificiales)
      let totalGeolocated = 0;
      if (options.geo) {
        const uniqueRefs = new Set();
        for (const item of matchingResults) {
          for (const refObj of item.matches?.cadastralReferences || []) {
            const clean = refObj.code.replace(/[\s\-_]/g, '').toUpperCase();
            if (clean.length >= 14) {
              uniqueRefs.add(clean.slice(0, 14));
            }
          }
        }

        logger.info(`Georreferenciando ${uniqueRefs.size} referencias únicas con la Sede de Catastro...`);
        const geoLimit = pLimit(10);
        const cache = new Map();
        let geoDone = 0;
        const totalToQuery = uniqueRefs.size;

        const geoTasks = Array.from(uniqueRefs).map((rc14) => geoLimit(async () => {
          try {
            const geo = await getCoordinatesFromCadastre(rc14);
            if (geo) {
              cache.set(rc14, geo);
            }
          } catch (e) {
            // Ignorar errores puntuales
          } finally {
            geoDone++;
            if (geoDone % 15 === 0 || geoDone === totalToQuery) {
              process.stdout.write(`\rConsultando Catastro OVC: [${geoDone}/${totalToQuery}] (${cache.size} resueltas)...`);
            }
          }
        }));

        await Promise.all(geoTasks);
        process.stdout.write('\r\x1b[K');
        logger.success(`Catastro OVC: ${cache.size} de ${totalToQuery} referencias geolocalizadas con éxito.`);

        // Asignar coordenadas a cada anuncio y parcela
        for (const item of matchingResults) {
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
              const exists = item.geolocation.some(g =>
                Math.abs(g.latitude - geo.latitude) < 0.00001 &&
                Math.abs(g.longitude - geo.longitude) < 0.00001
              );
              if (!exists) {
                item.geolocation.push({
                  latitude: geo.latitude,
                  longitude: geo.longitude,
                  cadastralReference: refObj.code,
                  address: geo.address,
                  source: 'Catastro OVC'
                });
                totalGeolocated++;
              }
            }
          }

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
      }

      // 3. Estructurar salida JSON
      const outputPayload = {
        metadata: {
          source: isBopCadiz ? 'BOP-CÁDIZ' : source.toUpperCase(),
          date: dateInfo.formatted,
          analyzedAt: new Date().toISOString(),
          durationSeconds: parseFloat(durationSec),
          totalAnnouncementsAnalyzed: summary.totalItems,
          totalMatchingAnnouncements: matchingResults.length,
          totalCadastralReferencesFound: totalCadastral,
          totalCoordinatesFound: totalCoords,
          totalParcelsInTablesFound: totalParcels,
          totalGeolocatedPoints: totalGeolocated,
          targetSections: sections
        },
        results: matchingResults
      };

      // 4. Guardar archivo JSON
      const outputDir = path.resolve(process.cwd(), 'output');
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }

      const defaultFilename = `${source}_${dateInfo.formatted}.json`;
      const outputPath = options.out ? path.resolve(process.cwd(), options.out) : path.join(outputDir, defaultFilename);

      fs.writeFileSync(outputPath, JSON.stringify(outputPayload, null, 2), 'utf-8');

      // 5. Informe final
      console.log('\n' + '─'.repeat(60));
      logger.success(`Análisis del ${isBopCadiz ? 'BOP de Cádiz' : source.toUpperCase()} completado en ${durationSec}s`);
      logger.info(`Anuncios analizados:        ${summary.totalItems}`);
      logger.info(`Anuncios con coincidencias: ${matchingResults.length}`);
      logger.info(`Referencias catastrales:    ${totalCadastral}`);
      logger.info(`Coordenadas detectadas:     ${totalCoords}`);
      logger.info(`Parcelas en tablas:         ${totalParcels}`);
      if (options.geo) {
        logger.info(`Parcelas geolocalizadas:    ${totalGeolocated}`);
      }
      logger.success(`Archivo guardado con éxito en:`);
      console.log(`   📂 ${outputPath}\n`);
    } catch (err) {
      logger.error(`Error en la ejecución: ${err.message}`);
      process.exit(1);
    }
  });

program.parse(process.argv);
