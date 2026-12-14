/**
 * Extractor de tablas de fincas, afecciones y referencias catastrales/coordenadas
 * en anuncios oficiales del BOE.
 */

import * as cheerio from 'cheerio';
import { extractCadastralReferences } from './cadastre.js';
import { parseCoordNumber } from './coordinates.js';

/**
 * Normaliza nombres de cabecera de tabla
 */
function normalizeHeader(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Clasifica la columna según el texto de cabecera
 */
function classifyColumn(headerText) {
  const norm = normalizeHeader(headerText);

  if (/ref.*catastral|catastro/.test(norm)) return 'cadastralReference';
  if (/poligono|pol\b/.test(norm)) return 'polygon';
  if (/parcela|parc\b/.test(norm)) return 'parcel';
  if (/termino|municipio|ayuntamiento/.test(norm)) return 'municipality';
  if (/titular|propietario|interesado|apellidos.*nombre|nombre.*apellidos/.test(norm)) return 'owner';
  if (/(?:finca|num.*orden|n.*orden|numero.*orden)\b/.test(norm)) return 'fincaNumber';
  if (/cultivo|aprovechamiento|naturaleza|uso/.test(norm)) return 'use';
  if (/(?:coord.*x|utm.*x|^x\b)/.test(norm)) return 'coordX';
  if (/(?:coord.*y|utm.*y|^y\b)/.test(norm)) return 'coordY';
  if (/(?:superficie|sup\b|m2|has?\b)/.test(norm)) return 'surface';

  return null;
}

/**
 * Extrae las parcelas y afecciones estructuradas contenidas en tablas
 */
export function extractTables(htmlOrXml) {
  if (!htmlOrXml) return [];

  const $ = cheerio.load(htmlOrXml, { xmlMode: false });
  const tables = $('table');
  const parcels = [];

  tables.each((tableIdx, tableElem) => {
    const $table = $(tableElem);
    const rows = $table.find('tr');
    if (rows.length < 2) return;

    // Detectar fila de cabecera
    let headerRowIdx = -1;
    let columnMap = {};
    let relevantColumnsFound = 0;

    rows.each((rowIdx, rowElem) => {
      if (headerRowIdx !== -1) return; // Ya encontrada
      const cells = $(rowElem).find('th, td');
      const tempMap = {};
      let hits = 0;

      cells.each((colIdx, cell) => {
        const text = $(cell).text().trim();
        const colType = classifyColumn(text);
        if (colType) {
          tempMap[colIdx] = colType;
          hits++;
        }
      });

      // Si tiene al menos 2 columnas reconocibles (ej: parcela + polígono, o ref catastral + titular)
      if (hits >= 2) {
        headerRowIdx = rowIdx;
        columnMap = tempMap;
        relevantColumnsFound = hits;
      }
    });

    if (headerRowIdx === -1) return; // No es una tabla de afecciones/catastral reconocible

    // Procesar filas de datos
    let currentMunicipality = '';

    rows.slice(headerRowIdx + 1).each((_, rowElem) => {
      const cells = $(rowElem).find('td, th');
      if (cells.length < 2) return;

      const rowData = {};
      cells.each((colIdx, cell) => {
        const colType = columnMap[colIdx];
        if (colType) {
          const val = $(cell).text().trim().replace(/\s+/g, ' ');
          rowData[colType] = val;
        }
      });

      // Actualizar municipio si viene agrupado o arrastrado
      if (rowData.municipality) {
        currentMunicipality = rowData.municipality;
      } else if (currentMunicipality) {
        rowData.municipality = currentMunicipality;
      }


      // Normalizar referencia catastral si existe
      let cadRef = rowData.cadastralReference || null;
      if (cadRef) {
        const extracted = extractCadastralReferences(cadRef);
        if (extracted.length > 0) {
          cadRef = extracted[0].code;
        } else if (!/^[0-9A-Z]{14,20}$/i.test(cadRef.replace(/[\s\-_]/g, ''))) {
          cadRef = null;
        }
      }

      // Normalizar coordenadas si existen
      let coords = null;
      if (rowData.coordX && rowData.coordY) {
        const x = parseCoordNumber(rowData.coordX);
        const y = parseCoordNumber(rowData.coordY);
        if (x && y && x >= 100000 && y >= 2800000) {
          coords = { x, y };
        }
      }

      // Solo registrar si tiene datos catastrales o coordenadas válidas
      const hasCadastre = Boolean(cadRef);
      const hasParcelAndPoly = Boolean(rowData.parcel && (rowData.polygon || rowData.municipality));
      const hasCoords = Boolean(coords);

      if (hasCadastre || hasParcelAndPoly || hasCoords) {
        parcels.push({
          fincaNumber: rowData.fincaNumber || null,
          municipality: rowData.municipality || null,
          polygon: rowData.polygon || null,
          parcel: rowData.parcel || null,
          cadastralReference: cadRef,
          owner: rowData.owner || null,
          use: rowData.use || null,
          surface: rowData.surface || null,
          coordinates: coords
        });
      }
    });
  });

  return parcels;
}
