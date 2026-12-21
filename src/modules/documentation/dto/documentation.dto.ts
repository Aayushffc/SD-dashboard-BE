import { z } from 'zod';

export const docSchema = z.object({
  title: z.string().trim().min(2).max(160),
  category: z.enum([
    'PRODUCT_OVERVIEW',
    'PLATFORM_ARCHITECTURE',
    'TECHNOLOGY_STACK',
    'DATABASE_DESIGN',
    'API_DOCUMENTATION',
    'MODULE_SPECIFICATIONS',
    'INTEGRATION_DOCUMENTATION',
    'SECURITY_ARCHITECTURE',
    'DEVELOPMENT_GUIDELINES',
    'DEPLOYMENT_DOCUMENTATION',
  ]),
  content: z.string().trim().min(1),
  projectId: z.string().optional().nullable(),
  moduleId: z.string().optional().nullable(),
});

export type DocDto = z.infer<typeof docSchema>;
