import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { CreateCompanyDto } from './dto/create-company.dto';
import { UpdateCompanyDto } from './dto/update-company.dto';

describe('CompaniesController', () => {
  let controller: CompaniesController;
  let service: jest.Mocked<CompaniesService>;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      getSettings: jest.fn(),
      updateSettings: jest.fn(),
    } as any;

    controller = new CompaniesController(service);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('create', () => {
    it('should create a new company', async () => {
      const dto: CreateCompanyDto = {
        name: 'Test Company',
        code: 'TEST001',
        email: 'test@company.com',
        currency: 'USD',
      } as any;
      const expected = { id: 'company-1', ...dto };
      service.create.mockResolvedValue(expected);

      const result = await controller.create(dto);

      expect(service.create).toHaveBeenCalledWith(dto);
      expect(result).toEqual(expected);
    });

    it('should handle duplicate company code error', async () => {
      const dto: CreateCompanyDto = { code: 'DUPLICATE' } as any;
      service.create.mockRejectedValue(new Error('Company code already exists'));

      await expect(controller.create(dto)).rejects.toThrow('Company code already exists');
    });
  });

  describe('findAll', () => {
    it('should return all companies', async () => {
      const expected = [
        { id: 'company-1', name: 'Company A' },
        { id: 'company-2', name: 'Company B' },
      ];
      service.findAll.mockResolvedValue(expected);

      const result = await controller.findAll();

      expect(service.findAll).toHaveBeenCalledWith(false);
      expect(result).toEqual(expected);
    });
  });

  describe('findOne', () => {
    it('should return a company by id', async () => {
      const companyId = 'company-1';
      const expected = { id: companyId, name: 'Test Company' };
      service.findOne.mockResolvedValue(expected);

      const result = await controller.findOne(companyId);

      expect(service.findOne).toHaveBeenCalledWith(companyId);
      expect(result).toEqual(expected);
    });

    it('should handle company not found', async () => {
      service.findOne.mockRejectedValue(new Error('Company not found'));

      await expect(controller.findOne('invalid-id')).rejects.toThrow('Company not found');
    });
  });

  describe('update', () => {
    it('should update a company', async () => {
      const companyId = 'company-1';
      const dto: UpdateCompanyDto = { name: 'Updated Company' };
      const expected = { id: companyId, name: 'Updated Company' };
      service.update.mockResolvedValue(expected);

      const result = await controller.update(companyId, dto);

      expect(service.update).toHaveBeenCalledWith(companyId, dto);
      expect(result).toEqual(expected);
    });
  });

  describe('remove', () => {
    it('should delete a company', async () => {
      const companyId = 'company-1';
      const expected = { message: 'Company deleted successfully' };
      service.remove.mockResolvedValue(expected);

      const result = await controller.remove(companyId);

      expect(service.remove).toHaveBeenCalledWith(companyId);
      expect(result).toEqual(expected);
    });
  });

  describe('getSettings', () => {
    it('should return company settings', async () => {
      const companyId = 'company-1';
      const expected = { workingDays: 5, timezone: 'UTC' };
      service.getSettings.mockResolvedValue(expected);

      const result = await controller.getSettings(companyId);

      expect(service.getSettings).toHaveBeenCalledWith(companyId);
      expect(result).toEqual(expected);
    });
  });

  describe('updateSettings', () => {
    it('should update company settings', async () => {
      const companyId = 'company-1';
      const settings = { workingDays: 6, timezone: 'Asia/Kolkata' };
      const expected = { message: 'Settings updated successfully' };
      service.updateSettings.mockResolvedValue(expected);

      const result = await controller.updateSettings(companyId, settings);

      expect(service.updateSettings).toHaveBeenCalledWith(companyId, settings);
      expect(result).toEqual(expected);
    });
  });
});
