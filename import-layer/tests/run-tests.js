import assert from 'assert';
import { similarityFromControlPoints, transformFeatureCollectionSimilarity } from '../georeference.js';
import { parsePrj, looksLikeWgs84, samplePositionsFromFC } from '../reproject.js';
import { summarizeFeatureCollection, parseGeoJSONText, checkOutsideBoundary } from '../validate.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function test(name, fn) {
  try {
    fn();
    console.log('ok', name);
  } catch (e) {
    console.error('FAIL', name, e);
    process.exitCode = 1;
  }
}

test('similarity transform from 2 points', () => {
  const t = similarityFromControlPoints([
    { src: [0, 0], dst: [75.25, 19.85] },
    { src: [100, 0], dst: [75.26, 19.85] },
  ]);
  assert(t, 'transform');
  const fc = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: [50, 0] },
      },
    ],
  };
  const out = transformFeatureCollectionSimilarity(fc, t);
  assert(out.features[0].geometry.coordinates[0] > 75.25);
});

test('parse WGS84 prj', () => {
  const p = parsePrj('GEOGCS["WGS 84",DATUM["WGS_1984"...AUTHORITY["EPSG","4326"]]');
  assert(p.isWgs84);
});

test('summarize geojson', () => {
  const sample = parseGeoJSONText(
    fs.readFileSync(path.join(__dirname, '../samples/sample.geojson'), 'utf8')
  );
  const s = summarizeFeatureCollection(sample);
  assert.equal(s.featureCount, 1);
  assert(s.wgs84Likely);
});

test('outside tisgaon warning', () => {
  const sample = parseGeoJSONText(
    fs.readFileSync(path.join(__dirname, '../samples/sample.geojson'), 'utf8')
  );
  const boundary = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [75.24, 19.84],
              [75.26, 19.84],
              [75.26, 19.86],
              [75.24, 19.86],
              [75.24, 19.84],
            ],
          ],
        },
      },
    ],
  };
  const chk = checkOutsideBoundary(sample, boundary);
  assert.equal(chk.outside, false);
});

test('looksLikeWgs84 rejects local dxf coords', () => {
  const pts = [
    [100, 200],
    [150, 250],
  ];
  assert.equal(looksLikeWgs84(pts), false);
});

if (process.exitCode) process.exit(process.exitCode);
console.log('Done.');