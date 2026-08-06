import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { WsException } from '@nestjs/websockets';
import { PrismaService } from '../../common/prisma';
import type { Socket } from 'socket.io';

export interface WsAuthenticatedUser {
  id: string;
  email: string;
  companyId: string | null;
  departmentId: string | null;
  sessionId: string;
  isSuperAdmin: boolean;
  roleCode: string | null;
}

interface JwtPayload {
  sub: string;
  email: string;
  roleId: string;
  companyId?: string | null;
  sid?: string;
}

@Injectable()
export class WsJwtGuard implements CanActivate {
  private readonly logger = new Logger(WsJwtGuard.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const client: Socket = context.switchToWs().getClient();

    // Fast path: the socket was already authenticated once at connection time
    // (RealtimeGateway.handleConnection attaches the resolved user to the
    // socket). Reusing it avoids re-verifying the JWT and issuing two Prisma
    // queries (refreshToken + user) on every inbound message — which does not
    // scale for high-frequency events (presence/typing/ping).
    const attachedUser = (client as Socket & { user?: WsAuthenticatedUser }).user;
    if (attachedUser) {
      return true;
    }

    // Fallback: socket has no attached user (e.g. guard used without
    // connection-time auth). Authenticate fully and attach the user.
    const token = this.extractToken(client);

    if (!token) {
      throw new WsException('Missing authentication token');
    }

    try {
      const payload = this.jwtService.verify<JwtPayload>(token, {
        secret: this.configService.get<string>('jwt.secret'),
      });

      if (!payload.sid) {
        throw new WsException('Session is no longer active');
      }

      const session = await this.prisma.refreshToken.findUnique({
        where: { id: payload.sid },
        select: {
          id: true,
          userId: true,
          isRevoked: true,
          expiresAt: true,
        },
      });

      if (
        !session ||
        session.userId !== payload.sub ||
        session.isRevoked ||
        session.expiresAt <= new Date()
      ) {
        throw new WsException('Session is no longer active');
      }

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          email: true,
          isActive: true,
          companyId: true,
          role: { select: { code: true } },
          employee: {
            select: {
              companyId: true,
              departmentId: true,
            },
          },
        },
      });

      if (!user || !user.isActive) {
        throw new WsException('User not found or inactive');
      }

      const authenticatedUser: WsAuthenticatedUser = {
        id: user.id,
        email: user.email,
        companyId: user.companyId ?? user.employee?.companyId ?? payload.companyId ?? null,
        departmentId: user.employee?.departmentId ?? null,
        sessionId: payload.sid,
        // Platform-global only (tenant-unbound). A tenant-bound SUPER_ADMIN must NOT get the
        // isolation-bypass flag (consistent with jwt.strategy); it still broadcasts via its role.
        isSuperAdmin:
          user.role?.code === 'SUPER_ADMIN' &&
          (user.companyId ?? user.employee?.companyId ?? payload.companyId ?? null) === null,
        roleCode: user.role?.code ?? null,
      };

      (client as Socket & { user: WsAuthenticatedUser }).user = authenticatedUser;

      return true;
    } catch (error) {
      if (error instanceof WsException) {
        throw error;
      }
      this.logger.warn(
        `WebSocket authentication failed: ${error instanceof Error ? error.message : String(error)}`
      );
      throw new WsException('Invalid authentication token');
    }
  }

  /**
   * Extracts JWT token from the WebSocket handshake.
   * Checks (in order): auth header in handshake, cookie, query param.
   */
  private extractToken(client: Socket): string | null {
    // 1. Check handshake auth object (socket.io-client sends auth: { token })
    const authToken = client.handshake?.auth?.token;
    if (typeof authToken === 'string' && authToken.length > 0) {
      return authToken;
    }

    // 2. Check Authorization header in handshake
    const authHeader = client.handshake?.headers?.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return authHeader.substring(7).trim() || null;
    }

    // 3. Check cookies (accessToken cookie set by auth flow)
    const cookieHeader = client.handshake?.headers?.cookie;
    if (typeof cookieHeader === 'string') {
      const match = cookieHeader.match(/(?:^|;\s*)accessToken=([^;]+)/);
      if (match?.[1]) {
        return match[1].trim() || null;
      }
    }

    return null;
  }

  /**
   * Static helper to authenticate a socket during the handshake phase (used by the gateway).
   * Returns the authenticated user or null.
   */
  async authenticateSocket(client: Socket): Promise<WsAuthenticatedUser | null> {
    const token = this.extractToken(client);
    if (!token) {
      return null;
    }

    try {
      const payload = this.jwtService.verify<JwtPayload>(token, {
        secret: this.configService.get<string>('jwt.secret'),
      });

      if (!payload.sid) {
        return null;
      }

      const session = await this.prisma.refreshToken.findUnique({
        where: { id: payload.sid },
        select: {
          id: true,
          userId: true,
          isRevoked: true,
          expiresAt: true,
        },
      });

      if (
        !session ||
        session.userId !== payload.sub ||
        session.isRevoked ||
        session.expiresAt <= new Date()
      ) {
        return null;
      }

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          email: true,
          isActive: true,
          companyId: true,
          role: { select: { code: true } },
          employee: {
            select: {
              companyId: true,
              departmentId: true,
            },
          },
        },
      });

      if (!user || !user.isActive) {
        return null;
      }

      return {
        id: user.id,
        email: user.email,
        companyId: user.companyId ?? user.employee?.companyId ?? payload.companyId ?? null,
        departmentId: user.employee?.departmentId ?? null,
        sessionId: payload.sid,
        // Platform-global only (tenant-unbound). A tenant-bound SUPER_ADMIN must NOT get the
        // isolation-bypass flag (consistent with jwt.strategy); it still broadcasts via its role.
        isSuperAdmin:
          user.role?.code === 'SUPER_ADMIN' &&
          (user.companyId ?? user.employee?.companyId ?? payload.companyId ?? null) === null,
        roleCode: user.role?.code ?? null,
      };
    } catch {
      return null;
    }
  }
}
