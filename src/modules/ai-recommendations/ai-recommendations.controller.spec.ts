import { AiRecommendationsController } from './ai-recommendations.controller';

describe('AiRecommendationsController', () => {
  let controller: AiRecommendationsController;
  const user = {
    id: 'user-1',
    companyId: 'company-1',
    role: { code: 'HR_ADMIN' },
    employee: { id: 'emp-1', companyId: 'company-1' },
  } as any;

  const service = {
    generateForEmployee: jest.fn(),
    generateForCompany: jest.fn(),
    getForEmployee: jest.fn(),
    markAsViewed: jest.fn(),
    dismiss: jest.fn(),
    markAsActedUpon: jest.fn(),
    getRecommendationStats: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new AiRecommendationsController(service as any);
  });

  it('generates recommendations for employee', async () => {
    service.generateForEmployee.mockResolvedValue({ totalGenerated: 3 });

    const result = await controller.generateForEmployee('emp-1', 'company-1', user);

    expect(service.generateForEmployee).toHaveBeenCalledWith('emp-1', 'company-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(result).toEqual({ totalGenerated: 3 });
  });

  it('gets current user recommendations', async () => {
    service.getForEmployee.mockResolvedValue([{ id: 'rec-1' }]);

    const result = await controller.getMyRecommendations(user, { isViewed: false } as any);

    expect(service.getForEmployee).toHaveBeenCalledWith(
      'emp-1',
      expect.objectContaining({ isViewed: false }),
      {
        employeeId: 'emp-1',
        companyId: 'company-1',
        roleCode: 'HR_ADMIN',
      }
    );
    expect(result).toEqual([{ id: 'rec-1' }]);
  });

  it('marks recommendation lifecycle actions', async () => {
    service.markAsViewed.mockResolvedValue({ id: 'rec-1', isViewed: true });
    service.dismiss.mockResolvedValue({ id: 'rec-1', isDismissed: true });
    service.markAsActedUpon.mockResolvedValue({ id: 'rec-1', isActedUpon: true });

    const viewed = await controller.markAsViewed('rec-1', user);
    const dismissed = await controller.dismiss('rec-1', user);
    const acted = await controller.markAsActedUpon('rec-1', user);

    expect(service.markAsViewed).toHaveBeenCalledWith('rec-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(service.dismiss).toHaveBeenCalledWith('rec-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(service.markAsActedUpon).toHaveBeenCalledWith('rec-1', {
      employeeId: 'emp-1',
      companyId: 'company-1',
      roleCode: 'HR_ADMIN',
    });
    expect(viewed).toEqual(expect.objectContaining({ isViewed: true }));
    expect(dismissed).toEqual(expect.objectContaining({ isDismissed: true }));
    expect(acted).toEqual(expect.objectContaining({ isActedUpon: true }));
  });
});
