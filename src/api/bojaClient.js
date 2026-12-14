/**
 * Cliente de consulta para el BOJA (Boletín Oficial de la Junta de Andalucía).
 * Utiliza la API oficial de datos abiertos de la Junta de Andalucía.
 */

const BOJA_API_BASE = 'https://datos.juntadeandalucia.es/api/v0/boja';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Boelizer/1.0 (BOJA)';

/**
 * Normaliza y formatea fecha DD/MM/YYYY para la búsqueda en el calendario del BOJA
 */
function toBojaDateFormat(dateInfo) {
  const dd = String(dateInfo.day).padStart(2, '0');
  const mm = String(dateInfo.month).padStart(2, '0');
  const yyyy = String(dateInfo.year);
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Obtiene los números de boletín publicados en una fecha determinada
 * @param {object} dateInfo - Objeto retornado por normalizeDate
 * @returns {Promise<number[]>} Array de números de boletín
 */
export async function getBojaBulletinNumbersForDate(dateInfo) {
  const url = `${BOJA_API_BASE}/get/calendar?year=${dateInfo.year}`;
  const res = await fetch(url, {
    headers: { 'Accept': 'application/json', 'User-Agent': USER_AGENT }
  });

  if (!res.ok) {
    throw new Error(`Error consultando calendario del BOJA para el año ${dateInfo.year}: HTTP ${res.status}`);
  }

  const data = await res.json();
  const targetDateStr = toBojaDateFormat(dateInfo);
  const rows = data.rows || [];

  // Buscar todos los boletines de esa fecha (puede haber ordinario y extraordinario)
  const numbers = [];
  for (const row of rows) {
    if (row[1] === targetDateStr) {
      numbers.push(row[0]);
    }
  }

  return numbers;
}

/**
 * Comprueba si la sección del BOJA coincide con las secciones objetivo
 */
function isTargetSection(titleSec, targetSections) {
  if (!titleSec) return false;
  const norm = titleSec.toLowerCase();

  return targetSections.some(t => {
    const target = String(t).toLowerCase().trim();
    if (target === 'v' || target === '5' || target === 'anuncios') {
      return norm.startsWith('5') || norm.includes('anuncio');
    }
    if (target === 'iii' || target === '3' || target === 'otras') {
      return norm.startsWith('3') || norm.includes('otras disposiciones');
    }
    if (target === 'i' || target === '1') {
      return norm.startsWith('1') || norm.includes('disposiciones generales');
    }
    if (target === 'ii' || target === '2') {
      return norm.startsWith('2') || norm.includes('autoridades');
    }
    return norm.includes(target);
  });
}

/**
 * Obtiene y procesa los documentos del BOJA para una fecha dada
 * @param {object} dateInfo - Objeto fecha normalizado
 * @param {string[]} targetSections - Secciones a filtrar (ej: ['III', 'V'])
 */
export async function getDailyBojaSummary(dateInfo, targetSections = ['III', 'V']) {
  const bulletinNumbers = await getBojaBulletinNumbersForDate(dateInfo);

  if (bulletinNumbers.length === 0) {
    return {
      date: dateInfo.formatted,
      totalItems: 0,
      bulletinNumbers: [],
      items: []
    };
  }

  const allItems = [];

  for (const num of bulletinNumbers) {
    const url = `${BOJA_API_BASE}/get/bulletin?year=${dateInfo.year}&number=${num}`;
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json', 'User-Agent': USER_AGENT }
    });

    if (!res.ok) continue;

    const data = await res.json();
    const results = data.results || [];

    for (const rawItem of results) {
      if (isTargetSection(rawItem.titleSec, targetSections)) {
        const publicUrl = rawItem.pdf?.[0]?.publicUrl || `https://juntadeandalucia.es/eboja/${dateInfo.year}/${num}/index.html`;

        allItems.push({
          id: rawItem.id ? `BOJA-${rawItem.id.replace('disposition.', '').replace(/\./g, '-')}` : `BOJA-${dateInfo.year}-${num}`,
          source: 'BOJA',
          title: rawItem.summaryNoHtml || rawItem.summary || rawItem.title,
          department: rawItem.organisation || rawItem.organism || 'Junta de Andalucía',
          section: rawItem.titleSec || '5. Anuncios',
          datePublication: rawItem.date || dateInfo.formatted,
          urlHtml: publicUrl,
          urlPdf: rawItem.pdf?.[0]?.publicUrl || null,
          bodyHtml: rawItem.body || '',
          bodyText: rawItem.bodyNoHtml || rawItem.body || ''
        });
      }
    }
  }

  return {
    date: dateInfo.formatted,
    bulletinNumbers,
    totalItems: allItems.length,
    items: allItems
  };
}
