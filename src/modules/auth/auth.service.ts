import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PermissionsService } from '../rbac/permissions.service.js';
import type { LoginDto } from './dto/login.dto.js';
import type { OAuthSyncDto } from './dto/oauth-sync.dto.js';

// Precomputed dummy bcrypt hash so unknown-email login checks take constant time.
const DUMMY_BCRYPT_HASH =
  '$2b$12$CwTycUXWue0Thq9StjUM0uJ8u1qW1w6kA6Q8oM1gB2W3xW8sK6V8e';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly permissionsService: PermissionsService,
  ) {}

  async login(dto: LoginDto): Promise<{ accessToken: string; user: RequestUser }> {
    const email = dto.email.toLowerCase().trim();
    const found = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        designation: true,
        isActive: true,
      },
    });

    const passwordMatches = await bcrypt.compare(
      dto.password,
      found?.passwordHash ?? DUMMY_BCRYPT_HASH,
    );

    if (!found || !found.isActive || !found.passwordHash || !passwordMatches) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const user: RequestUser = {
      id: found.id,
      name: found.name,
      email: found.email,
      permissions: await this.permissionsService.getForUser(found.id),
      roles: await this.permissionsService.getRoleNamesForUser(found.id),
      designation: found.designation,
      isActive: found.isActive,
    };

    const accessToken = await this.signAccessToken(user);
    return { accessToken, user };
  }

  async oauthSync(
    internalSecretHeader: string | undefined,
    dto: OAuthSyncDto,
  ): Promise<{ accessToken: string; user: RequestUser }> {
    const normalizeSecret = (val?: string) =>
      (val ?? '').trim().replace(/^["']|["']$/g, '');
    const expectedSecret = normalizeSecret(
      this.configService.get<string>('auth.internalApiSecret'),
    );
    const providedSecret = normalizeSecret(internalSecretHeader);
    if (!expectedSecret || providedSecret !== expectedSecret) {
      throw new ForbiddenException('Invalid internal sync secret');
    }

    const email = dto.email.toLowerCase().trim();
    let existing = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        designation: true,
        isActive: true,
      },
    });

    let isNewUser = false;
    if (!existing) {
      isNewUser = true;
      existing = await this.prisma.user.create({
        data: {
          email,
          name: dto.name || email.split('@')[0],
          designation: 'Developer',
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          email: true,
          designation: true,
          isActive: true,
        },
      });
    } else if (!existing.isActive) {
      throw new UnauthorizedException('Account is inactive');
    }

    // Assign default "Team Member" role only on initial OAuth account creation
    // so Admin-configured role changes are never overwritten on subsequent logins.
    if (isNewUser) {
      const defaultRole = await this.prisma.role.findUnique({
        where: { name: 'Team Member' },
        select: { id: true },
      });
      if (defaultRole) {
        await this.prisma.userRoleAssignment.upsert({
          where: {
            userId_roleId: { userId: existing.id, roleId: defaultRole.id },
          },
          update: {},
          create: { userId: existing.id, roleId: defaultRole.id },
        });
      }
    }

    await this.prisma.account.upsert({
      where: {
        provider_providerAccountId: {
          provider: dto.provider,
          providerAccountId: dto.providerAccountId,
        },
      },
      update: { userId: existing.id },
      create: {
        userId: existing.id,
        type: 'oauth',
        provider: dto.provider,
        providerAccountId: dto.providerAccountId,
      },
    });

    const user: RequestUser = {
      id: existing.id,
      name: existing.name,
      email: existing.email,
      permissions: await this.permissionsService.getForUser(existing.id),
      roles: await this.permissionsService.getRoleNamesForUser(existing.id),
      designation: existing.designation,
      isActive: existing.isActive,
    };

    const accessToken = await this.signAccessToken(user);
    return { accessToken, user };
  }

  private async signAccessToken(user: RequestUser): Promise<string> {
    const secret = this.configService.get<string>('auth.jwtSecret');
    const expiresIn = (this.configService.get<string>('auth.jwtExpiresIn') ?? '7d') as `${number}${'d' | 'h' | 'm' | 's'}`;
    return this.jwtService.signAsync(
      { sub: user.id, email: user.email },
      { secret, expiresIn },
    );
  }
}
