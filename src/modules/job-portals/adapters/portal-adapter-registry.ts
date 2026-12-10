import { Injectable } from '@nestjs/common';
import { PortalAdapter, PortalCode } from './portal-adapter.interface';
import { LinkedInFeedAdapter } from './linkedin-feed.adapter';
import { SandboxPortalAdapter } from './sandbox-portal.adapter';
import { ZwayamAmplifyAdapter } from './zwayam-amplify.adapter';

@Injectable()
export class PortalAdapterRegistry {
  private readonly adapters: Map<string, PortalAdapter>;

  constructor(
    sandbox: SandboxPortalAdapter,
    linkedIn: LinkedInFeedAdapter,
    zwayam: ZwayamAmplifyAdapter
  ) {
    this.adapters = new Map<string, PortalAdapter>([
      [sandbox.portalCode, sandbox],
      [linkedIn.portalCode, linkedIn],
      [zwayam.portalCode, zwayam],
    ]);
  }

  get(provider: PortalCode | string): PortalAdapter {
    const key = String(provider || '')
      .trim()
      .toUpperCase();
    const adapter = this.adapters.get(key);
    if (!adapter) {
      throw new Error(`Unknown job portal provider: ${key || '(empty)'}`);
    }
    return adapter;
  }
}
