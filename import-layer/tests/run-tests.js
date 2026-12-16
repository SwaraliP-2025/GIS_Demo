import assert from 'assert';
import { similarityFromControlPoints, transformFeatureCollectionSimilarity } from '../georeference.js';
import { parsePrj, looksLikeWgs84, samplePositionsFromFC } from '../reproject.js';
import {
  summarizeFeatureCollection,
  parseGeoJSONText,
  checkOutsideBoundary,
  enrichImportedFeatures,
} from '../validate.js';
import {
  inferStatusFromKmlProperties,
  kmlStyleFromProperties,
  normalizeKmlProperties,
} from '../kmlToGeoJSON.js';
import {
  hasKmlPolygonGeometry,
  applyKmlImportStatus,
  isKmlLayoutBoundary,
  kmlGeometryIdentity,
  kmlPropertyValue,
  kmlFeatureMatchesSearch,
  mergeKmlFeatureProperties,
} from '../kmlFeatureUtils.js';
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

test('KML category overrides pending and maps survey aliases', () => {
  const props = normalizeKmlProperties({
    status: 'pending',
    Category: 'Sanctioned',
    'Gut Number': '58/2',
  });
  assert.equal(props.status, 'sanctioned');
  assert.equal(props.gat_no, '58/2');
});

test('KML gut and survey number aliases remain distinct', () => {
  const props = normalizeKmlProperties({
    'Gut Number': '58/2',
    'Survey Number': '91',
    'Proposal Code': 'PR-204',
  });
  assert.equal(props.gat_no, '58/2');
  assert.equal(props.survey_no, '91');
});

test('KML review fields read common Google Earth property names', () => {
  const properties = {
    'Owner Name': 'Example Owner',
    'Property No.': 'P-18',
    'Plot Area (sq.m)': '250',
    'Built Up Area': '110',
    'No. of Floors': '2',
    'Approval Number': 'SAN-42',
    'Approval Date': '2025-03-10',
    Description: 'Corner plot',
  };
  assert.equal(kmlPropertyValue(properties, 'owner_name'), 'Example Owner');
  assert.equal(kmlPropertyValue(properties, 'property_id'), 'P-18');
  assert.equal(kmlPropertyValue(properties, 'plot_area'), '250');
  assert.equal(kmlPropertyValue(properties, 'built_up_area'), '110');
  assert.equal(kmlPropertyValue(properties, 'floors'), '2');
  assert.equal(kmlPropertyValue(properties, 'permit_no'), 'SAN-42');
  assert.equal(kmlPropertyValue(properties, 'permit_date'), '2025-03-10');
  assert.equal(kmlPropertyValue(properties, 'remarks'), 'Corner plot');
});

test('plot names containing layout are not mistaken for the layout boundary', () => {
  assert.equal(isKmlLayoutBoundary({ name: 'Layout Plot 12' }), false);
  assert.equal(isKmlLayoutBoundary({ name: 'Layout Boundary' }), true);
  assert.equal(isKmlLayoutBoundary({ category: 'layout', name: 'Plot 12' }), false);
  assert.equal(isKmlLayoutBoundary({ category: 'layout boundary' }), true);
});

test('KML geometry identity ignores ring direction and starting vertex', () => {
  const first = {
    type: 'Polygon',
    coordinates: [[[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]],
  };
  const reversed = {
    type: 'Polygon',
    coordinates: [[[2, 2], [2, 1], [1, 1], [1, 2], [2, 2]]],
  };
  assert.equal(kmlGeometryIdentity(first), kmlGeometryIdentity(reversed));
  const multiGeometry = {
    type: 'GeometryCollection',
    geometries: [first, { type: 'Point', coordinates: [3, 3] }],
  };
  assert.equal(hasKmlPolygonGeometry(multiGeometry), true);
  assert.notEqual(kmlGeometryIdentity(multiGeometry), '');
});

test('one selected import status applies to each KML plot without dropping properties', () => {
  const feature = applyKmlImportStatus({
    type: 'Feature',
    properties: { owner_name: 'Example Owner', status: 'pending' },
    geometry: null,
  }, 'sanctioned');
  assert.equal(feature.properties.status, 'sanctioned');
  assert.equal(feature.properties.status_color_override, true);
  assert.equal(feature.properties.owner_name, 'Example Owner');
});

test('KML plot search matches gut, survey, proposal and village values', () => {
  const feature = {
    type: 'Feature',
    properties: {
      gat_no: '12/3',
      survey_no: '91',
      proposal_code: 'PR-204',
      village_name: 'Tisgaon',
    },
    geometry: null,
  };
  assert(kmlFeatureMatchesSearch(feature, 'Gut number 12/3'));
  assert(kmlFeatureMatchesSearch(feature, 'Survey no 91'));
  assert(kmlFeatureMatchesSearch(feature, 'Proposal code PR-204'));
  assert(kmlFeatureMatchesSearch(feature, 'Tisgaon'));
  assert(!kmlFeatureMatchesSearch(feature, 'Paithan'));
});

test('KML re-import retains saved identifiers and PDF while applying the latest status', () => {
  const updated = mergeKmlFeatureProperties(
    { status: 'pending', gat_no: '58/2', survey_no: '91', proposal_code: 'PR-204', plan_file_url: '/attached.pdf' },
    { status: 'sanctioned', gat_no: '', survey_no: '', proposal_code: '', plan_file_url: 'default.pdf' },
    'default.pdf'
  );
  assert.equal(updated.status, 'sanctioned');
  assert.equal(updated.gat_no, '58/2');
  assert.equal(updated.survey_no, '91');
  assert.equal(updated.proposal_code, 'PR-204');
  assert.equal(updated.plan_file_url, '/attached.pdf');
});

test('import enrichment retains entered KML details and status', () => {
  const enriched = enrichImportedFeatures({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: {
        status: 'sanctioned',
        gat_no: '58/2',
        survey_no: '91',
        proposal_code: 'PR-204',
        plan_file_url: '/api/attachments/example',
      },
      geometry: null,
    }],
  }, 'plots.kml', 'tester');
  assert.equal(enriched.features[0].properties.status, 'sanctioned');
  assert.equal(enriched.features[0].properties.gat_no, '58/2');
  assert.equal(enriched.features[0].properties.survey_no, '91');
  assert.equal(enriched.features[0].properties.proposal_code, 'PR-204');
  assert.equal(enriched.features[0].properties.plan_file_url, '/api/attachments/example');
});

test('KML fill colour assigns status', () => {
  assert.equal(inferStatusFromKmlProperties({ 'fill-color': '#f1c40f' }), 'gunthewari');
  assert.equal(inferStatusFromKmlProperties({ 'fill-color': '#e74c3c' }), 'unauthorised');
});

test('KML original fill and stroke style is preserved', () => {
  const style = kmlStyleFromProperties({
    fill: '#27ae60',
    stroke: '#1e7e34',
    'fill-opacity': '0.45',
    'stroke-opacity': '0.8',
    'stroke-width': '3',
  });
  assert.deepEqual(style, {
    color: '#1e7e34',
    fillColor: '#27ae60',
    fillOpacity: 0.45,
    opacity: 0.8,
    weight: 3,
  });
});

if (process.exitCode) process.exit(process.exitCode);
console.log('Done.');