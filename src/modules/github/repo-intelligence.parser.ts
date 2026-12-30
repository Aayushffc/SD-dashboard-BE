import { createHash } from 'node:crypto';
import path from 'node:path';
import ts from 'typescript';
import { isTestRepoPath } from './repo-test-discovery.parser.js';
import type {
  CodeSymbolKind,
  EmbeddingChunkType,
  RepoFileType,
} from '@prisma/client';

export interface ParsedCodeSymbol {
  name: string;
  kind: CodeSymbolKind;
  signature: string | null;
  routeMethod: string | null;
  routePath: string | null;
  startLine: number;
  endLine: number;
}

export interface ParsedCodeResult {
  symbols: ParsedCodeSymbol[];
  imports: string[];
}

export interface ParsedDocSection {
  heading: string;
  level: number;
  startLine: number;
  endLine: number;
  content: string;
  codeSnippetsCount: number;
  linkedPaths: string[];
}

export interface PreparedEmbeddingChunk {
  chunkType: EmbeddingChunkType;
  filePath: string;
  symbolName: string | null;
  startLine: number;
  endLine: number;
  content: string;
  contentHash: string;
}

const IGNORED_PATH_SEGMENTS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  '.next/',
  'out/',
  'coverage/',
  '.turbo/',
  '.cache/',
  '__pycache__/',
  '.venv/',
  'venv/',
  'vendor/',
];

const IGNORED_FILENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'poetry.lock',
  'cargo.lock',
]);

const IGNORED_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ico',
  'svg',
  'bmp',
  'pdf',
  'zip',
  'tar',
  'gz',
  'tgz',
  'woff',
  'woff2',
  'ttf',
  'eot',
  'mp4',
  'mp3',
  'wav',
  'exe',
  'dll',
  'so',
  'dylib',
  'map',
]);

const SOURCE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'go',
  'rs',
  'java',
  'cs',
  'rb',
  'php',
]);

const CONFIG_FILENAMES = new Set([
  'package.json',
  'tsconfig.json',
  'tsconfig.build.json',
  'nest-cli.json',
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'render.yaml',
  '.env.example',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
  'prisma.config.ts',
]);

export const MAX_INDEXED_FILE_BYTES = 200_000;

export function sha256Text(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export function shouldIgnoreRepoPath(filePath: string, sizeBytes = 0): boolean {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  if (sizeBytes > MAX_INDEXED_FILE_BYTES) return true;
  if (IGNORED_PATH_SEGMENTS.some((seg) => normalized.startsWith(seg) || normalized.includes(`/${seg}`))) {
    return true;
  }
  const baseName = normalized.split('/').pop() ?? normalized;
  if (IGNORED_FILENAMES.has(baseName)) return true;
  if (baseName.endsWith('.min.js') || baseName.endsWith('.min.css') || baseName.endsWith('.bundle.js')) {
    return true;
  }
  const ext = baseName.includes('.') ? (baseName.split('.').pop() ?? '') : '';
  return IGNORED_EXTENSIONS.has(ext);
}

export function getFileExtension(filePath: string): string {
  const base = filePath.split('/').pop() ?? filePath;
  const idx = base.lastIndexOf('.');
  return idx > 0 ? base.slice(idx + 1).toLowerCase() : '';
}

export function classifyRepoFile(filePath: string): RepoFileType {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  const base = normalized.split('/').pop() ?? normalized;
  const ext = getFileExtension(normalized);

  if (normalized.startsWith('.github/workflows/') && (ext === 'yml' || ext === 'yaml')) {
    return 'WORKFLOW';
  }
  if (ext === 'prisma' || normalized.endsWith('/schema.sql') || normalized.includes('/migrations/')) {
    return 'SCHEMA';
  }
  if (isTestRepoPath(filePath)) {
    return 'TEST';
  }
  if (ext === 'md' || ext === 'mdx' || normalized.startsWith('docs/')) {
    return 'DOC';
  }
  if (
    CONFIG_FILENAMES.has(base) ||
    /^(vitest|jest|playwright|cypress|next|tailwind|eslint|oxlint).*\.config\./i.test(base) ||
    ext === 'json' ||
    ext === 'yaml' ||
    ext === 'yml'
  ) {
    return 'CONFIG';
  }
  if (SOURCE_EXTENSIONS.has(ext)) {
    return 'SOURCE';
  }
  return 'OTHER';
}

function getLineSpan(sf: ts.SourceFile, node: ts.Node): { startLine: number; endLine: number } {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  return { startLine: start, endLine: end };
}

function getDecoratorInfo(
  node: ts.Node,
): { name: string; arg: string | null }[] {
  const modifiers = ts.canHaveDecorators(node) ? ts.getDecorators(node) : undefined;
  if (!modifiers) return [];
  const results: { name: string; arg: string | null }[] = [];
  for (const dec of modifiers) {
    if (ts.isCallExpression(dec.expression) && ts.isIdentifier(dec.expression.expression)) {
      const name = dec.expression.expression.text;
      const firstArg = dec.expression.arguments[0];
      const arg =
        firstArg && ts.isStringLiteralLike(firstArg) ? firstArg.text : null;
      results.push({ name, arg });
    } else if (ts.isIdentifier(dec.expression)) {
      results.push({ name: dec.expression.text, arg: null });
    }
  }
  return results;
}

function joinRoutePaths(prefix: string, subPath: string | null): string {
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
  const cleanSub = (subPath ?? '').replace(/^\/+|\/+$/g, '');
  const joined = [cleanPrefix, cleanSub].filter(Boolean).join('/');
  return joined ? `/${joined}` : '/';
}

const HTTP_DECORATORS = new Map<string, string>([
  ['Get', 'GET'],
  ['Post', 'POST'],
  ['Patch', 'PATCH'],
  ['Put', 'PUT'],
  ['Delete', 'DELETE'],
  ['All', 'ALL'],
]);

const NEXT_HTTP_HANDLERS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

export function parseCodeFile(filePath: string, content: string): ParsedCodeResult {
  const ext = getFileExtension(filePath);
  const symbols: ParsedCodeSymbol[] = [];
  const imports = new Set<string>();

  if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'].includes(ext)) {
    const scriptKind =
      ext === 'tsx'
        ? ts.ScriptKind.TSX
        : ext === 'jsx'
          ? ts.ScriptKind.JSX
          : ext === 'js' || ext === 'mjs' || ext === 'cjs'
            ? ts.ScriptKind.JS
            : ts.ScriptKind.TS;

    const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
    const isNextRouteFile = /(^|\/)route\.(ts|js|tsx|jsx)$/i.test(filePath);

    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
        imports.add(node.moduleSpecifier.text);
      } else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteralLike(node.moduleSpecifier)
      ) {
        imports.add(node.moduleSpecifier.text);
      } else if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        node.arguments[0] &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        imports.add(node.arguments[0].text);
      } else if (ts.isClassDeclaration(node) && node.name) {
        const span = getLineSpan(sf, node);
        const classDecorators = getDecoratorInfo(node);
        const controllerDec = classDecorators.find((d) => d.name === 'Controller');
        const controllerPrefix = controllerDec?.arg ?? '';
        symbols.push({
          name: node.name.text,
          kind: 'CLASS',
          signature: controllerDec
            ? `@Controller('${controllerPrefix}') class ${node.name.text}`
            : `class ${node.name.text}`,
          routeMethod: null,
          routePath: controllerDec ? joinRoutePaths(controllerPrefix, null) : null,
          ...span,
        });

        for (const member of node.members) {
          if (ts.isMethodDeclaration(member) && member.name) {
            const methodName = member.name.getText(sf);
            const mSpan = getLineSpan(sf, member);
            const mDecs = getDecoratorInfo(member);
            const httpDec = mDecs.find((d) => HTTP_DECORATORS.has(d.name));
            const routeMethod = httpDec ? (HTTP_DECORATORS.get(httpDec.name) ?? null) : null;
            const routePath =
              httpDec && controllerDec
                ? joinRoutePaths(controllerPrefix, httpDec.arg)
                : httpDec
                  ? joinRoutePaths('', httpDec.arg)
                  : null;
            const paramsText = member.parameters
              .map((p) => p.name.getText(sf))
              .join(', ');

            symbols.push({
              name: `${node.name.text}.${methodName}`,
              kind: httpDec ? 'ROUTE' : 'METHOD',
              signature: `${methodName}(${paramsText})`,
              routeMethod,
              routePath,
              ...mSpan,
            });
          }
        }
        return;
      } else if (ts.isFunctionDeclaration(node) && node.name) {
        const span = getLineSpan(sf, node);
        const fnName = node.name.text;
        const paramsText = node.parameters.map((p) => p.name.getText(sf)).join(', ');
        const isNextApiHandler = isNextRouteFile && NEXT_HTTP_HANDLERS.has(fnName);
        const isComponent =
          (ext === 'tsx' || ext === 'jsx') && /^[A-Z]/.test(fnName);

        symbols.push({
          name: fnName,
          kind: isNextApiHandler ? 'ROUTE' : isComponent ? 'COMPONENT' : 'FUNCTION',
          signature: `function ${fnName}(${paramsText})`,
          routeMethod: isNextApiHandler ? fnName : null,
          routePath: isNextApiHandler ? `/${filePath.replace(/^src\/app\//, '').replace(/\/route\.[a-z]+$/, '')}` : null,
          ...span,
        });
      } else if (ts.isInterfaceDeclaration(node)) {
        const span = getLineSpan(sf, node);
        symbols.push({
          name: node.name.text,
          kind: 'INTERFACE',
          signature: `interface ${node.name.text}`,
          routeMethod: null,
          routePath: null,
          ...span,
        });
      } else if (ts.isTypeAliasDeclaration(node)) {
        const span = getLineSpan(sf, node);
        symbols.push({
          name: node.name.text,
          kind: 'INTERFACE',
          signature: `type ${node.name.text}`,
          routeMethod: null,
          routePath: null,
          ...span,
        });
      } else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (
            ts.isIdentifier(decl.name) &&
            decl.initializer &&
            (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
          ) {
            const span = getLineSpan(sf, decl);
            const fnName = decl.name.text;
            const isComponent =
              (ext === 'tsx' || ext === 'jsx') && /^[A-Z]/.test(fnName);
            symbols.push({
              name: fnName,
              kind: isComponent ? 'COMPONENT' : 'FUNCTION',
              signature: `const ${fnName} = (...) => ...`,
              routeMethod: null,
              routePath: null,
              ...span,
            });
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
    return { symbols: symbols.slice(0, 120), imports: [...imports] };
  }

  if (ext === 'prisma') {
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(/^\s*model\s+([A-Za-z0-9_]+)\s*\{/);
      if (m) {
        let end = i + 1;
        while (end < lines.length && !/^\s*\}/.test(lines[end])) end += 1;
        symbols.push({
          name: m[1],
          kind: 'MODEL',
          signature: `model ${m[1]}`,
          routeMethod: null,
          routePath: null,
          startLine: i + 1,
          endLine: Math.min(lines.length, end + 1),
        });
      }
    }
    return { symbols, imports: [] };
  }

  if (ext === 'py' || ext === 'go') {
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const pyMatch =
        ext === 'py'
          ? lines[i].match(/^\s*(?:async\s+)?(def|class)\s+([A-Za-z0-9_]+)/)
          : lines[i].match(/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)/);
      if (pyMatch) {
        const isClass = ext === 'py' && pyMatch[1] === 'class';
        const symName = ext === 'py' ? pyMatch[2] : pyMatch[1];
        symbols.push({
          name: symName,
          kind: isClass ? 'CLASS' : 'FUNCTION',
          signature: lines[i].trim().slice(0, 140),
          routeMethod: null,
          routePath: null,
          startLine: i + 1,
          endLine: i + 1,
        });
      }
    }
  }

  return { symbols: symbols.slice(0, 120), imports: [...imports] };
}

export function resolveImportTarget(
  sourcePath: string,
  rawImport: string,
  knownPaths: Set<string>,
): string | null {
  let candidateBase = '';
  if (rawImport.startsWith('.')) {
    const sourceDir = path.posix.dirname(sourcePath);
    candidateBase = path.posix.normalize(path.posix.join(sourceDir, rawImport));
  } else if (rawImport.startsWith('@/')) {
    candidateBase = `src/${rawImport.slice(2)}`;
  } else {
    return null;
  }

  const strippedJs = candidateBase.replace(/\.(js|mjs|cjs)$/i, '');
  const attempts = [
    candidateBase,
    strippedJs,
    `${strippedJs}.ts`,
    `${strippedJs}.tsx`,
    `${strippedJs}.js`,
    `${strippedJs}.jsx`,
    `${strippedJs}/index.ts`,
    `${strippedJs}/index.tsx`,
    `${strippedJs}/index.js`,
  ];

  for (const attempt of attempts) {
    if (knownPaths.has(attempt)) return attempt;
  }
  return null;
}

export function isResolvableRepoLink(
  linkPath: string,
  knownPaths: Set<string>,
): boolean {
  const clean = linkPath.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  if (!clean) return true;
  if (knownPaths.has(clean)) return true;

  const lowerClean = clean.toLowerCase();
  const candidates = [
    `${clean}.md`,
    `${clean}.mdx`,
    `${clean}/README.md`,
    `${clean}/readme.md`,
    `${clean}.ts`,
    `${clean}.tsx`,
    `${clean}.js`,
  ];
  for (const candidate of candidates) {
    if (knownPaths.has(candidate)) return true;
  }

  const dirPrefix = `${lowerClean}/`;
  for (const known of knownPaths) {
    const lowerKnown = known.toLowerCase();
    if (lowerKnown === lowerClean || lowerKnown.startsWith(dirPrefix)) {
      return true;
    }
  }
  return false;
}

export function parseMarkdownSections(
  filePath: string,
  content: string,
): ParsedDocSection[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const sections: ParsedDocSection[] = [];
  const docDir = path.posix.dirname(filePath);

  let currentHeading = path.posix.basename(filePath);
  let currentLevel = 1;
  let currentStart = 1;
  let currentLines: string[] = [];

  const flush = (endLine: number) => {
    const body = currentLines.join('\n').trim();
    if (!body && sections.length > 0) return;

    const codeMatches = body.match(/```/g);
    const codeSnippetsCount = codeMatches ? Math.floor(codeMatches.length / 2) : 0;

    const linkedSet = new Set<string>();
    const mdLinkRegex = /\[[^\]]+\]\(([^)#\s?]+)(?:[?#][^)\s]*)?\)/g;
    let m: RegExpExecArray | null;
    while ((m = mdLinkRegex.exec(body)) !== null) {
      const target = m[1].trim();
      if (
        !target ||
        target.startsWith('http://') ||
        target.startsWith('https://') ||
        target.startsWith('mailto:') ||
        target.startsWith('tel:') ||
        target.startsWith('#')
      ) {
        continue;
      }
      const normalized = target.startsWith('/')
        ? target.slice(1)
        : path.posix.normalize(path.posix.join(docDir === '.' ? '' : docDir, target));
      if (normalized && normalized !== '.' && !normalized.startsWith('..')) {
        linkedSet.add(normalized.replace(/\/+$/, ''));
      }
    }

    const backtickPathRegex = /`((?:src|docs|prisma|test|tests)\/[A-Za-z0-9_./-]+\.[a-z0-9]+)`/g;
    while ((m = backtickPathRegex.exec(body)) !== null) {
      linkedSet.add(m[1]);
    }

    sections.push({
      heading: currentHeading.slice(0, 180),
      level: currentLevel,
      startLine: currentStart,
      endLine: Math.max(currentStart, endLine),
      content: body.slice(0, 4000),
      codeSnippetsCount,
      linkedPaths: [...linkedSet],
    });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const hMatch = lines[i].match(/^\s*(#{1,3})\s+(.+?)\s*#*\s*$/);
    if (hMatch) {
      if (i > 0 && currentLines.some((l) => l.trim().length > 0)) {
        flush(i);
      }
      currentHeading = hMatch[2].trim();
      currentLevel = hMatch[1].length;
      currentStart = i + 1;
      currentLines = [];
    } else {
      currentLines.push(lines[i]);
    }
  }
  flush(lines.length);

  return sections.slice(0, 80);
}

export function buildEmbeddingChunksForFile(params: {
  filePath: string;
  fileType: RepoFileType;
  content: string;
  symbols: ParsedCodeSymbol[];
  docSections: ParsedDocSection[];
}): PreparedEmbeddingChunk[] {
  const chunks: PreparedEmbeddingChunk[] = [];
  const lines = params.content.replace(/\r\n/g, '\n').split('\n');

  if (params.fileType === 'DOC') {
    for (const sec of params.docSections) {
      if (!sec.content.trim()) continue;
      const chunkText = [
        `Document: ${params.filePath}`,
        `Section: ${'#'.repeat(sec.level)} ${sec.heading} (L${sec.startLine}-${sec.endLine})`,
        sec.content.slice(0, 1400),
      ].join('\n');
      chunks.push({
        chunkType: 'DOC_SECTION',
        filePath: params.filePath,
        symbolName: sec.heading,
        startLine: sec.startLine,
        endLine: sec.endLine,
        content: chunkText,
        contentHash: sha256Text(chunkText),
      });
    }
    return chunks.slice(0, 24);
  }

  if (params.fileType === 'TEST') {
    const snippet = lines.slice(0, 80).join('\n').slice(0, 1500);
    const symbolSummary = params.symbols.map((s) => s.name).slice(0, 15).join(', ');
    const chunkText = [
      `Test File: ${params.filePath}`,
      symbolSummary ? `Tests / Symbols: ${symbolSummary}` : '',
      snippet,
    ]
      .filter(Boolean)
      .join('\n');
    chunks.push({
      chunkType: 'TEST_FILE',
      filePath: params.filePath,
      symbolName: symbolSummary || null,
      startLine: 1,
      endLine: Math.min(lines.length, 80),
      content: chunkText,
      contentHash: sha256Text(chunkText),
    });
    return chunks;
  }

  if (params.symbols.length > 0) {
    const topSymbols = params.symbols
      .filter((s) => s.kind !== 'METHOD' || s.routePath)
      .slice(0, 16);

    for (const sym of topSymbols) {
      const slice = lines
        .slice(Math.max(0, sym.startLine - 1), Math.min(lines.length, sym.endLine))
        .join('\n')
        .slice(0, 1300);
      const header = [
        `File: ${params.filePath} (L${sym.startLine}-${sym.endLine})`,
        `Symbol: ${sym.kind} ${sym.name}`,
        sym.routeMethod && sym.routePath ? `Endpoint: ${sym.routeMethod} ${sym.routePath}` : '',
        sym.signature ? `Signature: ${sym.signature}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      const chunkText = `${header}\n${slice}`.trim();
      chunks.push({
        chunkType: 'CODE_SYMBOL',
        filePath: params.filePath,
        symbolName: sym.name,
        startLine: sym.startLine,
        endLine: sym.endLine,
        content: chunkText,
        contentHash: sha256Text(chunkText),
      });
    }
    return chunks;
  }

  if (params.content.trim()) {
    const chunkText = `File: ${params.filePath}\n${params.content.slice(0, 1400)}`;
    chunks.push({
      chunkType: 'CODE_SYMBOL',
      filePath: params.filePath,
      symbolName: null,
      startLine: 1,
      endLine: Math.min(lines.length, 80),
      content: chunkText,
      contentHash: sha256Text(chunkText),
    });
  }

  return chunks;
}
