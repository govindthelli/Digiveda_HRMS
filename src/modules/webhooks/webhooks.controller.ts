import {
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
  BadRequestException,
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
import { WebhooksService } from './webhooks.service';
import { CreateWebhookDto, UpdateWebhookDto, FilterWebhookDto, TriggerWebhookDto } from './dto';

@ApiTags('Webhooks')
@ApiBearerAuth('JWT-auth')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new webhook endpoint' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Webhook endpoint created successfully' })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'Invalid input data' })
  @ApiResponse({ status: HttpStatus.CONFLICT, description: 'Webhook endpoint already exists' })
  create(@Body() createWebhookDto: CreateWebhookDto) {
    return this.webhooksService.create(createWebhookDto);
  }

  @Get()
  @ApiOperation({ summary: 'List all webhook endpoints with filters' })
  @ApiResponse({ status: HttpStatus.OK, description: 'List of webhook endpoints' })
  findAll(@Query() filters: FilterWebhookDto) {
    return this.webhooksService.findAll(filters);
  }

  @Get('events')
  @ApiOperation({ summary: 'Get all available webhook event types' })
  @ApiResponse({ status: HttpStatus.OK, description: 'List of all webhook event types' })
  getEventTypes() {
    return this.webhooksService.getEventTypes();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get webhook endpoint details by ID' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhook endpoint details' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  findOne(@Param('id') id: string) {
    return this.webhooksService.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a webhook endpoint' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhook endpoint updated successfully' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  update(@Param('id') id: string, @Body() updateWebhookDto: UpdateWebhookDto) {
    return this.webhooksService.update(id, updateWebhookDto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a webhook endpoint' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'Webhook endpoint deleted successfully',
  })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  remove(@Param('id') id: string) {
    return this.webhooksService.remove(id);
  }

  @Post(':id/test')
  @ApiOperation({ summary: 'Test a webhook endpoint by sending a test payload' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhook test completed' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  testWebhook(@Param('id') id: string) {
    return this.webhooksService.testWebhook(id);
  }

  // NOTE: Static/literal routes MUST be declared before parameterized routes.
  // `events/trigger` would otherwise be shadowed by `:id/trigger` (id='events').
  @Post('events/trigger')
  @ApiOperation({ summary: 'Trigger webhooks for a specific event type across all endpoints' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhooks triggered successfully' })
  triggerEvent(@Body() triggerDto: TriggerWebhookDto) {
    return this.webhooksService.triggerEventGlobally(triggerDto);
  }

  @Post(':id/trigger')
  @ApiOperation({ summary: 'Manually trigger a webhook with custom payload' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhook triggered successfully' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  triggerWebhook(@Param('id') id: string, @Body() triggerDto: TriggerWebhookDto) {
    return this.webhooksService.triggerWebhook(id, triggerDto);
  }

  @Post(':id/toggle')
  @ApiOperation({ summary: 'Toggle webhook endpoint active status' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhook endpoint status toggled' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  toggleActive(@Param('id') id: string) {
    return this.webhooksService.toggleActive(id);
  }

  @Post(':id/rotate-secret')
  @ApiOperation({ summary: 'Rotate webhook signing secret' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhook secret rotated' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  rotateSecret(@Param('id') id: string) {
    return this.webhooksService.rotateSecret(id);
  }

  @Get(':id/deliveries')
  @ApiOperation({ summary: 'Get webhook delivery history' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Limit deliveries (default: 50)',
  })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhook delivery history' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  getDeliveries(@Param('id') id: string, @Query('limit') limit?: string) {
    const numLimit = limit === undefined ? 50 : Number(limit);
    if (!Number.isInteger(numLimit) || numLimit < 1 || numLimit > 100) {
      throw new BadRequestException('limit must be an integer between 1 and 100');
    }
    return this.webhooksService.getDeliveries(id, numLimit);
  }

  @Post(':id/deliveries/:deliveryId/retry')
  @ApiOperation({ summary: 'Retry a failed webhook delivery' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiParam({ name: 'deliveryId', description: 'Delivery ID to retry' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Delivery retried' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Delivery not found' })
  retryDelivery(@Param('id') id: string, @Param('deliveryId') deliveryId: string) {
    return this.webhooksService.retryDelivery(id, deliveryId);
  }

  @Get(':id/stats')
  @ApiOperation({ summary: 'Get webhook statistics (success rate, failures, etc.)' })
  @ApiParam({ name: 'id', description: 'Webhook endpoint ID' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Webhook statistics' })
  @ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'Webhook endpoint not found' })
  getStats(@Param('id') id: string) {
    return this.webhooksService.getStats(id);
  }
}
