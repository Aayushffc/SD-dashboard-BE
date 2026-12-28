import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { RequestUser } from '../../../common/interfaces/request-user.interface.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PermissionsService } from '../../rbac/permissions.service.js';

export interface JwtPayload {
  sub: string;
  email: string;
}

@Injectable()
export class JwtBearerStrategy {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly permissionsService: PermissionsService,
  ) {}

  async verifyToken(token: string): Promise<RequestUser> {
    const secret = this.configService.get<string>('auth.jwtSecret');
    if (!secret) {
      throw new UnauthorizedException('JWT configuration missing');
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token, { secret });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (!payload.sub) {
      throw new UnauthorizedException('Invalid token subject');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        name: true,
        email: true,
        designation: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account not found or inactive');
    }

    return {
      ...user,
      permissions: await this.permissionsService.getForUser(user.id),
      roles: await this.permissionsService.getRoleNamesForUser(user.id),
    };
  }
}