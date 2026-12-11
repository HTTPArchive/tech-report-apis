import request from 'supertest';
import { jest } from '@jest/globals';
import { Readable } from 'stream';

// Mock the GCS Storage module
const mockFileExists = jest.fn();
const mockGetMetadata = jest.fn();
const mockCreateReadStream = jest.fn();
const mockFile = jest.fn(() => ({
  exists: mockFileExists,
  getMetadata: mockGetMetadata,
  createReadStream: mockCreateReadStream
}));
const mockBucket = jest.fn(() => ({
  file: mockFile
}));

jest.unstable_mockModule('@google-cloud/storage', () => ({
  Storage: jest.fn(() => ({
    bucket: mockBucket
  }))
}));

// Mock the entire utils/db module using ESM-compatible mocking
jest.unstable_mockModule('../utils/db.js', () => {
  const mockDoc = {
    data: () => ({
      technology: 'WordPress',
      category: 'CMS',
      description: 'A popular content management system',
      icon: 'wordpress.svg',
      origins: ['WordPress Foundation'],
      rank: 'ALL',
      geo: 'ALL',
      date: '2023-01-01'
    }),
    get: (field) => {
      const mockData = {
        technology: 'WordPress',
        category: 'CMS',
        rank: 'ALL',
        geo: 'ALL',
        date: '2023-01-01'
      };
      return mockData[field] || 'Mock Value';
    }
  };

  const mockQuerySnapshot = {
    empty: false,
    forEach: (callback) => {
      callback(mockDoc);
    },
    docs: [mockDoc]
  };

  // Create a chainable query mock - avoid infinite recursion
  const mockQuery = {
    where: jest.fn(),
    orderBy: jest.fn(),
    limit: jest.fn(),
    select: jest.fn(),
    get: jest.fn().mockResolvedValue(mockQuerySnapshot)
  };

  // Make the methods chainable by returning the same mock object
  mockQuery.where.mockReturnValue(mockQuery);
  mockQuery.orderBy.mockReturnValue(mockQuery);
  mockQuery.limit.mockReturnValue(mockQuery);
  mockQuery.select.mockReturnValue(mockQuery);

  const mockFirestoreInstance = {
    collection: jest.fn().mockImplementation((collectionName) => mockQuery)
  };

  const mockBigQueryInstance = {
    query: jest.fn().mockResolvedValue([[]])
  };

  const mockAlloyDbInstance = {
    query: jest.fn().mockResolvedValue({
      rows: [
        { rank: 'ALL' },
        { geo: 'ALL' }
      ]
    })
  };

  return {
    firestore: mockFirestoreInstance,
    firestoreOld: mockFirestoreInstance,
    bigquery: mockBigQueryInstance,
    alloydb: mockAlloyDbInstance
  };
});

// Import app after mocking
const { app: handleRequest } = await import('../index.js');
const { bigquery } = await import('../utils/db.js');
const { clearCWVDistributionCache } = await import('../utils/reportService.js');
import { getTestServer } from '@google-cloud/functions-framework/testing';
const app = getTestServer('app');

describe('API Routes', () => {
  describe('Health Check', () => {
    it('should return a health check response', async () => {
      const res = await request(app).get('/');
      expect(res.statusCode).toEqual(200);
      expect(res.body).toHaveProperty('status', 'ok');
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
      expect(res.headers['access-control-allow-methods']).toContain('GET');
    });
  });

  describe('Utility Routes (robots.txt, favicon.ico)', () => {
    it('should return robots.txt with 200', async () => {
      let statusCode = 200;
      let body = '';
      const headers = {};
      const mockReq = { method: 'GET', url: '/robots.txt' };
      const mockRes = {
        setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
        set statusCode(code) { statusCode = code; },
        get statusCode() { return statusCode; },
        end: (data) => { if (data) body += data; }
      };
      await handleRequest(mockReq, mockRes);
      expect(statusCode).toEqual(200);
      expect(headers['content-type']).toContain('text/plain');
      expect(body).toContain('User-agent: *');
    });

    it('should return favicon.ico with 204 No Content', async () => {
      let statusCode = 200;
      const headers = {};
      const mockReq = { method: 'GET', url: '/favicon.ico' };
      const mockRes = {
        setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
        set statusCode(code) { statusCode = code; },
        get statusCode() { return statusCode; },
        end: () => {}
      };
      await handleRequest(mockReq, mockRes);
      expect(statusCode).toEqual(204);
      expect(headers['cache-control']).toBeDefined();
    });
  });

  describe('GET /v1/technologies', () => {
    it('should return technologies (defaults to ALL technology)', async () => {
      const res = await request(app).get('/v1/technologies');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle empty technology parameter', async () => {
      const res = await request(app).get('/v1/technologies?technology=');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 400 when more than 30 technologies are requested', async () => {
      const technologies = Array.from({ length: 31 }, (_, i) => `Tech${i}`).join(',');
      const res = await request(app).get(`/v1/technologies?technology=${technologies}`);
      expect(res.statusCode).toEqual(400);
    });

    it('should filter technologies by name', async () => {
      const res = await request(app).get('/v1/technologies?technology=WordPress');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return only names when onlyname parameter is provided', async () => {
      const res = await request(app).get('/v1/technologies?technology=WordPress&onlyname=true');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should support field selection', async () => {
      const res = await request(app).get('/v1/technologies?technology=WordPress&fields=technology,icon');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should prioritize onlyname over fields parameter', async () => {
      const res = await request(app).get('/v1/technologies?technology=WordPress&onlyname=true&fields=technology,icon');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 400 when category filter exceeds limit', async () => {
      const tooManyCategories = Array.from({ length: 31 }, (_, index) => `cat${index}`).join(',');
      const res = await request(app).get(`/v1/technologies?category=${encodeURIComponent(tooManyCategories)}`);

      expect(res.statusCode).toEqual(400);
      expect(res.body).toHaveProperty('errors');
      expect(res.body.errors[0]).toHaveProperty('error');
      expect(res.body.errors[0].error).toContain('Too many values specified for category');
    });

    it('should return 400 when limit is non-numeric or negative', async () => {
      for (const badLimit of ['abc', '-1', '0']) {
        const res = await request(app).get(`/v1/technologies?limit=${badLimit}`);
        expect(res.statusCode).toEqual(400);
        expect(res.body.errors[0].error).toContain('Invalid limit parameter');
      }
    });

    it('should support repeated fields query parameters', async () => {
      const res = await request(app).get('/v1/technologies?fields=technology&fields=category');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 400 for reserved Firestore field names like __proto__', async () => {
      const res = await request(app).get('/v1/technologies?fields=__proto__');
      expect(res.statusCode).toEqual(400);
      expect(res.body.errors[0].error).toContain('Invalid fields parameter');
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/technologies')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/categories', () => {
    it('should return categories', async () => {
      const res = await request(app).get('/v1/categories');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should filter categories by name', async () => {
      const res = await request(app).get('/v1/categories?category=CMS');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return only names when onlyname parameter is provided', async () => {
      const res = await request(app).get('/v1/categories?category=CMS&onlyname=true');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should support field selection', async () => {
      const res = await request(app).get('/v1/categories?category=CMS&fields=category');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 400 when limit is non-numeric or negative', async () => {
      for (const badLimit of ['abc', '-1']) {
        const res = await request(app).get(`/v1/categories?limit=${badLimit}`);
        expect(res.statusCode).toEqual(400);
        expect(res.body.errors[0].error).toContain('Invalid limit parameter');
      }
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/categories')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/ranks', () => {
    it('should return ranks', async () => {
      const res = await request(app).get('/v1/ranks');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/ranks')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/geos', () => {
    it('should return geos', async () => {
      const res = await request(app).get('/v1/geos');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/geos')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/versions', () => {
    it('should return versions (defaults to ALL technology)', async () => {
      const res = await request(app).get('/v1/versions');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle empty technology parameter', async () => {
      const res = await request(app).get('/v1/versions?technology=');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should filter versions by technology', async () => {
      const res = await request(app).get('/v1/versions?technology=WordPress');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/versions')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/adoption', () => {
    it('should return adoption data with required parameters', async () => {
      const res = await request(app).get('/v1/adoption?technology=WordPress&geo=ALL&rank=ALL&start=latest');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle missing or empty parameters (defaults to ALL)', async () => {
      // All missing
      const res1 = await request(app).get('/v1/adoption');
      expect(res1.statusCode).toEqual(200);
      expect(Array.isArray(res1.body)).toBe(true);

      // Technology empty, others missing
      const res2 = await request(app).get('/v1/adoption?technology=');
      expect(res2.statusCode).toEqual(200);
      expect(Array.isArray(res2.body)).toBe(true);

      // Geo and Rank empty
      const res3 = await request(app).get('/v1/adoption?technology=WordPress&geo=&rank=');
      expect(res3.statusCode).toEqual(200);
      expect(Array.isArray(res3.body)).toBe(true);
    });

    it('should handle percent characters in technology parameter without URIError', async () => {
      const res = await request(app).get('/v1/adoption?technology=100%25&start=latest');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/adoption')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/cwv', () => {
    it('should return CWV data with required parameters', async () => {
      const res = await request(app).get('/v1/cwv?technology=WordPress&geo=ALL&rank=ALL&start=latest');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle optional parameters being omitted', async () => {
      const res = await request(app).get('/v1/cwv');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/cwv')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/lighthouse', () => {
    it('should return lighthouse data with required parameters', async () => {
      const res = await request(app).get('/v1/lighthouse?technology=WordPress&geo=ALL&rank=ALL&start=latest');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle optional parameters being omitted', async () => {
      const res = await request(app).get('/v1/lighthouse');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/lighthouse')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/page-weight', () => {
    it('should return page weight data with required parameters', async () => {
      const res = await request(app).get('/v1/page-weight?technology=WordPress&geo=ALL&rank=ALL&start=latest');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle optional parameters being omitted', async () => {
      const res = await request(app).get('/v1/page-weight');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/page-weight')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/geo-breakdown', () => {
    it('should return geo breakdown data with default parameters', async () => {
      const res = await request(app).get('/v1/geo-breakdown');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return geo breakdown data for a specific technology', async () => {
      const res = await request(app).get('/v1/geo-breakdown?technology=WordPress');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should accept an end date parameter', async () => {
      const res = await request(app).get('/v1/geo-breakdown?technology=WordPress&end=2024-01-01');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should accept a rank parameter', async () => {
      const res = await request(app).get('/v1/geo-breakdown?technology=WordPress&rank=Top%201M');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle empty technology parameter (defaults to ALL)', async () => {
      const res = await request(app).get('/v1/geo-breakdown?technology=');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/geo-breakdown')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'Content-Type');

      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });
  });

  describe('Error Handling', () => {
    it('should return 404 for unknown endpoints', async () => {
      const res = await request(app).get('/v1/unknown-endpoint');
      expect(res.statusCode).toEqual(404);
      expect(res.headers['cache-control']).toContain('public');
      expect(res.body).toHaveProperty('error', 'Not Found');
    });

    it('should handle invalid query parameters gracefully', async () => {
      const res = await request(app).get('/v1/technologies?invalid=parameter');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);

      //expect(res.body).toHaveProperty('errors');
      //expect(res.body.errors[0]).toHaveProperty('error');
      //expect(res.body.errors[0].error).toContain('Unsupported parameters: ');
    });

    it('should return 404 for prototype pollution path attempts like __proto__', async () => {
      const res1 = await request(app).get('/__proto__');
      expect(res1.statusCode).toEqual(404);

      const res2 = await request(app).get('/v1/__proto__');
      expect(res2.statusCode).toEqual(404);

      const res3 = await request(app).get('/v1/toString');
      expect(res3.statusCode).toEqual(404);
    });

    it('should reject unknown report types in queryReport', async () => {
      const { queryReport } = await import('../utils/reportService.js');
      await expect(queryReport('__proto__')).rejects.toThrow('Unknown report type: __proto__');
      await expect(queryReport('toString')).rejects.toThrow('Unknown report type: toString');
    });

    it('should return 400 JSON and log WARNING (not ERROR) for malformed URL percent-encoding', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      const res = await request(app).get('/%C0');
      expect(res.statusCode).toEqual(400);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body).toHaveProperty('errors');
      expect(res.body.errors[0].error).toContain('Failed to decode param');

      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
      const logPayload = JSON.parse(warnSpy.mock.calls[0][0]);
      expect(logPayload.severity).toBe('WARNING');
      expect(logPayload.statusCode).toBe(400);

      warnSpy.mockRestore();
      errorSpy.mockRestore();
    });

    it('should return 400 JSON and log WARNING (not ERROR) for malformed JSON request body', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      const res = await request(app)
        .post('/index.php?action=conditions/render')
        .set('Content-Type', 'application/json')
        .send('{invalid');
      expect(res.statusCode).toEqual(400);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body).toHaveProperty('errors');

      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
      const logPayload = JSON.parse(warnSpy.mock.calls[0][0]);
      expect(logPayload.severity).toBe('WARNING');
      expect(logPayload.statusCode).toBe(400);

      warnSpy.mockRestore();
      errorSpy.mockRestore();
    });
  });

  describe('Response Headers', () => {
    it('should include proper CORS headers', async () => {
      const res = await request(app).get('/v1/technologies');
      expect(res.headers['access-control-allow-origin']).toEqual('*');
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.headers['cache-control']).toContain('public');
    });

    it('should include ETag headers for caching', async () => {
      const res = await request(app).get('/');
      expect(res.headers).toHaveProperty('etag');
    });

    it('should include ETag headers on executeQuery-based routes', async () => {
      const res = await request(app).get('/v1/technologies');
      expect(res.statusCode).toEqual(200);
      expect(res.headers).toHaveProperty('etag');
      expect(res.headers['etag']).toMatch(/^"[a-f0-9]+"$/);
    });

    it('should include ETag headers on reportController-based routes', async () => {
      const res = await request(app).get('/v1/adoption');
      expect(res.statusCode).toEqual(200);
      expect(res.headers).toHaveProperty('etag');
      expect(res.headers['etag']).toMatch(/^"[a-f0-9]+"$/);
    });

    it('should return 304 for executeQuery-based routes when ETag matches', async () => {
      const first = await request(app).get('/v1/technologies');
      expect(first.statusCode).toEqual(200);
      const etag = first.headers['etag'];

      const second = await request(app)
        .get('/v1/technologies')
        .set('If-None-Match', etag);
      expect(second.statusCode).toEqual(304);
    });

    it('should return 304 for reportController-based routes when ETag matches', async () => {
      const first = await request(app).get('/v1/adoption');
      expect(first.statusCode).toEqual(200);
      const etag = first.headers['etag'];

      const second = await request(app)
        .get('/v1/adoption')
        .set('If-None-Match', etag);
      expect(second.statusCode).toEqual(304);
    });

    it('should return 200 when If-None-Match does not match', async () => {
      const res = await request(app)
        .get('/v1/technologies')
        .set('If-None-Match', '"stale-etag"');
      expect(res.statusCode).toEqual(200);
      expect(res.headers).toHaveProperty('etag');
    });

    it('should include timing headers', async () => {
      const res = await request(app).get('/v1/technologies');
      expect(res.headers['timing-allow-origin']).toEqual('*');
    });
  });

  describe('GET /v1/static/*', () => {
    beforeEach(() => {
      // Reset all mocks before each test
      mockFileExists.mockReset();
      mockGetMetadata.mockReset();
      mockCreateReadStream.mockReset();
      mockFile.mockClear();
      mockBucket.mockClear();
    });

    describe('Valid file requests', () => {
      it('should return file content for valid path', async () => {
        const fileContent = JSON.stringify({ data: 'test' });
        const readable = Readable.from([fileContent]);

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{
          contentType: 'application/json',
          etag: '"abc123"',
          size: fileContent.length
        }]);
        mockCreateReadStream.mockReturnValue(readable);

        const res = await request(app)
          .get('/v1/static/reports/2024/data.json')
          .expect(200);

        expect(res.headers['content-type']).toContain('application/json');
        expect(res.headers['cache-control']).toContain('public');
        expect(res.headers['access-control-allow-origin']).toEqual('*');
      });

      it('should infer MIME type from file extension when not in metadata', async () => {
        const fileContent = '{"test": true}';
        const readable = Readable.from([fileContent]);

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{
          etag: '"abc123"',
          size: fileContent.length
        }]);
        mockCreateReadStream.mockReturnValue(readable);

        const res = await request(app)
          .get('/v1/static/reports/data.json')
          .expect(200);

        expect(res.headers['content-type']).toContain('application/json');
      });

      it('should handle CORS preflight requests', async () => {
        const res = await request(app)
          .options('/v1/static/reports/data.json')
          .set('Origin', 'http://example.com')
          .set('Access-Control-Request-Method', 'GET')
          .set('Access-Control-Request-Headers', 'Content-Type');

        expect(res.statusCode).toEqual(204);
        expect(res.headers['access-control-allow-origin']).toEqual('*');
      });
    });

    describe('Blocked paths (crawls and results)', () => {
      it('should block access to crawls paths with 400', async () => {
        const res = await request(app)
          .get('/v1/static/crawls/chrome-Jan_1_2026/260113_Dx1LM_CCNR1.har.gz')
          .expect(400);
        expect(res.body).toHaveProperty('error', 'Not supported. Response size too large.');
      });

      it('should block access to results paths with 400', async () => {
        const res = await request(app)
          .get('/v1/static/results/250114_Dx0_1.zip')
          .expect(400);
        expect(res.body).toHaveProperty('error', 'Not supported. Response size too large.');
      });

      it('should block crawls paths at any depth', async () => {
        const res = await request(app)
          .get('/v1/static/crawls/some/nested/path/file.tar.gz')
          .expect(400);
        expect(res.body).toHaveProperty('error', 'Not supported. Response size too large.');
      });

      it('should allow other paths like reports', async () => {
        const fileContent = JSON.stringify({ data: 'test' });
        const readable = Readable.from([fileContent]);

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{
          contentType: 'application/json',
          etag: '"abc123"',
          size: fileContent.length
        }]);
        mockCreateReadStream.mockReturnValue(readable);

        const res = await request(app)
          .get('/v1/static/reports/2024/data.json')
          .expect(200);

        expect(res.headers['content-type']).toContain('application/json');
      });
    });

    describe('Invalid file paths (directory traversal attempts)', () => {
      it('should reject paths containing double dot sequences', async () => {
        // Test with '..' embedded in the path that won't be normalized away
        const res = await request(app)
          .get('/v1/static/reports/..hidden/passwd')
          .expect(400);
        expect(res.body).toHaveProperty('error', 'Invalid file path');
      });

      it('should reject paths with double slashes', async () => {
        const res = await request(app)
          .get('/v1/static/reports//data.json')
          .expect(400);

        expect(res.body).toHaveProperty('error', 'Invalid file path');
      });

      it('should reject paths with encoded double dots', async () => {
        // URL-encoded '..' = %2e%2e
        mockFileExists.mockResolvedValue([false]); // Will be checked after validation

        const res = await request(app)
          .get('/v1/static/reports/%2e%2e/secret/passwd');

        // Should either be rejected as invalid or not found
        expect([400, 404]).toContain(res.statusCode);
      });
    });

    describe('Non-existent files (404 handling)', () => {
      it('should return 404 for non-existent files', async () => {
        mockFileExists.mockResolvedValue([false]);

        const res = await request(app)
          .get('/v1/static/reports/nonexistent.json')
          .expect(404);

        expect(res.body).toHaveProperty('error', 'File not found');
      });

      it('should return 400 for empty file path', async () => {
        const res = await request(app)
          .get('/v1/static/')
          .expect(400);

        expect(res.body).toHaveProperty('error', 'File path required');
      });
    });

    describe('Conditional requests (ETag/If-None-Match)', () => {
      it('should return 304 when ETag matches If-None-Match header', async () => {
        const etag = '"abc123"';

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{
          contentType: 'application/json',
          etag: etag,
          size: 100
        }]);

        const res = await request(app)
          .get('/v1/static/reports/data.json')
          .set('If-None-Match', etag)
          .expect(304);

        // 304 responses have no body
        expect(res.text).toEqual('');
      });

      it('should return 200 with content when ETag does not match', async () => {
        const fileContent = JSON.stringify({ data: 'test' });
        const readable = Readable.from([fileContent]);

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{
          contentType: 'application/json',
          etag: '"abc123"',
          size: fileContent.length
        }]);
        mockCreateReadStream.mockReturnValue(readable);

        const res = await request(app)
          .get('/v1/static/reports/data.json')
          .set('If-None-Match', '"different-etag"')
          .expect(200);

        expect(res.headers['etag']).toEqual('"abc123"');
      });

      it('should include ETag in response headers', async () => {
        const fileContent = JSON.stringify({ data: 'test' });
        const readable = Readable.from([fileContent]);

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{
          contentType: 'application/json',
          etag: '"abc123"',
          size: fileContent.length
        }]);
        mockCreateReadStream.mockReturnValue(readable);

        const res = await request(app)
          .get('/v1/static/reports/data.json')
          .expect(200);

        expect(res.headers).toHaveProperty('etag', '"abc123"');
      });
    });

    describe('Transfer time limit', () => {
      afterEach(() => {
        delete process.env.STATIC_MAX_TRANSFER_MS;
      });

      it('should abort a transfer that exceeds the time limit', async () => {
        process.env.STATIC_MAX_TRANSFER_MS = '100';
        // Sends one chunk, then stalls like a slow client or stalled GCS read
        const stalled = new Readable({ read () {} });
        stalled.push('partial');

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{
          contentType: 'application/pdf',
          etag: '"abc123"',
          size: 1000000
        }]);
        mockCreateReadStream.mockReturnValue(stalled);

        const started = Date.now();
        await request(app).get('/v1/static/almanac/ebooks/book.pdf').catch(() => {});

        expect(stalled.destroyed).toBe(true);
        expect(Date.now() - started).toBeLessThan(5000);
      });

      it('should not leak transfer timer when client disconnects before pipeline starts', async () => {
        process.env.STATIC_MAX_TRANSFER_MS = '50';
        const { proxyReportsFile } = await import('../controllers/cdnController.js');
        const readable = new Readable({ read () {} });
        const { EventEmitter } = await import('events');

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockImplementation(async () => {
          // Simulate client disconnecting while getMetadata() is in flight
          res.destroyed = true;
          return [{
            contentType: 'application/json',
            etag: '"abc123"',
            size: 100
          }];
        });
        mockCreateReadStream.mockReturnValue(readable);

        const req = Object.assign(new EventEmitter(), {
          url: '/v1/static/reports/data.json',
          headers: {},
          destroyed: false
        });
        const res = Object.assign(new EventEmitter(), {
          destroyed: false,
          writableEnded: false,
          headersSent: false,
          statusCode: 200,
          setHeader: jest.fn(),
          end: jest.fn()
        });

        await proxyReportsFile(req, res, 'reports/data.json');
        await new Promise((resolve) => setTimeout(resolve, 80));

        expect(mockCreateReadStream).not.toHaveBeenCalled();
        expect(res.end).not.toHaveBeenCalled();
      });
    });

    describe('Error scenarios (GCS failures)', () => {
      it('should handle GCS exists() failure', async () => {
        mockFileExists.mockRejectedValue(new Error('GCS connection failed'));

        const res = await request(app)
          .get('/v1/static/reports/data.json')
          .expect(500);

        expect(res.body).toHaveProperty('error', 'Server failed to respond');
      });

      it('should handle GCS getMetadata() failure', async () => {
        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockRejectedValue(new Error('Metadata retrieval failed'));

        const res = await request(app)
          .get('/v1/static/reports/data.json')
          .expect(500);

        expect(res.body).toHaveProperty('error', 'Server failed to respond');
      });

      it('should handle stream errors during file read', async () => {
        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{
          contentType: 'application/json',
          etag: '"abc123"',
          size: 100
        }]);

        // Create a stream that emits an error after a delay
        const errorStream = new Readable({
          read() {
            // Emit error asynchronously
            process.nextTick(() => {
              this.destroy(new Error('Stream read error'));
            });
          }
        });
        mockCreateReadStream.mockReturnValue(errorStream);

        // Use try-catch since stream errors may cause connection issues
        try {
          const res = await request(app)
            .get('/v1/static/reports/data.json')
            .timeout(1000);

          // If we get a response, verify error handling
          expect([200, 500]).toContain(res.statusCode);
        } catch (err) {
          // Connection aborted due to stream error is expected behavior
          expect(err.message).toMatch(/aborted|ECONNRESET|socket hang up/i);
        }
      });
    });

    describe('MIME type detection', () => {
      it('should detect application/json for .json files', async () => {
        const content = '{"test":true}';
        const readable = Readable.from([content]);

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{ size: content.length }]);
        mockCreateReadStream.mockReturnValue(readable);

        const res = await request(app)
          .get('/v1/static/reports/data.json')
          .expect(200);

        expect(res.headers['content-type']).toContain('application/json');
      });

      it('should detect image/png for .png files', async () => {
        const content = Buffer.from([0x89, 0x50, 0x4E, 0x47]); // PNG magic bytes
        const readable = Readable.from([content]);

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{ size: content.length }]);
        mockCreateReadStream.mockReturnValue(readable);

        const res = await request(app)
          .get('/v1/static/reports/chart.png')
          .buffer(true)
          .parse((res, callback) => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => callback(null, Buffer.concat(chunks)));
          });

        expect(res.statusCode).toEqual(200);
        expect(res.headers['content-type']).toContain('image/png');
      });

      it('should use application/octet-stream for unknown extensions', async () => {
        const content = Buffer.from([0x00, 0x01, 0x02]);
        const readable = Readable.from([content]);

        mockFileExists.mockResolvedValue([true]);
        mockGetMetadata.mockResolvedValue([{ size: content.length }]);
        mockCreateReadStream.mockReturnValue(readable);

        const res = await request(app)
          .get('/v1/static/reports/file.xyz')
          .buffer(true)
          .parse((res, callback) => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => callback(null, Buffer.concat(chunks)));
          });

        expect(res.statusCode).toEqual(200);
        expect(res.headers['content-type']).toContain('application/octet-stream');
      });
    });
  });

  describe('GET /reports/* (Legacy report alias)', () => {
    it('should route legacy /reports/* paths to proxyReportsFile', async () => {
      const content = '{"test":true}';
      const readable = Readable.from([content]);

      mockFileExists.mockResolvedValue([true]);
      mockGetMetadata.mockResolvedValue([{ size: content.length }]);
      mockCreateReadStream.mockReturnValue(readable);

      const res = await request(app)
        .get('/reports/bytesTotal.json')
        .expect(200);

      expect(res.headers['content-type']).toContain('application/json');
    });
  });

  describe('GET /v1/cwv-distribution', () => {
    beforeEach(() => {
      clearCWVDistributionCache();
      bigquery.query.mockClear();
    });

    it('should return 400 when technology is missing', async () => {
      const res = await request(app).get('/v1/cwv-distribution?date=2026-02-01');
      expect(res.statusCode).toEqual(400);
      expect(res.body).toHaveProperty('errors');
    });

    it('should return 200 when date is missing (defaults to latest)', async () => {
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 400 when date is malformed', async () => {
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix&date=undefined');
      expect(res.statusCode).toEqual(400);
      expect(res.body.errors).toEqual([{ date: 'invalid date parameter, expected YYYY-MM-DD or "latest"' }]);
    });

    it('should return 400 without querying BigQuery for underscore or impossible calendar dates', async () => {
      for (const badDate of ['2026_10_01', '2026-02-30']) {
        bigquery.query.mockClear();
        const res = await request(app).get(`/v1/cwv-distribution?technology=Wix&date=${badDate}`);
        expect(res.statusCode).toEqual(400);
        expect(res.body.errors).toEqual([{ date: 'invalid date parameter, expected YYYY-MM-DD or "latest"' }]);
        expect(bigquery.query).not.toHaveBeenCalled();
      }
    });

    it('should reject invalid dates in queryCWVDistribution with statusCode 400', async () => {
      const { queryCWVDistribution } = await import('../utils/reportService.js');
      await expect(queryCWVDistribution({ technology: 'WordPress', date: '2026_10_01' }))
        .rejects.toMatchObject({ statusCode: 400 });
    });

    it('should return 400 when both technology and date are missing', async () => {
      const res = await request(app).get('/v1/cwv-distribution');
      expect(res.statusCode).toEqual(400);
      expect(res.body).toHaveProperty('errors');
    });

    it('should return 200 with valid technology and date', async () => {
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 200 with multiple technologies', async () => {
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix,WordPress&date=2026-02-01');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 200 with rank filter applied (numeric)', async () => {
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01&rank=10000');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 200 with rank filter applied (segment label)', async () => {
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01&rank=Top%20100k');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 200 with geo filter applied', async () => {
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01&geo=United%20States%20of%20America');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should return 200 with geo=ALL (default behavior)', async () => {
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01&geo=ALL');
      expect(res.statusCode).toEqual(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('should handle CORS preflight requests', async () => {
      const res = await request(app)
        .options('/v1/cwv-distribution')
        .set('Origin', 'http://example.com')
        .set('Access-Control-Request-Method', 'GET');
      expect(res.statusCode).toEqual(204);
      expect(res.headers['access-control-allow-origin']).toEqual('*');
    });

    it('should return 400 when more than 30 technologies are specified', async () => {
      const tooManyTechs = Array.from({ length: 31 }, (_, i) => `Tech${i + 1}`).join(',');
      const res = await request(app).get(`/v1/cwv-distribution?technology=${tooManyTechs}&date=2026-02-01`);
      expect(res.statusCode).toEqual(400);
      expect(res.body).toHaveProperty('errors');
    });

    it('should pass timeoutMs, jobTimeoutMs, maximumBytesBilled, and STRING date param type with DATE(@date) cast to BigQuery', async () => {
      bigquery.query.mockClear();
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01');
      expect(res.statusCode).toEqual(200);
      expect(bigquery.query).toHaveBeenCalledTimes(1);
      const queryOptions = bigquery.query.mock.calls[0][0];
      expect(queryOptions.timeoutMs).toEqual(90000);
      expect(queryOptions.jobTimeoutMs).toEqual(90000);
      expect(queryOptions.maximumBytesBilled).toEqual(String(50 * 1024 ** 3));
      expect(queryOptions.types.date).toEqual('STRING');
      expect(queryOptions.query).toContain('DATE(@date)');
    });

    it('should query only device_summary when geo=ALL and only country_summary for a specific geo', async () => {
      bigquery.query.mockClear();
      const allGeoRes = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01&geo=ALL');
      expect(allGeoRes.statusCode).toEqual(200);
      const allGeoCall = bigquery.query.mock.calls[0][0];
      expect(allGeoCall.query).toContain('chrome-ux-report.materialized.device_summary');
      expect(allGeoCall.query).not.toContain('chrome-ux-report.materialized.country_summary');
      expect(allGeoCall.params).not.toHaveProperty('geo');

      bigquery.query.mockClear();
      const countryRes = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01&geo=United%20States%20of%20America');
      expect(countryRes.statusCode).toEqual(200);
      const countryCall = bigquery.query.mock.calls[0][0];
      expect(countryCall.query).toContain('chrome-ux-report.materialized.country_summary');
      expect(countryCall.query).not.toContain('chrome-ux-report.materialized.device_summary');
      expect(countryCall.params.geo).toEqual('United States of America');
    });

    it('should reference metrics only once and use single-scan bucket aggregation', async () => {
      bigquery.query.mockClear();
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix,WordPress&date=2026-02-01');
      expect(res.statusCode).toEqual(200);
      expect(bigquery.query).toHaveBeenCalledTimes(1);
      const { query } = bigquery.query.mock.calls[0][0];
      const metricsRefs = query.match(/\bFROM metrics\b/g) || [];
      expect(metricsRefs).toHaveLength(1);
      expect(query).toContain('metric_buckets');
      expect(query).toContain('ARRAY_AGG(');
      expect(query).toContain('UNNEST(g.buckets)');
      expect(query).not.toContain('COUNT(DISTINCT root_page');
    });

    it('should cache results in memory and normalize technology order', async () => {
      const firstRes = await request(app).get('/v1/cwv-distribution?technology=Wix,WordPress&date=2026-02-01');
      const secondRes = await request(app).get('/v1/cwv-distribution?technology=WordPress,Wix&date=2026-02-01');
      expect(firstRes.statusCode).toEqual(200);
      expect(secondRes.statusCode).toEqual(200);
      expect(secondRes.body).toEqual(firstRes.body);
      expect(bigquery.query).toHaveBeenCalledTimes(1);
    });

    it('should coalesce concurrent identical requests into a single BigQuery query', async () => {
      let resolveQuery;
      const deferred = new Promise((resolve) => {
        resolveQuery = resolve;
      });
      bigquery.query.mockImplementationOnce(() => deferred);

      const req1 = request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01').then((r) => r);
      const req2 = request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01').then((r) => r);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(bigquery.query).toHaveBeenCalledTimes(1);

      resolveQuery([[{ geo: 'ALL', client: 'mobile', technology: 'Wix', loading_bucket: 0 }]]);
      const [res1, res2] = await Promise.all([req1, req2]);
      expect(res1.statusCode).toEqual(200);
      expect(res2.statusCode).toEqual(200);
      expect(res1.body).toEqual(res2.body);
    });

    it('should shed excess concurrent requests with 429 when concurrency and queue are saturated', async () => {
      const resolvers = [];
      bigquery.query.mockImplementation(() => new Promise((resolve) => {
        resolvers.push(resolve);
      }));

      try {
        // Default max concurrency (3) + max queue (12) = 15 allowed in-flight/queued; 16th sheds with 429
        const requests = Array.from({ length: 16 }, (_, i) =>
          request(app).get(`/v1/cwv-distribution?technology=Tech${i}&date=2026-02-01`).then((r) => r)
        );

        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(bigquery.query).toHaveBeenCalledTimes(3);

        // Unblock all active and queued queries
        while (resolvers.length > 0) {
          const resolve = resolvers.shift();
          resolve([[{ geo: 'ALL', client: 'mobile', loading_bucket: 0 }]]);
          await new Promise((resolveTick) => setTimeout(resolveTick, 5));
        }

        const responses = await Promise.all(requests);
        const statuses = responses.map((r) => r.statusCode);
        expect(statuses.filter((s) => s === 429)).toHaveLength(1);
        expect(statuses.filter((s) => s === 200)).toHaveLength(15);
      } finally {
        bigquery.query.mockResolvedValue([[
          {
            geo: 'ALL',
            client: 'mobile',
            technology: 'Wix',
            loading_bucket: 0,
            inp_bucket: 0,
            cls_bucket: 0,
            lcp_origins: 100,
            inp_origins: 95,
            cls_origins: 90,
            fcp_origins: 110,
            ttfb_origins: 85,
            lcp_sn_origins: 80,
            inp_sn_origins: 75,
            cls_sn_origins: 70
          }
        ]]);
      }
    });

    it('should return 504 when BigQuery cancels the job due to timeout', async () => {
      const timeoutErr = new Error('Job execution was cancelled: Job timed out after 1 min 30 sec');
      timeoutErr.code = 499;
      timeoutErr.errors = [{ reason: 'stopped', message: timeoutErr.message }];
      bigquery.query.mockRejectedValueOnce(timeoutErr);

      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await request(app).get('/v1/cwv-distribution?technology=Wix&date=2026-02-01');
      errorSpy.mockRestore();

      expect(res.statusCode).toEqual(504);
      expect(res.body).toHaveProperty('errors');
    });
  });

  describe('GET /v1/dates', () => {
    it('should return 200 and a list of dates', async () => {
      const res = await request(app).get('/v1/dates');
      expect(res.statusCode).toEqual(200);
      expect(res.body).toHaveProperty('status', 200);
      expect(res.body).toHaveProperty('dates');
      expect(Array.isArray(res.body.dates)).toBe(true);
      expect(res.body.dates.length).toBeGreaterThan(0);
    });
  });

  describe('GET /v1/metric', () => {
    it('should return 400 when metric id is missing', async () => {
      const res = await request(app).get('/v1/metric');
      expect(res.statusCode).toEqual(400);
    });

    it('should return 200 with metric configuration and latest date', async () => {
      mockFileExists.mockResolvedValue([true]);
      const res = await request(app).get('/v1/metric?id=html');
      expect(res.statusCode).toEqual(200);
      expect(res.body).toHaveProperty('status', 200);
      expect(res.body).toHaveProperty('metric');
      expect(res.body).toHaveProperty('latest');
    });
  });
});
