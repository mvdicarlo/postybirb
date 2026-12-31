import { Global, Module } from '@nestjs/common';
import { ProxyLoginModule } from '../remote/proxy-login.module';
import { WSGateway } from './web-socket-gateway';

@Global()
@Module({
  imports: [ProxyLoginModule],
  providers: [WSGateway],
  exports: [WSGateway],
})
export class WebSocketModule {}
