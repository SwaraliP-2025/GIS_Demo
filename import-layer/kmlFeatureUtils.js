/**
 * @param {Record<string, unknown>} props
 */
export function isKmlLayoutBoundary(props = {}) {
  const descriptors = [
    props.category, props.Category,
    props.classification, props.Classification,
    props.type, props.Type,
    props.layer,
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  if (descriptors.some((value) =>
    /^(?:layout\s+(?:plan|area|boundary)|(?:site|area|overall)\s+boundary)$/i.test(value) ||
    /\b(?:layout|site|area|overall)\s+boundary\b|\bboundary\s+of\s+(?:the\s+)?(?:layout|area)\b/i.test(value)
  )) {
    return true;
  }

  const name = String(props.name || props.Name || '').trim();
  return /^(?:(?:overall\s+)?layout(?:\s+(?:plan|area|boundary))?|(?:site|area|overall)\s+boundary)(?:\s*[-#]?\s*\d+)?$/i.test(name);
}

/**
 * @param {object|null|undefined} geometry
 */
export function hasKmlPolygonGeometry(geometry) {
  if (!geometry) return false;
  if (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') return true;
  return geometry.type === 'GeometryCollection' &&
    (geometry.geometries || []).some(hasKmlPolygonGeometry);
}

/**
 * Whether an imported KML layout contains at least one sanctioned plot.
 * @param {object|null|undefined} featureCollection
 */
export function hasSanctionedKmlLayout(featureCollection) {
  return (featureCollection?.features || []).some((feature) => {
    const properties = feature.properties || {};
    const status = String(properties.layout_type || properties.status || '').trim().toLowerCase();
    return hasKmlPolygonGeometry(feature.geometry) &&
      !isKmlLayoutBoundary(properties) &&
      status === 'sanctioned';
  });
}

/**
 * Apply the status selected for a KML import to one plot feature.
 * @param {object} feature
 * @param {string} status
 */
export function applyKmlImportStatus(feature, status) {
  return {
    ...feature,
    properties: {
      ...(feature.properties || {}),
      status,
      status_color_override: true,
    },
  };
}

/**
 * Prefer the selected layout type when displaying status for KML features.
 * @param {Record<string, unknown>} props
 */
export function kmlFeatureDisplayStatus(props = {}, approvedLayout = false) {
  if (approvedLayout) return 'Approved Tentative Layout';
  const status = String(props.layout_type || props.status || 'pending');
  return status === 'sanctioned' ? 'Approved Tentative Layout' : status;
}

const KML_PROPERTY_ALIASES = {
  gat_no: ['gat_number', 'gut_no', 'gut_number', 'gat', 'gut', 'cts_no', 'cts_number'],
  survey_no: ['survey_number', 'survey'],
  proposal_code: ['proposal', 'proposal_no', 'proposal_number', 'application_no', 'application_number'],
  permit_no: ['permit_number', 'permission_no', 'approval_no', 'approval_number', 'sanction_no', 'order_no'],
  permit_date: ['approval_date', 'sanction_date', 'date_of_approval'],
  owner_name: ['owner', 'name_of_owner', 'land_owner', 'property_owner', 'applicant', 'applicant_name', 'holder_name'],
  property_id: ['property_no', 'plot_id', 'plot_no', 'plot_number', 'parcel_id', 'parcel_no', 'unit_no'],
  plot_area: ['area', 'land_area', 'area_sqm', 'area_sq_m', 'plot_area_sqm', 'plot_area_sq_m'],
  built_up_area: ['builtup_area', 'building_area', 'construction_area', 'built_area'],
  floors: ['floor_count', 'no_of_floors', 'number_of_floors', 'storeys', 'stories'],
  remarks: ['remark', 'description', 'details', 'notes'],
};

const KML_DISPLAY_FIELDS = [
  ['gat_no', 'Gut / Gat number'],
  ['survey_no', 'Survey number'],
  ['proposal_code', 'Proposal code'],
  ['permit_no', 'Permit number'],
  ['permit_date', 'Permit date'],
  ['owner_name', 'Owner'],
  ['property_id', 'Property ID'],
  ['plot_area', 'Plot area'],
  ['built_up_area', 'Built-up area'],
  ['floors', 'Floors'],
  ['remarks', 'Remarks'],
];

const KML_HIDDEN_DISPLAY_PROPERTIES = new Set([
  'description',
  'fill',
  'fill_opacity',
  'icon',
  'icon_offset',
  'icon_offset_units',
  'kml_folder_name',
  'kml_folder_path',
  'kml_style',
  'layout_type',
  'name',
  'plan_file_url',
  'source_file',
  'status',
  'status_color_override',
  'styleurl',
  'stroke',
  'stroke_opacity',
  'stroke_width',
  'style_url',
  'updated_at',
  'updated_by',
]);

function normalizeKmlPropertyName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

/**
 * Read canonical KML fields from common Google Earth ExtendedData aliases.
 * @param {Record<string, unknown>} properties
 * @param {string} key
 */
export function kmlPropertyValue(properties = {}, key) {
  return findKmlPropertyEntry(properties, key)?.[1] ?? '';
}

function findKmlPropertyEntry(properties, key) {
  const canonicalKey = normalizeKmlPropertyName(key);
  const directEntry = Object.entries(properties).find(([name]) =>
    normalizeKmlPropertyName(name) === canonicalKey
  );
  if (directEntry && directEntry[1] != null && String(directEntry[1]).trim()) return directEntry;
  const aliases = new Set((KML_PROPERTY_ALIASES[canonicalKey] || []).map(normalizeKmlPropertyName));
  return Object.entries(properties).find(([name]) =>
    aliases.has(normalizeKmlPropertyName(name))
  );
}

/**
 * Return populated KML attributes using familiar labels plus original fields.
 * @param {Record<string, unknown>} properties
 */
export function kmlFeatureDisplayFields(properties = {}) {
  const displayedNames = new Set();
  const fields = [];
  KML_DISPLAY_FIELDS.forEach(([key, label]) => {
    displayedNames.add(normalizeKmlPropertyName(key));
    (KML_PROPERTY_ALIASES[key] || []).forEach((alias) =>
      displayedNames.add(normalizeKmlPropertyName(alias))
    );
    const entry = findKmlPropertyEntry(properties, key);
    if (key === 'remarks' && (
      normalizeKmlPropertyName(entry?.[0]) === 'description' ||
      entry?.[1] === properties.description ||
      entry?.[1] === properties.Description
    )) return;
    const value = entry?.[1];
    if (value != null && String(value).trim()) {
      fields.push({ label, value: displayKmlValue(value) });
    }
  });

  Object.entries(properties).forEach(([name, value]) => {
    const normalizedName = normalizeKmlPropertyName(name);
    if (displayedNames.has(normalizedName) ||
        KML_HIDDEN_DISPLAY_PROPERTIES.has(normalizedName) ||
        value == null) return;
    const text = displayKmlValue(value);
    if (!text.trim() || text === '{}' || text === '[]') return;
    const label = name
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
    fields.push({ label, value: text });
  });
  return fields;
}

function displayKmlValue(value) {
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/**
 * Geometry-only key used to replace features when the same plot is imported again.
 * @param {object|null|undefined} geometry
 */
export function kmlGeometryIdentity(geometry) {
  if (!geometry?.type) return '';
  const positionKey = (position) => {
    if (!Array.isArray(position) || position.length < 2) return '';
    const values = position.map((coordinate) => Number(coordinate));
    return values.every(Number.isFinite) ? JSON.stringify(values) : '';
  };
  const canonicalSequence = (positions, isRing = false) => {
    if (!Array.isArray(positions) || !positions.length) return '';
    const keys = positions.map(positionKey);
    if (keys.some((key) => !key)) return '';
    if (isRing && keys.length > 1 && keys[0] === keys[keys.length - 1]) keys.pop();
    if (!keys.length) return '';
    const variants = [];
    if (isRing) {
      for (let index = 0; index < keys.length; index++) {
        const rotated = keys.slice(index).concat(keys.slice(0, index));
        variants.push(JSON.stringify(rotated), JSON.stringify(rotated.slice().reverse()));
      }
    } else {
      variants.push(JSON.stringify(keys), JSON.stringify(keys.slice().reverse()));
    }
    variants.sort();
    return variants[0];
  };
  const polygonIdentity = (rings) => {
    if (!Array.isArray(rings) || !rings.length) return '';
    const identities = rings.map((ring) => canonicalSequence(ring, true));
    if (identities.some((identity) => !identity)) return '';
    const holes = identities.slice(1).sort();
    return JSON.stringify([identities[0], ...holes]);
  };
  const coordinates = geometry.coordinates;
  switch (geometry.type) {
    case 'Point':
      return positionKey(coordinates) ? `Point:${positionKey(coordinates)}` : '';
    case 'MultiPoint': {
      const points = (coordinates || []).map(positionKey);
      return points.length && points.every(Boolean) ? `MultiPoint:${JSON.stringify(points.sort())}` : '';
    }
    case 'LineString': {
      const line = canonicalSequence(coordinates);
      return line ? `LineString:${line}` : '';
    }
    case 'MultiLineString': {
      const lines = (coordinates || []).map((line) => canonicalSequence(line));
      return lines.length && lines.every(Boolean) ? `MultiLineString:${JSON.stringify(lines.sort())}` : '';
    }
    case 'Polygon': {
      const polygon = polygonIdentity(coordinates);
      return polygon ? `Polygon:${polygon}` : '';
    }
    case 'MultiPolygon': {
      const polygons = (coordinates || []).map(polygonIdentity);
      return polygons.length && polygons.every(Boolean)
        ? `MultiPolygon:${JSON.stringify(polygons.sort())}`
        : '';
    }
    case 'GeometryCollection': {
      const geometries = (geometry.geometries || []).map(kmlGeometryIdentity).sort();
      return geometries.length && geometries.every(Boolean)
        ? `GeometryCollection:${JSON.stringify(geometries)}`
        : '';
    }
    default:
      return '';
  }
}

export function normalizeLayoutKey(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Search imported KML properties and source names by plot identifier or place.
 * @param {object|null|undefined} feature
 * @param {string} query
 * @param {string} layerName
 */
export function kmlFeatureMatchesSearch(feature, query, layerName = '') {
  const normalize = (value) => String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return false;
  const valueQuery = normalizedQuery.replace(
    /^(?:(?:gut\s+gat|gut|gat|survey|proposal)(?:\s+(?:number|no|code))?\s+)/,
    ''
  );
  const needles = [...new Set([normalizedQuery, valueQuery].filter(Boolean))];
  const properties = feature?.properties || {};
  const searchableValues = Object.values(properties)
    .filter((value) => typeof value === 'string' || typeof value === 'number');
  const haystack = normalize([...searchableValues, layerName].join(' '));
  return needles.some((needle) => haystack.includes(needle));
}

/**
 * Keep previously saved plot values when a re-import leaves them blank.
 * @param {Record<string, unknown>} previous
 * @param {Record<string, unknown>} incoming
 * @param {string} defaultPdfUrl
 */
export function mergeKmlFeatureProperties(previous = {}, incoming = {}, defaultPdfUrl = '') {
  const merged = { ...previous, ...incoming };
  const retainedFields = [
    'status',
    'gat_no',
    'survey_no',
    'proposal_code',
    'permit_no',
    'permit_date',
    'owner_name',
    'property_id',
    'floors',
    'built_up_area',
    'plot_area',
    'plan_file_url',
    'remarks',
  ];
  retainedFields.forEach((key) => {
    const newValue = incoming[key];
    const preserveDefaultPdf = key === 'plan_file_url' && newValue === defaultPdfUrl;
    const preserveMissingValue =
      (newValue == null || String(newValue).trim() === '' || preserveDefaultPdf) && previous[key];
    if (preserveMissingValue) {
      merged[key] = previous[key];
    }
  });
  return merged;
}
