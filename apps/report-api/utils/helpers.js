/**
 * Converts a comma-separated string (or array of strings) to an array
 * @param {string|string[]} dataString - The string or array to convert
 * @returns {string[]} The resulting array
 */
const convertToArray = (dataString) => {
  if (!dataString) return [];
  if (Array.isArray(dataString)) {
    return dataString.flatMap((item) => convertToArray(item));
  }
  if (typeof dataString !== 'string') return [];

  let decoded = dataString;
  try {
    decoded = decodeURIComponent(dataString);
  } catch {
    // Express already decodes query params; literal '%' (e.g. "100%") should not throw URIError
  }

  return decoded.split(',');
};

/**
 * Parses a rank parameter into a numeric ceiling integer.
 * Accepts numeric strings/numbers ("10000", 10000) or standard rank labels
 * ("Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "top 1000").
 * Returns null if rank is missing, 'ALL', or invalid.
 *
 * @param {string|number} rank - The rank parameter to parse
 * @returns {number|null} The numeric rank ceiling or null
 */
const parseRankParam = (rank) => {
  if (!rank || rank === 'ALL') return null;
  if (typeof rank === 'number') return isNaN(rank) ? null : rank;

  const match = String(rank).trim().match(/^top\s*(\d+)\s*([km]?)$/i);
  if (match) {
    const num = parseInt(match[1], 10);
    const unit = match[2].toLowerCase();
    const multiplier = unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1;
    return num * multiplier;
  }

  const parsed = parseInt(rank, 10);
  return isNaN(parsed) ? null : parsed;
};

/**
 * Validates that a string is a real calendar date in YYYY-MM-DD format.
 *
 * @param {string} value - The date string to validate
 * @returns {boolean} True if value is a valid YYYY-MM-DD calendar date
 */
const isValidIsoDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

const RESERVED_FIRESTORE_FIELDS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_FIELD_PATH_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)*$/;

/**
 * Parses and validates a limit parameter as a positive integer.
 *
 * @param {string|number|undefined|null} limit - Raw limit value
 * @returns {number|null} Positive integer or null if omitted/empty
 */
const parseLimitParam = (limit) => {
  if (limit === undefined || limit === null || limit === '') {
    return null;
  }
  if (Array.isArray(limit)) {
    const err = new Error('Invalid limit parameter. Expected a positive integer.');
    err.statusCode = 400;
    throw err;
  }
  if (typeof limit === 'number') {
    if (!Number.isInteger(limit) || limit <= 0) {
      const err = new Error('Invalid limit parameter. Expected a positive integer.');
      err.statusCode = 400;
      throw err;
    }
    return limit;
  }
  if (typeof limit !== 'string' || !/^\d+$/.test(limit.trim())) {
    const err = new Error('Invalid limit parameter. Expected a positive integer.');
    err.statusCode = 400;
    throw err;
  }
  const parsed = parseInt(limit.trim(), 10);
  if (parsed <= 0) {
    const err = new Error('Invalid limit parameter. Expected a positive integer.');
    err.statusCode = 400;
    throw err;
  }
  return parsed;
};

/**
 * Parses and validates a Firestore field selection parameter.
 *
 * @param {string|string[]|undefined|null} fields - Comma-separated field list or array of strings
 * @returns {string[]} Validated field paths
 */
const parseFieldsParam = (fields) => {
  if (fields === undefined || fields === null || fields === '') {
    return [];
  }

  let rawParts;
  if (typeof fields === 'string') {
    rawParts = [fields];
  } else if (Array.isArray(fields) && fields.every((item) => typeof item === 'string')) {
    rawParts = fields;
  } else {
    const err = new Error('Invalid fields parameter.');
    err.statusCode = 400;
    throw err;
  }

  const parsedFields = rawParts
    .flatMap((part) => part.split(','))
    .map((f) => f.trim())
    .filter(Boolean);

  for (const field of parsedFields) {
    if (!VALID_FIELD_PATH_RE.test(field)) {
      const err = new Error('Invalid fields parameter.');
      err.statusCode = 400;
      throw err;
    }
    const segments = field.split('.');
    if (segments.some((seg) => RESERVED_FIRESTORE_FIELDS.has(seg) || /^__.*__$/.test(seg))) {
      const err = new Error('Invalid fields parameter.');
      err.statusCode = 400;
      throw err;
    }
  }

  return parsedFields;
};

export { convertToArray, parseRankParam, isValidIsoDate, parseLimitParam, parseFieldsParam };
