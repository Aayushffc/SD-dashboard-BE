import {
  buildEmbeddingChunksForFile,
  classifyRepoFile,
  parseCodeFile,
  parseMarkdownSections,
  resolveImportTarget,
  shouldIgnoreRepoPath,
} from './repo-intelligence.parser.js';

describe('repo-intelligence.parser', () => {
  it('filters ignored vendor/build/binary paths and classifies repository files accurately', () => {
    expect(shouldIgnoreRepoPath('node_modules/lodash/index.js', 100)).toBe(true);
    expect(shouldIgnoreRepoPath('dist/main.js', 100)).toBe(true);
    expect(shouldIgnoreRepoPath('package-lock.json', 100)).toBe(true);
    expect(shouldIgnoreRepoPath('assets/logo.png', 100)).toBe(true);
    expect(shouldIgnoreRepoPath('src/big.ts', 250_000)).toBe(true);
    expect(shouldIgnoreRepoPath('src/modules/auth/auth.service.ts', 1200)).toBe(false);

    expect(classifyRepoFile('.github/workflows/ci.yml')).toBe('WORKFLOW');
    expect(classifyRepoFile('prisma/schema.prisma')).toBe('SCHEMA');
    expect(classifyRepoFile('src/modules/auth/auth.service.spec.ts')).toBe('TEST');
    expect(classifyRepoFile('docs/authentication.md')).toBe('DOC');
    expect(classifyRepoFile('package.json')).toBe('CONFIG');
    expect(classifyRepoFile('src/modules/auth/auth.service.ts')).toBe('SOURCE');
  });

  it('extracts NestJS controllers, routes, methods, interfaces, and imports via TypeScript AST', () => {
    const sample = `
import { Controller, Get, Post } from '@nestjs/common';
import { UsersService } from './users.service.js';

export interface UserDto {
  id: string;
}

@Controller('users')
export class UsersController {
  @Get()
  findAll() {
    return [];
  }

  @Post('invite')
  inviteUser(email: string) {
    return { email };
  }
}
`;
    const parsed = parseCodeFile('src/modules/users/users.controller.ts', sample);

    expect(parsed.imports).toEqual(['@nestjs/common', './users.service.js']);
    expect(parsed.symbols).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'UserDto', kind: 'INTERFACE' }),
        expect.objectContaining({
          name: 'UsersController',
          kind: 'CLASS',
          routePath: '/users',
        }),
        expect.objectContaining({
          name: 'UsersController.findAll',
          kind: 'ROUTE',
          routeMethod: 'GET',
          routePath: '/users',
        }),
        expect.objectContaining({
          name: 'UsersController.inviteUser',
          kind: 'ROUTE',
          routeMethod: 'POST',
          routePath: '/users/invite',
        }),
      ]),
    );
  });

  it('resolves relative and @/ imports against known repository paths', () => {
    const known = new Set([
      'src/modules/users/users.controller.ts',
      'src/modules/users/users.service.ts',
      'src/lib/utils.ts',
    ]);

    expect(
      resolveImportTarget(
        'src/modules/users/users.controller.ts',
        './users.service.js',
        known,
      ),
    ).toBe('src/modules/users/users.service.ts');

    expect(resolveImportTarget('src/app/page.tsx', '@/lib/utils', known)).toBe(
      'src/lib/utils.ts',
    );
    expect(resolveImportTarget('src/app/page.tsx', 'react', known)).toBeNull();
  });

  it('parses markdown sections, code block counts, and internal linked paths', () => {
    const md = `
# Authentication

See [Auth Service](../src/modules/auth/auth.service.ts) and \`src/modules/auth/auth.controller.ts\`.
Also see [External](https://example.com).

## Token Flow
\`\`\`ts
const token = 'abc';
\`\`\`
`;
    const sections = parseMarkdownSections('docs/auth.md', md);

    expect(sections).toHaveLength(2);
    expect(sections[0]).toMatchObject({
      heading: 'Authentication',
      level: 1,
      linkedPaths: ['src/modules/auth/auth.service.ts', 'src/modules/auth/auth.controller.ts'],
    });
    expect(sections[1]).toMatchObject({
      heading: 'Token Flow',
      level: 2,
      codeSnippetsCount: 1,
    });
  });

  it('builds deterministic embedding chunks with SHA-256 content hashes', () => {
    const chunks = buildEmbeddingChunksForFile({
      filePath: 'docs/auth.md',
      fileType: 'DOC',
      content: '# Auth\nJWT bearer flow',
      symbols: [],
      docSections: [
        {
          heading: 'Auth',
          level: 1,
          startLine: 1,
          endLine: 2,
          content: 'JWT bearer flow',
          codeSnippetsCount: 0,
          linkedPaths: [],
        },
      ],
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0].chunkType).toBe('DOC_SECTION');
    expect(chunks[0].contentHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
