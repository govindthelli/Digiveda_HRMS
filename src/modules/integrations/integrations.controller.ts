import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { IntegrationsService } from './integrations.service';
import { CreateIntegrationDto, FilterIntegrationDto, UpdateIntegrationDto } from './dto';

@ApiTags('Integration Hub')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN')
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrationsService: IntegrationsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new integration configuration' })
  create(
    @Body() createIntegrationDto: CreateIntegrationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.integrationsService.create(createIntegrationDto, user);
  }

  @Get()
  @ApiOperation({ summary: 'List integrations with filters' })
  findAll(@Query() filters: FilterIntegrationDto, @CurrentUser() user: AuthenticatedUser) {
    return this.integrationsService.findAll(filters, user);
  }

  @Get('providers')
  @ApiOperation({ summary: 'List all available integration providers' })
  getProviders() {
    return this.integrationsService.getAvailableProviders();
  }

  @Get('categories')
  @ApiOperation({ summary: 'List all integration categories' })
  getCategories() {
    return this.integrationsService.getCategories();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get integration details by ID' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.integrationsService.findOne(id, user);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an integration configuration' })
  update(
    @Param('id') id: string,
    @Body() updateIntegrationDto: UpdateIntegrationDto,
    @CurrentUser() user: AuthenticatedUser
  ) {
    return this.integrationsService.update(id, updateIntegrationDto, user);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an integration configuration' })
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.integrationsService.remove(id, user);
  }

  @Post(':id/test')
  @ApiOperation({ summary: 'Test integration connection' })
  testConnection(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.integrationsService.testConnection(id, user);
  }

  @Post(':id/sync')
  @ApiOperation({ summary: 'Trigger a manual sync for the integration' })
  triggerSync(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.integrationsService.triggerSync(id, user);
  }

  @Get(':id/sync-logs')
  @ApiOperation({ summary: 'Get sync log history for an integration' })
  getSyncLogs(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limit?: string
  ) {
    return this.integrationsService.getSyncLogs(id, limit ? Number(limit) : undefined, user);
  }

  @Post(':id/toggle')
  @ApiOperation({ summary: 'Toggle active status of an integration' })
  toggleActive(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.integrationsService.toggleActive(id, user);
  }

  @Get(':id/health')
  @ApiOperation({ summary: 'Get health status of an integration' })
  getHealthStatus(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.integrationsService.getHealthStatus(id, user);
  }
}
