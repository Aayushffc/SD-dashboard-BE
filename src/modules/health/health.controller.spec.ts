import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('HealthController', () => {
  let controller: HealthController;

  const mockPrisma = {
    $queryRaw: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('returns basic ok status without querying the database when db flag is omitted', async () => {
    const result = await controller.check();

    expect(result.status).toBe('ok');
    expect(typeof result.timestamp).toBe('string');
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('checks database connectivity when db query param is true', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    const result = await controller.check('true');

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('ok');
  });

  it('checkDb queries database connectivity directly', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);

    const result = await controller.checkDb();

    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('ok');
  });
});
