import http from 'k6/http';
import { check, group, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const COMPANY_ID = __ENV.COMPANY_ID || '91111111-1111-4111-8111-111111111111';
const EMPLOYEE_ID = __ENV.EMPLOYEE_ID || '9aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ONBOARDING_ID = __ENV.ONBOARDING_ID || '9ddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ONBOARDING_TASK_ID = __ENV.ONBOARDING_TASK_ID || '9eeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const ONBOARDING_DOCUMENT_ID =
  __ENV.ONBOARDING_DOCUMENT_ID || '9fffffff-ffff-4fff-8fff-ffffffffffff';
const ONBOARDING_FORM_ID = __ENV.ONBOARDING_FORM_ID || 'a2222222-2222-4222-8222-222222222222';
const PROJECT_ID = __ENV.PROJECT_ID || 'a5555555-5555-4555-8555-555555555555';
const ADMIN_EMAIL = __ENV.ADMIN_EMAIL || 'e2e.hr.admin@local.hrms.test';
const EMPLOYEE_EMAIL = __ENV.EMPLOYEE_EMAIL || 'e2e.employee@local.hrms.test';
const PASSWORD = __ENV.PASSWORD || 'LiveE2ePassword123!';
const TEST_PROFILE = (__ENV.TEST_PROFILE || 'baseline').toLowerCase();
const CURRENT_YEAR = Number(__ENV.YEAR || 2026);
const CURRENT_MONTH = Number(__ENV.MONTH || 3);
const REPORT_DATE = __ENV.REPORT_DATE || '2026-03-12';
const PERIOD_START = __ENV.PERIOD_START || '2026-03-01';
const PERIOD_END = __ENV.PERIOD_END || '2026-03-31';
const PAYROLL_WAGE_FLOORS = __ENV.PAYROLL_WAGE_FLOORS || '{"Karnataka":15000,"DEFAULT":14000}';

function buildOptions(profile) {
  const thresholds = {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500'],
  };

  switch (profile) {
    case 'soak':
      return {
        scenarios: {
          soak: {
            executor: 'constant-vus',
            vus: Number(__ENV.VUS || 10),
            duration: __ENV.DURATION || '15m',
            gracefulStop: '30s',
          },
        },
        thresholds,
      };
    case 'stress':
      return {
        scenarios: {
          stress: {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [
              { duration: '1m', target: Number(__ENV.STRESS_TARGET_VUS || 20) },
              { duration: '3m', target: Number(__ENV.STRESS_PEAK_VUS || 50) },
              { duration: '1m', target: 0 },
            ],
            gracefulRampDown: '30s',
          },
        },
        thresholds,
      };
    case 'spike':
      return {
        scenarios: {
          spike: {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [
              { duration: '15s', target: Number(__ENV.BASELINE_VUS || 5) },
              { duration: '30s', target: Number(__ENV.SPIKE_TARGET_VUS || 75) },
              { duration: '45s', target: Number(__ENV.BASELINE_VUS || 5) },
              { duration: '15s', target: 0 },
            ],
            gracefulRampDown: '15s',
          },
        },
        thresholds,
      };
    default:
      return {
        vus: Number(__ENV.VUS || 10),
        duration: __ENV.DURATION || '30s',
        thresholds,
      };
  }
}

export const options = buildOptions(TEST_PROFILE);

function parseJson(response) {
  try {
    return response.json();
  } catch (error) {
    return null;
  }
}

function readCsrfToken(response) {
  const payload = parseJson(response);
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  if (payload.csrfToken) {
    return payload.csrfToken;
  }

  if (payload.data && typeof payload.data === 'object' && payload.data.csrfToken) {
    return payload.data.csrfToken;
  }

  return null;
}

function readSetCookieHeader(response) {
  return response.headers['Set-Cookie'] || response.headers['set-cookie'] || [];
}

function extractCookiePairs(setCookieHeader) {
  const headerValues = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return headerValues
    .flatMap(value => String(value || '').split(/,(?=[^;,\s]+=)/))
    .map(cookie => cookie.split(';')[0].trim())
    .filter(Boolean);
}

function mergeCookiePairs(...cookieLists) {
  const cookies = {};
  for (const cookieList of cookieLists) {
    for (const cookiePair of cookieList) {
      const separatorIndex = cookiePair.indexOf('=');
      if (separatorIndex <= 0) {
        continue;
      }
      const name = cookiePair.slice(0, separatorIndex).trim();
      const value = cookiePair.slice(separatorIndex + 1).trim();
      if (!name) {
        continue;
      }
      cookies[name] = value;
    }
  }

  return Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

function stateChangingHeaders(csrfToken) {
  const headers = {
    'Content-Type': 'application/json',
    'x-active-company-id': COMPANY_ID,
  };

  if (csrfToken) {
    headers['x-csrf-token'] = csrfToken;
  }

  return headers;
}

function createSession(email) {
  const jar = new http.CookieJar();
  const csrfResponse = http.get(`${BASE_URL}/api/v1/auth/csrf-token`, { jar });
  const csrfToken = readCsrfToken(csrfResponse);
  const csrfCookies = extractCookiePairs(readSetCookieHeader(csrfResponse));

  check(csrfResponse, {
    'csrf token returns 200': r => r.status === 200,
    'csrf token endpoint stays readable': () => csrfToken === null || Boolean(csrfToken),
  });

  const loginResponse = http.post(
    `${BASE_URL}/api/v1/auth/login`,
    JSON.stringify({ email, password: PASSWORD }),
    {
      headers: {
        ...stateChangingHeaders(csrfToken),
        ...(csrfCookies.length > 0 ? { Cookie: mergeCookiePairs(csrfCookies) } : {}),
      },
      jar,
    }
  );
  const loginCookies = extractCookiePairs(readSetCookieHeader(loginResponse));

  check(loginResponse, {
    'login returns 200': r => r.status === 200,
    'login response time < 1200ms': r => r.timings.duration < 1200,
  });

  return {
    cookieHeader: mergeCookiePairs(csrfCookies, loginCookies),
    csrfToken,
  };
}

function authGet(path, session, checksMap) {
  const response = http.get(`${BASE_URL}${path}`, {
    headers: {
      'x-active-company-id': COMPANY_ID,
      ...(session.cookieHeader ? { Cookie: session.cookieHeader } : {}),
    },
  });
  if (response.status !== 200) {
    console.error(
      `GET ${path} -> ${response.status} :: ${String(response.body || '').slice(0, 200)}`
    );
  }
  check(response, checksMap);
  return response;
}

function authPut(path, payload, session, checksMap) {
  const response = http.put(`${BASE_URL}${path}`, JSON.stringify(payload), {
    headers: {
      ...stateChangingHeaders(session.csrfToken),
      ...(session.cookieHeader ? { Cookie: session.cookieHeader } : {}),
    },
  });
  if (response.status !== 200) {
    console.error(
      `PUT ${path} -> ${response.status} :: ${String(response.body || '').slice(0, 200)}`
    );
  }
  check(response, checksMap);
  return response;
}

function authPatch(path, payload, session, checksMap) {
  const response = http.patch(`${BASE_URL}${path}`, JSON.stringify(payload), {
    headers: {
      ...stateChangingHeaders(session.csrfToken),
      ...(session.cookieHeader ? { Cookie: session.cookieHeader } : {}),
    },
  });
  if (response.status !== 200) {
    console.error(
      `PATCH ${path} -> ${response.status} :: ${String(response.body || '').slice(0, 200)}`
    );
  }
  check(response, checksMap);
  return response;
}

function authPost(path, payload, session, checksMap) {
  const response = http.post(`${BASE_URL}${path}`, JSON.stringify(payload), {
    headers: {
      ...stateChangingHeaders(session.csrfToken),
      ...(session.cookieHeader ? { Cookie: session.cookieHeader } : {}),
    },
  });
  if (response.status >= 400) {
    console.error(
      `POST ${path} -> ${response.status} :: ${String(response.body || '').slice(0, 200)}`
    );
  }
  check(response, checksMap);
  return response;
}

function authDelete(path, session, checksMap) {
  const response = http.del(`${BASE_URL}${path}`, null, {
    headers: {
      ...stateChangingHeaders(session.csrfToken),
      ...(session.cookieHeader ? { Cookie: session.cookieHeader } : {}),
    },
  });
  if (response.status >= 400) {
    console.error(
      `DELETE ${path} -> ${response.status} :: ${String(response.body || '').slice(0, 200)}`
    );
  }
  check(response, checksMap);
  return response;
}

export default function () {
  const employeeSession = createSession(EMPLOYEE_EMAIL);
  const adminSession = createSession(ADMIN_EMAIL);

  group('health baseline', () => {
    const liveResponse = http.get(`${BASE_URL}/api/v1/health/live`);
    check(liveResponse, {
      'live returns 200': r => r.status === 200,
      'live response time < 300ms': r => r.timings.duration < 300,
    });

    const readyResponse = http.get(`${BASE_URL}/api/v1/health/ready`);
    check(readyResponse, {
      'ready returns 200': r => r.status === 200,
      'ready response time < 500ms': r => r.timings.duration < 500,
    });
  });

  group('employee onboarding business flow', () => {
    authGet('/api/v1/auth/me', employeeSession, {
      'employee profile returns 200': r => r.status === 200,
      'employee profile response time < 800ms': r => r.timings.duration < 800,
    });
    authGet(`/api/v1/onboarding/employee/${EMPLOYEE_ID}`, employeeSession, {
      'employee onboarding returns 200': r => r.status === 200,
      'employee onboarding response time < 900ms': r => r.timings.duration < 900,
    });
    authPut(
      `/api/v1/onboarding/${ONBOARDING_ID}/tasks/${ONBOARDING_TASK_ID}`,
      { status: 'COMPLETED' },
      employeeSession,
      {
        'employee task update returns 200': r => r.status === 200,
        'employee task update response time < 900ms': r => r.timings.duration < 900,
      }
    );
    authGet(`/api/v1/projects/dashboard/summary?companyId=${COMPANY_ID}`, employeeSession, {
      'employee project dashboard returns 200': r => r.status === 200,
      'employee project dashboard response time < 900ms': r => r.timings.duration < 900,
    });
  });

  group('admin business analytics flow', () => {
    authGet('/api/v1/auth/me', adminSession, {
      'admin profile returns 200': r => r.status === 200,
      'admin profile response time < 800ms': r => r.timings.duration < 800,
    });
    authGet(`/api/v1/onboarding/dashboard/stats?companyId=${COMPANY_ID}`, adminSession, {
      'admin onboarding stats returns 200': r => r.status === 200,
      'admin onboarding stats response time < 900ms': r => r.timings.duration < 900,
    });
    authGet(`/api/v1/onboarding?companyId=${COMPANY_ID}&limit=10`, adminSession, {
      'admin onboarding list returns 200': r => r.status === 200,
      'admin onboarding list response time < 900ms': r => r.timings.duration < 900,
    });
    authPatch(
      `/api/v1/onboarding/${ONBOARDING_ID}/documents/${ONBOARDING_DOCUMENT_ID}/verify`,
      {
        verified: true,
        remarks: 'k6 verified the onboarding document',
      },
      adminSession,
      {
        'admin document verify returns 200': r => r.status === 200,
        'admin document verify response time < 900ms': r => r.timings.duration < 900,
      }
    );
    authPatch(
      `/api/v1/onboarding/${ONBOARDING_ID}/forms/${ONBOARDING_FORM_ID}/approve`,
      {
        isApproved: true,
        remarks: 'k6 approved the onboarding form',
      },
      adminSession,
      {
        'admin form approve returns 200': r => r.status === 200,
        'admin form approve response time < 900ms': r => r.timings.duration < 900,
      }
    );

    authGet(`/api/v1/projects/dashboard/summary?companyId=${COMPANY_ID}`, adminSession, {
      'project dashboard returns 200': r => r.status === 200,
      'project dashboard response time < 900ms': r => r.timings.duration < 900,
    });
    authGet(`/api/v1/projects/${PROJECT_ID}/tracking`, adminSession, {
      'project tracking returns 200': r => r.status === 200,
      'project tracking response time < 900ms': r => r.timings.duration < 900,
    });
    authGet(
      `/api/v1/projects/reports/project-time-analysis?companyId=${COMPANY_ID}`,
      adminSession,
      {
        'project time analysis returns 200': r => r.status === 200,
        'project time analysis response time < 1200ms': r => r.timings.duration < 1200,
      }
    );
    authGet(`/api/v1/projects/reports/resource-utilization?companyId=${COMPANY_ID}`, adminSession, {
      'resource utilization returns 200': r => r.status === 200,
      'resource utilization response time < 1200ms': r => r.timings.duration < 1200,
    });
    authGet(`/api/v1/projects/reports/billing?companyId=${COMPANY_ID}`, adminSession, {
      'billing report returns 200': r => r.status === 200,
      'billing report response time < 1200ms': r => r.timings.duration < 1200,
    });
    authGet(`/api/v1/benefits/dashboard?companyId=${COMPANY_ID}`, adminSession, {
      'benefits dashboard returns 200': r => r.status === 200,
      'benefits dashboard response time < 900ms': r => r.timings.duration < 900,
    });
    authGet(`/api/v1/benefits/plans?companyId=${COMPANY_ID}`, adminSession, {
      'benefit plans returns 200': r => r.status === 200,
      'benefit plans response time < 900ms': r => r.timings.duration < 900,
    });
    authGet(`/api/v1/benefits/enrollments?companyId=${COMPANY_ID}`, adminSession, {
      'benefit enrollments returns 200': r => r.status === 200,
      'benefit enrollments response time < 900ms': r => r.timings.duration < 900,
    });
  });

  group('leave and attendance coverage flow', () => {
    authGet(`/api/v1/leaves/my-leaves`, employeeSession, {
      'employee leaves returns 200': r => r.status === 200,
      'employee leaves response time < 900ms': r => r.timings.duration < 900,
    });
    authGet(`/api/v1/leaves/balance?year=${CURRENT_YEAR}`, employeeSession, {
      'employee leave balance returns 200': r => r.status === 200,
      'employee leave balance response time < 900ms': r => r.timings.duration < 900,
    });
    authGet(
      `/api/v1/leaves/calendar/personal?startDate=${PERIOD_START}&endDate=${PERIOD_END}`,
      employeeSession,
      {
        'employee leave calendar returns 200': r => r.status === 200,
        'employee leave calendar response time < 1000ms': r => r.timings.duration < 1000,
      }
    );
    authGet(`/api/v1/leaves/types?companyId=${COMPANY_ID}`, adminSession, {
      'leave types returns 200': r => r.status === 200,
      'leave types response time < 900ms': r => r.timings.duration < 900,
    });
    authGet(
      `/api/v1/leaves/reports/balance?companyId=${COMPANY_ID}&year=${CURRENT_YEAR}`,
      adminSession,
      {
        'leave balance report returns 200': r => r.status === 200,
        'leave balance report response time < 1200ms': r => r.timings.duration < 1200,
      }
    );
    authGet(`/api/v1/attendance/today/${EMPLOYEE_ID}`, employeeSession, {
      'attendance today returns 200': r => r.status === 200,
      'attendance today response time < 800ms': r => r.timings.duration < 800,
    });
    authGet(
      `/api/v1/attendance/history/${EMPLOYEE_ID}?startDate=${PERIOD_START}&endDate=${PERIOD_END}`,
      employeeSession,
      {
        'attendance history returns 200': r => r.status === 200,
        'attendance history response time < 1000ms': r => r.timings.duration < 1000,
      }
    );
    authGet(
      `/api/v1/attendance/monthly-summary/${EMPLOYEE_ID}?year=${CURRENT_YEAR}&month=${CURRENT_MONTH}`,
      employeeSession,
      {
        'attendance monthly summary returns 200': r => r.status === 200,
        'attendance monthly summary response time < 900ms': r => r.timings.duration < 900,
      }
    );
    authGet(`/api/v1/attendance/report?companyId=${COMPANY_ID}&date=${REPORT_DATE}`, adminSession, {
      'attendance report returns 200': r => r.status === 200,
      'attendance report response time < 1100ms': r => r.timings.duration < 1100,
    });
    authGet(
      `/api/v1/attendance/standard-report/company/${COMPANY_ID}?reportType=DAILY_ATTENDANCE&startDate=${PERIOD_START}&endDate=${PERIOD_END}`,
      adminSession,
      {
        'attendance standard report returns 200': r => r.status === 200,
        'attendance standard report response time < 1200ms': r => r.timings.duration < 1200,
      }
    );
    authGet(
      `/api/v1/attendance/analytics-detailed/company/${COMPANY_ID}?startDate=${PERIOD_START}&endDate=${PERIOD_END}`,
      adminSession,
      {
        'attendance analytics returns 200': r => r.status === 200,
        'attendance analytics response time < 1200ms': r => r.timings.duration < 1200,
      }
    );
  });

  group('payroll coverage flow', () => {
    const payrollRunsResponse = authGet(
      `/api/v1/payroll/runs?companyId=${COMPANY_ID}&year=${CURRENT_YEAR}`,
      adminSession,
      {
        'payroll runs returns 200': r => r.status === 200,
        'payroll runs response time < 1000ms': r => r.timings.duration < 1000,
      }
    );
    const payrollRuns = parseJson(payrollRunsResponse);
    const payrollRunId = Array.isArray(payrollRuns) && payrollRuns[0] ? payrollRuns[0].id : null;

    authGet(`/api/v1/payroll/gratuity-liability-report?companyId=${COMPANY_ID}`, adminSession, {
      'gratuity report returns 200': r => r.status === 200,
      'gratuity report response time < 1200ms': r => r.timings.duration < 1200,
    });
    authGet(`/api/v1/payroll/my-payslips?year=${CURRENT_YEAR}`, employeeSession, {
      'my payslips returns 200': r => r.status === 200,
      'my payslips response time < 1000ms': r => r.timings.duration < 1000,
    });
    authGet(`/api/v1/payroll/employee/${EMPLOYEE_ID}/statutory-profile`, adminSession, {
      'statutory profile returns 200 or 404': r => r.status === 200 || r.status === 404,
      'statutory profile response time < 1000ms': r => r.timings.duration < 1000,
    });

    if (payrollRunId) {
      authGet(`/api/v1/payroll/runs/${payrollRunId}`, adminSession, {
        'payroll run detail returns 200': r => r.status === 200,
        'payroll run detail response time < 1000ms': r => r.timings.duration < 1000,
      });
      authGet(`/api/v1/payroll/runs/${payrollRunId}/exceptions`, adminSession, {
        'payroll exceptions returns 200': r => r.status === 200,
        'payroll exceptions response time < 1000ms': r => r.timings.duration < 1000,
      });
      authGet(
        `/api/v1/payroll/runs/${payrollRunId}/minimum-wage-check?floors=${encodeURIComponent(PAYROLL_WAGE_FLOORS)}`,
        adminSession,
        {
          'minimum wage check returns 200': r => r.status === 200,
          'minimum wage check response time < 1200ms': r => r.timings.duration < 1200,
        }
      );
    }
  });

  group('employee crud coverage flow', () => {
    authGet(`/api/v1/employees?companyId=${COMPANY_ID}&page=1&limit=10`, adminSession, {
      'employee list returns 200': r => r.status === 200,
      'employee list response time < 1000ms': r => r.timings.duration < 1000,
    });

    const uniqueSuffix = `${__VU}-${__ITER}-${Date.now()}`;
    const createResponse = authPost(
      '/api/v1/employees',
      {
        companyId: COMPANY_ID,
        firstName: 'K6',
        lastName: `Load ${uniqueSuffix}`,
        personalEmail: `k6.employee.${uniqueSuffix}@local.hrms.test`,
        mobilePersonal: `+1555${String(__VU).padStart(2, '0')}${String(__ITER % 100000).padStart(5, '0')}`,
        dateOfJoining: `${REPORT_DATE}T00:00:00.000Z`,
      },
      adminSession,
      {
        'employee create returns 201': r => r.status === 201,
      }
    );

    const createdEmployee = parseJson(createResponse);
    check(createdEmployee, {
      'employee create response contains id': employee => Boolean(employee && employee.id),
    });

    if (createdEmployee && createdEmployee.id) {
      authGet(`/api/v1/employees/${createdEmployee.id}`, adminSession, {
        'employee detail returns 200': r => r.status === 200,
        'employee detail response time < 900ms': r => r.timings.duration < 900,
      });
      authPatch(
        `/api/v1/employees/${createdEmployee.id}`,
        {
          bio: `k6 updated employee profile ${uniqueSuffix}`,
          mobilePersonal: `+1666${String(__VU).padStart(2, '0')}${String(__ITER % 100000).padStart(5, '0')}`,
        },
        adminSession,
        {
          'employee update returns 200': r => r.status === 200,
          'employee update response time < 1000ms': r => r.timings.duration < 1000,
        }
      );
      authDelete(`/api/v1/employees/${createdEmployee.id}`, adminSession, {
        'employee delete returns 200': r => r.status === 200,
        'employee delete response time < 1000ms': r => r.timings.duration < 1000,
      });
    }
  });

  sleep(1);
}
