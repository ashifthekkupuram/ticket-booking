import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ReservationService } from './reservation.service.js';
import { UuidHeader } from './common/uuid-header.decorator.js';
import { CreateReservationDto } from './dto/create-reservation.dto.js';
import { type Response } from 'express';
import { randomUUID } from 'crypto';
import { ListReservationsDto } from './dto/list-reservations.dto.js';

@Controller('reservations')
export class ReservationController {
  constructor(private readonly reservationService: ReservationService) {}

  @Get()
  list(
    @UuidHeader('x-user-id', new ParseUUIDPipe()) userId: string,
    @Query() q: ListReservationsDto,
  ) {
    return this.reservationService.listReservations(userId, q.page);
  }

  @Get(':id')
  get(
    @UuidHeader('x-user-id', new ParseUUIDPipe()) userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reservationService.getReservation(userId, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @UuidHeader('x-user-id', new ParseUUIDPipe()) userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @UuidHeader('x-correlation-id', new ParseUUIDPipe({ optional: true }))
    correlationId: string | undefined,
  ) {
    return this.reservationService.cancelReservation(
      userId,
      id,
      correlationId ?? randomUUID(),
    );
  }

  @Post()
  async create(
    @UuidHeader('x-user-id', new ParseUUIDPipe()) userId: string,
    @UuidHeader('idempotency-key', new ParseUUIDPipe()) idempotencyKey: string,
    @UuidHeader('x-correlation-id', new ParseUUIDPipe({ optional: true }))
    correlationId: string | undefined,
    @Body() body: CreateReservationDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { created, reservation } =
      await this.reservationService.createReservation(
        userId,
        idempotencyKey,
        correlationId ?? randomUUID(),
        body.eventId,
        body.eventSeatIds,
      );

    res.statusCode = created ? 201 : 200;

    return reservation;
  }
}
