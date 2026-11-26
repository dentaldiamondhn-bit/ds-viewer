/** Pure legacy-row → viewer-row mapping for the local fixture bridge. */

import { emptyAnnotations } from './annotations.ts';
import { fixtureImageUrl } from './fixturePaths.ts';
import type { PatientRow, ResolvedImage, StudyRow } from './hdata.ts';
import { decodeTLocation } from './tlocation.ts';
import type { ClinicImage, ClinicPatient, ClinicStudy } from './types.ts';

export interface LocalFixturePayload {
  patients: ClinicPatient[];
  studies: ClinicStudy[];
  images: ClinicImage[];
  /** Study IDs with at least one copied JPEG; these are pinned in the tree. */
  fixtureStudyIds: string[];
}

export function mapFixturePatient(row: PatientRow): ClinicPatient {
  return {
    legacyPatientId: row.PatientID,
    patientNo: row.PatientNo || String(row.PatientID),
    firstName: row.FirstName ?? '',
    lastName: row.LastName ?? '',
    isDeleted: (row.PDeleted ?? 0) === 1,
  };
}

export function mapFixtureStudy(row: StudyRow): ClinicStudy {
  return {
    studyId: `legacy-${row.PatientID}-${row.StudyID}`,
    clinicId: '',
    legacyPatientId: row.PatientID,
    legacyStudyId: row.StudyID,
    patientNo: row.PatientNo || String(row.PatientID),
    patientName: [row.LastName, row.FirstName].filter(Boolean).join(', '),
    studyDate: row.StudyDate ?? '',
    sAlignment: row.SAlignment ?? 0,
    sDescription: row.SDescription ?? '',
    sComments: row.SComments ?? '',
    isDeleted: (row.SDeleted ?? 0) === 1,
  };
}

export function mapFixtureImage(row: ResolvedImage, study: ClinicStudy): ClinicImage {
  const selection = decodeTLocation(row.TLocation ?? '');
  const storagePath = `${row.PatientID}/${row.StudyID}/${row.fileName}`;
  return {
    imageId: `legacy-${row.PatientID}-${row.StudyID}-${row.ImageID}`,
    studyId: study.studyId,
    clinicId: '',
    legacyImageId: row.ImageID,
    iArrayPos: row.IArrayPos,
    tLocationRaw: selection.raw,
    teethUniversal: selection.teeth,
    dentition: selection.dentition,
    iComments: row.IComments ?? '',
    acquireMode: row.AcquireMode,
    isDeleted: row.deleted,
    annotations: emptyAnnotations(),
    storagePath,
    publicUrl: row.fileExists && !row.deleted ? fixtureImageUrl(storagePath) : null,
  };
}

export function buildLocalFixturePayload(
  studies: readonly StudyRow[],
  images: readonly ResolvedImage[],
  patients: readonly PatientRow[],
): LocalFixturePayload {
  const mappedStudies = studies.map(mapFixtureStudy);
  const byStudyId = new Map(mappedStudies.map(study => [study.studyId, study]));
  const mappedImages = images
    .map((image) => {
      const study = byStudyId.get(`legacy-${image.PatientID}-${image.StudyID}`);
      return study ? mapFixtureImage(image, study) : null;
    })
    .filter((image): image is ClinicImage => image !== null);

  const fixtureStudyIds = [...new Set(
    mappedImages
      .filter(image => image.publicUrl !== null)
      .map(image => image.studyId),
  )].sort((a, b) => {
    const [, patientA, studyA] = a.split('-').map(Number);
    const [, patientB, studyB] = b.split('-').map(Number);
    return studyA! - studyB! || patientA! - patientB!;
  });

  return {
    patients: patients.map(mapFixturePatient),
    studies: mappedStudies,
    images: mappedImages,
    fixtureStudyIds,
  };
}
