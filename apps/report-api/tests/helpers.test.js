import { describe, it, expect } from '@jest/globals';
import {
  convertToArray,
  parseRankParam,
  isValidIsoDate,
  parseLimitParam,
  parseFieldsParam,
} from '../utils/helpers.js';

describe('convertToArray', () => {
  it('should return an empty array for empty string', () => {
    expect(convertToArray('')).toEqual([]);
  });

  it('should return an empty array for undefined input', () => {
    expect(convertToArray(undefined)).toEqual([]);
  });

  it('should return an empty array for null input', () => {
    expect(convertToArray(null)).toEqual([]);
  });

  it('should return an array of strings split by comma for simple comma-separated string', () => {
    expect(convertToArray('a,b,c')).toEqual(['a', 'b', 'c']);
  });

  it('should return an array with a single element for string with no commas', () => {
    expect(convertToArray('abc')).toEqual(['abc']);
  });

  it('should correctly URL decode the string before splitting', () => {
    expect(convertToArray('a%20b,c%20d')).toEqual(['a b', 'c d']);
    // 'a%2Cb,c' decodes to 'a,b,c' which then splits to ['a', 'b', 'c']
    expect(convertToArray('a%2Cb,c')).toEqual(['a', 'b', 'c']);
  });

  it('should preserve spaces around commas without trimming', () => {
    expect(convertToArray('a, b ,c ')).toEqual(['a', ' b ', 'c ']);
  });

  it('should not throw URIError on literal percent characters', () => {
    expect(convertToArray('100%')).toEqual(['100%']);
  });

  it('should flatten arrays from repeated query parameters', () => {
    expect(convertToArray(['WordPress', 'Drupal,Wix'])).toEqual(['WordPress', 'Drupal', 'Wix']);
  });
});

describe('parseRankParam', () => {
  it('should return null for null, undefined, empty string, or ALL', () => {
    expect(parseRankParam(null)).toBeNull();
    expect(parseRankParam(undefined)).toBeNull();
    expect(parseRankParam('')).toBeNull();
    expect(parseRankParam('ALL')).toBeNull();
  });

  it('should parse standard rank labels with k and M units', () => {
    expect(parseRankParam('Top 1k')).toBe(1000);
    expect(parseRankParam('Top 10k')).toBe(10000);
    expect(parseRankParam('Top 100k')).toBe(100000);
    expect(parseRankParam('Top 1M')).toBe(1000000);
    expect(parseRankParam('Top 10M')).toBe(10000000);
  });

  it('should handle case insensitivity and extra whitespace in rank labels', () => {
    expect(parseRankParam('top 100K')).toBe(100000);
    expect(parseRankParam('  top 10k  ')).toBe(10000);
    expect(parseRankParam('top 1m')).toBe(1000000);
    expect(parseRankParam('Top 1000')).toBe(1000);
  });

  it('should parse numeric strings and numbers', () => {
    expect(parseRankParam('10000')).toBe(10000);
    expect(parseRankParam(10000)).toBe(10000);
    expect(parseRankParam('100000')).toBe(100000);
  });

  it('should return null for non-numeric, unrecognized strings or NaN', () => {
    expect(parseRankParam('invalid')).toBeNull();
    expect(parseRankParam(NaN)).toBeNull();
  });
});

describe('isValidIsoDate', () => {
  it('should accept valid YYYY-MM-DD calendar dates', () => {
    expect(isValidIsoDate('2026-02-01')).toBe(true);
    expect(isValidIsoDate('2024-02-29')).toBe(true);
  });

  it('should reject underscore-separated or malformed dates', () => {
    expect(isValidIsoDate('2026_10_01')).toBe(false);
    expect(isValidIsoDate('latest')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
    expect(isValidIsoDate(null)).toBe(false);
    expect(isValidIsoDate(undefined)).toBe(false);
  });

  it('should reject impossible calendar dates', () => {
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2025-02-29')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
  });
});

describe('parseLimitParam', () => {
  it('should return null when omitted or empty', () => {
    expect(parseLimitParam(undefined)).toBeNull();
    expect(parseLimitParam(null)).toBeNull();
    expect(parseLimitParam('')).toBeNull();
  });

  it('should parse valid positive integers', () => {
    expect(parseLimitParam('10')).toBe(10);
    expect(parseLimitParam(10)).toBe(10);
    expect(parseLimitParam(' 5 ')).toBe(5);
  });

  it('should throw 400 error for invalid, zero, negative, or array limits', () => {
    for (const bad of ['abc', '-1', '0', 0, -1, 1.5, NaN, ['1', '2']]) {
      expect(() => parseLimitParam(bad)).toThrow(/Invalid limit parameter/);
      try {
        parseLimitParam(bad);
      } catch (err) {
        expect(err.statusCode).toBe(400);
      }
    }
  });
});

describe('parseFieldsParam', () => {
  it('should return empty array when omitted or empty', () => {
    expect(parseFieldsParam(undefined)).toEqual([]);
    expect(parseFieldsParam(null)).toEqual([]);
    expect(parseFieldsParam('')).toEqual([]);
  });

  it('should parse comma-separated strings, arrays, and dotted paths', () => {
    expect(parseFieldsParam('technology')).toEqual(['technology']);
    expect(parseFieldsParam('technology,origins.mobile')).toEqual(['technology', 'origins.mobile']);
    expect(parseFieldsParam(['technology', 'category, icon'])).toEqual(['technology', 'category', 'icon']);
  });

  it('should throw 400 error for reserved or invalid field names', () => {
    for (const bad of ['__proto__', '__name__', 'constructor', 'a..b', 'foo/bar']) {
      expect(() => parseFieldsParam(bad)).toThrow(/Invalid fields parameter/);
      try {
        parseFieldsParam(bad);
      } catch (err) {
        expect(err.statusCode).toBe(400);
      }
    }
  });
});
