import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-local';
import { Request } from 'express';
import { getRequestIpAddress } from '../../../common/utils/request-ip.util';
import { AuthService } from '../auth.service';

@Injectable()
export class LocalStrategy extends PassportStrategy(Strategy) {
  constructor(private authService: AuthService) {
    super({
      usernameField: 'email',
      passwordField: 'password',
      passReqToCallback: true,
    });
  }

  async validate(req: Request, email: string, password: string) {
    const mfaCodeRaw = (req.body as { mfaCode?: unknown } | undefined)?.mfaCode;
    const companyCodeRaw = (req.body as { companyCode?: unknown } | undefined)?.companyCode;
    const mfaCode = typeof mfaCodeRaw === 'string' ? mfaCodeRaw : undefined;
    const companyCode = typeof companyCodeRaw === 'string' ? companyCodeRaw : undefined;
    const ipAddress = this.readIpAddress(req);
    const userAgent = this.readUserAgent(req);
    return this.authService.validateUser(email, password, {
      mfaCode,
      ipAddress,
      userAgent,
      companyCode,
    });
  }

  private readUserAgent(req: Request) {
    const raw = req.headers?.['user-agent'];
    if (Array.isArray(raw)) {
      return typeof raw[0] === 'string' ? raw[0] : undefined;
    }
    return typeof raw === 'string' ? raw : undefined;
  }

  private readIpAddress(req: Request) {
    return getRequestIpAddress(req);
  }
}
