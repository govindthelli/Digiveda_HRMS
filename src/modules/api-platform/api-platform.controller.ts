import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ApiPlatformService } from './api-platform.service';
import { CreateApiKeyDto, UpdateApiKeyDto, FilterApiKeyDto } from './dto';

@ApiTags('API Platform')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN')
@Controller('api-platform')
export class ApiPlatformController {
  constructor(private readonly apiPlatformService: ApiPlatformService) {}

  private parseBoundedInteger(
    value: string | undefined,
    options: {
      defaultValue: number;
      min: number;
      max: number;
      fieldName: string;
    }
  ) {
    if (!value || value.trim().length === 0) {
      return options.defaultValue;
    }

    const parsed = Number.parseInt(value, 10);
    if (!Number.isInteger(parsed)) {
      throw new BadRequestException(`${options.fieldName} must be an integer`);
    }
    if (parsed < options.min || parsed > options.max) {
      throw new BadRequestException(
        `${options.fieldName} must be between ${options.min} and ${options.max}`
      );
    }

    return parsed;
  }

  // ==================== API Key Management ====================

  @Post('keys')
  @ApiOperation({ summary: 'Create a new API key' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'API key created successfully. The key is returned only once.',
  })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'Invalid input data' })
  create(@Body() createApiKeyDto: CreateApiKeyDto) {
    return this.apiPlatformService.createKey(createApiKeyDto);
  }

  @Get('keys')
  @ApiOperation({ summary: 'List all API keys with filters' })
  @ApiResponse({ status: HttpStatus.OK, description: 'List of API keys (without sensitive data)' })
  findAll(@Query() filters: FilterApiKeyDto) {
    return this.apiPlatformService.findAll(filters);
  }

  @Get('keys/:id')
  @ApiOperation({ summary: 'Get API key details by ID' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'API key details (without sensitive key)' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  findOne(@Param('id') id: string) {
    return this.apiPlatformService.findOne(id);
  }

  @Patch('keys/:id')
  @ApiOperation({ summary: 'Update an API key' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'API key updated successfully' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  update(@Param('id') id: string, @Body() updateApiKeyDto: UpdateApiKeyDto) {
    return this.apiPlatformService.update(id, updateApiKeyDto);
  }

  @Delete('keys/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an API key (revoke)' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'API key revoked successfully' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  remove(@Param('id') id: string) {
    return this.apiPlatformService.remove(id);
  }

  @Post('keys/:id/rotate')
  @ApiOperation({ summary: 'Rotate an API key (generate new key, invalidate old)' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'New API key generated. Old key is invalidated.',
  })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  rotateKey(@Param('id') id: string) {
    return this.apiPlatformService.rotateKey(id);
  }

  @Post('keys/:id/toggle')
  @ApiOperation({ summary: 'Toggle API key active status' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'API key status toggled' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  toggleActive(@Param('id') id: string) {
    return this.apiPlatformService.toggleActive(id);
  }

  // ==================== Rotation Policy ====================

  @Get('keys/rotation-status')
  @ApiOperation({ summary: 'Get API key rotation policy status for all keys' })
  @ApiQuery({
    name: 'companyId',
    required: true,
    type: String,
    description: 'Company ID to check key rotation status for',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Key rotation status with health indicators per key',
  })
  getKeyRotationStatus(@Query('companyId') companyId: string) {
    if (!companyId?.trim()) {
      throw new BadRequestException('companyId query parameter is required');
    }
    return this.apiPlatformService.getKeyRotationStatus(companyId.trim());
  }

  // ==================== Usage & Analytics ====================

  @Get('keys/:id/usage')
  @ApiOperation({ summary: 'Get API key usage statistics' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiQuery({
    name: 'days',
    required: false,
    type: Number,
    description: 'Number of days to analyze (default: 30)',
  })
  @ApiResponse({ status: HttpStatus.OK, description: 'API key usage statistics' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  getUsageStats(@Param('id') id: string, @Query('days') days?: string) {
    const numDays = this.parseBoundedInteger(days, {
      defaultValue: 30,
      min: 1,
      max: 365,
      fieldName: 'days',
    });
    return this.apiPlatformService.getUsageStats(id, numDays);
  }

  @Get('keys/:id/usage-logs')
  @ApiOperation({ summary: 'Get API key usage logs' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Limit logs (default: 100)',
  })
  @ApiResponse({ status: HttpStatus.OK, description: 'API key usage logs' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  getUsageLogs(@Param('id') id: string, @Query('limit') limit?: string) {
    const numLimit = this.parseBoundedInteger(limit, {
      defaultValue: 100,
      min: 1,
      max: 100,
      fieldName: 'limit',
    });
    return this.apiPlatformService.getUsageLogs(id, numLimit);
  }

  // ==================== Scopes & Permissions ====================

  @Get('scopes')
  @ApiOperation({ summary: 'Get all available API scopes' })
  @ApiResponse({ status: HttpStatus.OK, description: 'List of all available scopes' })
  getAvailableScopes() {
    return this.apiPlatformService.getAvailableScopes();
  }

  @Get('sandbox/environment')
  @ApiOperation({ summary: 'Get sandbox environment metadata and endpoints' })
  @ApiQuery({ name: 'companyId', required: false, type: String })
  @ApiResponse({ status: HttpStatus.OK, description: 'Sandbox environment metadata' })
  getSandboxEnvironment(@Query('companyId') companyId?: string) {
    return this.apiPlatformService.getSandboxEnvironment(companyId);
  }

  // ==================== Rate Limiting ====================

  @Get('keys/:id/rate-limit-status')
  @ApiOperation({ summary: 'Check current rate limit status for an API key' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Rate limit status' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  getRateLimitStatus(@Param('id') id: string) {
    return this.apiPlatformService.getRateLimitStatus(id);
  }

  @Post('keys/:id/reset-rate-limit')
  @ApiOperation({ summary: 'Reset rate limit counter for an API key (admin only)' })
  @ApiParam({ name: 'id', description: 'API key ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Rate limit counter reset' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'API key not found' })
  resetRateLimit(@Param('id') id: string) {
    return this.apiPlatformService.resetRateLimit(id);
  }
}
