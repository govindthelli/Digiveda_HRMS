import { ValidationPipe, type ArgumentMetadata } from '@nestjs/common';
import { PaginationDto } from '../dto/pagination.dto';
import { FilterWebhookDto } from '../../modules/webhooks/dto/filter-webhook.dto';
import { EmployeeFilterDto } from '../../modules/employees/dto/employee-filter.dto';
import { CreateEmployeeDocumentDto } from '../../modules/employees/dto/employee-records.dto';

/**
 * Guards finding F047 (CWE-1287). The global ValidationPipe runs with
 * `enableImplicitConversion: false`, so coercion of request strings into
 * numbers/booleans/dates must come from EXPLICIT @Type/@Transform decorators on
 * each DTO field. This suite constructs the pipe the same way and asserts that
 * representative query/body DTOs still produce the correct RUNTIME types. If a
 * coercion transformer is dropped, these assertions fail (number stays a string,
 * boolean filter never coerces, date stays a string), catching the regression.
 */
describe('ValidationPipe explicit coercion (enableImplicitConversion: false)', () => {
  const pipe = new ValidationPipe({
    transform: true,
    transformOptions: { enableImplicitConversion: false },
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  const queryMeta = (metatype: ArgumentMetadata['metatype']): ArgumentMetadata => ({
    type: 'query',
    metatype,
    data: '',
  });

  it('coerces numeric pagination params (page/limit) from query strings', async () => {
    const result: PaginationDto = await pipe.transform(
      { page: '3', limit: '25' },
      queryMeta(PaginationDto)
    );

    expect(typeof result.page).toBe('number');
    expect(result.page).toBe(3);
    expect(typeof result.limit).toBe('number');
    expect(result.limit).toBe(25);
  });

  it('coerces a boolean query flag and numeric pagination on a filter DTO', async () => {
    const companyId = '550e8400-e29b-41d4-a716-446655440000';

    const enabled: FilterWebhookDto = await pipe.transform(
      { companyId, isActive: 'true', page: '2', limit: '10' },
      queryMeta(FilterWebhookDto)
    );
    expect(typeof enabled.isActive).toBe('boolean');
    expect(enabled.isActive).toBe(true);
    expect(typeof enabled.page).toBe('number');
    expect(enabled.page).toBe(2);
    expect(typeof enabled.limit).toBe('number');
    expect(enabled.limit).toBe(10);

    const disabled: FilterWebhookDto = await pipe.transform(
      { companyId, isActive: 'false' },
      queryMeta(FilterWebhookDto)
    );
    expect(typeof disabled.isActive).toBe('boolean');
    // "false" must NOT collapse to true (the failure mode of @Type(() => Boolean)).
    expect(disabled.isActive).toBe(false);
  });

  it('coerces a newly-decorated boolean query flag (EmployeeFilterDto.isActive)', async () => {
    const truthy: EmployeeFilterDto = await pipe.transform(
      { isActive: 'true' },
      queryMeta(EmployeeFilterDto)
    );
    expect(typeof truthy.isActive).toBe('boolean');
    expect(truthy.isActive).toBe(true);

    const falsy: EmployeeFilterDto = await pipe.transform(
      { isActive: 'false' },
      queryMeta(EmployeeFilterDto)
    );
    expect(typeof falsy.isActive).toBe('boolean');
    expect(falsy.isActive).toBe(false);
  });

  it('coerces @IsDate() fields from ISO strings into Date instances', async () => {
    const result: CreateEmployeeDocumentDto = await pipe.transform(
      {
        documentType: 'OTHER',
        documentName: 'Passport',
        issuedDate: '2024-01-15T00:00:00.000Z',
        expiryDate: '2030-01-15T00:00:00.000Z',
      },
      // Body DTO, but the metatype-driven coercion is identical; assert the Date type.
      { type: 'body', metatype: CreateEmployeeDocumentDto, data: '' }
    );

    expect(result.issuedDate).toBeInstanceOf(Date);
    expect(result.issuedDate?.toISOString()).toBe('2024-01-15T00:00:00.000Z');
    expect(result.expiryDate).toBeInstanceOf(Date);
    expect(result.expiryDate?.toISOString()).toBe('2030-01-15T00:00:00.000Z');
  });
});
