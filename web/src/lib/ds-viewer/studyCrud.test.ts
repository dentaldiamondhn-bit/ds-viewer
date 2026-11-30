import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalStudy, softDeleteStudy } from './db.ts';
import type { ClinicStudy } from './types.ts';
import type { ViewerDatabase } from './db.ts';

function study(overrides: Partial<ClinicStudy> = {}): ClinicStudy {
  return {
    studyId: 's-1',
    clinicId: 'c-1',
    legacyPatientId: 1,
    legacyStudyId: 1,
    patientNo: 'P1',
    patientName: 'Ada Lovelace',
    studyDate: '2026-01-01',
    sAlignment: 18,
    sDescription: 'Full mouth series',
    sComments: '',
    isDeleted: false,
    ...overrides,
  };
}

function image(overrides: Partial<{ imageId: string; studyId: string; legacyImageId: number }> = {}) {
  return {
    imageId: overrides.imageId ?? 'i-1',
    studyId: overrides.studyId ?? 's-1',
    clinicId: 'c-1',
    legacyImageId: overrides.legacyImageId ?? 1,
    iArrayPos: null,
    tLocationRaw: '',
    teethUniversal: [],
    dentition: 'permanent',
    iComments: '',
    acquireMode: null,
    isDeleted: false,
    annotations: { calibration: null, rulerLines: [], presets: [] },
    storagePath: '',
    publicUrl: null,
  };
}

function makeTable<T>(initial: T[], keyOf: (row: T) => string) {
  const rows = new Map<string, T>();
  for (const r of initial) rows.set(keyOf(r), structuredClone(r));
  return {
    rows,
    async put(row: T) { rows.set(keyOf(row), structuredClone(row)); },
    async get(id: string) { return rows.get(id) ? structuredClone(rows.get(id)!) : undefined; },
    async update(id: string, changes: Partial<T>) {
      const existing = rows.get(id);
      if (!existing) return 0;
      rows.set(id, { ...existing, ...changes } as T);
      return 1;
    },
    async bulkUpdate(next: Partial<T> & { [key: string]: unknown }[]) {
      for (const entry of next) {
        const id = (entry as any).imageId ?? (entry as any).studyId ?? (entry as any).id;
        const existing = rows.get(id);
        if (existing) rows.set(id, { ...existing, ...entry } as T);
      }
    },
    async toArray() { return [...rows.values()].map(r => structuredClone(r)); },
    where(field: string) {
      return {
        equals(value: unknown) {
          return {
            toArray: () => [...rows.values()].filter((r: any) => r[field] === value),
          };
        },
      };
    },
  };
}

function fakeDb(initialStudies: ClinicStudy[] = [], initialImages: any[] = []): ViewerDatabase {
  const studies = makeTable<ClinicStudy>(initialStudies, s => s.studyId);
  const images = makeTable<any>(initialImages, i => i.imageId);
  return {
    studies: studies as unknown as ViewerDatabase['studies'],
    images: images as unknown as ViewerDatabase['images'],
    transaction: async (...args: unknown[]) => {
      const fn = args[args.length - 1];
      if (typeof fn === 'function') await (fn as () => Promise<void>)();
    },
  } as unknown as ViewerDatabase;
}

test('createLocalStudy inserts a study into Dexie with pending remoteId and never touches patients', async () => {
  const db = fakeDb();
  const created = await createLocalStudy(db, {
    clinicId: 'c-1',
    legacyPatientId: 42,
    legacyStudyId: 7,
    patientNo: 'P42',
    patientName: 'Test, Patient',
    studyDate: '2026-02-02',
    sAlignment: 4,
    sDescription: 'Bitewing',
    sComments: '',
    isDeleted: false,
  });
  assert.equal(created.isDeleted, false);
  assert.equal(created.remoteId, undefined);
  assert.equal(created.patientNo, 'P42');
  assert.equal(created.patientName, 'Test, Patient');
  assert.equal(created.sAlignment, 4);
  const stored = await db.studies.get(created.studyId);
  assert.ok(stored, 'study should be stored in Dexie');
  assert.equal(stored!.remoteId, undefined);
});

test('softDeleteStudy marks the study and all its images isDeleted in Dexie', async () => {
  const im1 = image({ imageId: 'i-1', studyId: 's-1', legacyImageId: 1 });
  const im2 = image({ imageId: 'i-2', studyId: 's-1', legacyImageId: 2 });
  const other = image({ imageId: 'i-3', studyId: 's-2', legacyImageId: 9 });
  const db = fakeDb([study()], [im1, im2, other]);

  const result = await softDeleteStudy(db, 's-1');
  assert.equal(result.study?.isDeleted, true);
  assert.equal(result.imageCount, 2);

  const storedStudy = await db.studies.get('s-1');
  assert.equal(storedStudy!.isDeleted, true);
  const storedImages = await db.images.toArray();
  assert.equal(storedImages.find(i => i.imageId === 'i-1')!.isDeleted, true);
  assert.equal(storedImages.find(i => i.imageId === 'i-2')!.isDeleted, true);
  assert.equal(storedImages.find(i => i.imageId === 'i-3')!.isDeleted, false);
});

test('softDeleteStudy returns null study and zero count for an unknown study', async () => {
  const db = fakeDb();
  const result = await softDeleteStudy(db, 'missing');
  assert.equal(result.study, null);
  assert.equal(result.imageCount, 0);
});
