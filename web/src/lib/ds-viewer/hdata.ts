/**
 * Read-only access to the legacy HData.db snapshot.
 * Uses node:sqlite (built into Node 24) so no native packages are required.
 */

import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface PatientRow {
  PatientID: number;
  PatientNo: string | null;
  FirstName: string | null;
  LastName: string | null;
  PDeleted: number | null;
}

export interface StudyRow {
  StudyID: number;
  PatientID: number;
  StudyDate: string | null;
  SAlignment: number | null;
  SDescription: string | null;
  SDeleted: number | null;
  FirstName?: string | null;
  LastName?: string | null;
  /** Selected alongside the study for cockpit display; absent in older callers. */
  PatientNo?: string | null;
  SComments?: string | null;
}

export interface ImageRow {
  ImageID: number;
  StudyID: number;
  PatientID: number;
  AcquireMode: number | null;
  IArrayPos: number | null;
  TLocation: string | null;
  IComments: string | null;
  ImageDate: string | null;
  IDeleted: number | null;
  ImageType: number | null;
  bRecording: number | null;
}

export interface ResolvedImage extends ImageRow {
  /** Filename as it appears on disk (may end in .del). */
  fileName: string;
  /** Path relative to the fixtures root, using forward slashes. */
  relativePath: string;
  absolutePath: string | null;
  fileExists: boolean;
  deleted: boolean;
}

export function openHData(dbPath: string): DatabaseSync {
  return new DatabaseSync(dbPath, { readOnly: true });
}

/** Non-deleted patient rows in stable legacy order. */
export function listPatients(db: DatabaseSync): PatientRow[] {
  return db.prepare(
    'SELECT PatientID, PatientNo, FirstName, LastName, PDeleted FROM Patient ' +
    'WHERE COALESCE(PDeleted, 0) = 0 ORDER BY PatientID',
  ).all().map((row) => ({ ...row })) as unknown as PatientRow[];
}

/** Build the legacy relative path for one image. */
export function imageRelativePath(
  patientId: number,
  studyId: number,
  imageId: number,
  deleted = false,
): string {
  const name = `${patientId}-${studyId}-${imageId}.jpg`;
  const file = deleted ? `${name}.del` : name;
  return `images/${patientId}/${studyId}/${file}`;
}

export interface StudyQuery {
  alignment?: number;
  patientId?: number;
  includeDeleted?: boolean;
}

export function listStudies(db: DatabaseSync, query: StudyQuery = {}): StudyRow[] {
  const where: string[] = [];
  const params: (number | string)[] = [];
  if (!query.includeDeleted) {
    where.push('COALESCE(p.PDeleted,0)=0', 'COALESCE(s.SDeleted,0)=0');
  }
  if (query.alignment !== undefined) {
    where.push('s.SAlignment = ?');
    params.push(query.alignment);
  }
  if (query.patientId !== undefined) {
    where.push('s.PatientID = ?');
    params.push(query.patientId);
  }
  const sql =
    'SELECT s.*, p.FirstName, p.LastName, p.PatientNo FROM Study s ' +
    'JOIN Patient p ON p.PatientID = s.PatientID ' +
    (where.length ? `WHERE ${where.join(' AND ')} ` : '') +
    'ORDER BY s.StudyDate, s.StudyID';
  return db.prepare(sql).all(...params).map((row) => ({ ...row })) as unknown as StudyRow[];
}

export interface ImageQuery {
  studyId?: number;
  patientId?: number;
  includeDeleted?: boolean;
  fixturesRoot?: string;
}

export function listImages(db: DatabaseSync, query: ImageQuery = {}): ResolvedImage[] {
  const where: string[] = [];
  const params: (number | string)[] = [];
  if (!query.includeDeleted) {
    where.push('COALESCE(p.PDeleted,0)=0', 'COALESCE(s.SDeleted,0)=0', 'COALESCE(i.IDeleted,0)=0');
  }
  if (query.studyId !== undefined) {
    where.push('i.StudyID = ?');
    params.push(query.studyId);
  }
  if (query.patientId !== undefined) {
    where.push('i.PatientID = ?');
    params.push(query.patientId);
  }
  const sql =
    'SELECT i.*, s.SDeleted, p.PDeleted FROM Image i ' +
    'JOIN Study s ON s.StudyID = i.StudyID ' +
    'JOIN Patient p ON p.PatientID = i.PatientID ' +
    (where.length ? `WHERE ${where.join(' AND ')} ` : '') +
    'ORDER BY i.ImageID';
  const rows = db.prepare(sql).all(...params) as unknown as Array<ImageRow & { SDeleted: number | null; PDeleted: number | null }>;

  return rows.map((row) => {
    const normal = imageRelativePath(row.PatientID, row.StudyID, row.ImageID, false);
    const normalAbs = query.fixturesRoot ? path.join(query.fixturesRoot, normal) : null;
    const deletedFile = imageRelativePath(row.PatientID, row.StudyID, row.ImageID, true);
    const deletedAbs = query.fixturesRoot ? path.join(query.fixturesRoot, deletedFile) : null;

    const normalExists = normalAbs !== null && fs.existsSync(normalAbs);
    const deletedExists = deletedAbs !== null && fs.existsSync(deletedAbs);
    const useDeleted = deletedExists && !normalExists;
    const relativePath = useDeleted ? deletedFile : normal;
    const absolutePath = useDeleted ? deletedAbs : normalAbs;
    const deleted =
      (row.IDeleted ?? 0) === 1 ||
      (row.SDeleted ?? 0) === 1 ||
      (row.PDeleted ?? 0) === 1 ||
      useDeleted;

    const { SDeleted: _s, PDeleted: _p, ...image } = row;
    return {
      ...image,
      fileName: path.posix.basename(relativePath),
      relativePath,
      absolutePath,
      fileExists: normalExists || deletedExists,
      deleted,
    };
  });
}
