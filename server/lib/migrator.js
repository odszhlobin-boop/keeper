'use strict';

const db = require('./db');
const migrations = require('./migrations');

async function ensureRegistry() {
  const rows = await db.query(
    `SELECT COUNT(*) AS CNT FROM RDB$RELATIONS WHERE TRIM(RDB$RELATION_NAME) = 'SCHEMA_MIGRATIONS'`
  );
  if (Number(rows[0].cnt) > 0) return;
  await db.execute(
    `CREATE TABLE SCHEMA_MIGRATIONS (
       VERSION INTEGER NOT NULL PRIMARY KEY,
       NAME VARCHAR(200),
       APPLIED_AT TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`
  );
}

async function appliedVersions() {
  const rows = await db.query('SELECT VERSION FROM SCHEMA_MIGRATIONS');
  return new Set(rows.map((row) => Number(row.version)));
}

async function migrate(log = console.log) {
  await ensureRegistry();
  const applied = await appliedVersions();
  let count = 0;

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    await db.withTransaction(async (tx) => {
      for (const statement of migration.statements) {
        await tx.execute(statement);
      }
      await tx.execute(
        'INSERT INTO SCHEMA_MIGRATIONS (VERSION, NAME) VALUES (?, ?)',
        [migration.version, migration.name]
      );
    });
    count += 1;
    log(`[migrate] применена ${migration.version} — ${migration.name}`);
  }

  if (count === 0) log('[migrate] схема актуальна');
  return count;
}

async function status() {
  await ensureRegistry();
  const applied = await appliedVersions();
  return migrations.map((migration) => ({
    version: migration.version,
    name: migration.name,
    applied: applied.has(migration.version),
  }));
}

module.exports = { migrate, status };
