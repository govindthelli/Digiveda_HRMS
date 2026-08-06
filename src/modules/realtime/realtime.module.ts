import { Module, Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';
import { WsJwtGuard } from './realtime.guard';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('jwt.secret'),
      }),
      inject: [ConfigService],
    }),
  ],
  providers: [RealtimeService, RealtimeGateway, WsJwtGuard],
  exports: [RealtimeService],
})
export class RealtimeModule {
  private readonly logger = new Logger(RealtimeModule.name);

  constructor(private readonly configService: ConfigService) {
    const enabled = this.configService.get<string>('REALTIME_ENABLED')?.toLowerCase() === 'true';
    if (enabled) {
      this.logger.log('Realtime WebSocket module loaded and enabled');
    } else {
      this.logger.log(
        'Realtime WebSocket module loaded but DISABLED (set REALTIME_ENABLED=true to activate)'
      );
    }
  }
}
