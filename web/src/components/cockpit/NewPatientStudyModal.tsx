'use client';

import { useEffect, useState } from 'react';
import { openViewerDb, createLocalStudy, type CaptureOutboxRecord } from '../../lib/ds-viewer/db.ts';
import { requestCaptureOutboxDrain } from '../../lib/ds-viewer/captureSync.ts';
import type { ClinicStudy } from '../../lib/ds-viewer/types.ts';
import type { CockpitMode } from './Toolbar.actions.ts';
import DentalSeriesSelector, { seriesLabel } from './DentalSeriesSelector.tsx';

export interface NewPatientStudyModalProps {
  studies: ClinicStudy[];
  mode: CockpitMode;
  onClose: () => void;
  onStudyCreated: (study: ClinicStudy) => void;
}

const BUTTON_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-clinical-ink outline-none transition ' +
  'hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent';
const PRIMARY_CLASSES =
  'ds-rim rounded-lg px-3 py-1.5 text-xs text-white bg-clinical-accent outline-none transition ' +
  'hover:bg-clinical-accent/90 focus-visible:ring-2 focus-visible:ring-clinical-accent';

function distinctPatients(studies: readonly ClinicStudy[]) {
  const seen = new Set<number>();
  return studies
    .filter(study => {
      if (seen.has(study.legacyPatientId)) return false;
      seen.add(study.legacyPatientId);
      return true;
    })
    .sort((a, b) => (a.patientName || a.patientNo).localeCompare(b.patientName || b.patientNo));
}

export default function NewPatientStudyModal({
  studies,
  mode,
  onClose,
  onStudyCreated,
}: NewPatientStudyModalProps) {
  const [modeKind, setModeKind] = useState<'existing' | 'new'>('new');
  const [selectedPatient, setSelectedPatient] = useState<ClinicStudy | null>(null);
  const [patientNo, setPatientNo] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [sDescription, setSDescription] = useState('');
  const [sAlignment, setSAlignment] = useState(20);
  const [lastAutoFilledLabel, setLastAutoFilledLabel] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (modeKind === 'new') {
      setPatientNo('');
      setFirstName('');
      setLastName('');
      setSDescription('');
      setSAlignment(20);
      setLastAutoFilledLabel(null);
    }
  }, [modeKind]);

  const patientName = `${firstName} ${lastName}`.trim() || patientNo || 'Patient';

  async function createStudy(): Promise<void> {
    const legacyPatientId =
      selectedPatient?.legacyPatientId ?? Date.now();
    const patientNoValue = selectedPatient?.patientNo || patientNo;
    const patientNameValue = selectedPatient?.patientName || patientName;
    const legacyStudyId = Date.now();

    const study: Omit<ClinicStudy, 'studyId' | 'remoteId'> = {
      clinicId: '',
      legacyPatientId,
      legacyStudyId,
      patientNo: patientNoValue,
      patientName: patientNameValue,
      studyDate: new Date().toISOString(),
      sAlignment: Number(sAlignment) || 2,
      sDescription,
      sComments: '',
      isDeleted: false,
      pendingSync: true,
      syncStatus: 'pending',
    };

    const db = openViewerDb();
    const created = await createLocalStudy(
      db,
      { ...study, firstName, lastName },
    );

    // Queue a durable outbox job so the study is upserted to Supabase
    // even if the network is unavailable right now. The drain retries
    // with exponential backoff until it succeeds.
    if (mode === 'remote') {
      const now = Date.now();
      const job: CaptureOutboxRecord = {
        id: `study-create:${created.studyId}`,
        kind: 'study-create',
        imageId: undefined,
        study: created,
        status: 'queued',
        attempts: 0,
        nextAttemptAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
      await db.syncOutbox.put(job);
      void requestCaptureOutboxDrain();
    }

    setSaving(false);
    setMessage(
      mode === 'remote'
        ? 'Study created locally; queued for sync.'
        : 'Study created locally.',
    );
    onStudyCreated(created);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!patientNo) {
      setMessage('Enter a patient number (or pick an existing patient).');
      return;
    }
    setSaving(true);
    setMessage('');
    void createStudy();
  }

  const patients = distinctPatients(studies);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="New patient / study"
    >
      <div className="ds-glass ds-rim flex max-h-full w-full max-w-2xl flex-col overflow-hidden overflow-x-hidden rounded-2xl p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clinical-rim/30 px-3 py-2">
          <div>
            <h2 className="text-sm font-semibold text-clinical-ink">New Patient / Study</h2>
            <p className="ds-floating-label">
              {mode === 'local' ? 'Local fixture mode' : 'Synced workstation'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ds-rim rounded-lg px-3 py-1 text-xs text-clinical-ink outline-none hover:border-clinical-accent"
          >
            Close
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2 sm:p-3 space-y-3">
          <fieldset className="ds-rim rounded-lg p-2 border border-clinical-rim/30">
            <legend className="px-2 text-[0.6rem] font-semibold uppercase tracking-widest text-clinical-muted">
              Patient
            </legend>
            <div className="mt-2 space-y-2">
              {/* Compact segmented mode toggle */}
              <div className="inline-flex gap-0.5 rounded-lg bg-white/5 border border-white/10 p-0.5">
                <label
                  className="flex items-center gap-1.5 px-2 py-1 text-xs text-clinical-ink cursor-pointer rounded-md transition hover:bg-white/10"
                  onClick={() => setModeKind('existing')}
                >
                  <input
                    type="radio"
                    checked={modeKind === 'existing'}
                    onChange={() => setModeKind('existing')}
                    className="accent-clinical-accent shrink-0"
                    readOnly
                  />
                  Existing
                </label>
                <label
                  className="flex items-center gap-1.5 px-2 py-1 text-xs text-clinical-ink cursor-pointer rounded-md transition hover:bg-white/10"
                  onClick={() => setModeKind('new')}
                >
                  <input
                    type="radio"
                    checked={modeKind === 'new'}
                    onChange={() => setModeKind('new')}
                    className="accent-clinical-accent shrink-0"
                    readOnly
                  />
                  New
                </label>
              </div>

              {modeKind === 'existing' && patients.length > 0 && (
                <div className="mt-2">
                  <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                    Select existing patient
                  </label>
                  <select
                    value={selectedPatient?.legacyPatientId.toString() ?? ''}
                    onChange={event => {
                      const id = Number(event.target.value);
                      setSelectedPatient(patients.find(p => p.legacyPatientId === id) ?? null);
                    }}
                    className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                  >
                    <option value="">-- Pick a patient --</option>
                    {patients.map(p => (
                      <option key={p.legacyPatientId} value={String(p.legacyPatientId)}>
                        {p.patientName || p.patientNo} · {p.patientNo}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {modeKind === 'new' && (
                <div className="mt-2 grid gap-2.5 sm:grid-cols-[1fr_1fr_1.4fr]">
                  <div>
                    <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                      Last name
                    </label>
                    <input
                      type="text"
                      value={lastName}
                      onChange={event => setLastName(event.target.value)}
                      placeholder="Last"
                      className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                    />
                  </div>
                  <div>
                    <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                      First name
                    </label>
                    <input
                      type="text"
                      value={firstName}
                      onChange={event => setFirstName(event.target.value)}
                      placeholder="First"
                      className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                    />
                  </div>
                  <div>
                    <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                      Patient ID
                    </label>
                    <div className="flex items-end gap-1.5">
                      <input
                        type="text"
                        value={patientNo}
                        onChange={event => setPatientNo(event.target.value)}
                        placeholder="e.g. 0001-0002-00003"
                        className="min-w-0 flex-1 ds-rim rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                      />
                      <button
                        type="button"
                        onClick={() => setPatientNo(`AUTO-${Date.now()}`)}
                        className="ds-rim rounded-lg px-2.5 py-1.5 text-xs text-clinical-ink outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-clinical-accent"
                        aria-label="Auto ID"
                      >
                        Auto
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </fieldset>

          <fieldset className="ds-rim rounded-lg p-2 border border-clinical-rim/30">
            <legend className="px-2 text-[0.6rem] font-semibold uppercase tracking-widest text-clinical-muted">
              Study
            </legend>
            <div className="mt-2 space-y-2">
              <div>
                <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                  Layout template (SAlignment)
                </label>
                <DentalSeriesSelector
                  value={sAlignment}
                  onChange={(nextAlignment, label) => {
                    setSAlignment(nextAlignment);
                    const isAutoFillable =
                      !sDescription ||
                      sDescription === lastAutoFilledLabel ||
                      sDescription === seriesLabel(sAlignment);
                    if (isAutoFillable) {
                      setSDescription(label);
                      setLastAutoFilledLabel(label);
                    }
                  }}
                />
              </div>
              <div>
                <label className="ds-floating-label text-[0.6rem] text-clinical-muted block mb-1">
                  Study description
                </label>
                <input
                  type="text"
                  value={sDescription}
                  onChange={event => {
                    setSDescription(event.target.value);
                    // A manual description clears the auto-fill tracker so a
                    // later series pick won't overwrite custom user notes.
                    if (event.target.value !== lastAutoFilledLabel) {
                      setLastAutoFilledLabel(null);
                    }
                  }}
                  placeholder="e.g. Periapical, Bitewing, FMX"
                  className="ds-rim w-full rounded-lg bg-clinical-surface/60 px-2.5 py-1.5 text-xs text-clinical-ink outline-none focus:ring-2 focus-visible:ring-clinical-accent"
                />
              </div>
            </div>
          </fieldset>

          {message && (
            <p className="ds-floating-label mt-2 min-h-4" aria-live="polite">
              {message}
            </p>
          )}
        </div>

        <div className="border-t border-white/10 px-3 py-2 flex items-center justify-between gap-2">
          <p className="ds-floating-label text-xs text-clinical-muted">
            Writes to local Dexie and `dental_studies` only — never to `patients`.
          </p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} disabled={saving} className={BUTTON_CLASSES}>
              Cancel
            </button>
            <button type="button" onClick={handleSubmit} disabled={saving} className={PRIMARY_CLASSES}>
              {saving ? 'Creating…' : 'Create study'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
