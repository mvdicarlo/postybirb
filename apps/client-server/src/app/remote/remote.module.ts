import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { ProxyLoginModule } from './proxy-login.module';
import { RemoteController } from './remote.controller';
import { RemoteService } from './remote.service';

@Module({
  imports: [SettingsModule, ProxyLoginModule],
  controllers: [RemoteController],
  providers: [RemoteService],
  exports: [RemoteService, ProxyLoginModule],
})
export class RemoteModule {}
