import {
  extractDiscoveredTestsFromFile,
  inferTestCategory,
  isTestRepoPath,
  resolveTestFramework,
} from './repo-test-discovery.parser.js';

describe('repo-test-discovery.parser', () => {
  it('recognizes multi-language test file conventions and ignores setup/mock helpers', () => {
    expect(isTestRepoPath('src/modules/auth/auth.service.spec.ts')).toBe(true);
    expect(isTestRepoPath('test/payment.e2e-spec.ts')).toBe(true);
    expect(isTestRepoPath('tests/auth.integration.spec.ts')).toBe(true);
    expect(isTestRepoPath('cypress/e2e/login.cy.ts')).toBe(true);
    expect(isTestRepoPath('tests/test_billing.py')).toBe(true);
    expect(isTestRepoPath('internal/auth/auth_test.go')).toBe(true);
    expect(isTestRepoPath('tests/setup.ts')).toBe(false);
    expect(isTestRepoPath('src/__mocks__/prisma.ts')).toBe(false);
  });

  it('extracts nested TypeScript suites, individual tests, modifiers, and parameterized tests via AST', () => {
    const sample = `
import { describe, it, expect } from 'vitest';

describe('AuthService', () => {
  describe('validateUser', () => {
    it('should return user for valid credentials', async () => {
      expect(true).toBe(true);
    });

    it.skip('should return null for invalid credentials', async () => {
      expect(null).toBeNull();
    });
  });

  describe('generateToken', () => {
    it('should generate a valid JWT token', async () => {
      expect('token').toBeDefined();
    });

    it.each(['ADMIN', 'PM'])('issues role token', (role) => {
      expect(role).toBeTruthy();
    });
  });
});
`;

    const result = extractDiscoveredTestsFromFile({
      filePath: 'src/modules/auth/auth.service.spec.ts',
      content: sample,
      context: {
        dependencies: { vitest: '^4.0.0' },
        configFiles: ['vitest.config.ts'],
        scripts: { test: 'vitest run' },
      },
    });

    expect(result.framework.framework).toBe('Vitest');
    expect(result.framework.confidence).toBe('EXPLICIT');
    expect(result.category).toBe('UNIT');
    expect(result.tests).toHaveLength(4);

    expect(result.tests[0]).toMatchObject({
      title: 'should return user for valid credentials',
      suitePath: ['AuthService', 'validateUser'],
      fullTitle: 'AuthService > validateUser > should return user for valid credentials',
      modifier: 'NORMAL',
      isParameterized: false,
      framework: 'Vitest',
      testCategory: 'UNIT',
    });
    expect(result.tests[0].lineNumber).toBeGreaterThan(1);

    expect(result.tests[1]).toMatchObject({
      title: 'should return null for invalid credentials',
      suitePath: ['AuthService', 'validateUser'],
      modifier: 'SKIPPED',
    });

    expect(result.tests[3]).toMatchObject({
      title: 'issues role token',
      suitePath: ['AuthService', 'generateToken'],
      isParameterized: true,
    });
  });

  it('preserves AMBIGUOUS framework when Jest and Vitest both exist without file clues', () => {
    const res = resolveTestFramework(
      'src/users/users.service.spec.ts',
      `describe('Users', () => { it('works', () => {}); });`,
      {
        dependencies: { jest: '^29.0.0', vitest: '^4.0.0' },
        configFiles: ['jest.config.ts', 'vitest.config.ts'],
        scripts: { test: 'jest', 'test:unit': 'vitest' },
      },
    );

    expect(res.framework).toBe('AMBIGUOUS');
    expect(res.confidence).toBe('AMBIGUOUS');
    expect(res.candidates).toEqual(expect.arrayContaining(['Jest', 'Vitest']));
  });

  it('detects Playwright E2E tests and nested test.step entries', () => {
    const sample = `
import { test, expect } from '@playwright/test';

test.describe('Checkout Flow', () => {
  test('completes order checkout', async ({ page }) => {
    await test.step('open cart', async () => {});
    await test.step('confirm payment', async () => {});
  });

  test.fixme('handles 3DS challenge', async () => {});
});
`;
    const res = extractDiscoveredTestsFromFile({
      filePath: 'e2e/checkout.spec.ts',
      content: sample,
      context: {
        dependencies: { '@playwright/test': '^1.48.0' },
        configFiles: ['playwright.config.ts'],
        scripts: { 'test:e2e': 'playwright test' },
      },
    });

    expect(res.framework.framework).toBe('Playwright');
    expect(res.category).toBe('E2E');
    expect(res.tests).toHaveLength(2);
    expect(res.tests[0].steps).toEqual(['open cart', 'confirm payment']);
    expect(res.tests[1].modifier).toBe('DISABLED');
  });

  it('extracts Python pytest classes/functions and Go Test + t.Run subtests', () => {
    const py = `
import pytest

class TestAuth:
    @pytest.mark.parametrize("role", ["admin", "pm"])
    def test_valid_login(self, role):
        assert True

    @pytest.mark.skip(reason="wip")
    def test_expired_token(self):
        assert False
`;
    const pyRes = extractDiscoveredTestsFromFile({
      filePath: 'tests/test_auth.py',
      content: py,
      context: { dependencies: { pytest: '8.0.0' }, configFiles: [], scripts: {} },
    });
    expect(pyRes.framework.framework).toBe('pytest');
    expect(pyRes.tests).toHaveLength(2);
    expect(pyRes.tests[0]).toMatchObject({
      suitePath: ['TestAuth'],
      title: 'test_valid_login',
      isParameterized: true,
      modifier: 'NORMAL',
    });
    expect(pyRes.tests[1].modifier).toBe('SKIPPED');

    const goCode = `
package auth_test
import "testing"

func TestVerifyToken(t *testing.T) {
  t.Run("valid signature", func(t *testing.T) {})
  t.Run("expired claim", func(t *testing.T) {})
}
`;
    const goRes = extractDiscoveredTestsFromFile({
      filePath: 'internal/auth/token_test.go',
      content: goCode,
      context: { dependencies: {}, configFiles: ['go.mod'], scripts: {} },
    });
    expect(goRes.framework.framework).toBe('Go');
    expect(goRes.tests).toHaveLength(3);
    expect(goRes.tests[1]).toMatchObject({
      suitePath: ['TestVerifyToken'],
      title: 'valid signature',
      fullTitle: 'TestVerifyToken > valid signature',
    });
    expect(inferTestCategory('tests/payment.e2e-spec.ts', '', 'Jest')).toBe('E2E');
    expect(inferTestCategory('tests/auth.integration.spec.ts', '', 'Jest')).toBe('INTEGRATION');
  });
});
