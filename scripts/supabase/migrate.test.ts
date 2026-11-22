import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Test-only stand-in for applying the migration. It walks the SQL in source
 * order and returns a canonical identifier for every object the migration
 * creates. It is a parser, not a database client: the guard assertions in the
 * test below prove idempotency, while the returned names prove completeness.
 */
function applyMigrationSql(sql: string): string[] {
  const found: Array<{ index: number; name: string }> = [];

  for (const m of sql.matchAll(/ALTER TABLE\s+(\w+)\s+ADD COLUMN IF NOT EXISTS\s+(\w+)/gi)) {
    found.push({ index: m.index ?? 0, name: `${m[1]}.${m[2]}` });
  }
  for (const m of sql.matchAll(/CREATE UNIQUE INDEX IF NOT EXISTS\s+(\w+)\s+ON\s+(\w+)/gi)) {
    found.push({ index: m.index ?? 0, name: `${m[2]}.${m[1]}` });
  }
  for (const m of sql.matchAll(/CREATE POLICY\s+(\w+)/gi)) {
    found.push({ index: m.index ?? 0, name: m[1] });
  }

  return found.sort((a, b) => a.index - b.index).map((entry) => entry.name);
}

test('migration uses IF NOT EXISTS for every column, index and policy', () => {
  // Resolve relative to this test file, not the process cwd: npm test runs from
  // web/ while the focused command runs from the repo root.
  const sql = readFileSync(new URL('./001_legacy_columns.sql', import.meta.url), 'utf8');
  // Naive `;` splitting breaks the DO $$ ... END $$; policy block, so match DDL
  // statements explicitly and assert the policy guard separately.
  const ddl = sql.match(/^(?:ALTER TABLE|CREATE UNIQUE INDEX)[\s\S]*?;$/gm) ?? [];
  assert.ok(ddl.length > 0);
  for (const statement of ddl) {
    assert.match(statement, /IF NOT EXISTS/i, statement);
  }
  assert.match(sql, /DO \$\$/);
  assert.match(sql, /IF NOT EXISTS \(SELECT 1 FROM pg_policies/);
  const names = applyMigrationSql(sql);
  assert.ok(names.includes('dental_studies.legacy_patient_id'));
  assert.ok(names.includes('dental_images.annotations_json'));
  assert.ok(names.includes('dental_images.legacy_image_id_unique'));
  assert.ok(names.includes('clinic_scoped_studies_select'));
});

test('migration creates clinic-scoped UPDATE policies with USING and WITH CHECK', () => {
  const sql = readFileSync(new URL('./001_legacy_columns.sql', import.meta.url), 'utf8');
  const names = applyMigrationSql(sql);
  assert.ok(names.includes('clinic_scoped_studies_update'));
  assert.ok(names.includes('clinic_scoped_images_update'));

  const jwtScope = "clinic_id = ((select auth.jwt() -> 'app_metadata' ->> 'clinic_id')::uuid)";
  for (const [policy, table] of [
    ['clinic_scoped_studies_update', 'dental_studies'],
    ['clinic_scoped_images_update', 'dental_images'],
  ] as const) {
    const start = sql.indexOf(`CREATE POLICY ${policy}`);
    assert.notEqual(start, -1, `${policy} must be created`);
    const block = sql.slice(start, sql.indexOf('END $$', start));
    assert.match(block, new RegExp(`ON ${table} FOR UPDATE`));
    assert.match(block, /TO authenticated/);
    // Both clauses must scope the tenant; an UPDATE without WITH CHECK would
    // allow a row to be moved into another clinic.
    assert.ok(block.includes(`USING (${jwtScope})`), `${policy} needs clinic-scoped USING`);
    assert.ok(block.includes(`WITH CHECK (${jwtScope})`), `${policy} needs clinic-scoped WITH CHECK`);
    assert.ok(
      sql.includes(`policyname = '${policy}'`),
      `${policy} must be inside the idempotency guard`,
    );
  }
});
