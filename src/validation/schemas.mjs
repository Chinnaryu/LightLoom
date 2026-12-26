import { ALLOWED_LOOPBACK_HOSTS } from '../config/defaults.mjs';

export class LrMcpError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'LrMcpError';
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return {
      ok: false,
      code: this.code,
      message: this.message,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export const ERROR_CODES = {
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
  NON_LOOPBACK_BLOCKED: 'NON_LOOPBACK_BLOCKED',
  COMMAND_NOT_ALLOWED: 'COMMAND_NOT_ALLOWED',
  READ_ONLY_MODE: 'READ_ONLY_MODE',
  APPROVAL_REQUIRED: 'APPROVAL_REQUIRED',
  APPROVAL_DENIED: 'APPROVAL_DENIED',
  APPROVAL_EXPIRED: 'APPROVAL_EXPIRED',
  APPROVAL_TAMPERED: 'APPROVAL_TAMPERED',
  PAIRING_PENDING: 'PAIRING_PENDING',
  PAIRING_DENIED: 'PAIRING_DENIED',
  LIGHTROOM_NOT_RUNNING: 'LIGHTROOM_NOT_RUNNING',
  CONTROLLER_UNAVAILABLE: 'CONTROLLER_UNAVAILABLE',
  CONTROLLER_CALL_FAILED: 'CONTROLLER_CALL_FAILED',
  TIMEOUT: 'TIMEOUT',
  UNKNOWN_PARAMETER: 'UNKNOWN_PARAMETER',
  PARAMETER_UNREADABLE: 'PARAMETER_UNREADABLE',
  VALUE_OUT_OF_RANGE: 'VALUE_OUT_OF_RANGE',
  UNIT_MISMATCH: 'UNIT_MISMATCH',
  PHOTO_NOT_IDENTIFIED: 'PHOTO_NOT_IDENTIFIED',
  PHOTO_CHANGED_CONFLICT: 'PHOTO_CHANGED_CONFLICT',
  EXTERNAL_CONTROLLER_ACTIVE: 'EXTERNAL_CONTROLLER_ACTIVE',
  CONCURRENT_EDIT_LOCKED: 'CONCURRENT_EDIT_LOCKED',
  READBACK_MISMATCH: 'READBACK_MISMATCH',
  READBACK_REQUIRED: 'READBACK_REQUIRED',
  PLAN_NOT_FOUND: 'PLAN_NOT_FOUND',
  PLAN_ALREADY_USED: 'PLAN_ALREADY_USED',
  SNAPSHOT_NOT_FOUND: 'SNAPSHOT_NOT_FOUND',
  UNSUPPORTED_OPERATION: 'UNSUPPORTED_OPERATION',
};

const PARAMETER_ID_REGEX = /^[A-Za-z][A-Za-z0-9_]{0,40}(?:\.[A-Za-z][A-Za-z0-9_]{0,30})?$/;
const SAFE_ID_REGEX = /^[A-Za-z0-9_-]{8,80}$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export function assertLoopbackEndpoint(host, port) {
  if (typeof host !== 'string' || !ALLOWED_LOOPBACK_HOSTS.has(host.trim().toLowerCase())) {
    throw new LrMcpError(
      ERROR_CODES.NON_LOOPBACK_BLOCKED,
      `Only loopback addresses (127.0.0.1, localhost, ::1) are allowed. Refused host: '${String(host)}'.`
    );
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      `Port must be an integer between 1 and 65535. Received: ${String(port)}.`
    );
  }
  const normalizedHost = host.trim().toLowerCase() === '::1' ? '[::1]' : host.trim().toLowerCase();
  return `ws://${normalizedHost}:${port}`;
}

export function validateParameterId(param) {
  if (typeof param !== 'string' || !PARAMETER_ID_REGEX.test(param)) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      `Invalid parameter id '${String(param)}'. Expected an alphanumeric Camera Raw parameter name (e.g. Exposure2012).`
    );
  }
  return param;
}

export function validateParameterList(params, { min = 1, max = 100 } = {}) {
  if (!Array.isArray(params)) {
    throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'parameters must be an array of parameter IDs.');
  }
  if (params.length < min || params.length > max) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      `parameters must contain between ${min} and ${max} items.`
    );
  }
  const seen = new Set();
  const validated = [];
  for (const item of params) {
    const id = validateParameterId(item);
    if (!seen.has(id)) {
      seen.add(id);
      validated.push(id);
    }
  }
  return validated;
}

export function validateFiniteNumber(value, fieldName) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      `Field '${fieldName}' must be a finite number.`
    );
  }
  return value;
}

export function validateSafeIdentifier(value, fieldName) {
  if (typeof value !== 'string' || !SAFE_ID_REGEX.test(value) || value.includes('..') || value.includes('/') || value.includes('\\')) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      `Invalid ${fieldName}. Expected an identifier matching ${SAFE_ID_REGEX.source}.`
    );
  }
  return value;
}

export function validateSafeLabel(value, fieldName, { maxLength = 200, required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) {
      throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `${fieldName} is required.`);
    }
    return null;
  }
  if (typeof value !== 'string') {
    throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  if (required && trimmed.length === 0) {
    throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `${fieldName} must not be empty.`);
  }
  if (trimmed.length > maxLength) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      `${fieldName} exceeds maximum length of ${maxLength} characters.`
    );
  }
  if (CONTROL_CHAR_REGEX.test(trimmed)) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      `${fieldName} contains disallowed control characters.`
    );
  }
  return trimmed;
}

export function validateAdjustmentsMap(adjustments, { maxEntries = 40 } = {}) {
  if (!adjustments || typeof adjustments !== 'object' || Array.isArray(adjustments)) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      'adjustments must be a non-empty object mapping parameterId to a finite number.'
    );
  }
  const entries = Object.entries(adjustments);
  if (entries.length === 0) {
    throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, 'adjustments must contain at least one parameter.');
  }
  if (entries.length > maxEntries) {
    throw new LrMcpError(
      ERROR_CODES.INVALID_ARGUMENT,
      `adjustments cannot exceed ${maxEntries} parameters in a single edit plan.`
    );
  }
  const clean = {};
  for (const [key, val] of entries) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Disallowed property key: ${key}`);
    }
    const id = validateParameterId(key);
    clean[id] = validateFiniteNumber(val, `adjustments.${id}`);
  }
  return clean;
}

export function validatePanelName(panel) {
  if (panel === undefined || panel === null || panel === '') return null;
  if (typeof panel !== 'string' || panel.length > 64 || !/^[A-Za-z0-9_ .-]+$/.test(panel)) {
    throw new LrMcpError(ERROR_CODES.INVALID_ARGUMENT, `Invalid panel name: '${String(panel)}'.`);
  }
  return panel;
}
