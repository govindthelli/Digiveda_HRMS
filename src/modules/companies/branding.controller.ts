import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { BypassTenantIsolation } from '../../common/decorators/tenant-context.decorator';
import { CompaniesService } from './companies.service';

@ApiTags('Branding')
@Controller('companies/branding')
export class BrandingController {
  constructor(private readonly companiesService: CompaniesService) {}

  @Public()
  @Get('by-host')
  @ApiOperation({
    summary: 'Resolve white-label branding for a verified custom domain (public, pre-login)',
  })
  @ApiQuery({ name: 'host', required: true })
  getBrandingByHost(@Query('host') host?: string) {
    return this.companiesService.getBrandingByHost(host || '');
  }

  @Public()
  @BypassTenantIsolation()
  @Get('by-company/:id')
  @ApiOperation({
    summary: 'Resolve public app-shell branding and localization by company id',
  })
  getBrandingByCompany(@Param('id') id: string) {
    return this.companiesService.getPublicBrandingByCompanyId(id);
  }
}
