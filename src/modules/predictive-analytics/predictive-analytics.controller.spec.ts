import { PredictiveAnalyticsController } from './predictive-analytics.controller';

describe('PredictiveAnalyticsController', () => {
  let controller: PredictiveAnalyticsController;
  const user = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  } as any;

  const service = {
    runAttritionPrediction: jest.fn(),
    getAttritionPredictions: jest.fn(),
    getAttritionSummary: jest.fn(),
    acknowledgePrediction: jest.fn(),
    runWorkforceForecast: jest.fn(),
    getWorkforceForecasts: jest.fn(),
    getPerformanceTrajectory: jest.fn(),
    getAbsenteeismPatterns: jest.fn(),
    getEarlyWarningAlerts: jest.fn(),
    getPerformancePredictions: jest.fn(),
    getWorkforcePlanningInsights: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new PredictiveAnalyticsController(service as any);
  });

  it('runs attrition prediction for company', async () => {
    service.runAttritionPrediction.mockResolvedValue({ totalAnalyzed: 20 });

    const result = await controller.runAttritionPrediction('company-1', user);

    expect(service.runAttritionPrediction).toHaveBeenCalledWith('company-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(result).toEqual({ totalAnalyzed: 20 });
  });

  it('acknowledges prediction with acting user id', async () => {
    service.acknowledgePrediction.mockResolvedValue({ id: 'prediction-1', isAcknowledged: true });

    const result = await controller.acknowledgePrediction(
      'prediction-1',
      { actionTaken: 'Retention discussion completed' } as any,
      user
    );

    expect(service.acknowledgePrediction).toHaveBeenCalledWith(
      'prediction-1',
      expect.objectContaining({ actionTaken: 'Retention discussion completed' }),
      { employeeId: 'emp-1', companyId: 'company-1', roleCode: 'HR_ADMIN' }
    );
    expect(result).toEqual({ id: 'prediction-1', isAcknowledged: true });
  });

  it('gets workforce forecasts with optional department filter', async () => {
    service.getWorkforceForecasts.mockResolvedValue([]);

    await controller.getWorkforceForecasts('company-1', user, 'dept-1');

    expect(service.getWorkforceForecasts).toHaveBeenCalledWith(
      'company-1',
      {
        employeeId: 'emp-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      },
      'dept-1'
    );
  });

  it('returns early warnings, performance predictions and workforce insights', async () => {
    service.getEarlyWarningAlerts.mockResolvedValue({ totalAlerts: 2 });
    service.getPerformancePredictions.mockResolvedValue({ totalAnalyzed: 10 });
    service.getWorkforcePlanningInsights.mockResolvedValue({ period: 'Q+1' });

    const alerts = await controller.getEarlyWarningAlerts('company-1', user);
    const performance = await controller.getPerformancePredictions('company-1', user);
    const workforce = await controller.getWorkforcePlanningInsights('company-1', user);

    expect(service.getEarlyWarningAlerts).toHaveBeenCalledWith('company-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(service.getPerformancePredictions).toHaveBeenCalledWith('company-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(service.getWorkforcePlanningInsights).toHaveBeenCalledWith('company-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(alerts.totalAlerts).toBe(2);
    expect(performance.totalAnalyzed).toBe(10);
    expect(workforce.period).toBe('Q+1');
  });
});
