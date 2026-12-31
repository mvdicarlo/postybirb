import { Module } from '@nestjs/common';
import { ProxyLoginService } from './proxy-login.service';

@Module({
  providers: [ProxyLoginService],
  exports: [ProxyLoginService],
})
export class ProxyLoginModule {}
