import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { Logger, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Server, Socket } from 'socket.io';
import { RealtimeService } from './realtime.service';
import { WsJwtGuard, WsAuthenticatedUser } from './realtime.guard';

type AuthenticatedSocket = Socket & { user: WsAuthenticatedUser };

/**
 * Roles permitted to originate company-wide, server-authoritative broadcasts
 * (announcements) over the socket. A plain EMPLOYEE must never be able to forge
 * these. Mirrors the RBAC used on the announcement HTTP routes.
 */
const ANNOUNCEMENT_BROADCAST_ROLES = new Set([
  'SUPER_ADMIN',
  'ADMIN',
  'HR_ADMIN',
  'HR_MANAGER',
]);

/**
 * Mutable allowlist of permitted browser origins for the WebSocket handshake.
 * Populated synchronously from CORS_ORIGINS by the gateway constructor before
 * any connection is handled. The decorator-level CORS callback below reads this
 * holder and FAILS CLOSED: an origin is allowed only if it is explicitly
 * present. This prevents Cross-Site WebSocket Hijacking — the previous default
 * reflected ANY origin together with `credentials: true`.
 */
const corsAllowlist: { origins: Set<string> } = { origins: new Set<string>() };

function parseCorsOrigins(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
}

@WebSocketGateway({
  cors: {
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void
    ) => {
      // Non-browser clients (native apps, server-to-server) send no Origin
      // header and are not subject to CSWSH; allow them through.
      if (!origin) {
        callback(null, true);
        return;
      }
      // Default deny: only origins explicitly configured via CORS_ORIGINS are
      // permitted. An empty/undetermined allowlist rejects all browser origins.
      callback(null, corsAllowlist.origins.has(origin));
    },
    credentials: true,
  },
  namespace: '/',
  transports: ['websocket', 'polling'],
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly realtimeService: RealtimeService,
    private readonly wsGuard: WsJwtGuard,
    private readonly configService: ConfigService
  ) {
    // Resolve the CORS allowlist synchronously at construction so the
    // decorator-level origin callback (which fails closed) has it available
    // before the first handshake is processed.
    const origins = parseCorsOrigins(this.configService.get<string>('CORS_ORIGINS'));
    corsAllowlist.origins = new Set(origins);
    if (origins.length === 0) {
      this.logger.warn(
        'CORS_ORIGINS is not configured for the realtime gateway; all browser WebSocket origins will be rejected (fail closed).'
      );
    }
  }

  afterInit(server: Server): void {
    if (!this.realtimeService.isEnabled()) {
      this.logger.warn(
        'Realtime module is disabled (REALTIME_ENABLED != true). WebSocket connections will be rejected.'
      );
      return;
    }

    // Re-resolve CORS from environment and refresh the fail-closed allowlist
    // (already seeded in the constructor) so the engine-level CORS stays
    // consistent with the decorator-level origin callback.
    const corsOrigins = parseCorsOrigins(this.configService.get<string>('CORS_ORIGINS'));
    corsAllowlist.origins = new Set(corsOrigins);

    const engineOptions = server?.engine?.opts;
    if (engineOptions) {
      // Apply the same fail-closed origin policy at the engine level. Browser
      // origins are allowed only when present in the allowlist; clients with no
      // Origin header (native/server-to-server) are permitted.
      engineOptions.cors = {
        origin: (
          origin: string | undefined,
          callback: (err: Error | null, allow?: boolean) => void
        ) => {
          if (!origin) {
            callback(null, true);
            return;
          }
          callback(null, corsAllowlist.origins.has(origin));
        },
        credentials: true,
      };

      // Configure ping interval/timeout
      const pingInterval = this.parseIntConfig('REALTIME_PING_INTERVAL', 25000);
      const pingTimeout = this.parseIntConfig('REALTIME_PING_TIMEOUT', 20000);

      engineOptions.pingInterval = pingInterval;
      engineOptions.pingTimeout = pingTimeout;

      this.logger.log(
        `Realtime WebSocket gateway initialized (pingInterval: ${pingInterval}ms, pingTimeout: ${pingTimeout}ms, allowedOrigins: ${corsOrigins.length})`
      );
    } else {
      this.logger.warn('Realtime WebSocket engine options were unavailable during initialization.');
    }

    // Register server with the service for cross-module emission
    this.realtimeService.setServer(server);
  }

  async handleConnection(client: Socket): Promise<void> {
    if (!this.realtimeService.isEnabled()) {
      client.disconnect(true);
      return;
    }

    try {
      const user = await this.wsGuard.authenticateSocket(client);

      if (!user) {
        this.logger.warn(
          `WebSocket connection rejected: authentication failed (socket: ${client.id})`
        );
        client.emit('error', { message: 'Authentication failed' });
        client.disconnect(true);
        return;
      }

      // Enforce max connections per user
      const maxConnections = this.realtimeService.getMaxConnectionsPerUser();
      const currentConnections = this.realtimeService.getUserConnectionCount(user.id);
      if (currentConnections >= maxConnections) {
        this.logger.warn(
          `WebSocket connection rejected: user ${user.id} exceeded max connections (${maxConnections})`
        );
        client.emit('error', { message: 'Maximum connections exceeded' });
        client.disconnect(true);
        return;
      }

      // Attach user to socket
      (client as AuthenticatedSocket).user = user;

      // Join user-specific room
      await client.join(`user:${user.id}`);

      // Join company room
      if (user.companyId) {
        await client.join(`company:${user.companyId}`);
      }

      // Join department room
      if (user.departmentId) {
        await client.join(`department:${user.departmentId}`);
      }

      // Track connection
      this.realtimeService.trackConnection(user.id, client.id, user.companyId);

      // Broadcast presence update to company
      if (user.companyId) {
        this.realtimeService.emitToCompany(user.companyId, 'presence:update', {
          userId: user.id,
          status: 'online',
          timestamp: new Date().toISOString(),
        });
      }

      this.logger.log(
        `User ${user.id} connected (socket: ${client.id}, company: ${user.companyId ?? 'none'})`
      );
    } catch (error) {
      this.logger.warn(
        `WebSocket connection error: ${error instanceof Error ? error.message : String(error)}`
      );
      client.emit('error', { message: 'Connection error' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    const user = (client as AuthenticatedSocket).user;

    if (user) {
      this.realtimeService.trackDisconnection(client.id, user.companyId);

      // If user has no more connections, broadcast offline status
      if (!this.realtimeService.isUserOnline(user.id) && user.companyId) {
        this.realtimeService.emitToCompany(user.companyId, 'presence:update', {
          userId: user.id,
          status: 'offline',
          timestamp: new Date().toISOString(),
        });
      }

      this.logger.log(`User ${user.id} disconnected (socket: ${client.id})`);
    } else {
      this.logger.debug(`Unauthenticated socket disconnected: ${client.id}`);
    }
  }

  // ─── Event Handlers ──────────────────────────────────────────

  // NOTE: `notifications:new`, `leave:status-changed`, `approval:pending`,
  // `livechat:typing`, and `livechat:read` are SERVER-AUTHORITATIVE events.
  // They are emitted only from the trusted server side (via
  // RealtimeService.emitToUser without a senderCompanyId) after the relevant DB
  // write + ownership/RBAC check in the owning module (e.g. LiveChatService,
  // which resolves the legitimate counterpart from the chatbot conversation /
  // handoff). Inbound client handlers for these were removed: a client must
  // never be able to originate a forged notification, a fake "leave APPROVED"
  // status change, a spoofed pending-approval event, or a forged typing/read
  // receipt to an arbitrary same-company user it names via recipientId.

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('announcements:new')
  handleNewAnnouncement(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { announcement: Record<string, unknown> }
  ): void {
    const user = client.user;
    if (!user.companyId || !data?.announcement) {
      throw new WsException('Invalid announcement payload');
    }

    // Company-wide announcements are server-authoritative: only privileged
    // HR/admin roles may originate them. A plain EMPLOYEE must not be able to
    // forge a broadcast to the whole company room.
    this.assertCanBroadcastAnnouncement(user);

    this.realtimeService.emitToCompany(user.companyId, 'announcements:new', {
      ...data.announcement,
      publishedBy: user.id,
      timestamp: new Date().toISOString(),
    });
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('announcements:updated')
  handleAnnouncementUpdate(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { announcement: Record<string, unknown> }
  ): void {
    const user = client.user;
    if (!user.companyId || !data?.announcement) {
      throw new WsException('Invalid announcement update payload');
    }

    // Same RBAC gate as announcements:new — clients cannot forge updates.
    this.assertCanBroadcastAnnouncement(user);

    this.realtimeService.emitToCompany(user.companyId, 'announcements:updated', {
      ...data.announcement,
      updatedBy: user.id,
      timestamp: new Date().toISOString(),
    });
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('attendance:checked-in')
  handleAttendanceCheckIn(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { attendance: Record<string, unknown> }
  ): void {
    const user = client.user;
    if (!data?.attendance) {
      throw new WsException('Invalid attendance payload');
    }

    // Broadcast to department if available, otherwise company
    if (user.departmentId) {
      this.realtimeService.emitToDepartment(user.departmentId, 'attendance:checked-in', {
        ...data.attendance,
        userId: user.id,
        timestamp: new Date().toISOString(),
      });
    } else if (user.companyId) {
      this.realtimeService.emitToCompany(user.companyId, 'attendance:checked-in', {
        ...data.attendance,
        userId: user.id,
        timestamp: new Date().toISOString(),
      });
    }
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('messages:new')
  handleNewMessage(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { recipientId?: string; roomId?: string; message: Record<string, unknown> }
  ): void {
    if (!data?.message) {
      throw new WsException('Invalid message payload');
    }

    const enrichedMessage = {
      ...data.message,
      senderId: client.user.id,
      timestamp: new Date().toISOString(),
    };

    if (data.recipientId) {
      // Direct message — scoped to a same-company recipient to prevent
      // cross-tenant message spoofing.
      this.realtimeService.emitToUser(
        data.recipientId,
        'messages:new',
        enrichedMessage,
        client.user.companyId
      );
      // Also emit back to sender for confirmation (always same company as self)
      this.realtimeService.emitToUser(
        client.user.id,
        'messages:new',
        enrichedMessage,
        client.user.companyId
      );
    } else if (data.roomId) {
      // Group/room message — only allow broadcasting to a room the sender is
      // actually a member of (prevents pushing into arbitrary rooms).
      if (!client.rooms.has(data.roomId)) {
        throw new WsException('Not authorized for this room');
      }
      this.realtimeService.emitToRoom(data.roomId, 'messages:new', enrichedMessage);
    } else {
      throw new WsException('Message must specify recipientId or roomId');
    }
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('presence:update')
  handlePresenceUpdate(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() data: { status: string }
  ): void {
    const user = client.user;
    if (!data?.status) {
      throw new WsException('Invalid presence payload');
    }

    if (user.companyId) {
      this.realtimeService.emitToCompany(user.companyId, 'presence:update', {
        userId: user.id,
        status: data.status,
        timestamp: new Date().toISOString(),
      });
    }
  }

  @UseGuards(WsJwtGuard)
  @SubscribeMessage('ping')
  handlePing(@ConnectedSocket() client: AuthenticatedSocket): {
    event: string;
    data: { timestamp: string };
  } {
    return {
      event: 'pong',
      data: { timestamp: new Date().toISOString() },
    };
  }

  // ─── Live Chat Events ────────────────────────────────────────

  // NOTE: `livechat:typing` and `livechat:read` are SERVER-AUTHORITATIVE (see
  // the note above). Their previous inbound handlers accepted a client-supplied
  // `recipientId` and emitted to that user with only a same-company check,
  // letting any authenticated employee push a forged typing indicator / read
  // receipt to an arbitrary colleague in their tenant. They have been removed;
  // the live-chat module emits these to the verified counterpart (the assigned
  // agent or the conversation owner) it resolves from the handoff itself.

  // ─── Helpers ──────────────────────────────────────────────────

  /**
   * Throws unless the socket user holds a role permitted to originate
   * company-wide announcement broadcasts. Super-admins always pass.
   */
  private assertCanBroadcastAnnouncement(user: WsAuthenticatedUser): void {
    if (user.isSuperAdmin) {
      return;
    }
    const roleCode = (user.roleCode ?? '').trim().toUpperCase();
    if (!ANNOUNCEMENT_BROADCAST_ROLES.has(roleCode)) {
      throw new WsException('Not authorized to broadcast announcements');
    }
  }

  private parseIntConfig(key: string, defaultValue: number): number {
    const raw = this.configService.get<string>(key);
    if (!raw) {
      return defaultValue;
    }
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
  }
}
