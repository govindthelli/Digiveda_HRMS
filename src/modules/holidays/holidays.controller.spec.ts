import { HolidaysController } from './holidays.controller';
import { HolidaysService } from './holidays.service';

describe('HolidaysController', () => {
  let controller: HolidaysController;
  let service: jest.Mocked<HolidaysService>;
  let prisma: any;

  beforeEach(() => {
    service = {
      create: jest.fn(),
      bulkCreate: jest.fn(),
      importHolidays: jest.fn(),
      findAll: jest.fn(),
      findUpcoming: jest.fn(),
      selectOptionalHoliday: jest.fn(),
      findById: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    } as any;

    prisma = {
      employee: {
        findFirst: jest.fn(),
      },
    };

    controller = new HolidaysController(service, prisma);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should create holiday', async () => {
    const dto = { name: 'New Year', date: new Date('2024-01-01') } as any;
    service.create.mockResolvedValue({ id: 'holiday-1', ...dto });

    const result = await controller.create(dto);

    expect(service.create).toHaveBeenCalledWith(dto);
    expect(result.id).toBe('holiday-1');
  });

  it('should bulk create holidays', async () => {
    const holidays = [{ name: 'Holiday 1' }, { name: 'Holiday 2' }] as any[];
    service.bulkCreate.mockResolvedValue({ count: 2 });

    const result = await controller.bulkCreate(holidays);

    expect(service.bulkCreate).toHaveBeenCalledWith(holidays);
    expect(result.count).toBe(2);
  });

  it('should find all holidays', async () => {
    service.findAll.mockResolvedValue([]);

    await controller.findAll('company-1', 2024, 'loc-1');

    expect(service.findAll).toHaveBeenCalledWith('company-1', 2024, 'loc-1');
  });

  it('should find upcoming holidays', async () => {
    service.findUpcoming.mockResolvedValue([]);

    await controller.findUpcoming('company-1', 'loc-1', 5);

    expect(service.findUpcoming).toHaveBeenCalledWith('company-1', 'loc-1', 5);
  });

  it('should find holiday by id', async () => {
    service.findById.mockResolvedValue({ id: 'holiday-1', name: 'New Year' });

    const result = await controller.findById('holiday-1');

    expect(service.findById).toHaveBeenCalledWith('holiday-1');
    expect(result.id).toBe('holiday-1');
  });

  it('should update holiday', async () => {
    const dto = { name: 'Updated Holiday' } as any;
    service.update.mockResolvedValue({ id: 'holiday-1', ...dto });

    await controller.update('holiday-1', dto);

    expect(service.update).toHaveBeenCalledWith('holiday-1', dto);
  });

  it('should delete holiday', async () => {
    service.delete.mockResolvedValue({ success: true });

    await controller.delete('holiday-1');

    expect(service.delete).toHaveBeenCalledWith('holiday-1');
  });
});
