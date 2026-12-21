import { Body, Controller, Get, Headers, HttpCode, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import { AuthService } from './auth.service.js';
import { type LoginDto, loginSchema } from './dto/login.dto.js';
import { type OAuthSyncDto, oauthSyncSchema } from './dto/oauth-sync.dto.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body({ schema: loginSchema }) body: LoginDto) {
    return this.authService.login(body);
  }

  @Public()
  @Post('oauth-sync')
  @HttpCode(200)
  oauthSync(
    @Headers('x-internal-secret') internalSecret: string | undefined,
    @Body({ schema: oauthSyncSchema }) body: OAuthSyncDto,
  ) {
    return this.authService.oauthSync(internalSecret, body);
  }

  @Get('me')
  me(@CurrentUser() user: RequestUser) {
    return { user };
  }
}
