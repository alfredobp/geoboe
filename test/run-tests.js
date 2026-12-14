/**
 * Suite de pruebas unitarias y de integración para Boelizer
 */

import assert from 'node:assert/strict';
import { normalizeDate } from '../src/utils/date.js';
import {
  extractCadastralReferences,
  verifyChecksum,
  calculateCheckDigits,
  classifyReference
} from '../src/extractors/cadastre.js';
import {
  extractUtmCoordinates,
  extractDecimalCoordinates,
  extractSexagesimalCoordinates,
  extractAllCoordinates
} from '../src/extractors/coordinates.js';
import { extractTables } from '../src/extractors/tableParser.js';
import { analyzeDocument, analyzeBojaDocument, analyzeBopDocument } from '../src/analyzer.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✔ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✖ FAIL: ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

console.log('\n--- Ejecutando pruebas de Boelizer ---\n');

// 1. Pruebas de Fecha
test('normalizeDate acepta YYYY-MM-DD', () => {
  const res = normalizeDate('2024-05-15');
  assert.equal(res.formatted, '2024-05-15');
  assert.equal(res.compact, '20240515');
  assert.equal(res.sumarioId, 'BOE-S-20240515');
});

test('normalizeDate acepta YYYYMMDD', () => {
  const res = normalizeDate('20241018');
  assert.equal(res.formatted, '2024-10-18');
  assert.equal(res.compact, '20241018');
});

test('normalizeDate rechaza fechas inválidas', () => {
  assert.throws(() => normalizeDate('2024-02-31'));
  assert.throws(() => normalizeDate('fecha-rara'));
});

// 2. Pruebas de Extractor Catastral
test('Dígitos de control de Catastro (algoritmo oficial)', () => {
  assert.equal(calculateCheckDigits('7837301VG8173B0001TT'), 'TT');
  assert.equal(verifyChecksum('7837301VG8173B0001TT'), true);

  assert.equal(calculateCheckDigits('4A08169P03PRAT0001LR'), 'LR');
  assert.equal(verifyChecksum('4A08169P03PRAT0001LR'), true);

  // Checksum incorrecto
  assert.equal(verifyChecksum('7837301VG8173B0001XX'), false);
});

test('Clasificación de referencia rústica con desglose', () => {
  const rustic = classifyReference('13077A01800039');
  assert.equal(rustic.type, 'rustic');
  assert.equal(rustic.details.provinceCode, '13');
  assert.equal(rustic.details.municipalityCode, '077');
  assert.equal(rustic.details.sector, 'A');
  assert.equal(rustic.details.polygon, '18');
  assert.equal(rustic.details.parcel, '39');
});

test('Extracción de referencias catastrales en texto libre', () => {
  const sampleText = `
    Se somete a información pública la finca sita en Lanteira con referencia catastral 7837301VG8173B0001TT.
    Asimismo, se afecta la finca rústica con ref. catastral 13077A01800039 correspondiente al polígono 18 parcela 39.
  `;
  const extracted = extractCadastralReferences(sampleText);
  assert.equal(extracted.length, 2);

  const ref20 = extracted.find(r => r.code === '7837301VG8173B0001TT');
  assert.ok(ref20);
  assert.equal(ref20.length, 20);
  assert.equal(ref20.isValidChecksum, true);

  const ref14 = extracted.find(r => r.code === '13077A01800039');
  assert.ok(ref14);
  assert.equal(ref14.length, 14);
  assert.equal(ref14.details.polygon, '18');
});

// 3. Pruebas de Coordenadas
test('Extracción de coordenadas UTM explícitas', () => {
  const text = 'Planta solar fotovoltaica con coordenadas UTM ETRS89 Huso 30: X=452.120, Y=4.321.400 en el término municipal.';
  const utm = extractUtmCoordinates(text);
  assert.equal(utm.length, 1);
  assert.equal(utm[0].x, 452120);
  assert.equal(utm[0].y, 4321400);
  assert.equal(utm[0].huso, 30);
  assert.equal(utm[0].datum, 'ETRS89');
});

test('Extracción de coordenadas geográficas decimales', () => {
  const text = 'Ubicación de la estación: latitud: 40.416800, longitud: -3.703800.';
  const coords = extractDecimalCoordinates(text);
  assert.equal(coords.length, 1);
  assert.equal(coords[0].latitude, 40.4168);
  assert.equal(coords[0].longitude, -3.7038);
});

test('Extracción de coordenadas geográficas sexagesimales', () => {
  const text = 'Vértice perimetral situado en 40° 25\' 12" N, 03° 42\' 10" W de referencia.';
  const sexa = extractSexagesimalCoordinates(text);
  assert.equal(sexa.length, 1);
  assert.ok(sexa[0].latitude > 40.41);
  assert.ok(sexa[0].longitude < 0);
  assert.equal(sexa[0].dms.lat, '40° 25\' 12" N');
});

// 4. Pruebas de Tablas
test('Extracción de tablas de parcelas y afecciones', () => {
  const html = `
    <table>
      <thead>
        <tr>
          <th>N.º Finca</th>
          <th>Término Municipal</th>
          <th>Polígono</th>
          <th>Parcela</th>
          <th>Ref. Catastral</th>
          <th>Titular</th>
          <th>Coord. UTM X</th>
          <th>Coord. UTM Y</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td>Manzanares</td>
          <td>12</td>
          <td>45</td>
          <td>13053A012000450000AB</td>
          <td>García López, Juan</td>
          <td>456.780</td>
          <td>4.312.500</td>
        </tr>
        <tr>
          <td>2</td>
          <td>Manzanares</td>
          <td>12</td>
          <td>46</td>
          <td>13053A01200046</td>
          <td>Herederos de Pérez</td>
          <td>456.900</td>
          <td>4.312.650</td>
        </tr>
      </tbody>
    </table>
  `;

  const parcels = extractTables(html);
  assert.equal(parcels.length, 2);
  assert.equal(parcels[0].municipality, 'Manzanares');
  assert.equal(parcels[0].polygon, '12');
  assert.equal(parcels[0].parcel, '45');
  assert.equal(parcels[0].owner, 'García López, Juan');
  assert.equal(parcels[0].coordinates.x, 456780);
  assert.equal(parcels[0].coordinates.y, 4312500);
});

// 5. Pruebas de Analizador de Documento
test('analyzeDocument procesa XML completo y estructura matches', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <documento>
    <metadatos>
      <identificador>BOE-B-2024-99999</identificador>
      <departamento codigo="9562">Ministerio de Industria</departamento>
      <titulo>Anuncio de información pública de instalación solar con ref 7837301VG8173B0001TT</titulo>
      <seccion>V</seccion>
      <url_pdf>/boe/dias/2024/05/15/pdfs/BOE-B-2024-99999.pdf</url_pdf>
    </metadatos>
    <texto>
      <p>Se publica el proyecto fotovoltaico con coordenadas UTM X=460.100 e Y=4.330.200 Huso 30 ETRS89.</p>
    </texto>
  </documento>`;

  const result = analyzeDocument(sampleXml);
  assert.ok(result);
  assert.equal(result.id, 'BOE-B-2024-99999');
  assert.equal(result.matches.cadastralCount, 1);
  assert.equal(result.matches.coordinatesCount, 1);
  assert.equal(result.matches.cadastralReferences[0].code, '7837301VG8173B0001TT');
  assert.equal(result.matches.coordinates[0].x, 460100);
});

test('analyzeDocument devuelve null si no hay coincidencias', () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <documento>
    <metadatos>
      <identificador>BOE-B-2024-00001</identificador>
      <titulo>Anuncio sin datos catastrales ni coordenadas</titulo>
    </metadatos>
    <texto>
      <p>Texto puramente administrativo sobre licitaciones de material de oficina.</p>
    </texto>
  </documento>`;

  const result = analyzeDocument(sampleXml);
  assert.equal(result, null);
});

test('analyzeBojaDocument procesa anuncio del BOJA con referencias', () => {
  const bojaItem = {
    id: 'BOJA-2026-190-001',
    title: 'Anuncio de expropiación para planta solar en Carmona',
    department: 'Consejería de Industria, Energía y Minas',
    section: '5. Anuncios',
    datePublication: '2026-10-02',
    urlHtml: 'https://juntadeandalucia.es/eboja/2026/190/anuncio.html',
    urlPdf: null,
    bodyHtml: '<p>Parcela afectada con ref catastral 41024A005000120000AB.</p>',
    bodyText: 'Parcela afectada con ref catastral 41024A005000120000AB.'
  };

  const res = analyzeBojaDocument(bojaItem);
  assert.ok(res);
  assert.equal(res.source, 'BOJA');
  assert.equal(res.matches.cadastralCount, 1);
  assert.equal(res.matches.cadastralReferences[0].code, '41024A005000120000AB');
});

test('analyzeBopDocument procesa anuncio del BOP de Cádiz con referencias', () => {
  const bopItem = {
    id: 'BOP-CADIZ-315633',
    department: 'Ayuntamiento de Zahara de la Sierra',
    title: 'Resolución sobre adquisición de fincas municipales',
    section: 'ADMINISTRACION LOCAL',
    datePublication: '2026-10-16',
    urlHtml: 'https://www.bopcadiz.es/boletin/Boletin-numero-200-del-ano-2026/',
    urlPdf: 'https://www.bopcadiz.es/export/sites/default/.boletines_pdf/2026/10_octubre/BOP200_16-10-26.pdf#page=3',
    bodyText: 'Referencia catastral: 6702002TF8860B0001TD y ref 6702003TF8860B0001FD.'
  };

  const res = analyzeBopDocument(bopItem);
  assert.ok(res);
  assert.equal(res.source, 'BOP-CÁDIZ');
  assert.equal(res.matches.cadastralCount, 2);
  assert.equal(res.matches.cadastralReferences[0].code, '6702002TF8860B0001TD');
  assert.equal(res.matches.cadastralReferences[1].code, '6702003TF8860B0001FD');
});

console.log(`\nResumen: ${passed} pasadas, ${failed} fallidas.\n`);
if (failed > 0) process.exit(1);

