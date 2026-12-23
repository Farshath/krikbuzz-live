import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';

describe('API Health & Error Handling Contract', () => {
  const app = createApp();

  it('GET /api/health returns HTTP 200', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
  });

  it('GET /api/health returns exactly { status: "ok" }', async () => {
    const response = await request(app).get('/api/health');
    expect(response.body).toStrictEqual({ status: 'ok' });
    expect(Object.keys(response.body)).toEqual(['status']);
  });

  it('GET /api/health returns JSON content-type', async () => {
    const response = await request(app).get('/api/health');
    expect(response.headers['content-type']).toMatch(/application\/json/i);
  });

  it('returns HTTP 404 JSON for unknown API routes', async () => {
    const response = await request(app).get('/api/does-not-exist');
    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/i);
    expect(response.body).toStrictEqual({ error: 'Route not found' });
  });

  it('returns HTTP 400 without exposing stack traces for invalid JSON', async () => {
    const response = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"invalid": json}');

    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toMatch(/application\/json/i);
    expect(response.body).toStrictEqual({ error: 'Invalid JSON payload' });
    expect(response.body).not.toHaveProperty('stack');
    expect(JSON.stringify(response.body)).not.toMatch(/SyntaxError|node_modules|at\s+/);
  });
});
