import request, { Test } from 'supertest';
import type { MatrixRole } from './payroll-matrix-actors';
import { MATRIX_ACTORS } from './payroll-matrix-actors';

export type MatrixResultRow = {
  route: string;
  runStatus: string;
  role: MatrixRole;
  expected: string;
  actual: number;
  pass: boolean;
  note?: string;
};

export type PostmanCall = {
  name: string;
  method: string;
  path: string;
  body?: Record<string, unknown>;
  role: MatrixRole;
};

export class PayrollMatrixHttpClient {
  readonly agent: ReturnType<typeof request.agent>;
  private csrfToken: string | null = null;

  constructor(
    readonly baseUrl: string,
    readonly role: MatrixRole
  ) {
    this.agent = request.agent(baseUrl);
  }

  static async login(
    baseUrl: string,
    role: MatrixRole,
    emailOverride?: string
  ): Promise<PayrollMatrixHttpClient> {
    const client = new PayrollMatrixHttpClient(baseUrl, role);
    const creds = MATRIX_ACTORS[role];
    const email = emailOverride ?? creds.email;
    const login = await client.agent
      .post('/api/v1/auth/login')
      .send({ email, password: creds.password });
    if (login.status !== 200) {
      throw new Error(`Login failed for ${role} (${email}): HTTP ${login.status}`);
    }
    const csrf = await client.agent.get('/api/v1/auth/csrf-token');
    client.csrfToken = csrf.body?.csrfToken ?? csrf.body?.data?.csrfToken ?? null;
    return client;
  }

  private withCsrf(req: Test) {
    if (this.csrfToken) {
      return req.set('X-CSRF-Token', this.csrfToken);
    }
    return req;
  }

  async request(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: Record<string, unknown>
  ): Promise<{ status: number; body: unknown }> {
    const normalized = path.startsWith('/api/v1') ? path : `/api/v1${path}`;
    let req: Test;
    if (method === 'GET') {
      req = this.agent.get(normalized);
    } else if (method === 'POST') {
      req = this.withCsrf(this.agent.post(normalized));
      if (body !== undefined) {
        req = req.send(body);
      }
    } else if (method === 'PATCH') {
      req = this.withCsrf(this.agent.patch(normalized));
      if (body !== undefined) {
        req = req.send(body);
      }
    } else {
      req = this.withCsrf(this.agent.delete(normalized));
    }
    const res = await req;
    return { status: res.status, body: res.body };
  }
}

export function matchesExpected(actual: number, expected: string): boolean {
  if (actual === -1) {
    return false;
  }
  const normalized = expected.trim();
  if (normalized === 'allow') {
    return actual >= 200 && actual < 300;
  }
  if (/^\d{3}$/.test(normalized)) {
    return actual === Number(normalized);
  }
  const alts = normalized.split('/').map(part => part.trim());
  if (alts.every(part => /^\d{3}$/.test(part))) {
    return alts.includes(String(actual));
  }
  if (normalized.startsWith('4')) {
    return actual >= 400 && actual < 500;
  }
  return false;
}

export function recordResult(
  rows: MatrixResultRow[],
  postman: PostmanCall[],
  input: Omit<MatrixResultRow, 'pass'> & {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: Record<string, unknown>;
  }
) {
  const pass = matchesExpected(input.actual, input.expected);
  rows.push({
    route: input.route,
    runStatus: input.runStatus,
    role: input.role,
    expected: input.expected,
    actual: input.actual,
    pass,
    note: input.note,
  });
  postman.push({
    name: `${input.role} ${input.method} ${input.route} (${input.runStatus})`,
    method: input.method,
    path: input.route,
    body: input.body,
    role: input.role,
  });
  return pass;
}