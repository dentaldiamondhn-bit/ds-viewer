#!/usr/bin/env node
/**
 * Feb 15 Import Deduplication Script
 * 
 * Identifies and removes duplicate dental_studies rows from the 2026-02-15 import batch.
 * 
 * Usage:
 *   node scripts/dedupe_feb15_import.mjs --audit    # Read-only audit mode
 *   node scripts/dedupe_feb15_import.mjs --delete   # Actually delete verified duplicates
 * 
 * Rules:
 * - NEVER touch the `patients` table (0 queries, 0 writes)
 * - Only delete dental_studies rows that have 0 child dental_images
 * - Save backup JSON before deletion
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load env from web/.env.local
function loadEnv() {
  const envPath = join(__dirname, '..', 'web', '.env.local');
  if (!existsSync(envPath)) {
    throw new Error(`Environment file not found: ${envPath}`);
  }
  const content = readFileSync(envPath, 'utf-8');
  const env = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const idx = trimmed.indexOf('=');
      if (idx > 0) {
        const key = trimmed.slice(0, idx).trim();
        const value = trimmed.slice(idx + 1).trim().replace(/^"|"$/g, '');
        env[key] = value;
      }
    }
  }
  return env;
}

const env = loadEnv();
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('Missing Supabase credentials in environment');
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const BACKUP_DIR = join(__dirname, 'backups');
if (!existsSync(BACKUP_DIR)) {
  mkdirSync(BACKUP_DIR, { recursive: true });
}

async function fetchAllStudies() {
  console.log('Fetching all dental_studies...');
  const allStudies = [];
  const PAGE_SIZE = 1000;
  
  for (let page = 0; ; page++) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('dental_studies')
      .select('id, legacy_patient_id, legacy_study_id, patient_no, patient_name, study_date, actual_study_date, s_alignment, s_description, is_deleted, deleted_at, created_at')
      .range(from, to);
    
    if (error) throw new Error(`Failed to fetch studies: ${error.message}`);
    if (!data || data.length === 0) break;
    
    allStudies.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  
  console.log(`Total studies fetched: ${allStudies.length}`);
  const active = allStudies.filter(s => !s.is_deleted);
  const deleted = allStudies.filter(s => s.is_deleted);
  console.log(`  Active: ${active.length}, Soft-deleted: ${deleted.length}`);
  return allStudies;
}

async function fetchAllImages() {
  console.log('Fetching all dental_images...');
  const allImages = [];
  const PAGE_SIZE = 1000;
  
  for (let page = 0; ; page++) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from('dental_images')
      .select('id, study_id, legacy_image_id, image_path, is_deleted')
      .range(from, to);
    
    if (error) throw new Error(`Failed to fetch images: ${error.message}`);
    if (!data || data.length === 0) break;
    
    allImages.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  
  console.log(`Total images fetched: ${allImages.length}`);
  return allImages;
}

function identifyFeb15Duplicates(studies, images) {
  // Feb 15 duplicates are identified by:
  // 1. study_date or actual_study_date around 2026-02-15
  // 2. Same legacy_patient_id + legacy_study_id as another study (duplicate legacy key)
  // 3. The duplicate has 0 child images pointing to it
  
  // Group by legacy key
  const byLegacyKey = new Map();
  for (const study of studies) {
    const key = `${study.legacy_patient_id}:${study.legacy_study_id}`;
    if (!byLegacyKey.has(key)) byLegacyKey.set(key, []);
    byLegacyKey.set(key, [...byLegacyKey.get(key), study]);
  }
  
  // Find legacy keys with multiple studies (duplicates)
  const duplicateGroups = [];
  for (const [key, group] of byLegacyKey) {
    if (group.length > 1) {
      duplicateGroups.push({ key, studies: group });
    }
  }
  
  console.log(`Found ${duplicateGroups.length} legacy keys with duplicate studies`);
  
  // For each duplicate group, identify which ones are the Feb 15 imports
  // The Feb 15 duplicates should have study_date around 2026-02-15
  // and should have 0 child images
  
  // Build image count by study_id (remote UUID)
  const imageCountByStudyId = new Map();
  for (const image of images) {
    if (!image.is_deleted) {
      const count = imageCountByStudyId.get(image.study_id) || 0;
      imageCountByStudyId.set(image.study_id, count + 1);
    }
  }
  
  const duplicatesToDelete = [];
  const keepers = [];
  
  for (const { key, studies: group } of duplicateGroups) {
    // Sort by study_date to identify the Feb 15 ones
    const sorted = [...group].sort((a, b) => 
      (a.study_date || a.actual_study_date || '').localeCompare(b.study_date || b.actual_study_date || '')
    );
    
    // The oldest one (or the one with most images) is likely the canonical
    // The Feb 15 ones (2026-02-15) are the duplicates
    for (const study of sorted) {
      const studyDate = study.study_date || study.actual_study_date || '';
      const isFeb15 = studyDate.startsWith('2026-02-15');
      const imageCount = imageCountByStudyId.get(study.id) || 0;
      
      if (isFeb15 && imageCount === 0) {
        duplicatesToDelete.push({ ...study, reason: 'Feb 15 duplicate with 0 images', legacyKey: key });
      } else if (isFeb15 && imageCount > 0) {
        // This Feb 15 study has images - might be the canonical one
        // Keep it but flag for review
        keepers.push({ ...study, reason: `Feb 15 study with ${imageCount} images - KEEPER`, legacyKey: key });
      } else {
        keepers.push({ ...study, reason: `Non-Feb15 study with ${imageCount} images`, legacyKey: key });
      }
    }
  }
  
  return { duplicatesToDelete, keepers, duplicateGroups };
}

async function runAudit() {
  console.log('\n=== AUDIT MODE ===\n');
  
  const studies = await fetchAllStudies();
  const images = await fetchAllImages();
  
  const activeStudies = studies.filter(s => !s.is_deleted);
  const activeImages = images.filter(i => !i.is_deleted);
  
  console.log(`\nActive studies: ${activeStudies.length}`);
  console.log(`Active images: ${activeImages.length}`);
  
  const { duplicatesToDelete, keepers, duplicateGroups } = identifyFeb15Duplicates(activeStudies, activeImages);
  
  console.log(`\nDuplicate groups found: ${duplicateGroups.length}`);
  console.log(`Duplicates to delete (Feb 15, 0 images): ${duplicatesToDelete.length}`);
  console.log(`Keepers: ${keepers.length}`);
  
  if (duplicatesToDelete.length > 0) {
    console.log('\n=== DUPLICATES TO DELETE ===');
    for (const d of duplicatesToDelete) {
      console.log(`  - ${d.id} | legacy=${d.legacy_patient_id}:${d.legacy_study_id} | patient=${d.patient_no} | date=${d.study_date || d.actual_study_date} | ${d.reason}`);
    }
  }
  
  if (keepers.length > 0) {
    console.log('\n=== KEEPERS (for review) ===');
    for (const k of keepers) {
      console.log(`  - ${k.id} | legacy=${k.legacy_patient_id}:${k.legacy_study_id} | patient=${k.patient_no} | date=${k.study_date || k.actual_study_date} | ${k.reason}`);
    }
  }
  
  // Save audit report
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const auditFile = join(BACKUP_DIR, `feb15_audit_${timestamp}.json`);
  writeFileSync(auditFile, JSON.stringify({
    timestamp: new Date().toISOString(),
    totalStudies: studies.length,
    activeStudies: activeStudies.length,
    activeImages: activeImages.length,
    duplicateGroups: duplicateGroups.length,
    duplicatesToDelete: duplicatesToDelete.map(d => ({
      id: d.id,
      legacyPatientId: d.legacy_patient_id,
      legacyStudyId: d.legacy_study_id,
      patientNo: d.patient_no,
      patientName: d.patient_name,
      studyDate: d.study_date || d.actual_study_date,
      reason: d.reason,
    })),
    keepers: keepers.map(k => ({
      id: k.id,
      legacyPatientId: k.legacy_patient_id,
      legacyStudyId: k.legacy_study_id,
      patientNo: k.patient_no,
      patientName: k.patient_name,
      studyDate: k.study_date || k.actual_study_date,
      reason: k.reason,
    })),
  }, null, 2));
  
  console.log(`\nAudit report saved to: ${auditFile}`);
  
  return { duplicatesToDelete, auditFile };
}

async function runDelete(duplicatesToDelete, auditFile) {
  console.log('\n=== DELETE MODE ===\n');
  
  if (duplicatesToDelete.length === 0) {
    console.log('No duplicates to delete. Exiting.');
    return;
  }
  
  console.log(`Deleting ${duplicatesToDelete.length} verified duplicate studies...`);
  
  const deletedIds = [];
  const errors = [];
  
  for (const dup of duplicatesToDelete) {
    try {
      const { error } = await supabase
        .from('dental_studies')
        .delete()
        .eq('id', dup.id);
      
      if (error) {
        errors.push({ id: dup.id, error: error.message });
        console.log(`  FAILED: ${dup.id} - ${error.message}`);
      } else {
        deletedIds.push(dup.id);
        console.log(`  DELETED: ${dup.id} (legacy=${dup.legacy_patient_id}:${dup.legacy_study_id})`);
      }
    } catch (e) {
      errors.push({ id: dup.id, error: String(e) });
      console.log(`  ERROR: ${dup.id} - ${e}`);
    }
  }
  
  console.log(`\nDeleted: ${deletedIds.length}`);
  console.log(`Errors: ${errors.length}`);
  
  // Save deletion report
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const deleteFile = join(BACKUP_DIR, `feb15_delete_${timestamp}.json`);
  writeFileSync(deleteFile, JSON.stringify({
    timestamp: new Date().toISOString(),
    auditFile,
    deletedIds,
    errors,
  }, null, 2));
  
  console.log(`Deletion report saved to: ${deleteFile}`);
  
  return { deletedIds, errors, deleteFile };
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0];
  
  if (mode !== '--audit' && mode !== '--delete') {
    console.error('Usage: node scripts/dedupe_feb15_import.mjs --audit|--delete');
    process.exit(1);
  }
  
  console.log('Feb 15 Import Deduplication Script');
  console.log('==================================');
  console.log('Rules: NEVER touch patients table, only delete verified 0-image duplicates');
  
  if (mode === '--audit') {
    await runAudit();
  } else {
    const { duplicatesToDelete, auditFile } = await runAudit();
    await runDelete(duplicatesToDelete, auditFile);
  }
  
  console.log('\nDone.');
}

main().catch(e => {
  console.error('Fatal error:', e);
  process.exit(1);
});