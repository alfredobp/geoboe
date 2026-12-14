/**
 * Normaliza y valida una fecha para consulta en el BOE.
 * Acepta formatos:
 * - YYYY-MM-DD (ej: 2024-05-15)
 * - YYYYMMDD (ej: 20240515)
 * - DD/MM/YYYY (ej: 15/05/2024)
 * - Objeto Date
 */
export function normalizeDate(input) {
  if (!input) {
    const today = new Date();
    return formatDateParts(today.getFullYear(), today.getMonth() + 1, today.getDate());
  }

  if (input instanceof Date) {
    if (isNaN(input.getTime())) {
      throw new Error('Fecha inválida');
    }
    return formatDateParts(input.getFullYear(), input.getMonth() + 1, input.getDate());
  }

  const str = String(input).trim();

  // Formato YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    validateDateParts(year, month, day);
    return formatDateParts(year, month, day);
  }

  // Formato YYYYMMDD
  const compactMatch = str.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compactMatch) {
    const year = parseInt(compactMatch[1], 10);
    const month = parseInt(compactMatch[2], 10);
    const day = parseInt(compactMatch[3], 10);
    validateDateParts(year, month, day);
    return formatDateParts(year, month, day);
  }

  // Formato DD/MM/YYYY
  const slashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const day = parseInt(slashMatch[1], 10);
    const month = parseInt(slashMatch[2], 10);
    const year = parseInt(slashMatch[3], 10);
    validateDateParts(year, month, day);
    return formatDateParts(year, month, day);
  }

  throw new Error(`Formato de fecha no reconocido: "${input}". Use YYYY-MM-DD o YYYYMMDD.`);
}

function validateDateParts(year, month, day) {
  if (year < 1960 || year > 2100) {
    throw new Error(`Año fuera de rango: ${year}`);
  }
  if (month < 1 || month > 12) {
    throw new Error(`Mes inválido: ${month}`);
  }
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day < 1 || day > daysInMonth) {
    throw new Error(`Día inválido (${day}) para el mes ${month}/${year}`);
  }
}

function formatDateParts(year, month, day) {
  const yyyy = String(year);
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    formatted: `${yyyy}-${mm}-${dd}`,
    compact: `${yyyy}${mm}${dd}`,
    year,
    month,
    day,
    sumarioId: `BOE-S-${yyyy}${mm}${dd}`
  };
}
