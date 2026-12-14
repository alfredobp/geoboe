/**
 * Extractor de coordenadas UTM y Geográficas (Decimales y Sexagesimales)
 * en textos y anuncios oficiales del BOE.
 */

/**
 * Limpia números en formato español (452.120,50 -> 452120.50)
 */
export function parseCoordNumber(rawStr) {
  if (!rawStr) return null;
  let str = String(rawStr).trim();
  // Si contiene puntos como separador de miles: 4.321.980,50 o 452.120
  if (/\d+\.\d{3}/.test(str)) {
    str = str.replace(/\./g, '').replace(',', '.');
  } else {
    str = str.replace(',', '.');
  }
  const num = parseFloat(str);
  return isNaN(num) ? null : num;
}

/**
 * Convierte grados, minutos y segundos a grados decimales
 */
export function dmsToDecimal(degrees, minutes, seconds, hemisphere) {
  let deg = parseFloat(degrees) || 0;
  const min = parseFloat(minutes) || 0;
  const sec = parseFloat(seconds) || 0;
  let decimal = deg + (min / 60) + (sec / 3600);
  if (hemisphere && (hemisphere.toUpperCase() === 'S' || hemisphere.toUpperCase() === 'W' || hemisphere.toUpperCase() === 'O')) {
    decimal = -decimal;
  }
  return parseFloat(decimal.toFixed(6));
}

/**
 * Extrae fragmento de contexto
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
 * Extrae coordenadas UTM del texto
 */
export function extractUtmCoordinates(text) {
  const results = [];
  if (!text) return results;

  // Detección general de Datum y Huso en el documento o entorno
  const globalDatumMatch = text.match(/\b(ETRS89|ED50|WGS84|REGCAN95)\b/i);
  const globalDatum = globalDatumMatch ? globalDatumMatch[1].toUpperCase() : null;

  const globalHusoMatch = text.match(/\b(?:huso|zona)\s*[:=]?\s*(28|29|30|31)\b/i);
  const globalHuso = globalHusoMatch ? parseInt(globalHusoMatch[1], 10) : null;

  // 1. Patrón explícito X e Y: ej "X=452.120, Y=4.321.400" o "X: 452120 e Y: 4321400"
  const utmRegex = /(?:(?:coordenadas?\s*(?:utm)?|v[ée]rtice|punto)[^.,;\n]{0,40})?X\s*[:=\s]\s*([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]+)?|[0-9]+(?:\.[0-9]+)?)\s*(?:m|metros)?\s*[,;/\s]+(?:(?:y|e)\s+)?Y\s*[:=\s]\s*([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]+)?|[0-9]+(?:\.[0-9]+)?)/gi;

  let match;
  while ((match = utmRegex.exec(text)) !== null) {
    const rawX = match[1];
    const rawY = match[2];
    const x = parseCoordNumber(rawX);
    const y = parseCoordNumber(rawY);

    if (x && y) {
      // Validar rangos UTM en España
      // X suele estar entre 100.000 y 900.000
      // Y suele estar entre 3.000.000 y 4.850.000
      const isValidX = (x >= 100000 && x <= 950000);
      const isValidY = (y >= 2800000 && y <= 4900000);

      if (isValidX && isValidY) {
        // Buscar si hay mención de huso o datum inmediatamente alrededor
        const localContext = text.slice(Math.max(0, match.index - 50), Math.min(text.length, match.index + match[0].length + 50));
        const localHusoMatch = localContext.match(/\b(?:huso|zona)\s*[:=]?\s*(28|29|30|31)\b/i);
        const localDatumMatch = localContext.match(/\b(ETRS89|ED50|WGS84|REGCAN95)\b/i);

        results.push({
          type: 'UTM',
          x,
          y,
          huso: localHusoMatch ? parseInt(localHusoMatch[1], 10) : globalHuso,
          datum: localDatumMatch ? localDatumMatch[1].toUpperCase() : globalDatum,
          raw: match[0].trim(),
          context: extractContext(text, match.index, match[0].length)
        });
      }
    }
  }

  // 2. Patrón de pares UTM entre paréntesis precedido de indicación UTM: "(452120, 4321400)"
  const parenRegex = /(?:utm|coordenadas?)[^.,;\n]{0,30}\(\s*([0-9]{6}(?:[.,][0-9]+)?)\s*[,;\s]+\s*([0-9]{7}(?:[.,][0-9]+)?)\s*\)/gi;
  while ((match = parenRegex.exec(text)) !== null) {
    const x = parseCoordNumber(match[1]);
    const y = parseCoordNumber(match[2]);
    if (x >= 100000 && x <= 950000 && y >= 2800000 && y <= 4900000) {
      // Evitar duplicados exactos
      const exists = results.some(r => Math.abs(r.x - x) < 0.1 && Math.abs(r.y - y) < 0.1);
      if (!exists) {
        results.push({
          type: 'UTM',
          x,
          y,
          huso: globalHuso,
          datum: globalDatum,
          raw: match[0].trim(),
          context: extractContext(text, match.index, match[0].length)
        });
      }
    }
  }

  return results;
}

/**
 * Extrae coordenadas geográficas decimales (Latitud / Longitud)
 */
export function extractDecimalCoordinates(text) {
  const results = [];
  if (!text) return results;

  // Latitud: entre 27.0 y 44.5 (España), Longitud: entre -18.5 y 5.0
  const decimalRegex = /(?:lat(?:itud)?\s*[:=\s]\s*([+-]?\d{1,2}(?:\.\d+)?)\s*[,;\s]+\s*lon(?:gitud)?\s*[:=\s]\s*([+-]?\d{1,2}(?:\.\d+)?))|(?:([+-]?\d{1,2}\.\d{4,8})\s*[,;\s]+\s*([+-]?\d{1,2}\.\d{4,8}))/gi;

  let match;
  while ((match = decimalRegex.exec(text)) !== null) {
    const rawLat = match[1] || match[3];
    const rawLon = match[2] || match[4];
    const lat = parseFloat(rawLat);
    const lon = parseFloat(rawLon);

    if (!isNaN(lat) && !isNaN(lon)) {
      // Comprobar que caen en rangos válidos para territorio español
      const validLat = lat >= 27.0 && lat <= 44.5;
      const validLon = lon >= -18.5 && lon <= 5.0;

      if (validLat && validLon) {
        results.push({
          type: 'GeographicDecimal',
          latitude: lat,
          longitude: lon,
          raw: match[0].trim(),
          context: extractContext(text, match.index, match[0].length)
        });
      }
    }
  }

  return results;
}

/**
 * Extrae coordenadas geográficas sexagesimales (Grados, Minutos, Segundos)
 * Ej: 40° 25' 12" N, 3° 42' 10" W (u O)
 */
export function extractSexagesimalCoordinates(text) {
  const results = [];
  if (!text) return results;

  // Patrón: 40°25'12.4"N o 40º 25' 12'' N
  const dmsRegex = /(\d{1,2})[°º\s]+(\d{1,2})['′\s]+(\d{1,2}(?:[.,]\d+)?)["″]?\s*([NSns])\s*[,;\sy]+\s*(\d{1,2})[°º\s]+(\d{1,2})['′\s]+(\d{1,2}(?:[.,]\d+)?)["″]?\s*([EWOewos])/gi;

  let match;
  while ((match = dmsRegex.exec(text)) !== null) {
    const latDeg = match[1];
    const latMin = match[2];
    const latSec = match[3].replace(',', '.');
    const latHem = match[4];

    const lonDeg = match[5];
    const lonMin = match[6];
    const lonSec = match[7].replace(',', '.');
    const lonHem = match[8];

    const latitude = dmsToDecimal(latDeg, latMin, latSec, latHem);
    const longitude = dmsToDecimal(lonDeg, lonMin, lonSec, lonHem);

    results.push({
      type: 'GeographicSexagesimal',
      latitude,
      longitude,
      dms: {
        lat: `${latDeg}° ${latMin}' ${latSec}" ${latHem.toUpperCase()}`,
        lon: `${lonDeg}° ${lonMin}' ${lonSec}" ${lonHem.toUpperCase()}`
      },
      raw: match[0].trim(),
      context: extractContext(text, match.index, match[0].length)
    });
  }

  return results;
}

/**
 * Agrupa y extrae todas las coordenadas presentes en un texto
 */
export function extractAllCoordinates(text) {
  const utm = extractUtmCoordinates(text);
  const decimal = extractDecimalCoordinates(text);
  const sexagesimal = extractSexagesimalCoordinates(text);

  return [...utm, ...decimal, ...sexagesimal];
}
