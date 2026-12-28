import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

describe('AuthController', () => {
  let controller: AuthController;

  const mockAuthService = {
    login: vi.fn(),
    oauthSync: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: mockAuthService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('delegates login to AuthService', async () => {
    const expected = { accessToken: 'jwt-token', user: { id: 'u1', email: 'a@b.com' } };
    mockAuthService.login.mockResolvedValue(expected);

    const result = await controller.login({ email: 'a@b.com', password: 'secret' });

    expect(mockAuthService.login).toHaveBeenCalledWith({ email: 'a@b.com', password: 'secret' });
    expect(result).toEqual(expected);
  });

  it('delegates oauthSync with internal secret header to AuthService', async () => {
    const expected = { accessToken: 'jwt-token', user: { id: 'u2', email: 'dev@b.com' } };
    mockAuthService.oauthSync.mockResolvedValue(expected);

    const payload = {
      provider: 'microsoft-entra-id',
      providerAccountId: 'oid-1',
      email: 'dev@b.com',
      name: 'Dev User',
    };
    const result = await controller.oauthSync('internal-secret', payload);

    expect(mockAuthService.oauthSync).toHaveBeenCalledWith('internal-secret', payload);
    expect(result).toEqual(expected);
  });

  it('returns the authenticated user on me', () => {
    const user = { id: 'u1', email: 'a@b.com', name: 'Admin', permissions: [] } as never;

    expect(controller.me(user)).toEqual({ user });
  });
});
