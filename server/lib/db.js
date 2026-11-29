'use strict';

/**
 * Firebird: пул, промис-обёртки, транзакции.
 * БД создаётся при первом запуске, если файла нет.
 */

const fs = require('fs');
const Firebird = require('node-firebird');
const config = require('./config');

const options = {
  host: config.firebird.host,
  port: config.firebird.port,
  database: config.firebird.database,
  user: config.firebird.user,
  password: config.firebird.password,
  lowercase_keys: true,
  pageSize: 4096,
  charset: 'UTF8',
};

let pool = null;

function createPool() {
  if (!pool) pool = Firebird.pool(config.firebird.pool, options);
  return pool;
}

function attach() {
  return new Promise((resolve, reject) => {
    Firebird.attach(options, (error) => (error ? reject(error) : resolve('attached')));
  });
}

/**
 * Создание базы. В node-firebird ветка ошибки обращается к this.db, которого
 * при создании ещё нет, — вместо возврата ошибки процесс падает. На время
 * вызова перехватываем падение и превращаем его в обычный reject.
 */
function createDatabase() {
  return new Promise((resolve, reject) => {
    const onCrash = (error) => reject(error instanceof Error ? error : new Error(String(error)));
    process.once('uncaughtException', onCrash);
    Firebird.create(options, (createError, created) => {
      process.removeListener('uncaughtException', onCrash);
      if (createError) {
        const detail = createError.message || (createError.error && createError.error.message);
        return reject(new Error('Не удалось создать базу данных: ' + (detail || 'неизвестная ошибка')));
      }
      created.detach(() => resolve('created'));
    });
  });
}

async function attachOrCreate() {
  try {
    return await attach();
  } catch (attachError) {
    const message = String(attachError.message || '');
    // Базы нет — пробуем создать. Остальные ошибки (пароль, сеть) не маскируем.
    if (!/file not found|не найден|I\/O error|unavailable database/i.test(message)) throw attachError;
    return createDatabase();
  }
}

function withConnection(executor) {
  const currentPool = createPool();
  return new Promise((resolve, reject) => {
    currentPool.get((poolError, db) => {
      if (poolError) return reject(new Error('Firebird pool: ' + poolError.message));
      executor(db, (error, result) => {
        db.detach();
        if (error) return reject(new Error('Firebird: ' + error.message));
        resolve(result);
      });
    });
  });
}

function query(sql, params = []) {
  return withConnection((db, done) => {
    db.query(sql, params, (error, result) => {
      if (error) return done(error);
      done(null, Array.isArray(result) ? result : result ? [result] : []);
    });
  });
}

function execute(sql, params = []) {
  return withConnection((db, done) => {
    db.execute(sql, params, (error, result) => done(error, result));
  });
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

function withTransaction(handler) {
  const currentPool = createPool();
  return new Promise((resolve, reject) => {
    currentPool.get((poolError, db) => {
      if (poolError) return reject(new Error('Firebird pool: ' + poolError.message));
      db.transaction(Firebird.ISOLATION_READ_COMMITTED, (txError, tx) => {
        if (txError) {
          db.detach();
          return reject(new Error('Firebird transaction: ' + txError.message));
        }
        const api = {
          query: (sql, params = []) => new Promise((res, rej) => {
            tx.query(sql, params, (error, result) => {
              if (error) return rej(new Error('TX query: ' + error.message));
              res(Array.isArray(result) ? result : result ? [result] : []);
            });
          }),
          execute: (sql, params = []) => new Promise((res, rej) => {
            tx.execute(sql, params, (error, result) => {
              if (error) return rej(new Error('TX execute: ' + error.message));
              res(result);
            });
          }),
        };
        api.queryOne = async (sql, params = []) => (await api.query(sql, params))[0] || null;

        Promise.resolve()
          .then(() => handler(api))
          .then((result) => {
            tx.commit((commitError) => {
              db.detach();
              if (commitError) return reject(new Error('Firebird commit: ' + commitError.message));
              resolve(result);
            });
          })
          .catch((handlerError) => {
            tx.rollback(() => {
              db.detach();
              reject(handlerError);
            });
          });
      });
    });
  });
}

async function testConnection() {
  await query('SELECT 1 AS OK FROM RDB$DATABASE');
}

function destroy() {
  if (pool) {
    try { pool.destroy(); } catch (error) { /* уже закрыт */ }
    pool = null;
  }
}

module.exports = {
  options,
  attachOrCreate,
  createPool,
  query,
  execute,
  queryOne,
  withTransaction,
  testConnection,
  destroy,
  ensureDatabaseFile() {
    const dir = require('path').dirname(options.database);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  },
};
