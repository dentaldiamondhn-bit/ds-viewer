/** Shareable URL for a patient, launched from Diamond Link. */
export function buildPatientHref(patientNo: string): string {
  return `/patients/${encodeURIComponent(patientNo)}`;
}

/** Shareable URL for a single study, launched from Diamond Link. */
export function buildStudyHref(studyId: string): string {
  return `/studies/${encodeURIComponent(studyId)}`;
}

/** Next passes dynamic segments through verbatim; decode once before index lookups. */
export function decodeRouteParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
