/**
 * Cliente para la API pública de coordenadas de la Sede Electrónica del Catastro (OVC).
 * Resuelve referencias catastrales a coordenadas geográficas (Lat/Lon EPSG:4326).
 */

import { XMLParser } from 'fast-xml-parser';

const CATASTRO_COORDS_URL = 'http://ovc.catastro.meh.es/ovcservweb/ovcswlocalizacionrc/ovccoordenadas.asmx/Consulta_CPMRC';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true
});

/**
 * Resuelve una referencia catastral (20 o 14 caracteres) a coordenadas geográficas
 * @param {string} cadastreRef - Referencia catastral
 * @returns {Promise<{latitude: number, longitude: number, address: string}|null>}
 */
export async function getCoordinatesFromCadastre(cadastreRef) {
  if (!cadastreRef) return null;
  const clean = cadastreRef.replace(/[\s\-_]/g, '').toUpperCase();
  if (clean.length < 14) return null;

  // Catastro requiere los 14 primeros caracteres para la finca/parcela
  const rc14 = clean.slice(0, 14);
  const url = `${CATASTRO_COORDS_URL}?Provincia=&Municipio=&SRS=EPSG:4326&RC=${rc14}`;

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Boelizer/1.0'
      }
    });

    if (!res.ok) return null;

    const xml = await res.text();
    const data = xmlParser.parse(xml);

    const coordObj = data.consulta_coordenadas?.coordenadas?.coord;
    if (!coordObj) return null;

    // Si devuelve múltiples coordenadas, tomar la primera
    const firstCoord = Array.isArray(coordObj) ? coordObj[0] : coordObj;
    const lon = parseFloat(firstCoord.geo?.xcen);
    const lat = parseFloat(firstCoord.geo?.ycen);
    const address = firstCoord.ldt || null;

    if (!isNaN(lat) && !isNaN(lon)) {
      return {
        latitude: lat,
        longitude: lon,
        address,
        source: 'Catastro OVC'
      };
    }

    return null;
  } catch (err) {
    return null;
  }
}
