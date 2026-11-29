'use strict';

/** Ошибка с HTTP-статусом и машиночитаемым кодом. */
class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const badRequest = (message, details) => new HttpError(400, 'VALIDATION_FAILED', message, details);
const notFound = (message = 'Не найдено') => new HttpError(404, 'NOT_FOUND', message);
const forbidden = (message = 'Недостаточно прав') => new HttpError(403, 'FORBIDDEN', message);
const conflict = (message, details) => new HttpError(409, 'CONFLICT', message, details);
const ruleViolation = (message) => new HttpError(400, 'RULE_VIOLATION', message);

module.exports = { HttpError, badRequest, notFound, forbidden, conflict, ruleViolation };
