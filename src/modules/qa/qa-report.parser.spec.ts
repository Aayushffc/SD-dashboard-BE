import { deflateRawSync } from 'node:zlib';
import {
  extractSafeReportFilesFromZip,
  parseCiReportContent,
  parseJunitXmlReport,
  sanitizeCiLogExcerpt,
} from './qa-report.parser.js';

function createTestZip(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.from(entry.content, 'utf8');
    const deflated = deflateRawSync(rawBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, deflated);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(deflated.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    centralParts.push(cd, nameBuf);

    offset += local.length + nameBuf.length + deflated.length;
  }

  const cdTotalSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdTotalSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

describe('qa-report.parser', () => {
  it('parses JUnit XML testcases and rejects DTD/XXE payloads', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="AuthService" tests="3" failures="1" skipped="1">
  <testcase classname="AuthService > validateUser" name="returns user for valid creds" time="0.042" />
  <testcase classname="AuthService > validateUser" name="rejects invalid password" time="0.015">
    <failure message="Expected 401 got 500">AssertionError: Expected 401 got 500
    at src/auth.spec.ts:24</failure>
  </testcase>
  <testcase classname="AuthService" name="refreshes token" time="0.000">
    <skipped />
  </testcase>
</testsuite>`;

    const parsed = parseJunitXmlReport(xml);
    expect(parsed).not.toBeNull();
    expect(parsed!.totalCount).toBe(3);
    expect(parsed!.passedCount).toBe(1);
    expect(parsed!.failedCount).toBe(1);
    expect(parsed!.skippedCount).toBe(1);
    expect(parsed!.results[1].failureClusterKey).toBeTruthy();

    const unsafeXml = `<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]><testsuite><testcase name="&xxe;"/></testsuite>`;
    expect(parseJunitXmlReport(unsafeXml)).toBeNull();
  });

  it('parses Vitest/Jest JSON and Playwright JSON reports', () => {
    const vitestJson = JSON.stringify({
      testResults: [
        {
          name: '/home/runner/work/app/app/src/modules/auth/auth.spec.ts',
          assertionResults: [
            { title: 'logs in cleanly', ancestorTitles: ['AuthService'], status: 'passed', duration: 12 },
            {
              title: 'blocks inactive user',
              ancestorTitles: ['AuthService'],
              status: 'failed',
              duration: 9,
              failureMessages: ['Error: Unauthorized expected'],
            },
          ],
        },
      ],
    });
    const parsedVitest = parseCiReportContent('vitest-report.json', vitestJson);
    expect(parsedVitest?.format).toBe('JEST_VITEST_JSON');
    expect(parsedVitest?.passedCount).toBe(1);
    expect(parsedVitest?.failedCount).toBe(1);
    expect(parsedVitest?.results[0].filePath).toBe('src/modules/auth/auth.spec.ts');

    const pwJson = JSON.stringify({
      suites: [
        {
          title: 'Login E2E',
          file: 'e2e/login.spec.ts',
          specs: [
            {
              title: 'redirects to dashboard',
              tests: [{ results: [{ status: 'passed', duration: 310 }] }],
            },
          ],
        },
      ],
    });
    const parsedPw = parseCiReportContent('playwright-results.json', pwJson);
    expect(parsedPw?.format).toBe('PLAYWRIGHT_JSON');
    expect(parsedPw?.passedCount).toBe(1);
  });

  it('safely extracts zip report entries and rejects ZIP-slip traversal paths', () => {
    const zip = createTestZip([
      { name: '../../etc/passwd.xml', content: '<testsuite/>' },
      { name: 'reports/junit.xml', content: '<testsuite><testcase name="ok" time="0.1"/></testsuite>' },
    ]);

    const files = extractSafeReportFilesFromZip(zip);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('reports/junit.xml');
  });

  it('sanitizes ANSI sequences from GitHub Actions logs', () => {
    const cleaned = sanitizeCiLogExcerpt(
      '2026-12-29T10:00:00Z \u001b[32m✓\u001b[39m src/auth.spec.ts (3 tests)\n2026-12-29T10:00:01Z Test Files  1 passed (1)',
    );
    expect(cleaned).not.toContain('\u001b[');
    expect(cleaned).toContain('Test Files  1 passed (1)');
  });
});
