/**
 * Cliente de consulta y extracción para el BOP de Cádiz (Boletín Oficial de la Provincia de Cádiz).
 * Descarga y segmenta el boletín oficial en PDF para análisis catastral y geográfico.
 */

import * as cheerio from 'cheerio';
import { getDocumentProxy, extractText } from 'unpdf';

const BOP_BASE_URL = 'https://www.bopcadiz.es';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Boelizer/1.0 (BOP-CADIZ)';

/**
 * Consulta el calendario del BOP de Cádiz para una fecha y devuelve las URLs de los boletines publicados.
 * @param {object} dateInfo - Objeto fecha normalizado { year, month, day, formatted }
 * @returns {Promise<string[]>} Rutas relativas a los boletines del día
 */
export async function getBopCadizBulletinLinksForDate(dateInfo) {
  const dd = String(dateInfo.day).padStart(2, '0');
  const mm = String(dateInfo.month).padStart(2, '0');
  const yyyy = String(dateInfo.year);
  const targetKey = `d${dd}${mm}${yyyy}`;

  const queryUrl = `${BOP_BASE_URL}/system/modules/es.dipucadiz.bop/elements/innerquery.jsp?anno=${yyyy}&mes=${dateInfo.month}`;
  const res = await fetch(queryUrl, {
    headers: { 'User-Agent': USER_AGENT }
  });

  if (!res.ok) {
    throw new Error(`Error consultando calendario del BOP de Cádiz: HTTP ${res.status}`);
  }

  const html = await res.text();
  const $ = cheerio.load(html);

  // Buscar todas las entradas del día (puede haber ordinarios y extraordinarios)
  // Ejemplo: entradas.d16102026 = "element_0"
  const entryRegex = new RegExp(`entradas\\.${targetKey}\\s*=\\s*["']([^"']+)["']`, 'g');
  const elemIds = [];
  let match;
  while ((match = entryRegex.exec(html)) !== null) {
    elemIds.push(match[1]);
  }

  const bulletinLinks = [];
  for (const elemId of elemIds) {
    const div = $(`#${elemId}`);
    div.find('a[href*="/boletin/"]').each((_, a) => {
      const href = $(a).attr('href');
      if (href && !bulletinLinks.includes(href)) {
        bulletinLinks.push(href);
      }
    });
  }

  return bulletinLinks;
}

/**
 * Comprueba si la sección coincide con los filtros solicitados.
 */
function isTargetSection(sectionTitle, targetSections) {
  if (!targetSections || targetSections.length === 0) return true;

  const norm = (sectionTitle || '').toLowerCase();
  return targetSections.some(t => {
    const target = String(t).toLowerCase().trim();
    if (target === 'iii' || target === 'v' || target === 'all') {
      return true; // Si es el valor por defecto de BOE ('III', 'V') incluimos todas las secciones locales
    }
    return norm.includes(target);
  });
}

/**
 * Obtiene el sumario del BOP de Cádiz y descarga el texto del boletín en PDF.
 * @param {object} dateInfo - Objeto fecha normalizado
 * @param {string[]} targetSections - Secciones a filtrar (opcional)
 */
export async function getDailyBopCadizSummary(dateInfo, targetSections = ['III', 'V']) {
  const bulletinLinks = await getBopCadizBulletinLinksForDate(dateInfo);

  if (bulletinLinks.length === 0) {
    return {
      date: dateInfo.formatted,
      bulletinNumbers: [],
      totalItems: 0,
      items: []
    };
  }

  const allItems = [];
  const bulletinNumbers = [];

  for (const relLink of bulletinLinks) {
    const bulletinUrl = `${BOP_BASE_URL}${relLink}`;
    const numMatch = relLink.match(/Boletin-numero-(\d+)-/i);
    const bulletinNum = numMatch ? numMatch[1] : '0';
    if (!bulletinNumbers.includes(bulletinNum)) {
      bulletinNumbers.push(bulletinNum);
    }

    const res = await fetch(bulletinUrl, {
      headers: { 'User-Agent': USER_AGENT }
    });
    if (!res.ok) continue;

    const html = await res.text();
    const $ = cheerio.load(html);

    // Localizar URL del PDF del boletín completo
    let pdfUrl = null;
    $('a[href*=".pdf"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().toLowerCase();
      if ((text.includes('boletín') || href.includes('BOP')) && !href.includes('SU-')) {
        pdfUrl = href.startsWith('http') ? href : `${BOP_BASE_URL}${href.startsWith('/') ? '' : '/'}${href}`;
      }
    });

    if (!pdfUrl) {
      // Intentar enlace de primer anuncio si no encontramos el botón principal
      const firstAnnounce = $('a[href*=".pdf#page="]').first().attr('href');
      if (firstAnnounce) {
        const cleanHref = firstAnnounce.split('#')[0];
        pdfUrl = cleanHref.startsWith('http') ? cleanHref : `${BOP_BASE_URL}${cleanHref.startsWith('/') ? '' : '/'}${cleanHref}`;
      }
    }

    // Extraer lista de anuncios indexados en la página
    const rawAnnouncements = [];
    $('a[href*=".pdf#page="]').each((i, el) => {
      const fullText = $(el).text().replace(/\s+/g, ' ').trim();
      const href = $(el).attr('href') || '';
      const fullPdfLink = href.startsWith('http') ? href : `${BOP_BASE_URL}${href.startsWith('/') ? '' : '/'}${href}`;

      // Extraer sección según encabezado h3 anterior
      const section = $(el).closest('div').prevAll('h3').first().text().trim() ||
                      $(el).parents().prevAll('h3').first().text().trim() ||
                      'ADMINISTRACIÓN LOCAL';

      if (!isTargetSection(section, targetSections)) return;

      // Desglosar formato oficial: "315.633.- Ayuntamiento de Zahara de la Sierra. Título del anuncio..."
      const match = fullText.match(/^([\d.]+)\.-\s*([^.]+)\.\s*(.*)$/);
      if (match) {
        rawAnnouncements.push({
          idNum: match[1],
          id: `BOP-CADIZ-${match[1].replace(/\./g, '')}`,
          department: match[2].trim(),
          title: match[3].trim(),
          section,
          urlHtml: bulletinUrl,
          urlPdf: fullPdfLink,
          fullText
        });
      } else {
        rawAnnouncements.push({
          idNum: `A${i + 1}`,
          id: `BOP-CADIZ-${bulletinNum}-${i + 1}`,
          department: 'BOP Cádiz',
          title: fullText,
          section,
          urlHtml: bulletinUrl,
          urlPdf: fullPdfLink,
          fullText
        });
      }
    });

    if (rawAnnouncements.length === 0) continue;

    // Descargar el PDF y extraer texto por páginas
    let fullPdfText = '';
    if (pdfUrl) {
      try {
        const pdfRes = await fetch(pdfUrl, { headers: { 'User-Agent': USER_AGENT } });
        if (pdfRes.ok) {
          const buffer = await pdfRes.arrayBuffer();
          const pdf = await getDocumentProxy(new Uint8Array(buffer));
          const { text: pages } = await extractText(pdf, { mergePages: false });
          fullPdfText = pages.join('\n\n--- PAGE BREAK ---\n\n');
        }
      } catch (err) {
        // Si falla la descarga del PDF, continuamos con el texto del sumario
        fullPdfText = '';
      }
    }

    // Segmentar texto de cada anuncio en base a su número identificador (ej: "Nº 315.633")
    let lastPos = 0;
    for (const ann of rawAnnouncements) {
      let bodyText = '';
      if (fullPdfText && ann.idNum && /^\d/.test(ann.idNum)) {
        const escaped = ann.idNum.replace(/\./g, '\\.');
        const endRegex = new RegExp(`(?:N[º°\\.]?\\s*)?${escaped}`, 'i');
        const sub = fullPdfText.slice(lastPos);
        const matchEnd = sub.match(endRegex);

        if (matchEnd) {
          const endPos = lastPos + matchEnd.index + matchEnd[0].length;
          bodyText = fullPdfText.slice(lastPos, endPos).trim();
          lastPos = endPos;
        } else {
          // Búsqueda alternativa en todo el texto si se alteró el orden
          const globalMatch = fullPdfText.match(endRegex);
          if (globalMatch) {
            const startP = Math.max(0, globalMatch.index - 5000);
            bodyText = fullPdfText.slice(startP, globalMatch.index + globalMatch[0].length).trim();
          }
        }
      }

      allItems.push({
        id: ann.id,
        source: 'BOP-CÁDIZ',
        section: ann.section,
        department: ann.department,
        title: ann.title,
        datePublication: dateInfo.formatted,
        urlHtml: ann.urlHtml,
        urlPdf: ann.urlPdf,
        bodyText: bodyText || ann.fullText
      });
    }
  }

  return {
    date: dateInfo.formatted,
    bulletinNumbers,
    totalItems: allItems.length,
    items: allItems
  };
}
