/**
 * Motor de análisis dinámico del BOE en el navegador (GitHub Pages / estático).
 * Consulta directamente las APIs oficiales con CORS:
 *  - Sumario BOE: https://boe.es/datosabiertos/api/boe/sumario/YYYYMMDD
 *  - XML BOE:     https://www.boe.es/diario_boe/xml.php?id=...
 *  - Catastro:    https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/Consulta_CPMRC
 */

import { extractCadastralReferences } from '../extractors/cadastre.js';
import { extractAllCoordinates } from '../extractors/coordinates.js';

const BOE_SUMARIO_API_BASE = 'https://boe.es/datosabiertos/api/boe/sumario';
const BOE_XML_DOC_BASE = 'https://www.boe.es/diario_boe/xml.php';
const CATASTRO_JSON_URL =
  'https://ovc.catastro.meh.es/OVCServWeb/OVCWcfCallejero/COVCCoordenadas.svc/json/Consulta_CPMRC';

function ensureArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function isTargetSection(sectionCode, sectionName, targetSections) {
  const code = String(sectionCode || '').toUpperCase();
  const name = String(sectionName || '').toUpperCase();

  return targetSections.some((target) => {
    const t = String(target).toUpperCase().trim();
    if (t === 'III' || t === '3') return code === '3' || name.startsWith('III');
    if (t === 'V' || t === '5') return code.startsWith('5') || name.startsWith('V');
    if (t === 'I' || t === '1') return code === '1' || name.startsWith('I.');
    if (t === 'II' || t === '2') return code.startsWith('2') || name.startsWith('II.');
    if (t === 'IV' || t === '4') return code.startsWith('4') || name.startsWith('IV.');
    return code === t || name.includes(t);
  });
}

function formatItem(rawItem, depCode, depName, epigraphName, sectionInfo) {
  const id = rawItem.identificador || rawItem.id || (typeof rawItem === 'string' ? rawItem : '');
  const title = rawItem.titulo || '';
  const urlXml = rawItem.url_xml || `${BOE_XML_DOC_BASE}?id=${id}`;
  const urlHtml = rawItem.url_html || `https://www.boe.es/diario_boe/txt.php?id=${id}`;
  const urlPdf = typeof rawItem.url_pdf === 'object' ? rawItem.url_pdf?.texto : rawItem.url_pdf;

  return {
    id,
    title,
    departmentCode: depCode,
    department: depName,
    epigraph: epigraphName,
    sectionCode: sectionInfo.code,
    section: sectionInfo.name,
    urlXml,
    urlHtml,
    urlPdf: urlPdf || null
  };
}

function extractItemsFromDepartment(dep, sectionInfo) {
  const items = [];
  const depCode = dep.codigo || dep['@codigo'] || '';
  const depName = dep.nombre || dep['@nombre'] || '';

  if (dep.item) {
    for (const rawItem of ensureArray(dep.item)) {
      items.push(formatItem(rawItem, depCode, depName, null, sectionInfo));
    }
  }

  if (dep.epigrafe) {
    for (const ep of ensureArray(dep.epigrafe)) {
      const epName = ep.nombre || ep['@nombre'] || '';
      if (ep.item) {
        for (const rawItem of ensureArray(ep.item)) {
          items.push(formatItem(rawItem, depCode, depName, epName, sectionInfo));
        }
      }
    }
  }

  return items;
}

/**
 * Pool de concurrencia simple sin dependencias externas
 */
async function runWithConcurrency(items, concurrency, worker, signal) {
  let index = 0;
  const results = new Array(items.length);

  async function next() {
    while (index < items.length) {
      if (signal?.aborted) throw new DOMException('Cancelado por el usuario', 'AbortError');
      const current = index++;
      results[current] = await worker(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

/**
 * Analiza un documento XML del BOE usando DOMParser nativo del navegador
 */
function analyzeXmlDocument(xmlString, itemMeta) {
  if (!xmlString) return null;

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'text/xml');

  const getText = (selector) => doc.querySelector(selector)?.textContent?.trim() || '';

  const id = getText('documento > metadatos > identificador') || itemMeta.id;
  const title = getText('documento > metadatos > titulo') || itemMeta.title;
  const department = getText('documento > metadatos > departamento') || itemMeta.department;
  const section = getText('documento > metadatos > seccion') || itemMeta.section;
  const epigraph = getText('documento > metadatos > epigrafe') || itemMeta.epigraph;
  const datePublication = getText('documento > metadatos > fecha_publicacion') || null;
  const rawPdf = getText('documento > metadatos > url_pdf') || itemMeta.urlPdf;
  const rawHtm = getText('documento > metadatos > url_htm') || itemMeta.urlHtml;

  const urlPdf = rawPdf ? (rawPdf.startsWith('http') ? rawPdf : `https://www.boe.es${rawPdf}`) : null;
  const urlHtml = rawHtm
    ? (rawHtm.startsWith('http') ? rawHtm : `https://www.boe.es${rawHtm}`)
    : `https://www.boe.es/diario_boe/txt.php?id=${id}`;

  const textoNode = doc.querySelector('documento > texto');
  const textContent = (textoNode?.textContent || '').replace(/\s+/g, ' ').trim();
  const fullTextToScan = `${title} ${epigraph || ''} ${textContent}`;

  const cadastralReferences = extractCadastralReferences(fullTextToScan);
  const coordinates = extractAllCoordinates(fullTextToScan);

  if (cadastralReferences.length === 0 && coordinates.length === 0) {
    return null;
  }

  return {
    id,
    source: 'BOE',
    section,
    epigraph: epigraph || null,
    department: department || null,
    title,
    datePublication,
    urlHtml,
    urlPdf,
    urlXml: itemMeta.urlXml || `${BOE_XML_DOC_BASE}?id=${id}`,
    matches: {
      cadastralCount: cadastralReferences.length,
      coordinatesCount: coordinates.length,
      parcelsCount: 0,
      cadastralReferences,
      coordinates,
      parcels: []
    }
  };
}

/**
 * Consulta coordenadas de una referencia catastral (14 chars) vía Catastro OVC JSON (HTTPS + CORS)
 */
async function fetchCadastreCoords(rc14, signal) {
  const url = `${CATASTRO_JSON_URL}?SRS=EPSG:4326&RefCat=${encodeURIComponent(rc14)}`;
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data = await res.json();
    const coords = data?.Consulta_CPMRCResult?.coordenadas?.coord;
    if (!coords) return null;

    const first = Array.isArray(coords) ? coords[0] : coords;
    const lon = parseFloat(first?.geo?.xcen);
    const lat = parseFloat(first?.geo?.ycen);
    const address = first?.ldt || null;

    if (!isNaN(lat) && !isNaN(lon)) {
      return { latitude: lat, longitude: lon, address, source: 'Catastro OVC' };
    }
    return null;
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    return null;
  }
}

/**
 * Descarga, analiza y georreferencia el BOE de una fecha concreta en el navegador.
 * @param {string} dateStr - Fecha en formato YYYY-MM-DD
 * @param {object} options
 */
export async function analyzeBoeLive(dateStr, options = {}) {
  const {
    concurrency = 6,
    sections = ['III', 'V'],
    georeference = true,
    signal,
    onProgress = () => {}
  } = options;

  const compactDate = dateStr.replace(/-/g, '');
  if (!/^\d{8}$/.test(compactDate)) {
    throw new Error('Formato de fecha no válido. Usa YYYY-MM-DD.');
  }

  const startTime = performance.now();

  // 1. Obtener sumario del BOE
  onProgress({
    stage: 'summary',
    current: 0,
    total: 1,
    matches: 0,
    message: `Consultando sumario del BOE (${dateStr})...`
  });

  const summaryRes = await fetch(`${BOE_SUMARIO_API_BASE}/${compactDate}`, {
    headers: { Accept: 'application/json' },
    signal
  });

  if (summaryRes.status === 404) {
    throw new Error(`No existe publicación del BOE para el ${dateStr} (domingo, festivo o fecha futura).`);
  }
  if (!summaryRes.ok) {
    throw new Error(`Error al consultar el BOE (HTTP ${summaryRes.status}).`);
  }

  const summaryPayload = await summaryRes.json();
  const sumario = summaryPayload.data?.sumario;
  if (!sumario) {
    throw new Error(`No se encontraron publicaciones del BOE para el ${dateStr}.`);
  }

  const items = [];
  for (const diario of ensureArray(sumario.diario)) {
    for (const sec of ensureArray(diario.seccion)) {
      const code = sec.codigo || sec['@codigo'] || '';
      const name = sec.nombre || sec['@nombre'] || '';
      if (isTargetSection(code, name, sections)) {
        for (const dep of ensureArray(sec.departamento)) {
          items.push(...extractItemsFromDepartment(dep, { code, name }));
        }
      }
    }
  }

  if (items.length === 0) {
    throw new Error(`El BOE del ${dateStr} no tiene anuncios en las secciones ${sections.join(', ')}.`);
  }

  // 2. Descargar y analizar cada XML con concurrencia controlada
  let analyzed = 0;
  const matchingResults = [];
  let totalCadastral = 0;
  let totalCoords = 0;

  onProgress({
    stage: 'analyze',
    current: 0,
    total: items.length,
    matches: 0,
    message: `Analizando 0 / ${items.length} anuncios del BOE...`
  });

  await runWithConcurrency(
    items,
    concurrency,
    async (item) => {
      try {
        const xmlRes = await fetch(`${BOE_XML_DOC_BASE}?id=${encodeURIComponent(item.id)}`, {
          headers: { Accept: 'application/xml, text/xml' },
          signal
        });
        if (xmlRes.ok) {
          const xml = await xmlRes.text();
          const result = analyzeXmlDocument(xml, item);
          if (result) {
            matchingResults.push(result);
            totalCadastral += result.matches.cadastralCount;
            totalCoords += result.matches.coordinatesCount;
          }
        }
      } catch (err) {
        if (err.name === 'AbortError') throw err;
      } finally {
        analyzed++;
        onProgress({
          stage: 'analyze',
          current: analyzed,
          total: items.length,
          matches: matchingResults.length,
          message: `Analizando BOE ${dateStr}: ${analyzed}/${items.length} (${matchingResults.length} con coincidencias)...`
        });
      }
    },
    signal
  );

  // 3. Georreferenciación automática contra Catastro OVC
  let totalGeolocated = 0;
  if (georeference && matchingResults.length > 0) {
    const uniqueRefs = new Set();
    for (const item of matchingResults) {
      for (const refObj of item.matches.cadastralReferences) {
        const clean = refObj.code.replace(/[\s\-_]/g, '').toUpperCase();
        if (clean.length >= 14) uniqueRefs.add(clean.slice(0, 14));
      }
    }

    const refsList = Array.from(uniqueRefs);
    const cache = new Map();
    let geoDone = 0;

    if (refsList.length > 0) {
      onProgress({
        stage: 'geo',
        current: 0,
        total: refsList.length,
        matches: matchingResults.length,
        message: `Georreferenciando 0 / ${refsList.length} referencias en Catastro...`
      });

      await runWithConcurrency(
        refsList,
        8,
        async (rc14) => {
          const geo = await fetchCadastreCoords(rc14, signal);
          if (geo) cache.set(rc14, geo);
          geoDone++;
          onProgress({
            stage: 'geo',
            current: geoDone,
            total: refsList.length,
            matches: matchingResults.length,
            message: `Catastro OVC: ${geoDone}/${refsList.length} consultadas (${cache.size} ubicadas)...`
          });
        },
        signal
      );

      for (const item of matchingResults) {
        item.geolocation = [];
        for (const refObj of item.matches.cadastralReferences) {
          const rc14 = refObj.code.replace(/[\s\-_]/g, '').toUpperCase().slice(0, 14);
          const geo = cache.get(rc14);
          if (geo) {
            refObj.coordinates = {
              latitude: geo.latitude,
              longitude: geo.longitude,
              address: geo.address
            };
            const exists = item.geolocation.some(
              (g) =>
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
      }
    }
  }

  const durationSec = ((performance.now() - startTime) / 1000).toFixed(2);

  return {
    metadata: {
      source: 'BOE',
      date: dateStr,
      analyzedAt: new Date().toISOString(),
      durationSeconds: parseFloat(durationSec),
      totalAnnouncementsAnalyzed: items.length,
      totalMatchingAnnouncements: matchingResults.length,
      totalCadastralReferencesFound: totalCadastral,
      totalCoordinatesFound: totalCoords,
      totalParcelsInTablesFound: 0,
      totalGeolocatedPoints: totalGeolocated,
      targetSections: sections,
      mode: 'live-browser'
    },
    results: matchingResults
  };
}
