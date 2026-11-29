'use strict';

const db = require('./db');

/** Запись в журнал действий. Не должна ломать основной сценарий. */
async function writeAudit({ action, entity, entityId, documentId, payload, req }) {
  try {
    const ip = (req && (req.ip || req.socket?.remoteAddress)) || null;
    const isAdmin = req && req.isAdmin ? 1 : 0;
    const body = payload ? JSON.stringify(payload).slice(0, 4000) : null;
    await db.execute(
      `INSERT INTO AUDIT_LOG (IP, IS_ADMIN, ACT, ENTITY, ENTITY_ID, DOCUMENT_ID, PAYLOAD)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [ip, isAdmin, String(action).slice(0, 40), entity ? String(entity).slice(0, 30) : null,
        entityId || null, documentId || null, body]
    );
  } catch (error) {
    console.error('[audit] не удалось записать событие:', error.message);
  }
}

function toDto(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    at: row.at_ts instanceof Date ? row.at_ts.toISOString() : row.at_ts,
    ip: row.ip,
    isAdmin: Number(row.is_admin) === 1,
    action: row.act,
    entity: row.entity,
    entityId: row.entity_id == null ? null : Number(row.entity_id),
    documentId: row.document_id == null ? null : Number(row.document_id),
    payload: row.payload ? safeParse(row.payload) : null,
  };
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return text;
  }
}

module.exports = { writeAudit, toDto };
