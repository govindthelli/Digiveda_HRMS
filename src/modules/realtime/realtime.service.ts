import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Server } from 'socket.io';

/**
 * RealtimeService provides an injectable interface for other modules to emit
 * Socket.io events without coupling to the gateway directly.
 *
 * Usage from any NestJS service:
 *   this.realtimeService.emitToUser(userId, 'notifications:new', payload);
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private server: Server | null = null;

  /** Map of userId -> Set<socketId> for tracking online users */
  private readonly connectedUsers = new Map<string, Set<string>>();

  /** Map of socketId -> userId for reverse lookup */
  private readonly socketUserMap = new Map<string, string>();

  /** Map of companyId -> Set<userId> for company-level online tracking */
  private readonly companyOnlineUsers = new Map<string, Set<string>>();

  /** Map of userId -> companyId for same-company authorization checks on direct emits */
  private readonly userCompany = new Map<string, string | null>();

  private readonly enabled: boolean;

  constructor(private readonly configService: ConfigService) {
    const rawEnabled = this.configService.get<string>('REALTIME_ENABLED');
    this.enabled = rawEnabled?.toLowerCase() === 'true';
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Called by the gateway to register the Socket.io server instance.
   */
  setServer(server: Server): void {
    this.server = server;
    this.logger.log('Socket.io server instance registered with RealtimeService');
  }

  /**
   * Track a user connection.
   */
  trackConnection(userId: string, socketId: string, companyId: string | null): void {
    // Track user -> sockets
    if (!this.connectedUsers.has(userId)) {
      this.connectedUsers.set(userId, new Set());
    }
    this.connectedUsers.get(userId)!.add(socketId);

    // Track socket -> user
    this.socketUserMap.set(socketId, userId);

    // Track user -> company for same-company authorization on direct emits
    this.userCompany.set(userId, companyId);

    // Track company online users
    if (companyId) {
      if (!this.companyOnlineUsers.has(companyId)) {
        this.companyOnlineUsers.set(companyId, new Set());
      }
      this.companyOnlineUsers.get(companyId)!.add(userId);
    }

    this.logger.debug(
      `User ${userId} connected (socket: ${socketId}). Total connections: ${this.connectedUsers.get(userId)?.size ?? 0}`
    );
  }

  /**
   * Track a user disconnection.
   */
  trackDisconnection(socketId: string, companyId: string | null): void {
    const userId = this.socketUserMap.get(socketId);
    if (!userId) {
      return;
    }

    this.socketUserMap.delete(socketId);

    const userSockets = this.connectedUsers.get(userId);
    if (userSockets) {
      userSockets.delete(socketId);
      if (userSockets.size === 0) {
        this.connectedUsers.delete(userId);
        this.userCompany.delete(userId);

        // Remove from company tracking only when user has zero connections
        if (companyId) {
          const companyUsers = this.companyOnlineUsers.get(companyId);
          if (companyUsers) {
            companyUsers.delete(userId);
            if (companyUsers.size === 0) {
              this.companyOnlineUsers.delete(companyId);
            }
          }
        }
      }
    }

    this.logger.debug(
      `User ${userId} disconnected (socket: ${socketId}). Remaining connections: ${this.connectedUsers.get(userId)?.size ?? 0}`
    );
  }

  /**
   * Emit an event to a specific user (all their connected sockets).
   *
   * When `senderCompanyId` is provided (i.e. the emit originates from a
   * client-supplied recipient id), the target's tracked company must match the
   * sender's company. This prevents cross-tenant event spoofing / IDOR where an
   * authenticated user pushes forged events to a user in another company.
   * Trusted server-side callers omit `senderCompanyId` and are not restricted.
   */
  emitToUser(userId: string, event: string, data: unknown, senderCompanyId?: string | null): void {
    if (!this.enabled || !this.server) {
      return;
    }

    if (senderCompanyId !== undefined && !this.isSameCompanyTarget(userId, senderCompanyId)) {
      this.logger.warn(
        `Blocked cross-company emit of "${event}" to user:${userId} from company:${senderCompanyId ?? 'none'}`
      );
      return;
    }

    this.server.to(`user:${userId}`).emit(event, data);
    this.logger.debug(`Emitted "${event}" to user:${userId}`);
  }

  /**
   * Returns true when the target user's tracked company matches the sender's
   * company. Unknown (offline / untracked) targets are treated as not matching
   * because their company cannot be verified; the underlying room is empty in
   * that case so the emit would be a no-op anyway.
   */
  isSameCompanyTarget(userId: string, senderCompanyId: string | null): boolean {
    if (!this.userCompany.has(userId)) {
      return false;
    }
    return this.userCompany.get(userId) === senderCompanyId;
  }

  /**
   * Emit an event to all users in a company.
   */
  emitToCompany(companyId: string, event: string, data: unknown): void {
    if (!this.enabled || !this.server) {
      return;
    }

    this.server.to(`company:${companyId}`).emit(event, data);
    this.logger.debug(`Emitted "${event}" to company:${companyId}`);
  }

  /**
   * Emit an event to all users in a department.
   */
  emitToDepartment(departmentId: string, event: string, data: unknown): void {
    if (!this.enabled || !this.server) {
      return;
    }

    this.server.to(`department:${departmentId}`).emit(event, data);
    this.logger.debug(`Emitted "${event}" to department:${departmentId}`);
  }

  /**
   * Emit an event to a specific room.
   */
  emitToRoom(room: string, event: string, data: unknown): void {
    if (!this.enabled || !this.server) {
      return;
    }

    this.server.to(room).emit(event, data);
    this.logger.debug(`Emitted "${event}" to room:${room}`);
  }

  /**
   * Get the list of currently online user IDs for a given company.
   */
  getOnlineUsers(companyId: string): string[] {
    const users = this.companyOnlineUsers.get(companyId);
    return users ? Array.from(users) : [];
  }

  /**
   * Check if a specific user is currently online.
   */
  isUserOnline(userId: string): boolean {
    const sockets = this.connectedUsers.get(userId);
    return !!sockets && sockets.size > 0;
  }

  /**
   * Get the number of active socket connections for a user.
   */
  getUserConnectionCount(userId: string): number {
    return this.connectedUsers.get(userId)?.size ?? 0;
  }

  /**
   * Get the maximum allowed connections per user from configuration.
   */
  getMaxConnectionsPerUser(): number {
    const raw = this.configService.get<string>('REALTIME_MAX_CONNECTIONS_PER_USER');
    const parsed = raw ? parseInt(raw, 10) : 5;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 5;
  }
}
