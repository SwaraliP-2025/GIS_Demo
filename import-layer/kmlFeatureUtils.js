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
 * Geometry-only key used to replace features when the same plot is imported again.
 * @param {object|null|undefined} geometry
 */
export function kmlGeometryIdentity(geometry) {
  if (!geometry?.type) return '';
  if (geometry.type === 'GeometryCollection') {
    const identities = (geometry.geometries || []).map(kmlGeometryIdentity).filter(Boolean).sort();
    return identities.length ? `GeometryCollection:${identities.join('|')}` : '';
  }
  if (!geometry.coordinates) return '';
  const positions = new Set();
  const visit = (coordinates) => {
    if (!Array.isArray(coordinates)) return;
    if (typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
      positions.add(`${Number(coordinates[0]).toFixed(7)},${Number(coordinates[1]).toFixed(7)}`);
      return;
    }
    coordinates.forEach(visit);
  };
  visit(geometry.coordinates);
  if (!positions.size) return '';
  return `${geometry.type}:${[...positions].sort().join(';')}`;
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
    if ((newValue == null || String(newValue).trim() === '' || preserveDefaultPdf) && previous[key]) {
      merged[key] = previous[key];
    }
  });
  return merged;
}
