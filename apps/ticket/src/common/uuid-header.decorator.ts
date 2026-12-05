import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

export const UuidHeader = createParamDecorator(
  (name: string, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();

    ctx.switchToHttp().getRequest<Request>().headers[name.toLowerCase()];

    const value = request.headers?.[name.toLowerCase()];

    if (typeof value !== 'string') {
      throw new BadRequestException(`Missing or invalid header: ${name}`);
    }

    return value;
  },
);
