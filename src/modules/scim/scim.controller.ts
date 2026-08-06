import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { ApiClientAuthIdentity } from '../api-platform/api-platform.service';
import { ScimAuthGuard } from './scim-auth.guard';
import {
  ScimBulkPayload,
  ScimGroupPayload,
  ScimPatchPayload,
  ScimService,
  ScimUserPayload,
} from './scim.service';

type ScimRequest = Request & {
  scimAuth?: ApiClientAuthIdentity;
};

type ScimResourceResponse = {
  meta?: {
    version?: string;
    location?: string;
  };
};

@ApiTags('SCIM')
@ApiBearerAuth('JWT-auth')
// SCIM authenticates exclusively via ScimAuthGuard (X-API-Key, hrms_oauth_ bearer, or
// raw API-key bearer). @Public() short-circuits the global JwtAuthGuard so it does not
// double-enforce a different `scim:*` scope on top of the `employees:*` scope checked
// here, and so raw-key bearer tokens are not rejected by passport-jwt before SCIM auth.
@Public()
@UseGuards(ScimAuthGuard)
@Controller('scim/v2')
export class ScimController {
  constructor(private readonly scimService: ScimService) {}

  @Get('ServiceProviderConfig')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Return SCIM service provider capabilities' })
  getServiceProviderConfig(@Req() request: ScimRequest) {
    return this.scimService.getServiceProviderConfig(this.resolveBaseUrl(request));
  }

  @Get('Schemas')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Return supported SCIM schemas' })
  getSchemas(@Req() request: ScimRequest) {
    return this.scimService.getSchemas(this.resolveBaseUrl(request));
  }

  @Get('ResourceTypes')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Return supported SCIM resource types' })
  getResourceTypes(@Req() request: ScimRequest) {
    return this.scimService.getResourceTypes(this.resolveBaseUrl(request));
  }

  @Get('Users')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'List SCIM users in the authenticated company scope' })
  listUsers(
    @Req() request: ScimRequest,
    @Query('startIndex') startIndex?: string,
    @Query('count') count?: string,
    @Query('filter') filter?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string
  ) {
    return this.scimService.listUsers(
      this.requireCompanyId(request),
      { startIndex, count, filter, sortBy, sortOrder },
      this.resolveBaseUrl(request)
    );
  }

  @Get('Users/:id')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Fetch a SCIM user by ID' })
  async getUser(
    @Req() request: ScimRequest,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response
  ) {
    const resource = await this.scimService.getUser(
      this.requireCompanyId(request),
      id,
      this.resolveBaseUrl(request)
    );
    this.applyResourceHeaders(response, resource);
    return resource;
  }

  @Post('Users')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Provision a SCIM user' })
  async createUser(
    @Req() request: ScimRequest,
    @Body() body: ScimUserPayload,
    @Res({ passthrough: true }) response: Response
  ) {
    const resource = await this.scimService.createUser(
      this.requireCompanyId(request),
      body,
      this.resolveBaseUrl(request)
    );
    this.applyResourceHeaders(response, resource);
    return resource;
  }

  @Put('Users/:id')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Replace a SCIM user resource' })
  replaceUser(
    @Req() request: ScimRequest,
    @Param('id') id: string,
    @Body() body: ScimUserPayload,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = this.scimService.replaceUser(
      this.requireCompanyId(request),
      id,
      body,
      this.resolveBaseUrl(request),
      ifMatch
    );
    return result.then(resource => {
      this.applyResourceHeaders(response, resource);
      return resource;
    });
  }

  @Patch('Users/:id')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Patch a SCIM user resource' })
  patchUser(
    @Req() request: ScimRequest,
    @Param('id') id: string,
    @Body() body: ScimPatchPayload,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = this.scimService.patchUser(
      this.requireCompanyId(request),
      id,
      body,
      this.resolveBaseUrl(request),
      ifMatch
    );
    return result.then(resource => {
      this.applyResourceHeaders(response, resource);
      return resource;
    });
  }

  @Delete('Users/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Deactivate a SCIM user' })
  async deleteUser(
    @Req() request: ScimRequest,
    @Param('id') id: string,
    @Headers('if-match') ifMatch?: string
  ) {
    await this.scimService.deleteUser(this.requireCompanyId(request), id, ifMatch);
    return undefined;
  }

  @Get('Groups')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'List SCIM groups in the authenticated company scope' })
  listGroups(
    @Req() request: ScimRequest,
    @Query('startIndex') startIndex?: string,
    @Query('count') count?: string,
    @Query('filter') filter?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string
  ) {
    return this.scimService.listGroups(
      this.requireCompanyId(request),
      { startIndex, count, filter, sortBy, sortOrder },
      this.resolveBaseUrl(request)
    );
  }

  @Get('Groups/:id')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Fetch a SCIM group by ID' })
  async getGroup(
    @Req() request: ScimRequest,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response
  ) {
    const resource = await this.scimService.getGroup(
      this.requireCompanyId(request),
      id,
      this.resolveBaseUrl(request)
    );
    this.applyResourceHeaders(response, resource);
    return resource;
  }

  @Post('Groups')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Provision a SCIM group' })
  async createGroup(
    @Req() request: ScimRequest,
    @Body() body: ScimGroupPayload,
    @Res({ passthrough: true }) response: Response
  ) {
    const resource = await this.scimService.createGroup(
      this.requireCompanyId(request),
      body,
      this.resolveBaseUrl(request)
    );
    this.applyResourceHeaders(response, resource);
    return resource;
  }

  @Put('Groups/:id')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Replace a SCIM group resource' })
  replaceGroup(
    @Req() request: ScimRequest,
    @Param('id') id: string,
    @Body() body: ScimGroupPayload,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = this.scimService.replaceGroup(
      this.requireCompanyId(request),
      id,
      body,
      this.resolveBaseUrl(request),
      ifMatch
    );
    return result.then(resource => {
      this.applyResourceHeaders(response, resource);
      return resource;
    });
  }

  @Patch('Groups/:id')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Patch a SCIM group resource' })
  patchGroup(
    @Req() request: ScimRequest,
    @Param('id') id: string,
    @Body() body: ScimPatchPayload,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = this.scimService.patchGroup(
      this.requireCompanyId(request),
      id,
      body,
      this.resolveBaseUrl(request),
      ifMatch
    );
    return result.then(resource => {
      this.applyResourceHeaders(response, resource);
      return resource;
    });
  }

  @Delete('Groups/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a SCIM group resource' })
  async deleteGroup(
    @Req() request: ScimRequest,
    @Param('id') id: string,
    @Headers('if-match') ifMatch?: string
  ) {
    await this.scimService.deleteGroup(this.requireCompanyId(request), id, ifMatch);
    return undefined;
  }

  @Post('Bulk')
  @Header('Content-Type', 'application/scim+json')
  @ApiOperation({ summary: 'Execute SCIM bulk operations' })
  bulk(@Req() request: ScimRequest, @Body() body: ScimBulkPayload) {
    return this.scimService.bulk(
      this.requireCompanyId(request),
      body,
      this.resolveBaseUrl(request)
    );
  }

  private requireCompanyId(request: ScimRequest) {
    const companyId = request.scimAuth?.companyId;
    if (!companyId) {
      throw new BadRequestException('SCIM API authentication did not provide a company scope');
    }
    return companyId;
  }

  private resolveBaseUrl(request: ScimRequest) {
    const protocol = request.protocol || 'https';
    const host = request.get?.('host') || 'localhost';
    return `${protocol}://${host}${request.baseUrl || '/api/scim/v2'}`;
  }

  private applyResourceHeaders(response: Response, resource: ScimResourceResponse) {
    const version = resource?.meta?.version;
    const location = resource?.meta?.location;
    if (version) {
      response.setHeader('ETag', version);
    }
    if (location) {
      response.setHeader('Location', location);
    }
  }
}
