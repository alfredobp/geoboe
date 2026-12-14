/**
 * Cliente de consulta para el BOE (Datos Abiertos y XMLs oficiales).
 */

import pLimit from 'p-limit';

const BOE_SUMARIO_API_BASE = 'https://boe.es/datosabiertos/api/boe/sumario';
const BOE_XML_DOC_BASE = 'https://www.boe.es/diario_boe/xml.php';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 (Boelizer/1.0; OpenData)';

/**
 * Espera un número determinado de milisegundos
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Realiza una petición con reintentos y retroceso exponencial
 */
async function fetchWithRetry(url, options = {}, retries = 3, backoffMs = 1000) {
  let attempt = 0;
  while (attempt < retries) {
    try {
      const response = await fetch(url, {
        ...options,
        headers: {
          'User-Agent': USER_AGENT,
          ...(options.headers || {})
        }
      });

      if (response.ok) {
        return response;
      }

      // Si es un error de rate-limiting (429) o del servidor (5xx), reintentar
      if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
        attempt++;
        if (attempt >= retries) {
          throw new Error(`HTTP ${response.status}: ${response.statusText} en ${url}`);
        }
        await sleep(backoffMs * Math.pow(2, attempt - 1));
        continue;
      }

      // Errores 404 u otros 4xx no se reintentan
      throw new Error(`HTTP ${response.status}: ${response.statusText} en ${url}`);
    } catch (err) {
      attempt++;
      if (attempt >= retries) {
        throw err;
      }
      await sleep(backoffMs * Math.pow(2, attempt - 1));
    }
  }
}

/**
 * Normaliza cualquier estructura que pueda ser un elemento individual o un array
 */
function ensureArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

/**
 * Extrae los items recursivamente de un departamento o epígrafe
 */
function extractItemsFromDepartment(dep, sectionInfo) {
  const items = [];
  const depCode = dep.codigo || dep['@codigo'] || '';
  const depName = dep.nombre || dep['@nombre'] || '';

  // 1. Items directos en el departamento
  if (dep.item) {
    for (const rawItem of ensureArray(dep.item)) {
      items.push(formatItem(rawItem, depCode, depName, null, sectionInfo));
    }
  }

  // 2. Items dentro de epígrafes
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

/**
 * Determina si una sección coincide con las seleccionadas (por defecto III y V)
 */
function isTargetSection(sectionCode, sectionName, targetSections) {
  const code = String(sectionCode || '').toUpperCase();
  const name = String(sectionName || '').toUpperCase();

  return targetSections.some((target) => {
    const t = String(target).toUpperCase().trim();
    if (t === 'III' || t === '3') {
      return code === '3' || name.startsWith('III');
    }
    if (t === 'V' || t === '5') {
      return code.startsWith('5') || name.startsWith('V');
    }
    if (t === 'I' || t === '1') {
      return code === '1' || name.startsWith('I.');
    }
    if (t === 'II' || t === '2') {
      return code.startsWith('2') || name.startsWith('II.');
    }
    if (t === 'IV' || t === '4') {
      return code === '4' || name.startsWith('IV.');
    }
    return code === t || name.includes(t);
  });
}

/**
 * Obtiene el sumario diario y extrae la lista de anuncios/disposiciones de las secciones solicitadas
 * @param {string} compactDate - Fecha en formato YYYYMMDD
 * @param {string[]} targetSections - Array de secciones a filtrar (ej: ['III', 'V'])
 */
export async function getDailySummary(compactDate, targetSections = ['III', 'V']) {
  const url = `${BOE_SUMARIO_API_BASE}/${compactDate}`;
  const response = await fetchWithRetry(url, {
    headers: { 'Accept': 'application/json' }
  });

  const payload = await response.json();
  const sumario = payload.data?.sumario;
  if (!sumario) {
    throw new Error(`Respuesta no válida del sumario del BOE para la fecha ${compactDate}`);
  }

  const diarios = ensureArray(sumario.diario);
  const items = [];
  const detectedSections = [];

  for (const diario of diarios) {
    const secciones = ensureArray(diario.seccion);
    for (const sec of secciones) {
      const code = sec.codigo || sec['@codigo'] || '';
      const name = sec.nombre || sec['@nombre'] || '';

      detectedSections.push({ code, name });

      if (isTargetSection(code, name, targetSections)) {
        const sectionInfo = { code, name };
        const departamentos = ensureArray(sec.departamento);
        for (const dep of departamentos) {
          const depItems = extractItemsFromDepartment(dep, sectionInfo);
          items.push(...depItems);
        }
      }
    }
  }

  return {
    date: compactDate,
    detectedSections,
    totalItems: items.length,
    items
  };
}

/**
 * Descarga el XML completo de un documento del BOE
 * @param {string} id - Identificador del BOE (ej: BOE-B-2024-17541 o BOE-A-...)
 */
export async function getDocumentXml(id) {
  const url = `${BOE_XML_DOC_BASE}?id=${id}`;
  const response = await fetchWithRetry(url, {
    headers: { 'Accept': 'application/xml, text/xml' }
  });
  return await response.text();
}

/**
 * Descarga y procesa un conjunto de items en paralelo controlado
 * @param {Array} items - Lista de items a procesar
 * @param {number} concurrency - Número de peticiones concurrentes
 * @param {Function} onProgress - Callback invocado tras procesar cada item
 * @param {Function} processor - Función que recibe (xml, item) y devuelve el resultado analizado
 */
export async function processItemsWithConcurrency(items, concurrency = 5, processor, onProgress) {
  const limit = pLimit(concurrency);
  let completed = 0;

  const tasks = items.map((item) => {
    return limit(async () => {
      let result = null;
      let error = null;
      try {
        const xml = await getDocumentXml(item.id);
        result = await processor(xml, item);
      } catch (err) {
        error = err;
      } finally {
        completed++;
        if (onProgress) {
          onProgress({ completed, total: items.length, item, result, error });
        }
      }
      return result;
    });
  });

  const allResults = await Promise.all(tasks);
  // Retornar solo los no nulos
  return allResults.filter(Boolean);
}
