'use strict';

const express = require('express');
const db = require('../lib/db');
const v = require('../lib/validate');
const adminMode = require('../lib/adminMode');
const audit = require('../lib/audit');
const { badRequest, notFound, ruleViolation } = require('../lib/errors');

const router = express.Router();
const ADMIN = adminMode.requireAdmin;

// Категориальные цвета Fluent (нейтральная тема, роли text-*)
const SECTION_COLORS = ['#0f6cbd', '#7719aa', '#bc4b09', '#0e700e', '#5c0e6c', '#b10e1c', '#0078d4', '#45586c'];
const SECTION_ICONS = ['folder', 'radio', 'shield', 'wrench', 'book-open', 'ruler', 'layers', 'settings'];

const MAX_LEVEL = 3;

function toDto(row) {
  return {
    id: Number(row.id),
    parentId: row.parent_id == null ? null : Number(row.parent_id),
    name: row.name,
    path: row.path,
    levelNo: Number(row.level_no),
    sortOrder: Number(row.sort_order || 0),
    isHidden: Number(row.is_hidden) === 1,
    isArchived: Number(row.is_archived) === 1,
    color: row.color,
    icon: row.icon,
    description: row.description,
    documentsCount: row.documents_count == null ? 0 : Number(row.documents_count),
  };
}

/** Путь узла: у корня «id», у потомка «путь родителя/id». */
async function pathOf(parentId, id) {
  if (!parentId) return String(id);
  const parent = await db.queryOne('SELECT PATH FROM SECTIONS WHERE ID = ?', [parentId]);
  if (!parent) throw badRequest('Родительский раздел не найден');
  return `${parent.path}/${id}`;
}

/** Пересчитать пути поддерева после переноса. */
async function rebuildPaths(sectionId) {
  const section = await db.queryOne('SELECT ID, PARENT_ID, PATH, LEVEL_NO FROM SECTIONS WHERE ID = ?', [sectionId]);
  if (!section) return;
  const rows = await db.query(
    'SELECT ID, PARENT_ID, PATH, LEVEL_NO FROM SECTIONS WHERE PATH STARTING WITH ?',
    [`${section.path}/`]
  );
  for (const row of rows) {
    if (row.path.startsWith(`${section.path}/${section.id}`)) continue;
    const parent = await db.queryOne('SELECT PATH FROM SECTIONS WHERE ID = ?', [row.parent_id]);
    const suffix = String(row.path).split('/').pop();
    const nextPath = parent ? `${parent.path}/${suffix}` : suffix;
    await db.execute('UPDATE SECTIONS SET PATH = ? WHERE ID = ?', [nextPath, row.id]);
  }
}

async function childrenOf(sectionId) {
  const row = await db.queryOne('SELECT COUNT(*) AS CNT FROM SECTIONS WHERE PARENT_ID = ?', [sectionId]);
  return Number(row.cnt);
}

async function documentsIn(sectionId) {
  const row = await db.queryOne(
    'SELECT COUNT(*) AS CNT FROM DOCUMENTS WHERE SECTION_ID = ? AND IS_DELETED = 0',
    [sectionId]
  );
  return Number(row.cnt);
}

// ---------------------------------------------------------------- разделы
router.get('/reference/sections', async (req, res, next) => {
  try {
    const rows = await db.query(
      `SELECT S.*, (SELECT COUNT(*) FROM DOCUMENTS D
                     WHERE D.SECTION_ID = S.ID AND D.IS_DELETED = 0) AS DOCUMENTS_COUNT
         FROM SECTIONS S
        WHERE (? = 1) OR (S.IS_HIDDEN = 0)
        ORDER BY S.LEVEL_NO, S.SORT_ORDER, S.NAME`,
      [req.isAdmin ? 1 : 0]
    );
    const items = rows.map(toDto);

    if (String(req.query.flat || '') === '1') return res.json(items);

    const byId = new Map(items.map((item) => [item.id, { ...item, children: [] }]));
    const roots = [];
    for (const item of byId.values()) {
      const parent = item.parentId ? byId.get(item.parentId) : null;
      if (parent) parent.children.push(item);
      else roots.push(item);
    }
    res.json(roots);
  } catch (error) {
    next(error);
  }
});

router.post('/reference/sections', ADMIN, async (req, res, next) => {
  try {
    const name = v.str(req.body.name, 'name', { required: true, max: 300 });
    const parentId = v.int(req.body.parentId, 'parentId');
    const color = v.str(req.body.color, 'color', { max: 20 });
    const icon = v.str(req.body.icon, 'icon', { max: 40 });
    const description = v.str(req.body.description, 'description', { max: 500 });

    let levelNo = 1;
    if (parentId) {
      const parent = await db.queryOne('SELECT LEVEL_NO FROM SECTIONS WHERE ID = ?', [parentId]);
      if (!parent) throw badRequest('Родительский раздел не найден', { field: 'parentId' });
      levelNo = Number(parent.level_no) + 1;
      if (levelNo > MAX_LEVEL) throw ruleViolation(`Допускается не более ${MAX_LEVEL} уровней разделов`);
    }

    const inserted = await db.queryOne(
      `INSERT INTO SECTIONS (PARENT_ID, NAME, PATH, LEVEL_NO, SORT_ORDER, COLOR, ICON, DESCRIPTION)
       VALUES (?, ?, ?, ?, 100, ?, ?, ?) RETURNING ID`,
      [parentId, name, 'tmp', levelNo, color, icon, description]
    );
    const id = Number(inserted.id);
    const path = await pathOf(parentId, id);
    await db.execute('UPDATE SECTIONS SET PATH = ? WHERE ID = ?', [path, id]);

    await audit.writeAudit({ action: 'CREATE_SECTION', entity: 'SECTION', entityId: id, payload: { name }, req });
    const row = await db.queryOne('SELECT * FROM SECTIONS WHERE ID = ?', [id]);
    res.status(201).json(toDto(row));
  } catch (error) {
    next(error);
  }
});

router.patch('/reference/sections/:id', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const current = await db.queryOne('SELECT * FROM SECTIONS WHERE ID = ?', [id]);
    if (!current) throw notFound('Раздел не найден');

    const fields = [];
    const params = [];
    const push = (column, value) => {
      fields.push(`${column} = ?`);
      params.push(value);
    };

    if (req.body.name !== undefined) push('NAME', v.str(req.body.name, 'name', { required: true, max: 300 }));
    if (req.body.color !== undefined) push('COLOR', v.str(req.body.color, 'color', { max: 20 }));
    if (req.body.icon !== undefined) push('ICON', v.str(req.body.icon, 'icon', { max: 40 }));
    if (req.body.description !== undefined) push('DESCRIPTION', v.str(req.body.description, 'description', { max: 500 }));
    if (req.body.isHidden !== undefined) push('IS_HIDDEN', v.flag(req.body.isHidden) ? 1 : 0);
    if (req.body.isArchived !== undefined) push('IS_ARCHIVED', v.flag(req.body.isArchived) ? 1 : 0);
    if (req.body.sortOrder !== undefined) push('SORT_ORDER', v.int(req.body.sortOrder, 'sortOrder') || 100);

    let moved = false;
    if (req.body.parentId !== undefined) {
      const parentId = v.int(req.body.parentId, 'parentId');
      if (parentId === id) throw badRequest('Раздел не может быть родителем сам себе');
      let levelNo = 1;
      if (parentId) {
        const parent = await db.queryOne('SELECT PATH, LEVEL_NO FROM SECTIONS WHERE ID = ?', [parentId]);
        if (!parent) throw badRequest('Родительский раздел не найден', { field: 'parentId' });
        if (String(parent.path).startsWith(`${current.path}/`) || parent.path === current.path) {
          throw badRequest('Нельзя перенести раздел внутрь себя');
        }
        levelNo = Number(parent.level_no) + 1;
        if (levelNo > MAX_LEVEL) throw ruleViolation(`Допускается не более ${MAX_LEVEL} уровней разделов`);
      }
      push('PARENT_ID', parentId);
      push('LEVEL_NO', levelNo);
      await db.execute(
        `UPDATE SECTIONS SET ${fields.join(', ')} WHERE ID = ?`,
        [...params, id]
      );
      const nextPath = await pathOf(parentId, id);
      await db.execute('UPDATE SECTIONS SET PATH = ? WHERE ID = ?', [nextPath, id]);
      await rebuildPaths(id);
      moved = true;
    }

    if (!moved) {
      if (fields.length === 0) return res.json(toDto(current));
      await db.execute(`UPDATE SECTIONS SET ${fields.join(', ')} WHERE ID = ?`, [...params, id]);
    }

    await audit.writeAudit({ action: 'UPDATE_SECTION', entity: 'SECTION', entityId: id, req });
    const row = await db.queryOne('SELECT * FROM SECTIONS WHERE ID = ?', [id]);
    res.json(toDto(row));
  } catch (error) {
    next(error);
  }
});

router.delete('/reference/sections/:id', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const current = await db.queryOne('SELECT ID, NAME FROM SECTIONS WHERE ID = ?', [id]);
    if (!current) throw notFound('Раздел не найден');

    const documents = await documentsIn(id);
    if (documents > 0) throw ruleViolation(`В разделе ${documents} документов — сначала перенесите их`);
    const children = await childrenOf(id);
    if (children > 0) throw ruleViolation(`В разделе ${children} подразделов — сначала удалите их`);

    await db.execute('DELETE FROM SECTIONS WHERE ID = ?', [id]);
    await audit.writeAudit({ action: 'DELETE_SECTION', entity: 'SECTION', entityId: id, payload: { name: current.name }, req });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- теги
router.get('/reference/tags', async (_req, res, next) => {
  try {
    const rows = await db.query('SELECT ID, NAME FROM TAGS ORDER BY NAME');
    res.json(rows.map((row) => ({ id: Number(row.id), name: row.name })));
  } catch (error) {
    next(error);
  }
});

router.post('/reference/tags', ADMIN, async (req, res, next) => {
  try {
    const name = v.str(req.body.name, 'name', { required: true, max: 100 });
    const norm = name.toUpperCase();
    const existing = await db.queryOne('SELECT ID, NAME FROM TAGS WHERE NORM_NAME = ?', [norm]);
    if (existing) return res.json({ id: Number(existing.id), name: existing.name });
    const inserted = await db.queryOne('INSERT INTO TAGS (NAME, NORM_NAME) VALUES (?, ?) RETURNING ID', [name, norm]);
    res.status(201).json({ id: Number(inserted.id), name });
  } catch (error) {
    next(error);
  }
});

router.delete('/reference/tags/:id', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const row = await db.queryOne('SELECT ID FROM TAGS WHERE ID = ?', [id]);
    if (!row) throw notFound('Тег не найден');
    await db.execute('DELETE FROM TAGS WHERE ID = ?', [id]);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- всё сразу
router.get('/reference/bundle', async (req, res, next) => {
  try {
    const rows = await db.query(
      `SELECT S.*, (SELECT COUNT(*) FROM DOCUMENTS D
                     WHERE D.SECTION_ID = S.ID AND D.IS_DELETED = 0) AS DOCUMENTS_COUNT
         FROM SECTIONS S
        WHERE (? = 1) OR (S.IS_HIDDEN = 0)
        ORDER BY S.LEVEL_NO, S.SORT_ORDER, S.NAME`,
      [req.isAdmin ? 1 : 0]
    );
    const items = rows.map(toDto).map((item) => ({ ...item, children: [] }));
    const byId = new Map(items.map((item) => [item.id, item]));
    const roots = [];
    for (const item of items) {
      const parent = item.parentId ? byId.get(item.parentId) : null;
      if (parent) parent.children.push(item);
      else roots.push(item);
    }

    const tags = await db.query('SELECT ID, NAME FROM TAGS ORDER BY NAME');
    res.json({
      sections: roots,
      tags: tags.map((row) => ({ id: Number(row.id), name: row.name })),
      sectionColors: SECTION_COLORS,
      sectionIcons: SECTION_ICONS,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
