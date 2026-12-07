/** HTTP layer — thin: validates input (DTOs) and delegates to services. API table: docs/DESIGN.md §7. */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { LedgerType } from '@prisma/client';
import { AdaptationService } from './adaptation/adaptation.service';
import { AutomationDto, CreateGameDto, OpenLocationDto, OverrideParamDto, PurchaseDto, ResetDto, SetPricesDto, UpdateConfigDto } from './dto';
import { GameService } from './game/game.service';
import { ReportService } from './report/report.service';

@Controller()
export class HealthController {
  @Get('health')
  health() {
    return { ok: true };
  }
}

@Controller('games')
export class GameController {
  constructor(private readonly games: GameService) {}

  @Post()
  create(@Body() dto: CreateGameDto) {
    return this.games.create(dto.seed);
  }

  @Get('current')
  current() {
    return this.games.current();
  }

  @Get('truth')
  truth() {
    return this.games.truth();
  }

  @Get(':id')
  state(@Param('id') id: string) {
    return this.games.state(id);
  }

  @Get(':id/forecast')
  async forecast(@Param('id') id: string) {
    const s = await this.games.state(id);
    return { day: s.day, locations: s.locations.map((l) => ({ id: l.id, name: l.name, items: l.items.map(({ productId, name, forecast, factors, safety, onHand, suggestedQty }) => ({ productId, name, forecast, factors, safety, onHand, suggestedQty })) })) };
  }

  @Post(':id/purchases')
  purchase(@Param('id') id: string, @Body() dto: PurchaseDto) {
    return this.games.purchase(id, dto.locationId, dto.items);
  }

  @Put(':id/prices')
  prices(@Param('id') id: string, @Body() dto: SetPricesDto) {
    return this.games.setPrices(id, dto.locationId, dto.prices);
  }

  @Post(':id/days/run')
  @HttpCode(200)
  runDay(@Param('id') id: string) {
    return this.games.runDay(id);
  }

  @Post(':id/upgrade')
  @HttpCode(200)
  upgrade(@Param('id') id: string) {
    return this.games.upgrade(id);
  }

  @Post(':id/locations')
  openLocation(@Param('id') id: string, @Body() dto: OpenLocationDto) {
    return this.games.openLocation(id, dto.name);
  }

  @Patch(':id/automation')
  automation(@Param('id') id: string, @Body() dto: AutomationDto) {
    return this.games.setAutomation(id, dto);
  }
}

@Controller('games/:id')
export class ReportController {
  constructor(private readonly reports: ReportService) {}

  @Get('days/:day')
  day(@Param('id') id: string, @Param('day', ParseIntPipe) day: number) {
    return this.reports.dayReport(id, day);
  }

  @Get('ledger')
  ledger(@Param('id') id: string, @Query('day') day?: string, @Query('type') type?: LedgerType, @Query('locationId') locationId?: string) {
    return this.reports.ledger(id, { day: day ? Number(day) : undefined, type: type || undefined, locationId: locationId || undefined });
  }

  @Get('reports/summary')
  summary(@Param('id') id: string) {
    return this.reports.summary(id);
  }
}

@Controller('games/:id/adaptation')
export class AdaptationController {
  constructor(private readonly adaptation: AdaptationService) {}

  @Get('params')
  params(@Param('id') id: string, @Query('locationId') locationId?: string, @Query('productId') productId?: string) {
    return this.adaptation.params(id, { locationId: locationId || undefined, productId: productId || undefined });
  }

  @Patch('params/:paramId')
  override(@Param('id') id: string, @Param('paramId') paramId: string, @Body() dto: OverrideParamDto) {
    return this.adaptation.overrideParam(id, paramId, dto.value);
  }

  @Get('config')
  config(@Param('id') id: string) {
    return this.adaptation.getConfig(id);
  }

  @Patch('config')
  updateConfig(@Param('id') id: string, @Body() dto: UpdateConfigDto) {
    return this.adaptation.updateConfig(id, dto);
  }

  @Get('events')
  events(@Param('id') id: string, @Query('productId') productId?: string, @Query('sinceDay') sinceDay?: string, @Query('limit') limit?: string) {
    return this.adaptation.events(id, { productId: productId || undefined, sinceDay: sinceDay ? Number(sinceDay) : undefined, limit: limit ? Number(limit) : undefined });
  }

  @Get('explanations')
  explanations(@Param('id') id: string) {
    return this.adaptation.explanations(id);
  }

  @Post('reset')
  @HttpCode(200)
  reset(@Param('id') id: string, @Body() dto: ResetDto) {
    return this.adaptation.reset(id, dto);
  }
}
