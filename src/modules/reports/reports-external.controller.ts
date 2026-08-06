import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RunReportDto } from './dto';
import { ReportsService } from './reports.service';
import { ReportsApiAuthGuard } from './reports-api-auth.guard';
import { ApiClientAuthIdentity } from '../api-platform/api-platform.service';
import { AllowAnyAuthenticated } from '../../common/decorators';

type ReportsApiRequest = {
  apiAuth: ApiClientAuthIdentity;
};

@ApiTags('Reports External API')
@Controller('reports/external')
@UseGuards(ReportsApiAuthGuard)
export class ReportsExternalController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get(':id')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get external report metadata for API clients' })
  getReportSummary(@Param('id') id: string, @Req() request: ReportsApiRequest) {
    return this.reportsService.getExternalReportSummary(id, request.apiAuth);
  }

  @Post(':id/export')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Run and export a public/system report via API client authentication' })
  exportReport(
    @Param('id') id: string,
    @Body() dto: RunReportDto,
    @Req() request: ReportsApiRequest
  ) {
    return this.reportsService.runReportForApiClient(id, dto, request.apiAuth);
  }
}
