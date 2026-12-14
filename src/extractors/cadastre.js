/**
 * Extractor y validador de Referencias Catastrales (España).
 * Soporta referencias urbanas, rústicas y de fincas (20 y 14 caracteres).
 */

const ALPHABET = 'ABCDEFGHIJKLMNÑOPQRSTUVWXYZ0123456789';
const WEIGHTS = [13, 15, 12, 5, 4, 17, 9, 21, 3, 7, 1];
const CONTROL_CHARS = 'MQWERTYUIOPASDFGHJKLBZX';

/**
 * Calcula un dígito de control a partir de 11 caracteres
 */
function computeCheckDigit(chars11) {
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const c = chars11[i];
    const val = (c >= '0' && c <= '9') ? parseInt(c, 10) : (ALPHABET.indexOf(c) + 1);
    sum += WEIGHTS[i] * val;
  }
  return CONTROL_CHARS[sum % 23];
}

/**
 * Calcula los 2 caracteres de control de una referencia de 20 caracteres
 */
export function calculateCheckDigits(ref20) {
  const clean = ref20.toUpperCase().replace(/[\s\-_/.]/g, '');
  if (clean.length < 18) return null;
  const cargo = clean.slice(14, 18);
  const dc1 = computeCheckDigit(clean.slice(0, 7) + cargo);
  const dc2 = computeCheckDigit(clean.slice(7, 14) + cargo);
  return dc1 + dc2;
}

/**
 * Valida el dígito de control de una referencia de 20 caracteres
 */
export function verifyChecksum(ref20) {
  const clean = ref20.toUpperCase().replace(/[\s\-_/.]/g, '');
  if (clean.length !== 20) return false;
  const expected = calculateCheckDigits(clean);
  const actual = clean.slice(18, 20);
  return expected === actual;
}

/**
 * Determina si una referencia de 20 o 14 caracteres es de tipo rústica o urbana
 */
export function classifyReference(cleanRef) {
  // Rústica: 2 prov + 3 mun + 1 sector [A-Z] + 3 polígono + 5 parcela
  if (/^\d{2}\d{3}[A-Z]\d{3}\d{5}/.test(cleanRef)) {
    const province = cleanRef.slice(0, 2);
    const municipality = cleanRef.slice(2, 5);
    const sector = cleanRef.slice(5, 6);
    const polygon = cleanRef.slice(6, 9);
    const parcel = cleanRef.slice(9, 14);
    return {
      type: 'rustic',
      details: {
        provinceCode: province,
        municipalityCode: municipality,
        sector,
        polygon: String(parseInt(polygon, 10)),
        parcel: String(parseInt(parcel, 10))
      }
    };
  }

  // Urbana
  return {
    type: 'urban',
    details: {}
  };
}

/**
 * Extrae fragmento de contexto alrededor de una coincidencia
 */
function extractContext(text, index, matchLength, maxPadding = 60) {
  const start = Math.max(0, index - maxPadding);
  const end = Math.min(text.length, index + matchLength + maxPadding);
  let snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
  if (start > 0) snippet = '...' + snippet;
  if (end < text.length) snippet = snippet + '...';
  return snippet;
}

/**
 * Extrae referencias catastrales de un texto
 */
export function extractCadastralReferences(text) {
  if (!text || typeof text !== 'string') return [];

  const results = [];
  const seen = new Set();

  // 1. Patrón de 20 caracteres con posibles guiones/espacios
  // Ej: 7837301VG8173B0001TT o 7837301-VG8173B-0001-TT
  const regex20 = /\b([0-9A-Z]{7})[\s\-_]?([0-9A-Z]{7})[\s\-_]?([0-9A-Z]{4})[\s\-_]?([A-Z0-9]{2})\b/gi;
  let match;

  while ((match = regex20.exec(text)) !== null) {
    const raw = match[0];
    const clean = (match[1] + match[2] + match[3] + match[4]).toUpperCase();

    // Filtros de descartes comunes (fechas, UUIDs, hashes repetitivos o palabras)
    if (/^[0-9]+$/.test(clean) && clean.length === 20) {
      // Raramente una ref catastral es 100% numérica de 20 dígitos (los 2 últimos suelen ser letras)
      // Aun así se evalúa checksum
    }
    if (/^(.)\1+$/.test(clean)) continue; // todos los caracteres iguales

    const isValid = verifyChecksum(clean);
    const classification = classifyReference(clean);

    // Solo aceptamos si pasa el checksum O si tiene estructura inequívoca rústica/urbana
    const isLikelyRustic = classification.type === 'rustic';
    const isLikelyUrban = /^[0-9]{7}[A-Z]{2}[0-9]{4}[A-Z0-9][0-9]{4}[A-Z]{2}$/.test(clean);

    if (isValid || isLikelyRustic || isLikelyUrban) {
      if (!seen.has(clean)) {
        seen.add(clean);
        results.push({
          code: clean,
          length: 20,
          type: classification.type,
          details: classification.details,
          isValidChecksum: isValid,
          context: extractContext(text, match.index, raw.length)
        });
      }
    }
  }

  // 2. Patrón de 14 caracteres (finca), precedido por indicativo catastral
  // Ej: Ref. Catastral 13077A01800039 o parcela con referencia 9872023VH5797S
  const regex14Context = /(?:ref(?:erencia)?\.?\s*catastral|catastro|finca\s*catastral|parcela\s*catastral)[\s:=#º]+([0-9A-Z]{7}[\s\-_]?[0-9A-Z]{7})\b/gi;
  while ((match = regex14Context.exec(text)) !== null) {
    const rawRef = match[1];
    const clean = rawRef.toUpperCase().replace(/[\s\-_]/g, '');
    if (clean.length === 14 && !seen.has(clean)) {
      // Verificar que no sea el prefijo de una de 20 ya encontrada
      const isAlreadyIncluded = Array.from(seen).some(s => s.startsWith(clean));
      if (!isAlreadyIncluded) {
        seen.add(clean);
        const classification = classifyReference(clean);
        results.push({
          code: clean,
          length: 14,
          type: classification.type,
          details: classification.details,
          isValidChecksum: null, // No aplica a 14 caracteres
          context: extractContext(text, match.index, match[0].length)
        });
      }
    }
  }

  // 3. Patrón de 14 caracteres rústico inequívoco incluso sin palabra clave explícita
  // Formato: 2 dígitos prov + 3 mun + 1 letra sector + 3 polígono + 5 parcela
  const regex14Rustic = /\b(\d{2}\d{3}[A-Z]\d{3}\d{5})\b/g;
  while ((match = regex14Rustic.exec(text)) !== null) {
    const clean = match[1].toUpperCase();
    if (!seen.has(clean)) {
      const isAlreadyIncluded = Array.from(seen).some(s => s.startsWith(clean));
      if (!isAlreadyIncluded) {
        seen.add(clean);
        const classification = classifyReference(clean);
        results.push({
          code: clean,
          length: 14,
          type: 'rustic',
          details: classification.details,
          isValidChecksum: null,
          context: extractContext(text, match.index, match[0].length)
        });
      }
    }
  }

  return results;
}
