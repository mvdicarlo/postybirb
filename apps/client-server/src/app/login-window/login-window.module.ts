import { Module } from '@nestjs/common';
import { LoginWindowGateway } from './login-window.gateway';

@Module({
  providers: [LoginWindowGateway],
})
export class LoginWindowModule {}
