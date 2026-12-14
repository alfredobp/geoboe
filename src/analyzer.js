/**
 * Analizador individual de documentos y anuncios del BOE.
 */

import { XMLParser } from 'fast-xml-parser';
import * as cheerio from 'cheerio';
import { extractCadastralReferences } from './extractors/cadastre.js';
import { extractAllCoordinates } from './extractors/coordinates.js';
import { extractTables } from './extractors/tableParser.js';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false
});

/**
 * Analiza el XML completo de una disposición o anuncio del BOE
 * @param {string} xmlString - Contenido XML del documento
 * @param {object} itemMeta - Metadatos básicos del sumario (id, section, department, etc.)
 * @returns {object|null} Resultado estructurado con coincidencias o null si no hubo hallazgos
 */
export function analyzeDocument(xmlString, itemMeta = {}) {
  if (!xmlString) return null;

  let parsedDoc;
  try {
    parsedDoc = xmlParser.parse(xmlString);
  } catch (err) {
    // Si falla fast-xml-parser, tratamos directamente con cheerio
    parsedDoc = null;
  }

  // Cargar con cheerio para extracción limpia de texto y marcado
  const $ = cheerio.load(xmlString, { xmlMode: true });

  // Metadatos del documento
  const id = $('documento > metadatos > identificador').text().trim() || itemMeta.id;
  const title = $('documento > metadatos > titulo').text().trim() || itemMeta.title;
  const department = $('documento > metadatos > departamento').text().trim() || itemMeta.department;
  const section = $('documento > metadatos > seccion').text().trim() || itemMeta.section;
  const epigraph = $('documento > metadatos > epigrafe').text().trim() || itemMeta.epigraph;
  const datePublication = $('documento > metadatos > fecha_publicacion').text().trim() || itemMeta.datePublication;
  const urlPdf = $('documento > metadatos > url_pdf').text().trim() || itemMeta.urlPdf;
  const urlHtm = $('documento > metadatos > url_htm').text().trim() || itemMeta.urlHtml;

  // Obtener bloque de texto completo
  const textHtml = $('documento > texto').html() || '';
  const textContent = $('documento > texto').text().replace(/\s+/g, ' ').trim();
  const fullTextToScan = `${title} ${epigraph} ${textContent}`;

  // 1. Extraer referencias catastrales del texto
  const cadastralReferences = extractCadastralReferences(fullTextToScan);

  // 2. Extraer coordenadas (UTM y geográficas) del texto
  const coordinates = extractAllCoordinates(fullTextToScan);

  // 3. Extraer tablas estructuradas (fincas / afecciones)
  const parcels = extractTables(textHtml);

  // Incorporar referencias catastrales halladas en tablas si no estaban en el listado
  const existingCadCodes = new Set(cadastralReferences.map(r => r.code));
  for (const parcel of parcels) {
    if (parcel.cadastralReference && !existingCadCodes.has(parcel.cadastralReference)) {
      existingCadCodes.add(parcel.cadastralReference);
      cadastralReferences.push({
        code: parcel.cadastralReference,
        length: parcel.cadastralReference.length,
        type: parcel.cadastralReference.length === 20 ? 'rustic_or_urban' : 'parcel',
        details: {},
        isValidChecksum: null,
        context: `Fila de tabla para parcela ${parcel.parcel || ''} de ${parcel.municipality || ''}`
      });
    }
  }

  // Comprobar si hay coincidencias
  const hasMatches = cadastralReferences.length > 0 || coordinates.length > 0 || parcels.length > 0;

  if (!hasMatches) {
    return null;
  }

  return {
    id,
    section,
    epigraph: epigraph || null,
    department: department || null,
    title,
    datePublication: datePublication || null,
    urlXml: itemMeta.urlXml || `https://www.boe.es/diario_boe/xml.php?id=${id}`,
    urlHtml: urlHtm ? (urlHtm.startsWith('http') ? urlHtm : `https://www.boe.es${urlHtm.startsWith('/') ? '' : '/'}${urlHtm}`) : `https://www.boe.es/diario_boe/txt.php?id=${id}`,
    urlPdf: urlPdf ? (urlPdf.startsWith('http') ? urlPdf : `https://www.boe.es${urlPdf.startsWith('/') ? '' : '/'}${urlPdf}`) : null,
    matches: {
      cadastralCount: cadastralReferences.length,
      coordinatesCount: coordinates.length,
      parcelsCount: parcels.length,
      cadastralReferences,
      coordinates,
      parcels
    }
  };
}

/**
 * Analiza una disposición o anuncio del BOJA
 * @param {object} item - Item normalizado por bojaClient
 */
export function analyzeBojaDocument(item) {
  if (!item) return null;

  const fullTextToScan = `${item.title} ${item.bodyText}`;

  // 1. Extraer referencias catastrales
  const cadastralReferences = extractCadastralReferences(fullTextToScan);

  // 2. Extraer coordenadas (UTM y geográficas)
  const coordinates = extractAllCoordinates(fullTextToScan);

  // 3. Extraer tablas estructuradas
  const parcels = extractTables(item.bodyHtml);

  // Incorporar referencias catastrales de tablas si no estaban
  const existingCadCodes = new Set(cadastralReferences.map(r => r.code));
  for (const parcel of parcels) {
    if (parcel.cadastralReference && !existingCadCodes.has(parcel.cadastralReference)) {
      existingCadCodes.add(parcel.cadastralReference);
      cadastralReferences.push({
        code: parcel.cadastralReference,
        length: parcel.cadastralReference.length,
        type: parcel.cadastralReference.length === 20 ? 'rustic_or_urban' : 'parcel',
        details: {},
        isValidChecksum: null,
        context: `Fila de tabla para parcela ${parcel.parcel || ''} de ${parcel.municipality || ''}`
      });
    }
  }

  const hasMatches = cadastralReferences.length > 0 || coordinates.length > 0 || parcels.length > 0;
  if (!hasMatches) return null;

  return {
    id: item.id,
    source: 'BOJA',
    section: item.section,
    department: item.department,
    title: item.title,
    datePublication: item.datePublication,
    urlHtml: item.urlHtml,
    urlPdf: item.urlPdf,
    matches: {
      cadastralCount: cadastralReferences.length,
      coordinatesCount: coordinates.length,
      parcelsCount: parcels.length,
      cadastralReferences,
      coordinates,
      parcels
    }
  };
}

/**
 * Analiza un anuncio del BOP de Cádiz
 * @param {object} item - Item normalizado por bopCadizClient
 */
export function analyzeBopDocument(item) {
  if (!item) return null;

  const fullTextToScan = `${item.title} ${item.bodyText || ''}`;

  // 1. Extraer referencias catastrales
  const cadastralReferences = extractCadastralReferences(fullTextToScan);

  // 2. Extraer coordenadas (UTM y geográficas)
  const coordinates = extractAllCoordinates(fullTextToScan);

  // 3. Extraer tablas estructuradas
  const parcels = extractTables(item.bodyText || '');

  // Incorporar referencias catastrales de tablas si no estaban
  const existingCadCodes = new Set(cadastralReferences.map(r => r.code));
  for (const parcel of parcels) {
    if (parcel.cadastralReference && !existingCadCodes.has(parcel.cadastralReference)) {
      existingCadCodes.add(parcel.cadastralReference);
      cadastralReferences.push({
        code: parcel.cadastralReference,
        length: parcel.cadastralReference.length,
        type: parcel.cadastralReference.length === 20 ? 'rustic_or_urban' : 'parcel',
        details: {},
        isValidChecksum: null,
        context: `Fila de tabla para parcela ${parcel.parcel || ''} de ${parcel.municipality || ''}`
      });
    }
  }

  const hasMatches = cadastralReferences.length > 0 || coordinates.length > 0 || parcels.length > 0;
  if (!hasMatches) return null;

  return {
    id: item.id,
    source: 'BOP-CÁDIZ',
    section: item.section,
    department: item.department,
    title: item.title,
    datePublication: item.datePublication,
    urlHtml: item.urlHtml,
    urlPdf: item.urlPdf,
    matches: {
      cadastralCount: cadastralReferences.length,
      coordinatesCount: coordinates.length,
      parcelsCount: parcels.length,
      cadastralReferences,
      coordinates,
      parcels
    }
  };
}

