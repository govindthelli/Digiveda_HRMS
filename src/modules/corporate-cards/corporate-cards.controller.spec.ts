import { CorporateCardsController } from './corporate-cards.controller';

describe('CorporateCardsController', () => {
  let controller: CorporateCardsController;

  const service = {
    createCard: jest.fn(),
    findAllCards: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new CorporateCardsController(service as any);
  });

  it('creates a corporate card using the authenticated employee actor', async () => {
    service.createCard.mockResolvedValue({ id: 'card-1' });
    const user = {
      role: { code: 'FINANCE_ADMIN' },
      employee: { id: 'emp-1' },
    } as any;

    const result = await controller.createCard({ cardholderId: 'emp-2' } as any, user);

    expect(service.createCard).toHaveBeenCalledWith({ cardholderId: 'emp-2' }, 'emp-1', {
      employeeId: 'emp-1',
      roleCode: 'FINANCE_ADMIN',
      companyId: null,
    });
    expect(result).toEqual({ id: 'card-1' });
  });

  it('passes list filters and actor scope to the service', async () => {
    service.findAllCards.mockResolvedValue({ data: [], total: 0 });
    const user = {
      id: 'user-1',
      role: { code: 'HR_ADMIN' },
      employee: { id: 'emp-1', companyId: 'company-1' },
      companyId: 'company-1',
    } as any;

    await controller.findCards('emp-2', 'ACTIVE', 'visa', 0 as any, 25 as any, user);

    expect(service.findAllCards).toHaveBeenCalledWith(
      {
        cardholderId: 'emp-2',
        status: 'ACTIVE',
        search: 'visa',
        skip: 0,
        take: 25,
      },
      expect.objectContaining({
        employeeId: 'emp-1',
        roleCode: 'HR_ADMIN',
        companyId: 'company-1',
      })
    );
  });
});
