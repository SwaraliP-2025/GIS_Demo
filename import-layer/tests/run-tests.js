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
  flattenKmlFolderTree,
} from '../kmlToGeoJSON.js';
import {
  hasKmlPolygonGeometry,
  hasSanctionedKmlLayout,
  applyKmlImportStatus,
  kmlFeatureDisplayStatus,
  kmlFeatureDisplayFields,
  isKmlLayoutBoundary,
  kmlGeometryIdentity,
  kmlPropertyValue,
  kmlFeatureMatchesSearch,
  mergeKmlFeatureProperties,
  normalizeLayoutKey,
} from '../kmlFeatureUtils.js';
import { createSessionStore, hashPassword, isValidRole, normalizeUsername, verifyPassword } from '../server/auth.js';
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

test('KML folder flattening preserves nested folder path and Placemark data', () => {
  const feature = {
    type: 'Feature',
    properties: {
      name: 'Amenity Space 1',
      description: { '@type': 'html', value: '<b>898.037 m²</b>' },
      'Owner Name': 'Example Owner',
    },
    geometry: {
      type: 'GeometryCollection',
      geometries: [{ type: 'Polygon', coordinates: [] }, { type: 'LineString', coordinates: [] }],
    },
  };
  const flattened = flattenKmlFolderTree({
    type: 'root',
    children: [{
      type: 'folder',
      meta: { name: 'Layout' },
      children: [{
        type: 'folder',
        meta: { name: 'Amenities' },
        children: [feature],
      }],
    }],
  });
  assert.equal(flattened.length, 1);
  assert.equal(flattened[0].properties.kml_folder_name, 'Amenities');
  assert.equal(flattened[0].properties.kml_folder_path, 'Layout / Amenities');
  assert.deepEqual(flattened[0].properties.description, feature.properties.description);
  assert.equal(flattened[0].properties['Owner Name'], 'Example Owner');
  assert.equal(flattened[0].geometry.type, 'GeometryCollection');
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

test('sanctioned layout detection requires a sanctioned plot, not only a boundary or road', () => {
  const polygon = {
    type: 'Polygon',
    coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
  };
  const boundary = {
    type: 'Feature',
    properties: { category: 'layout boundary', status: 'sanctioned' },
    geometry: polygon,
  };
  const road = {
    type: 'Feature',
    properties: { name: 'Internal Road', status: 'sanctioned' },
    geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] },
  };
  const pendingPlot = {
    type: 'Feature',
    properties: { name: 'Plot 1', status: 'pending' },
    geometry: polygon,
  };
  const sanctionedPlot = {
    type: 'Feature',
    properties: { name: 'Plot 1', status: 'sanctioned' },
    geometry: polygon,
  };
  const approvedLayoutPlot = {
    type: 'Feature',
    properties: { name: 'Plot 2', layout_type: 'sanctioned', status: 'pending' },
    geometry: polygon,
  };
  assert.equal(hasSanctionedKmlLayout({ features: [boundary, road, pendingPlot] }), false);
  assert.equal(hasSanctionedKmlLayout({ features: [boundary, road, sanctionedPlot] }), true);
  assert.equal(hasSanctionedKmlLayout({ features: [approvedLayoutPlot] }), true);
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
  const sameVerticesDifferentShape = {
    type: 'Polygon',
    coordinates: [[[1, 1], [2, 1], [1, 2], [2, 2], [1, 1]]],
  };
  assert.notEqual(kmlGeometryIdentity(first), kmlGeometryIdentity(sameVerticesDifferentShape));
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

test('KML card status prefers the selected layout type over missing or stale feature status', () => {
  assert.equal(
    kmlFeatureDisplayStatus({ layout_type: 'sanctioned', status: 'pending' }),
    'Tentative layout approved'
  );
  assert.equal(kmlFeatureDisplayStatus({ layout_type: 'sanctioned' }), 'Tentative layout approved');
  assert.equal(kmlFeatureDisplayStatus({ status: 'pending' }, true), 'Tentative layout approved');
  assert.equal(kmlFeatureDisplayStatus({}), 'pending');
});

test('KML card fields show populated canonical and original attributes only', () => {
  const fields = kmlFeatureDisplayFields({
    'GUT NUMBER': '58/2',
    'Survey No': '91',
    'Owner Name': 'Example Owner',
    'Property ID': '',
    'Approval Date': '2024-01-02',
    'Review Note': 'Verified',
    description: '<table>Long description</table>',
    status: 'pending',
    source_file: 'layout.kml',
    styleUrl: '#__managed_style_07CD60B83543B41CEDDE',
    kml_style: {},
  });
  assert.deepEqual(fields, [
    { label: 'Gut / Gat number', value: '58/2' },
    { label: 'Survey number', value: '91' },
    { label: 'Permit date', value: '2024-01-02' },
    { label: 'Owner', value: 'Example Owner' },
    { label: 'Review Note', value: 'Verified' },
  ]);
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

test('KML re-import applies the selected status and retains omitted values for exact geometry matches', () => {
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

  const withoutStatus = mergeKmlFeatureProperties(
    { status: 'pending' },
    {}
  );
  assert.equal(withoutStatus.status, 'pending');
});

test('proposal code becomes a stable layout replacement key', () => {
  assert.equal(normalizeLayoutKey(' AMRDA-25/110620 '), 'amrda-25/110620');
  assert.notEqual(normalizeLayoutKey('AMRDA25110620'), normalizeLayoutKey('AMRDA-25/110620'));
  assert.equal(normalizeLayoutKey('  '), '');
});

test('account roles and usernames are normalized and validated', () => {
  assert.equal(normalizeUsername('  Officer.ONE '), 'officer.one');
  assert.equal(isValidRole('admin'), true);
  assert.equal(isValidRole('owner'), false);
});

await (async () => {
  try {
    const account = await hashPassword('correct horse battery');
    assert.equal(await verifyPassword('correct horse battery', account), true);
    assert.equal(await verifyPassword('incorrect password', account), false);
    const sessions = createSessionStore(5);
    const session = sessions.create('officer.one');
    assert.equal(sessions.get(session.token).username, 'officer.one');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(sessions.get(session.token), null);
    console.log('ok password hashes and expiring sessions');
  } catch (error) {
    console.error('FAIL password hashes and expiring sessions', error);
    process.exitCode = 1;
  }
})();

test('import enrichment retains entered KML details and status', () => {
  const enriched = enrichImportedFeatures({
    type: 'FeatureCollection',
    metadata: { layout_key: 'pr204' },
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
  assert.equal(enriched.metadata.layout_key, 'pr204');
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