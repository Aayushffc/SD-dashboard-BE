import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

export interface ParsedCiTestResult {
  testTitle: string;
  suiteName: string | null;
  filePath: string | null;
  status: 'PASSED' | 'FAILED' | 'SKIPPED' | 'BLOCKED';
  durationMs: number | null;
  errorMessage: string | null;
  stackTrace: string | null;
  failureClusterKey: string | null;
}

export interface ParsedCiReportSummary {
  format: 'JUNIT_XML' | 'JEST_VITEST_JSON' | 'PLAYWRIGHT_JSON';
  totalCount: number;
  passedCount: number;
  failedCount: number;
  skippedCount: number;
  results: ParsedCiTestResult[];
}

const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 60;
const MAX_ENTRY_BYTES = 12 * 1024 * 1024;

function normalizePathSafe(rawName: string): string | null {
  if (!rawName || rawName.includes('\0')) return null;
  const normalized = rawName.replace(/\\/g, '/').trim();
  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.endsWith('/') ||
    normalized.split('/').some((seg) => seg === '..' || seg === '.')
  ) {
    return null;
  }
  return normalized;
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null = attrRegex.exec(rawAttrs);
  while (match) {
    attrs[match[1]] = unescapeXml(match[2] ?? match[3] ?? '');
    match = attrRegex.exec(rawAttrs);
  }
  return attrs;
}

export function buildFailureClusterKey(errorMessage: string | null): string | null {
  if (!errorMessage?.trim()) return null;
  const normalized = errorMessage
    .toLowerCase()
    .replace(/\b\d+\b/g, '#')
    .replace(/[0-9a-f]{7,40}/g, '<sha>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
  if (!normalized) return null;
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

function extractRelativeRepoPath(rawPath: string | null | undefined): string | null {
  if (!rawPath) return null;
  const cleaned = rawPath.replace(/\\/g, '/').trim();
  // Strip GitHub Actions runner workspace prefixes (/home/runner/work/repo/repo/...)
  const workMatch = cleaned.match(/\/_?work\/[^/]+\/[^/]+\/(.+)$/);
  if (workMatch) return workMatch[1];
  const srcIdx = cleaned.indexOf('/src/');
  if (srcIdx >= 0) return cleaned.slice(srcIdx + 1);
  const testIdx = cleaned.search(/\/(tests?|__tests__|e2e|spec)\//);
  if (testIdx >= 0) return cleaned.slice(testIdx + 1);
  return cleaned.replace(/^\/+/, '').slice(0, 240) || null;
}

/**
 * Minimal, hardened ZIP archive reader (supports Stored method 0 & Deflate method 8)
 * with ZIP-slip path validation and strict size/entry limits.
 */
export function extractSafeReportFilesFromZip(
  zipBuffer: Buffer,
): Array<{ name: string; content: string }> {
  if (zipBuffer.length > MAX_ZIP_BYTES || zipBuffer.length < 22) {
    return [];
  }

  // Locate End of Central Directory signature (0x06054b50) from end
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  for (let pos = zipBuffer.length - 22; pos >= minOffset; pos -= 1) {
    if (zipBuffer.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) return [];

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  if (totalEntries > MAX_ZIP_ENTRIES || cdOffset >= zipBuffer.length) {
    return [];
  }

  const files: Array<{ name: string; content: string }> = [];
  let offset = cdOffset;

  for (let i = 0; i < totalEntries && offset + 46 <= zipBuffer.length; i += 1) {
    if (zipBuffer.readUInt32LE(offset) !== 0x02014b50) break;

    const method = zipBuffer.readUInt16LE(offset + 10);
    const compressedSize = zipBuffer.readUInt32LE(offset + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(offset + 24);
    const nameLen = zipBuffer.readUInt16LE(offset + 28);
    const extraLen = zipBuffer.readUInt16LE(offset + 30);
    const commentLen = zipBuffer.readUInt16LE(offset + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(offset + 42);

    const rawName = zipBuffer
      .subarray(offset + 46, offset + 46 + nameLen)
      .toString('utf8');
    offset += 46 + nameLen + extraLen + commentLen;

    const safeName = normalizePathSafe(rawName);
    if (!safeName) continue;
    if (!/\.(xml|json|txt|log)$/i.test(safeName)) continue;
    if (uncompressedSize > MAX_ENTRY_BYTES || compressedSize > MAX_ZIP_BYTES) continue;
    if (localHeaderOffset + 30 > zipBuffer.length) continue;
    if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuffer.length) continue;

    const slice = zipBuffer.subarray(dataStart, dataEnd);
    try {
      let outBuf: Buffer;
      if (method === 0) {
        outBuf = slice;
      } else if (method === 8) {
        outBuf = inflateRawSync(slice, { maxOutputLength: MAX_ENTRY_BYTES });
      } else {
        continue;
      }
      if (outBuf.length <= MAX_ENTRY_BYTES) {
        files.push({ name: safeName, content: outBuf.toString('utf8') });
      }
    } catch {
      // ignore corrupted zip entries cleanly
    }
  }

  return files;
}

/**
 * Defensive JUnit XML parser. Rejects DTD / ENTITY declarations to prevent XXE/expansion attacks.
 */
export function parseJunitXmlReport(xml: string): ParsedCiReportSummary | null {
  if (!xml.includes('<testsuite') && !xml.includes('<testcase')) {
    return null;
  }
  // Security: disallow DTD / external entities in untrusted CI XML artifacts
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    return null;
  }

  const results: ParsedCiTestResult[] = [];
  const caseRegex =
    /<testcase\b((?:"[^"]*"|'[^']*'|[^>"'])*?)(?:\/>|>([\s\S]*?)<\/testcase>)/gi;

  let match: RegExpExecArray | null = caseRegex.exec(xml);
  while (match) {
    const attrs = parseXmlAttributes(match[1] ?? '');
    const body = match[2] ?? '';
    const testTitle = attrs.name?.trim() || 'Unnamed test';
    const classname = attrs.classname?.trim() || null;
    const fileAttr = extractRelativeRepoPath(attrs.file ?? null);
    const seconds = Number(attrs.time);
    const durationMs =
      Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : null;

    let status: ParsedCiTestResult['status'] = 'PASSED';
    let errorMessage: string | null = null;
    let stackTrace: string | null = null;

    const failureMatch = body.match(
      /<(?:failure|error)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/(?:failure|error)>/i,
    );
    const selfClosingFail = body.match(
      /<(?:failure|error)\b((?:"[^"]*"|'[^']*'|[^>"'])*)\/>/i,
    );
    const skippedMatch = body.match(
      /<skipped\b((?:"[^"]*"|'[^']*'|[^>"'])*)(?:\/>|>([\s\S]*?)<\/skipped>)/i,
    );

    if (failureMatch || selfClosingFail) {
      status = 'FAILED';
      const fAttrs = parseXmlAttributes((failureMatch?.[1] ?? selfClosingFail?.[1]) ?? '');
      const fBody = unescapeXml((failureMatch?.[2] ?? '').trim());
      errorMessage = (fAttrs.message || fBody.split('\n')[0] || 'Test failed').slice(0, 1200);
      stackTrace = fBody ? fBody.slice(0, 4000) : null;
    } else if (skippedMatch) {
      status = 'SKIPPED';
    }

    results.push({
      testTitle: testTitle.slice(0, 300),
      suiteName: classname,
      filePath: fileAttr,
      status,
      durationMs,
      errorMessage,
      stackTrace,
      failureClusterKey: buildFailureClusterKey(errorMessage),
    });

    match = caseRegex.exec(xml);
  }

  if (results.length === 0) return null;

  return {
    format: 'JUNIT_XML',
    totalCount: results.length,
    passedCount: results.filter((r) => r.status === 'PASSED').length,
    failedCount: results.filter((r) => r.status === 'FAILED').length,
    skippedCount: results.filter((r) => r.status === 'SKIPPED').length,
    results: results.slice(0, 500),
  };
}

export function parseJestOrVitestJsonReport(
  rawJson: string,
): ParsedCiReportSummary | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      testResults?: Array<{
        name?: string;
        assertionResults?: Array<{
          title?: string;
          fullName?: string;
          ancestorTitles?: string[];
          status?: string;
          duration?: number;
          failureMessages?: string[];
        }>;
      }>;
    };
    if (!Array.isArray(parsed.testResults)) return null;

    const results: ParsedCiTestResult[] = [];
    for (const suite of parsed.testResults) {
      if (!Array.isArray(suite.assertionResults)) continue;
      const filePath = extractRelativeRepoPath(suite.name);
      for (const item of suite.assertionResults) {
        const rawStatus = (item.status ?? '').toLowerCase();
        const status: ParsedCiTestResult['status'] =
          rawStatus === 'passed'
            ? 'PASSED'
            : rawStatus === 'failed'
              ? 'FAILED'
              : 'SKIPPED';
        const failText = Array.isArray(item.failureMessages)
          ? item.failureMessages.join('\n').trim()
          : '';
        const errorMessage =
          status === 'FAILED'
            ? (failText.split('\n')[0] || 'Assertion failed').slice(0, 1200)
            : null;
        const suiteName =
          Array.isArray(item.ancestorTitles) && item.ancestorTitles.length > 0
            ? item.ancestorTitles.join(' > ')
            : null;
        results.push({
          testTitle: (item.title || item.fullName || 'Unnamed test').slice(0, 300),
          suiteName,
          filePath,
          status,
          durationMs:
            typeof item.duration === 'number' && Number.isFinite(item.duration)
              ? Math.round(item.duration)
              : null,
          errorMessage,
          stackTrace: failText ? failText.slice(0, 4000) : null,
          failureClusterKey: buildFailureClusterKey(errorMessage),
        });
      }
    }

    if (results.length === 0) return null;
    return {
      format: 'JEST_VITEST_JSON',
      totalCount: results.length,
      passedCount: results.filter((r) => r.status === 'PASSED').length,
      failedCount: results.filter((r) => r.status === 'FAILED').length,
      skippedCount: results.filter((r) => r.status === 'SKIPPED').length,
      results: results.slice(0, 500),
    };
  } catch {
    return null;
  }
}

export function parsePlaywrightJsonReport(
  rawJson: string,
): ParsedCiReportSummary | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      config?: unknown;
      suites?: Array<PlaywrightSuiteNode>;
    };
    if (!Array.isArray(parsed.suites)) return null;

    interface PlaywrightSuiteNode {
      title?: string;
      file?: string;
      suites?: PlaywrightSuiteNode[];
      specs?: Array<{
        title?: string;
        file?: string;
        tests?: Array<{
          results?: Array<{
            status?: string;
            duration?: number;
            error?: { message?: string; stack?: string };
          }>;
        }>;
      }>;
    }

    const results: ParsedCiTestResult[] = [];
    const walkSuite = (node: PlaywrightSuiteNode, stack: string[], parentFile?: string) => {
      const nextStack = node.title ? [...stack, node.title] : stack;
      const file = node.file ?? parentFile;
      for (const spec of node.specs ?? []) {
        const specFile = extractRelativeRepoPath(spec.file ?? file);
        for (const t of spec.tests ?? []) {
          const lastAttempt = t.results?.[t.results.length - 1];
          const rawStatus = (lastAttempt?.status ?? '').toLowerCase();
          const status: ParsedCiTestResult['status'] =
            rawStatus === 'passed'
              ? 'PASSED'
              : rawStatus === 'skipped'
                ? 'SKIPPED'
                : 'FAILED';
          const errMsg = lastAttempt?.error?.message?.slice(0, 1200) ?? null;
          results.push({
            testTitle: (spec.title || 'Playwright spec').slice(0, 300),
            suiteName: nextStack.length > 0 ? nextStack.join(' > ') : null,
            filePath: specFile,
            status,
            durationMs:
              typeof lastAttempt?.duration === 'number'
                ? Math.round(lastAttempt.duration)
                : null,
            errorMessage: errMsg,
            stackTrace: lastAttempt?.error?.stack?.slice(0, 4000) ?? null,
            failureClusterKey: buildFailureClusterKey(errMsg),
          });
        }
      }
      for (const child of node.suites ?? []) {
        walkSuite(child, nextStack, file);
      }
    };

    for (const s of parsed.suites) {
      walkSuite(s, []);
    }

    if (results.length === 0) return null;
    return {
      format: 'PLAYWRIGHT_JSON',
      totalCount: results.length,
      passedCount: results.filter((r) => r.status === 'PASSED').length,
      failedCount: results.filter((r) => r.status === 'FAILED').length,
      skippedCount: results.filter((r) => r.status === 'SKIPPED').length,
      results: results.slice(0, 500),
    };
  } catch {
    return null;
  }
}

export function parseCiReportContent(
  fileName: string,
  content: string,
): ParsedCiReportSummary | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xml')) {
    return parseJunitXmlReport(content);
  }
  if (lower.endsWith('.json')) {
    return (
      parsePlaywrightJsonReport(content) ?? parseJestOrVitestJsonReport(content)
    );
  }
  return null;
}

export function sanitizeCiLogExcerpt(rawLog: string): string {
  // Strip ANSI escape sequences and non-printable control characters safely
  const stripped = rawLog
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  const lines = stripped.split(/\r?\n/);
  const relevant: string[] = [];

  for (const line of lines) {
    const clean = line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s*/, '').trim();
    if (!clean) continue;
    if (
      /^(Test Files|Tests|Duration|FAIL|PASS|✓|×|✕|---|===|AssertionError|Error:|Expected|Received|\d+ passed|\d+ failed)/i.test(
        clean,
      ) ||
      clean.includes('.spec.') ||
      clean.includes('.test.')
    ) {
      relevant.push(clean);
    }
  }

  const picked = relevant.length > 0 ? relevant.slice(-45) : lines.slice(-30);
  return picked.join('\n').slice(0, 3500);
}
