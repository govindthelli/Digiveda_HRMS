import { Injectable, NestMiddleware, NotFoundException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { isDevRunnerEnabled } from './dev-runner';

/** Runs before the permission guard so a disabled runner is a 404, not a 403. */
@Injectable()
export class JobPostingDevRunnerMiddleware implements NestMiddleware {
  use(_request: Request, _response: Response, next: NextFunction) {
    if (!isDevRunnerEnabled()) {
      throw new NotFoundException();
    }
    next();
  }
}
