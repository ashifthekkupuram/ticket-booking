import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';

import { TicketService } from './ticket.service.js';
import { UuidHeader } from './common/uuid-header.decorator.js';
import { ListTicketsDto } from './dto/list-tickets.dto.js';

@Controller('tickets')
export class TicketController {
  constructor(private readonly ticketService: TicketService) {}

  @Get()
  async getAllTickets(
    @UuidHeader('x-user-id', new ParseUUIDPipe()) userId: string,
    @Query() q: ListTicketsDto,
  ) {
    return this.ticketService.listTickets(userId, q.page, q.reservationId);
  }

  @Get(':id')
  async getTicket(
    @UuidHeader('x-user-id', new ParseUUIDPipe()) userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ticketService.getTicket(userId, id);
  }
}
