/** @typedef {'sanctioned'|'gunthewari'|'unauthorised'|'pending'} ImportStatus */

export const IMPORT_STATUS = /** @type {const} */ ([
  'sanctioned',
  'gunthewari',
  'unauthorised',
  'pending',
]);

export const STATUS_STYLE = {
  sanctioned: { color: '#1e7e34', fillColor: '#27ae60', fillOpacity: 0.35, weight: 2 },
  gunthewari: { color: '#b7950b', fillColor: '#f1c40f', fillOpacity: 0.35, weight: 2 },
  unauthorised: { color: '#922b21', fillColor: '#e74c3c', fillOpacity: 0.35, weight: 2 },
  pending: { color: '#5d6d7e', fillColor: '#95a5a6', fillOpacity: 0.28, weight: 2, dashArray: '4 3' },
};

export const ATTRIBUTE_FIELDS = [
  'status',
  'permit_no',
  'permit_date',
  'gat_no',
  'survey_no',
  'proposal_code',
  'property_id',
  'owner_name',
  'floors',
  'built_up_area',
  'plot_area',
  'plan_file_url',
  'remarks',
  'approved_by',
  'updated_by',
  'updated_at',
  'source_file',
];

export const DEFAULT_EPSG_SUGGEST = 'EPSG:32643';

export const PLAN_PDF_URL = 'http://127.0.0.1:3927/api/plan-pdf';

export const ACCEPT_EXT =
  '.geojson,.json,.kml,.kmz,.zip,.dxf,.shp';

/** @param {string} filename */
export function defaultPropertiesForImport(filename, userId = 'user') {
  const now = new Date().toISOString();
  return {
    status: 'pending',
    permit_no: '',
    permit_date: '',
    gat_no: '',
    survey_no: '',
    proposal_code: '',
    property_id: '',
    owner_name: '',
    floors: '',
    built_up_area: '',
    plot_area: '',
    plan_file_url: '',
    remarks: '',
    approved_by: '',
    updated_by: userId,
    updated_at: now,
    source_file: filename,
  };
}

/** @param {ImportStatus} status */
export function styleForStatus(status) {
  return STATUS_STYLE[status] || STATUS_STYLE.pending;
}