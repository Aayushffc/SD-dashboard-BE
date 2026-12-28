import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import bcrypt from 'bcryptjs';
import { AuthService } from './auth.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PermissionsService } from '../rbac/permissions.service.js';

vi.mock('bcryptjs', () => ({
  default: {
    compare: vi.fn(),
  },
}));

describe('AuthService', () => {
  let service: AuthService;

  const mockPrisma = {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    role: {
      findUnique: vi.fn(),
    },
    userRoleAssignment: {
      upsert: vi.fn(),
    },
    account: {
      upsert: vi.fn(),
    },
  };

  const mockJwtService = {
    signAsync: vi.fn(),
  };

  const mockConfigService = {
    get: vi.fn(),
  };

  const mockPermissions = {
    getForUser: vi.fn(),
    getRoleNamesForUser: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockPermissions.getForUser.mockResolvedValue(['workspace:read']);
    mockPermissions.getRoleNamesForUser.mockResolvedValue(['Team Member']);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: JwtService, useValue: mockJwtService },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: PermissionsService, useValue: mockPermissions },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('login', () => {
    it('throws UnauthorizedException when user is missing or inactive', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(service.login({ email: 'missing@b.com', password: 'secret' })).rejects.toThrow(
        UnauthorizedException,
      );

      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        email: 'a@b.com',
        isActive: false,
        passwordHash: 'hash',
      });

      await expect(service.login({ email: 'a@b.com', password: 'secret' })).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('throws UnauthorizedException when password does not match', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        email: 'a@b.com',
        name: 'Admin',
        designation: 'Lead',
        isActive: true,
        passwordHash: 'hashed',
      });
      vi.mocked(bcrypt.compare).mockResolvedValue(false as never);

      await expect(service.login({ email: 'a@b.com', password: 'wrong' })).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('signs and returns JWT payload with resolved permissions when credentials are valid', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        email: 'a@b.com',
        name: 'Admin',
        designation: 'Lead',
        isActive: true,
        passwordHash: 'hashed',
      });
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'auth.jwtSecret') return 'jwt-secret';
        if (key === 'auth.jwtExpiresIn') return '7d';
        return undefined;
      });
      vi.mocked(bcrypt.compare).mockResolvedValue(true as never);
      mockJwtService.signAsync.mockResolvedValue('signed-jwt');

      const result = await service.login({ email: 'A@B.COM ', password: 'secret' });

      expect(mockPrisma.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { email: 'a@b.com' },
        }),
      );
      expect(mockJwtService.signAsync).toHaveBeenCalledWith(
        { sub: 'u1', email: 'a@b.com' },
        { secret: 'jwt-secret', expiresIn: '7d' },
      );
      expect(result).toEqual({
        accessToken: 'signed-jwt',
        user: {
          id: 'u1',
          email: 'a@b.com',
          name: 'Admin',
          permissions: ['workspace:read'],
          roles: ['Team Member'],
          designation: 'Lead',
          isActive: true,
        },
      });
    });
  });

  describe('oauthSync', () => {
    it('throws ForbiddenException when internal secret is invalid', async () => {
      mockConfigService.get.mockReturnValue('expected-secret');

      await expect(
        service.oauthSync('wrong-secret', {
          provider: 'microsoft-entra-id',
          providerAccountId: 'oid-1',
          email: 'dev@b.com',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('creates a developer account assigned to the Team Member role on first OAuth sign-in', async () => {
      mockConfigService.get.mockReturnValue('expected-secret');
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.user.create.mockResolvedValue({
        id: 'u2',
        email: 'dev@b.com',
        name: 'Dev User',
        designation: 'Developer',
        isActive: true,
      });
      mockPrisma.role.findUnique.mockResolvedValue({ id: 'role-tm' });
      mockPrisma.userRoleAssignment.upsert.mockResolvedValue({});
      mockPrisma.account.upsert.mockResolvedValue({});
      mockJwtService.signAsync.mockResolvedValue('oauth-jwt');

      const result = await service.oauthSync('expected-secret', {
        provider: 'microsoft-entra-id',
        providerAccountId: 'oid-1',
        email: 'Dev@B.COM',
        name: 'Dev User',
      });

      expect(mockPrisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: 'dev@b.com',
            designation: 'Developer',
          }),
        }),
      );
      expect(mockPrisma.userRoleAssignment.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId_roleId: { userId: 'u2', roleId: 'role-tm' } },
        }),
      );
      expect(result.accessToken).toBe('oauth-jwt');
    });

    it('throws UnauthorizedException if an existing OAuth user is inactive', async () => {
      mockConfigService.get.mockReturnValue('expected-secret');
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u3',
        email: 'disabled@b.com',
        name: 'Disabled',
        designation: 'Developer',
        isActive: false,
      });

      await expect(
        service.oauthSync('expected-secret', {
          provider: 'microsoft-entra-id',
          providerAccountId: 'oid-3',
          email: 'disabled@b.com',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });
});