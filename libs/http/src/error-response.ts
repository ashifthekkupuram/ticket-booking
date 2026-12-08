export interface ErrorBody {
  error: {
    status: number;
    code: string;
    message: string;
    details?: string[];
    correlationId?: string;
  };
}

const CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
};

export function buildError(
  status: number,
  message: string,
  opts: { code?: string; details?: string[]; correlationId?: string } = {},
): ErrorBody {
  return {
    error: {
      status,
      code: opts.code ?? CODES[status] ?? 'ERROR',
      message,
      ...(opts.details ? { details: opts.details } : {}),
      ...(opts.correlationId ? { correlationId: opts.correlationId } : {}),
    },
  };
}
