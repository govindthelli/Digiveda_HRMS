import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { from, Observable, of, throwError } from 'rxjs';
import { catchError, mergeMap } from 'rxjs/operators';
import { IdempotencyService, PreparedWrite } from '../services/idempotency.service';

type RequestWithActor = Request & {
  user?: {
    id?: string;
    isApiClient?: boolean;
    apiKeyId?: string;
  };
  apiAuth?: {
    apiKeyId?: string;
  };
};

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly idempotencyService: IdempotencyService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const httpContext = context.switchToHttp();
    const request = httpContext.getRequest<RequestWithActor>();
    const response = httpContext.getResponse<Response>();

    return from(this.idempotencyService.prepareRequest(request)).pipe(
      mergeMap(prepared => {
        if (!prepared) {
          return next.handle();
        }

        if (prepared.kind === 'replay') {
          response.status(prepared.statusCode);
          response.setHeader('X-Idempotency-Status', 'replayed');
          return of(prepared.responseBody);
        }

        response.setHeader('X-Idempotency-Status', 'created');
        return next.handle().pipe(
          mergeMap(result =>
            from(this.completePreparedRequest(prepared, response, result)).pipe(
              mergeMap(() => of(result))
            )
          ),
          catchError(error =>
            from(this.idempotencyService.abandonRequest(prepared)).pipe(
              mergeMap(() => throwError(() => error))
            )
          )
        );
      })
    );
  }

  private async completePreparedRequest(
    prepared: PreparedWrite,
    response: Response,
    result: unknown
  ) {
    await this.idempotencyService.completeRequest(prepared, response.statusCode || 200, result);
  }
}
