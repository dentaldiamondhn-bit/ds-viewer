import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Test-only stand-in for applying the migration. It walks the SQL in source
 * order and returns a canonical identifier for every object the migration
 * creates or drops. It is a parser, not a database client: the guard assertions
 * in the tests below prove idempotency, while the returned names prove
 * completeness.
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
  for (const m of sql.matchAll(/DROP POLICY IF EXISTS\s+(\w+)\s+ON\s+(\w+)/gi)) {
    found.push({ index: m.index ?? 0, name: m[1] });
  }

  return found.sort((a, b) => a.index - b.index).map((entry) => entry.name);
}

/**
 * Bound one policy at its own `END IF;`, or at the next CREATE POLICY when the
 * guard terminator is absent. Slicing to the shared `END $$` lets a later
 * policy's clauses satisfy an earlier policy's assertions.
 */
function policyBlock(sql: string, policy: string): string {
  const start = sql.indexOf(`CREATE POLICY ${policy}`);
  assert.notEqual(start, -1, `${policy} must be created`);
  const ends = [
    sql.indexOf('CREATE POLICY', start + 1),
    sql.indexOf('END IF;', start),
    sql.indexOf('END $$', start),
  ].filter(index => index > start);
  return sql.slice(start, ends.length > 0 ? Math.min(...ends) : sql.length);
}

function assertPolicyClauses(
  sql: string,
  policy: string,
  table: string,
  action: 'select' | 'update',
): void {
  const block = policyBlock(sql, policy);
  assert.match(
    block,
    new RegExp(`ON ${table} FOR ${action.toUpperCase()}`),
    `${policy} must target ${table} FOR ${action.toUpperCase()}`,
  );
  assert.match(block, /TO authenticated/, `${policy} must be scoped TO authenticated`);
  assert.match(
    block,
    /USING \(auth\.role\(\) = 'authenticated'\)/,
    `${policy} must gate USING auth.role() = 'authenticated'`,
  );
  if (action === 'update') {
    // Without WITH CHECK a row could be written with values the SELECT policy
    // would not allow; here both clauses gate on Clerk auth.
    assert.match(
      block,
      /WITH CHECK \(auth\.role\(\) = 'authenticated'\)/,
      `${policy} must include WITH CHECK auth.role() = 'authenticated'`,
    );
  }
  assert.doesNotMatch(block, /clinic_id/, `${policy} must not reference clinic_id`);
}

test('001 keeps additive legacy columns and indexes without clinic-scoped policies', () => {
  // Resolve relative to this test file, not the process cwd: npm test runs from
  // web/ while the focused command runs from the repo root.
  const sql = readFileSync(new URL('./001_legacy_columns.sql', import.meta.url), 'utf8');
  // Multi-tenancy is out of scope; re-running 001 must never recreate the old
  // clinic-scoped policies that 002 drops.
  assert.doesNotMatch(sql, /CREATE POLICY\s+clinic_scoped_/);

  // Naive `;` splitting breaks DO $$ ... END $$ blocks, so match DDL
  // statements explicitly. Every column/index statement stays idempotent.
  const ddl = sql.match(/^(?:ALTER TABLE|CREATE UNIQUE INDEX)[\s\S]*?;$/gm) ?? [];
  assert.ok(ddl.length > 0);
  for (const statement of ddl) {
    assert.match(statement, /IF NOT EXISTS/i, statement);
  }

  const names = applyMigrationSql(sql);
  assert.ok(names.includes('dental_studies.clinic_id'));
  assert.ok(names.includes('dental_studies.legacy_patient_id'));
  assert.ok(names.includes('dental_images.annotations_json'));
  assert.ok(names.includes('dental_images.legacy_image_id_unique'));
  assert.ok(!names.some((name) => name.startsWith('clinic_scoped_')));
});

test('002 drops clinic policies and creates single-tenant Clerk RLS policies', () => {
  const sql = readFileSync(new URL('./002_single_tenant_clerk.sql', import.meta.url), 'utf8');
  const names = applyMigrationSql(sql);

  const tables = { studies: 'dental_studies', images: 'dental_images' } as const;
  for (const kind of ['studies', 'images'] as const) {
    for (const action of ['select', 'update'] as const) {
      const policy = `clerk_authenticated_${kind}_${action}`;
      assert.ok(names.includes(policy), `${policy} must be created`);
      assertPolicyClauses(sql, policy, tables[kind], action);
      assert.ok(
        sql.includes(`policyname = '${policy}'`),
        `${policy} must be inside the idempotency guard`,
      );
    }
  }

  for (const table of Object.values(tables)) {
    assert.ok(
      sql.includes(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`),
      `${table} must have RLS enabled`,
    );
  }

  for (const old of [
    'clinic_scoped_studies_select',
    'clinic_scoped_images_select',
    'clinic_scoped_studies_update',
    'clinic_scoped_images_update',
  ]) {
    assert.match(sql, new RegExp(`DROP POLICY IF EXISTS ${old}\\s+ON\\s+`));
    assert.ok(names.includes(old), `${old} must be dropped`);
  }
});

test('policy assertions are bounded so a later policy cannot supply missing clauses', () => {
  // The first policy deliberately lacks TO authenticated and WITH CHECK. A
  // test that slices to the shared END $$ would borrow them from the second
  // policy and pass; a bounded block must reject it.
  const synthetic = `
CREATE POLICY missing_clauses ON dental_images FOR UPDATE
  USING (auth.role() = 'authenticated');
END IF;

CREATE POLICY complete_policy ON dental_images FOR UPDATE
  TO authenticated
  USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');
END IF;
`;
  assert.throws(
    () => assertPolicyClauses(synthetic, 'missing_clauses', 'dental_images', 'update'),
    /TO authenticated/,
  );
});
