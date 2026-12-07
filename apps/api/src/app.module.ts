import { Module } from '@nestjs/common';
import { AdaptationService } from './adaptation/adaptation.service';
import { AdaptationController, GameController, HealthController, ReportController } from './controllers';
import { GameService } from './game/game.service';
import { PrismaService } from './prisma.service';
import { ReportService } from './report/report.service';

@Module({
  controllers: [HealthController, GameController, ReportController, AdaptationController],
  providers: [PrismaService, GameService, AdaptationService, ReportService],
})
export class AppModule {}
