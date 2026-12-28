import { z } from 'zod';
import {
  generateMomSchema,
  generateTicketsSchema,
  linkAiContextSchema,
} from '../ai/dto/ai.dto.js';
import { loginSchema } from '../auth/dto/login.dto.js';
import { oauthSyncSchema } from '../auth/dto/oauth-sync.dto.js';
import {
  azureConnectSchema,
  azureDiscoverSchema,
} from '../azure-devops/dto/azure-devops.dto.js';
import { docSchema } from '../documentation/dto/documentation.dto.js';
import {
  askCodebaseSchema,
  connectRepoSchema,
  dispatchWorkflowSchema,
  importDocsSchema,
  proposeDocPrSchema,
  registerWebhookSchema,
  savePatSchema,
  syncRepoSchema,
  updateRepoSettingsSchema,
} from '../github/dto/github.dto.js';
import {
  functionalitiesListSchema,
  moduleDecisionSchema,
  moduleQuickFieldsSchema,
  moduleRequirementSchema,
  moduleSchema,
  moduleTaskSchema,
  moduleTechnicalSchema,
  submoduleSchema,
} from '../platform-modules/dto/module.dto.js';
import { projectSchema } from '../projects/dto/project.dto.js';
import {
  aiGenerateQaPlanSchema,
  createManualRunSchema,
  createQaDefectSchema,
  createQaSuiteSchema,
  createQaTestCaseSchema,
  pushDefectSchema,
  qaSignOffSchema,
  triggerCiTestRunSchema,
  updateQaDefectSchema,
  updateQaSuiteSchema,
  updateQaTestCaseSchema,
  updateTestProfileSchema,
} from '../qa/dto/qa.dto.js';
import {
  addManualChangeSchema,
  approvalDecisionSchema,
  collectChangesSchema,
  createReleaseFromPrSchema,
  createReleaseSchema,
  createReleaseTemplateSchema,
  generateNotesSchema,
  publishReleaseSchema,
  repoAutomationSchema,
  updateChangeSchema,
  updateNoteSchema,
  updateReleaseSchema,
  updateReleaseTemplateSchema,
} from '../releases/dto/releases.dto.js';
import {
  milestoneSchema,
  milestoneStatusPatchSchema,
  releaseSchema,
} from '../roadmap/dto/roadmap.dto.js';
import {
  createAutomationRuleSchema,
  createDestinationSchema,
  createScheduleSchema,
  createTemplateSchema,
  triggerAutomationEventSchema,
  triggerDeliverySchema,
  updateAutomationRuleSchema,
  updateDestinationSchema,
  updateScheduleSchema,
  updateTemplateSchema,
} from '../scheduler/dto/scheduler.dto.js';
import { settingsSchema } from '../settings/dto/settings.dto.js';
import { createUserSchema } from '../users/dto/create-user.dto.js';
import { updateUserSchema } from '../users/dto/update-user.dto.js';
import { createRoleSchema } from '../rbac/dto/create-role.dto.js';
import { updateRoleSchema } from '../rbac/dto/update-role.dto.js';
import { setRolePermissionsSchema } from '../rbac/dto/set-role-permissions.dto.js';
import { setUserRolesSchema } from '../rbac/dto/set-user-roles.dto.js';

function zodToOpenApiSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

function jsonRequestBody(
  schemaRef: string,
  example: Record<string, unknown>,
  required = true,
) {
  return {
    required,
    content: {
      'application/json': {
        schema: { $ref: `#/components/schemas/${schemaRef}` },
        example,
      },
    },
  };
}

function jsonResponse(
  description: string,
  example: unknown,
  schema?: Record<string, unknown>,
) {
  return {
    description,
    content: {
      'application/json': {
        schema: schema ?? { type: 'object' },
        example,
      },
    },
  };
}

const error400 = jsonResponse('Validation or integration error', {
  statusCode: 400,
  message: 'Invalid request payload',
  error: 'Bad Request',
});

const error401 = jsonResponse('Missing or invalid Bearer JWT', {
  statusCode: 401,
  message: 'Unauthorized',
});

export function buildOpenApiDocument() {
  const schemas = {
    LoginDto: zodToOpenApiSchema(loginSchema),
    OAuthSyncDto: zodToOpenApiSchema(oauthSyncSchema),
    CreateUserDto: zodToOpenApiSchema(createUserSchema),
    UpdateUserDto: zodToOpenApiSchema(updateUserSchema),
    ProjectDto: zodToOpenApiSchema(projectSchema),
    ConnectRepoDto: zodToOpenApiSchema(connectRepoSchema),
    SyncRepoDto: zodToOpenApiSchema(syncRepoSchema),
    SavePatDto: zodToOpenApiSchema(savePatSchema),
    ImportDocsDto: zodToOpenApiSchema(importDocsSchema),
    DispatchWorkflowDto: zodToOpenApiSchema(dispatchWorkflowSchema),
    UpdateRepoSettingsDto: zodToOpenApiSchema(updateRepoSettingsSchema),
    RegisterWebhookDto: zodToOpenApiSchema(registerWebhookSchema),
    AskCodebaseDto: zodToOpenApiSchema(askCodebaseSchema),
    ProposeDocPrDto: zodToOpenApiSchema(proposeDocPrSchema),
    AzureConnectDto: zodToOpenApiSchema(azureConnectSchema),
    AzureDiscoverDto: zodToOpenApiSchema(azureDiscoverSchema),
    LinkAiContextDto: zodToOpenApiSchema(linkAiContextSchema),
    GenerateTicketsDto: zodToOpenApiSchema(generateTicketsSchema),
    GenerateMomDto: zodToOpenApiSchema(generateMomSchema),
    ModuleDto: zodToOpenApiSchema(moduleSchema),
    ModuleQuickFieldsDto: zodToOpenApiSchema(moduleQuickFieldsSchema),
    ModuleTechnicalDto: zodToOpenApiSchema(moduleTechnicalSchema),
    FunctionalitiesListDto: zodToOpenApiSchema(functionalitiesListSchema),
    SubmoduleDto: zodToOpenApiSchema(submoduleSchema),
    ModuleRequirementDto: zodToOpenApiSchema(moduleRequirementSchema),
    ModuleTaskDto: zodToOpenApiSchema(moduleTaskSchema),
    ModuleDecisionDto: zodToOpenApiSchema(moduleDecisionSchema),
    ReleaseDto: zodToOpenApiSchema(releaseSchema),
    MilestoneDto: zodToOpenApiSchema(milestoneSchema),
    MilestoneStatusPatchDto: zodToOpenApiSchema(milestoneStatusPatchSchema),
    DocDto: zodToOpenApiSchema(docSchema),
    SettingsDto: zodToOpenApiSchema(settingsSchema),
    CreateTemplateDto: zodToOpenApiSchema(createTemplateSchema),
    UpdateTemplateDto: zodToOpenApiSchema(updateTemplateSchema),
    CreateDestinationDto: zodToOpenApiSchema(createDestinationSchema),
    UpdateDestinationDto: zodToOpenApiSchema(updateDestinationSchema),
    CreateScheduleDto: zodToOpenApiSchema(createScheduleSchema),
    UpdateScheduleDto: zodToOpenApiSchema(updateScheduleSchema),
    TriggerDeliveryDto: zodToOpenApiSchema(triggerDeliverySchema),
    CreateAutomationRuleDto: zodToOpenApiSchema(createAutomationRuleSchema),
    UpdateAutomationRuleDto: zodToOpenApiSchema(updateAutomationRuleSchema),
    TriggerAutomationEventDto: zodToOpenApiSchema(triggerAutomationEventSchema),
    CreateReleaseDto: zodToOpenApiSchema(createReleaseSchema),
    CreateReleaseFromPrDto: zodToOpenApiSchema(createReleaseFromPrSchema),
    UpdateReleaseDto: zodToOpenApiSchema(updateReleaseSchema),
    CollectChangesDto: zodToOpenApiSchema(collectChangesSchema),
    AddManualChangeDto: zodToOpenApiSchema(addManualChangeSchema),
    UpdateChangeDto: zodToOpenApiSchema(updateChangeSchema),
    GenerateNotesDto: zodToOpenApiSchema(generateNotesSchema),
    UpdateNoteDto: zodToOpenApiSchema(updateNoteSchema),
    ApprovalDecisionDto: zodToOpenApiSchema(approvalDecisionSchema),
    PublishReleaseDto: zodToOpenApiSchema(publishReleaseSchema),
    CreateReleaseTemplateDto: zodToOpenApiSchema(createReleaseTemplateSchema),
    UpdateReleaseTemplateDto: zodToOpenApiSchema(updateReleaseTemplateSchema),
    RepoAutomationDto: zodToOpenApiSchema(repoAutomationSchema),
    CreateRoleDto: zodToOpenApiSchema(createRoleSchema),
    UpdateRoleDto: zodToOpenApiSchema(updateRoleSchema),
    SetRolePermissionsDto: zodToOpenApiSchema(setRolePermissionsSchema),
    SetUserRolesDto: zodToOpenApiSchema(setUserRolesSchema),
    UpdateTestProfileDto: zodToOpenApiSchema(updateTestProfileSchema),
    CreateQaSuiteDto: zodToOpenApiSchema(createQaSuiteSchema),
    UpdateQaSuiteDto: zodToOpenApiSchema(updateQaSuiteSchema),
    CreateQaTestCaseDto: zodToOpenApiSchema(createQaTestCaseSchema),
    UpdateQaTestCaseDto: zodToOpenApiSchema(updateQaTestCaseSchema),
    AiGenerateQaPlanDto: zodToOpenApiSchema(aiGenerateQaPlanSchema),
    CreateManualRunDto: zodToOpenApiSchema(createManualRunSchema),
    TriggerCiTestRunDto: zodToOpenApiSchema(triggerCiTestRunSchema),
    CreateQaDefectDto: zodToOpenApiSchema(createQaDefectSchema),
    UpdateQaDefectDto: zodToOpenApiSchema(updateQaDefectSchema),
    PushDefectDto: zodToOpenApiSchema(pushDefectSchema),
    QaSignOffDto: zodToOpenApiSchema(qaSignOffSchema),
  };

  return {
    openapi: '3.0.3',
    info: {
      title: 'Engineering Operations Platform API',
      version: '1.0.0',
      description:
        'NestJS backend API with Zod-validated request schemas, GitHub OAuth & Actions, Azure DevOps background sync, Groq AI ticket generation, and Platform Roadmap endpoints.',
    },
    servers: [
      {
        url: 'https://sd-dashboard-be.onrender.com',
        description: 'Production (Render)',
      },
      {
        url: 'http://localhost:4000',
        description: 'Local Development',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas,
    },
    security: [{ bearerAuth: [] }],
    paths: {
      '/api/health': {
        get: {
          tags: ['Health'],
          security: [],
          summary: 'Liveness check',
          parameters: [
            {
              name: 'db',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['true', 'false'] },
            },
          ],
          responses: {
            '200': jsonResponse('Service is healthy', {
              status: 'ok',
              timestamp: '2026-12-22T01:30:00.000Z',
            }),
          },
        },
      },
      '/api/health/db': {
        get: {
          tags: ['Health'],
          security: [],
          summary: 'PostgreSQL connectivity check',
          responses: {
            '200': jsonResponse('Database connected', {
              status: 'ok',
              database: 'connected',
              timestamp: '2026-12-22T01:30:00.000Z',
            }),
          },
        },
      },
      '/api/auth/login': {
        post: {
          tags: ['Auth'],
          security: [],
          summary: 'Sign in with email & password',
          requestBody: jsonRequestBody('LoginDto', {
            email: 'admin@engops.local',
            password: 'password123',
          }),
          responses: {
            '200': jsonResponse('JWT access token and user profile', {
              accessToken: 'eyJhbGciOiJIUzI1NiIs...',
              user: {
                id: 'cm123',
                name: 'Aayush Soni',
                email: 'admin@engops.local',
                permissions: ['workspace:read', 'settings:manage'],
                designation: 'Engineering Lead',
              },
            }),
            '400': error400,
          },
        },
      },
      '/api/auth/oauth-sync': {
        post: {
          tags: ['Auth'],
          security: [],
          summary: 'Sync OAuth login from NextAuth (requires x-internal-secret)',
          requestBody: jsonRequestBody('OAuthSyncDto', {
            email: 'user@company.com',
            name: 'Jane Doe',
            provider: 'github',
            providerAccountId: '123456',
          }),
          responses: {
            '200': jsonResponse('Synced user and JWT', {
              accessToken: 'eyJhbGciOiJIUzI1NiIs...',
              user: { id: 'cm123', email: 'user@company.com', permissions: ['workspace:read'] },
            }),
            '401': error401,
          },
        },
      },
      '/api/auth/me': {
        get: {
          tags: ['Auth'],
          summary: 'Get authenticated user profile',
          responses: {
            '200': jsonResponse('Current user', {
              id: 'cm123',
              name: 'Aayush Soni',
              email: 'admin@engops.local',
              permissions: ['workspace:read', 'settings:manage'],
            }),
            '401': error401,
          },
        },
      },
      '/api/users': {
        get: {
          tags: ['Users'],
          summary: 'List workspace users',
          responses: {
            '200': jsonResponse('Array of users', [
              { id: 'cm123', name: 'Aayush Soni', email: 'admin@engops.local', roles: [{ id: 'role_1', name: 'Admin' }], isActive: true },
            ]),
            '401': error401,
          },
        },
        post: {
          tags: ['Users'],
          summary: 'Create a workspace user',
          requestBody: jsonRequestBody('CreateUserDto', {
            name: 'Jane Doe',
            email: 'jane@company.com',
            password: 'securePassword123',
            roleIds: ['role_3'],
            designation: 'Backend Engineer',
          }),
          responses: {
            '201': jsonResponse('User created', { id: 'cm456', email: 'jane@company.com' }),
            '400': error400,
          },
        },
      },
      '/api/users/{id}': {
        patch: {
          tags: ['Users'],
          summary: 'Update user profile or role',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateUserDto', {
            roleIds: ['role_2'],
            designation: 'Tech Lead',
            isActive: true,
          }),
          responses: {
            '200': jsonResponse('User updated', { id: 'cm456', roles: [{ id: 'role_2', name: 'Project Manager' }] }),
            '400': error400,
          },
        },
      },
      '/api/permissions': {
        get: {
          tags: ['RBAC'],
          summary: 'List the permission catalogue grouped by module',
          responses: {
            '200': jsonResponse('Permissions by module', [
              {
                module: 'modules',
                permissions: [
                  { id: 'perm_1', key: 'module:write', description: 'Create and edit modules and submodules.', module: 'modules' },
                ],
              },
            ]),
            '401': error401,
          },
        },
      },
      '/api/roles': {
        get: {
          tags: ['RBAC'],
          summary: 'List roles with permission and user counts',
          responses: {
            '200': jsonResponse('Array of roles', [
              { id: 'role_1', name: 'Admin', isSystem: true, isActive: true, _count: { permissions: 10, users: 1 } },
            ]),
            '401': error401,
          },
        },
        post: {
          tags: ['RBAC'],
          summary: 'Create a custom role',
          requestBody: jsonRequestBody('CreateRoleDto', {
            name: 'QA Lead',
            description: 'Manages QA sign-off and test reporting.',
            permissionKeys: ['workspace:read', 'task:write'],
          }),
          responses: {
            '201': jsonResponse('Role created', { id: 'role_2', name: 'QA Lead', isSystem: false }),
            '400': error400,
            '409': jsonResponse('Role name already exists', { statusCode: 409, message: 'Role with name QA Lead already exists' }),
          },
        },
      },
      '/api/roles/{id}': {
        get: {
          tags: ['RBAC'],
          summary: 'Get a role with its permissions',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': jsonResponse('Role detail', { id: 'role_1', name: 'Admin', permissions: [] }),
            '404': jsonResponse('Role not found', { statusCode: 404, message: 'Role missing not found' }),
          },
        },
        patch: {
          tags: ['RBAC'],
          summary: 'Update role name, description, or status',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateRoleDto', {
            name: 'QA Lead',
            description: 'Updated description.',
            isActive: false,
          }),
          responses: {
            '200': jsonResponse('Role updated', { id: 'role_2', name: 'QA Lead', isActive: false }),
            '400': error400,
          },
        },
        delete: {
          tags: ['RBAC'],
          summary: 'Delete a custom role (blocked for system roles and roles assigned to users)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': jsonResponse('Deleted', { deleted: true }),
            '400': jsonResponse('System role cannot be deleted', { statusCode: 400, message: 'System roles cannot be deleted' }),
            '409': jsonResponse('Role assigned to users', { statusCode: 409, message: 'Role Admin is assigned to 1 user(s) and cannot be deleted' }),
          },
        },
      },
      '/api/roles/{id}/permissions': {
        get: {
          tags: ['RBAC'],
          summary: 'List permissions assigned to a role',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': jsonResponse('Array of permissions', [
              { id: 'perm_1', key: 'workspace:read', module: 'workspace' },
            ]),
          },
        },
        put: {
          tags: ['RBAC'],
          summary: 'Replace the full permission set of a role',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('SetRolePermissionsDto', {
            permissionKeys: ['workspace:read', 'module:write'],
          }),
          responses: {
            '200': jsonResponse('Updated permissions', [
              { id: 'perm_1', key: 'workspace:read', module: 'workspace' },
            ]),
            '400': error400,
          },
        },
      },
      '/api/users/{id}/roles': {
        get: {
          tags: ['RBAC'],
          summary: 'List roles assigned to a user',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': jsonResponse('Array of roles', [
              { id: 'role_1', name: 'Admin', isSystem: true, isActive: true },
            ]),
          },
        },
        put: {
          tags: ['RBAC'],
          summary: 'Replace the full set of roles assigned to a user',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('SetUserRolesDto', {
            roleIds: ['role_1', 'role_3'],
          }),
          responses: {
            '200': jsonResponse('Updated roles', [
              { id: 'role_1', name: 'Admin', isSystem: true, isActive: true },
            ]),
            '400': error400,
            '404': jsonResponse('User not found', { statusCode: 404, message: 'User missing not found' }),
          },
        },
      },
      '/api/dashboard': {
        get: {
          tags: ['Dashboard'],
          summary: 'Get overview statistics, modules, and upcoming milestones',
          responses: {
            '200': jsonResponse('Dashboard overview', {
              stats: { totalModules: 6, activeModules: 3, totalProjects: 4 },
              modules: [],
              upcomingMilestones: [],
            }),
            '401': error401,
          },
        },
      },
      '/api/projects': {
        get: {
          tags: ['Projects'],
          summary: 'List Hub Projects with linked GitHub repos, Azure DevOps boards, and delivery channels',
          responses: {
            '200': jsonResponse('Projects workspace', { projects: [], users: [] }),
          },
        },
        post: {
          tags: ['Projects'],
          summary: 'Create a Hub Project',
          requestBody: jsonRequestBody('ProjectDto', {
            code: 'SD-HUB',
            name: 'Engineering Operations Hub',
            description: 'Central internal engineering platform',
            status: 'ACTIVE',
            techStack: 'Next.js, NestJS, Prisma',
          }),
          responses: {
            '201': jsonResponse('Project created', { id: 'prj_1', code: 'SD-HUB' }),
            '400': error400,
          },
        },
      },
      '/api/projects/{id}': {
        get: {
          tags: ['Projects'],
          summary: 'Get full Hub Project details (repos, runs, PRs, Azure Board, channels, releases, docs)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Project details', { project: {}, users: [] }) },
        },
        patch: {
          tags: ['Projects'],
          summary: 'Update a Hub Project',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ProjectDto', {
            code: 'SD-HUB',
            name: 'Engineering Operations Hub',
            status: 'ACTIVE',
          }),
          responses: { '200': jsonResponse('Updated project', { id: 'prj_1' }) },
        },
        delete: {
          tags: ['Projects'],
          summary: 'Delete a Hub Project (cascades connected repos and Azure board)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Deleted', { deleted: true }) },
        },
      },
      '/api/github': {
        get: {
          tags: ['GitHub'],
          summary: 'Get connected repos, workflow runs, PRs, and OAuth/PAT status',
          responses: {
            '200': jsonResponse('GitHub workspace', {
              repositories: [],
              workflowRuns: [],
              pullRequests: [],
              oauthStatus: { oauthConfigured: true, connected: true, patConfigured: false },
            }),
          },
        },
      },
      '/api/github/oauth/url': {
        get: {
          tags: ['GitHub'],
          summary: 'Generate GitHub OAuth authorization URL (supports multiple accounts & returnTo)',
          parameters: [
            { name: 'returnTo', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: {
            '200': jsonResponse('OAuth URL', { url: 'https://github.com/login/oauth/authorize?...' }),
          },
        },
      },
      '/api/github/accounts/{id}': {
        delete: {
          tags: ['GitHub'],
          summary: 'Remove a specific connected GitHub OAuth or PAT account',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Removed', { removed: true }) },
        },
      },
      '/api/github/pat': {
        post: {
          tags: ['GitHub'],
          summary: 'Save per-user GitHub PAT fallback for restricted organizations',
          requestBody: jsonRequestBody('SavePatDto', { token: 'ghp_example_token_123456' }),
          responses: { '200': jsonResponse('PAT saved', { saved: true, githubUsername: 'octocat' }) },
        },
        delete: {
          tags: ['GitHub'],
          summary: 'Clear saved GitHub PAT fallback',
          responses: { '200': jsonResponse('PAT cleared', { cleared: true }) },
        },
      },
      '/api/github/available-repos': {
        get: {
          tags: ['GitHub'],
          summary: 'List accessible repositories for the connected GitHub user',
          responses: {
            '200': jsonResponse('Repository list', [
              { id: 1, fullName: 'Tapsy-LLC-Org/Tapsy-backend-Node', isPrivate: true, defaultBranch: 'main' },
            ]),
          },
        },
      },
      '/api/github/repos/connect': {
        post: {
          tags: ['GitHub'],
          summary: 'Connect & sync a GitHub repo (README, docs/, PRs, Actions) into an existing Hub Project',
          requestBody: jsonRequestBody('ConnectRepoDto', {
            repoInput: 'Aayushffc/SD-Dashboard',
            projectId: 'prj_1',
            importReadmeToDocs: true,
          }),
          responses: {
            '200': jsonResponse('Repository synced', {
              fullName: 'Aayushffc/SD-Dashboard',
              runsCount: 4,
              prsCount: 2,
              docsImportedCount: 3,
              projectCode: 'SD-DASHBOARD',
            }),
            '400': error400,
          },
        },
      },
      '/api/github/repos/{id}/sync': {
        post: {
          tags: ['GitHub'],
          summary: 'Re-sync a connected GitHub repository',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('SyncRepoDto', { token: null }, false),
          responses: {
            '200': jsonResponse('Re-synced', { fullName: 'Aayushffc/SD-Dashboard', runsCount: 4, prsCount: 2 }),
          },
        },
      },
      '/api/github/repos/{id}/details': {
        get: {
          tags: ['GitHub'],
          summary: 'Inspect repository docs/, workflows (dispatch inputs), branches, and tech stack files',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': jsonResponse('Repository explorer details', {
              workflows: [],
              branches: ['main'],
              docFiles: [{ path: 'README.md', size: 1200 }],
              techSignals: ['package.json', 'render.yaml'],
            }),
          },
        },
      },
      '/api/github/repos/{id}/index': {
        post: {
          tags: ['GitHub'],
          summary: 'Run full or incremental 4-layer indexing (Files, AST Symbols, Docs, Gemini pgvector embeddings)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('IndexRepoDto', { mode: 'full' }),
          responses: {
            '200': jsonResponse('Indexing summary', {
              repositoryId: 'repo_1',
              mode: 'full',
              indexedCommitSha: 'a1b2c3d',
              filesProcessed: 64,
              embeddedChunks: 120,
            }),
          },
        },
      },
      '/api/github/repos/{id}/settings': {
        patch: {
          tags: ['GitHub'],
          summary: 'Update repository doc sync mode (RESTRICTED requires settings:manage permission)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateRepoSettingsDto', { docSyncMode: 'READ_ONLY' }),
          responses: {
            '200': jsonResponse('Updated repository settings', {
              id: 'repo_1',
              fullName: 'org/app',
              docSyncMode: 'READ_ONLY',
            }),
          },
        },
      },
      '/api/github/repos/{id}/webhook': {
        post: {
          tags: ['GitHub'],
          summary: 'Register incremental GitHub webhook on the connected repository',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('RegisterWebhookDto', {
            webhookBaseUrl: 'https://sd-dashboard-be.onrender.com',
          }),
          responses: {
            '200': jsonResponse('Webhook registered', {
              registered: true,
              webhookId: 123456,
              webhookUrl: 'https://sd-dashboard-be.onrender.com/api/github/webhooks',
            }),
          },
        },
      },
      '/api/github/repos/{id}/intelligence': {
        get: {
          tags: ['GitHub'],
          summary: 'Get 4-layer repository intelligence (freshness SHA, files, AST symbols, test links, doc health, branches, tags, issues)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': jsonResponse('Repository intelligence payload', {}),
          },
        },
      },
      '/api/github/repos/{id}/workspace': {
        get: {
          tags: ['GitHub'],
          summary: 'Get full Repository Workspace data (overview, code tree, docs, PR analyses, commits, testing profile, dependencies)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Full repository workspace payload', {}) },
        },
      },
      '/api/github/repos/{id}/ask': {
        post: {
          tags: ['GitHub'],
          summary: 'Ask a natural-language question about the repository codebase and trace module flows',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('AskCodebaseDto', {
            question: 'How does authentication work in this project?',
          }),
          responses: { '200': jsonResponse('Answer with trace chain and source references', {}) },
        },
      },
      '/api/github/repos/{id}/prs/{prNumber}/analyze': {
        post: {
          tags: ['GitHub'],
          summary: 'Analyze a PR for affected modules, related docs, existing tests, risk level, and recommended test suites',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'prNumber', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          responses: { '200': jsonResponse('PR analysis record', {}) },
        },
      },
      '/api/github/repos/{id}/docs/edit': {
        get: {
          tags: ['GitHub'],
          summary: 'Fetch current GitHub Markdown file and linked Hub Document for diff/edit (Markdown docs only)',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'path', in: 'query', required: true, schema: { type: 'string' } },
          ],
          responses: { '200': jsonResponse('Markdown file edit payload', {}) },
        },
      },
      '/api/github/repos/{id}/docs/propose-pr': {
        post: {
          tags: ['GitHub'],
          summary: 'Save Markdown documentation changes locally or create a docs/* branch and open a GitHub PR (no source code edits allowed)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ProposeDocPrDto', {
            filePath: 'README.md',
            content: '# Updated documentation',
            summary: 'Update API setup docs',
          }),
          responses: { '200': jsonResponse('Doc PR result', { mode: 'PR_BASED', prNumber: 42 }) },
        },
      },
      '/api/github/projects/{projectId}/search': {
        get: {
          tags: ['GitHub'],
          summary: 'Semantic pgvector + AST dependency search across a Hub Project repositories',
          parameters: [
            { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
          ],
          responses: { '200': jsonResponse('Ranked code, doc, and test matches', []) },
        },
      },
      '/api/github/webhooks': {
        post: {
          tags: ['GitHub'],
          summary: 'Public GitHub webhook receiver for incremental push indexing and PR/workflow/issue sync',
          responses: { '200': jsonResponse('Webhook event processed', { processed: true }) },
        },
      },
      '/api/github/repos/{id}/import-docs': {
        post: {
          tags: ['GitHub'],
          summary: 'Import selected or all repository markdown files into Documentation',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ImportDocsDto', { paths: ['docs/architecture.md'] }),
          responses: { '200': jsonResponse('Docs imported', { importedCount: 1, titles: ['Repo — docs/architecture.md'] }) },
        },
      },
      '/api/github/repos/{id}/workflows/{workflowId}/dispatch': {
        post: {
          tags: ['GitHub'],
          summary: 'Trigger a GitHub Actions workflow_dispatch run',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: jsonRequestBody('DispatchWorkflowDto', { ref: 'main', inputs: { environment: 'staging' } }),
          responses: { '200': jsonResponse('Workflow dispatched', { dispatched: true, ref: 'main' }) },
        },
      },
      '/api/azure-devops': {
        get: {
          tags: ['Azure DevOps'],
          summary: 'List Azure DevOps connections, synced work items, and project summary briefs',
          responses: {
            '200': jsonResponse('Azure DevOps workspace', {
              connections: [],
              workItems: [],
              projects: [],
              briefs: [],
              hasEnvPat: true,
              defaultOrganization: 'MechlinTechno',
            }),
          },
        },
      },
      '/api/azure-devops/discover': {
        post: {
          tags: ['Azure DevOps'],
          summary: 'Discover all projects inside an Azure DevOps organization',
          requestBody: jsonRequestBody('AzureDiscoverDto', { organization: 'MechlinTechno' }),
          responses: {
            '200': jsonResponse('Discovered projects', {
              organization: 'MechlinTechno',
              projects: [{ id: 'az_1', name: 'Ghost-QA', visibility: 'private' }],
            }),
            '400': error400,
          },
        },
      },
      '/api/azure-devops/connect': {
        post: {
          tags: ['Azure DevOps'],
          summary: 'Connect & sync an Azure DevOps board into an existing Hub Project',
          requestBody: jsonRequestBody('AzureConnectDto', {
            projectId: 'prj_1',
            organization: 'MechlinTechno',
            azureProject: 'Ghost-QA',
          }),
          responses: {
            '200': jsonResponse('Synced project', {
              syncedCount: 35,
              reposCount: 2,
              pipelinesCount: 1,
              projectCode: 'GHOST-QA',
            }),
          },
        },
      },
      '/api/azure-devops/connections/{id}': {
        delete: {
          tags: ['Azure DevOps'],
          summary: 'Remove Azure DevOps link and delete its synced work items',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Removed', { deleted: true, deletedWorkItems: 35 }) },
        },
      },
      '/api/ai/workspace': {
        get: {
          tags: ['AI'],
          summary: 'Get AI workspace context (projects, repos, Azure boards, Groq model status)',
          responses: {
            '200': jsonResponse('AI workspace', {
              aiConfigured: true,
              provider: 'Groq',
              model: 'openai/gpt-oss-120b',
              projects: [],
              repositories: [],
              azureConnections: [],
            }),
          },
        },
      },
      '/api/ai/link-context': {
        post: {
          tags: ['AI'],
          summary: 'Link multiple GitHub repositories and an Azure Board to one Hub Project',
          requestBody: jsonRequestBody('LinkAiContextDto', {
            projectId: 'prj_1',
            repositoryIds: ['repo_be', 'repo_fe'],
            azureConnectionId: 'az_conn_1',
          }),
          responses: {
            '200': jsonResponse('Context linked', { linked: true, projectCode: 'SD-HUB', linkedReposCount: 2 }),
          },
        },
      },
      '/api/ai/generate-mom': {
        post: {
          tags: ['AI'],
          summary: 'Generate detailed Minutes of Meeting (MOM) from a meeting transcript using project context',
          requestBody: jsonRequestBody('GenerateMomDto', {
            transcript: 'Admin: Let us finalize the Teams webhook integration by Friday...',
            projectId: 'prj_1',
            meetingTitle: 'Weekly Architecture Sync',
            meetingDate: '2026-12-22',
          }),
          responses: {
            '200': jsonResponse('Generated MOM', {
              subject: 'ENG-OPS – Weekly Architecture Sync – MOM (2026-12-22)',
              markdownBody: '# Meeting Minutes...',
            }),
            '400': error400,
          },
        },
      },
      '/api/ai/generate-tickets': {
        post: {
          tags: ['AI'],
          summary: 'Generate Azure Boards tickets & downloadable CSV grounded in multi-repo code, docs, and Azure tickets',
          requestBody: jsonRequestBody('GenerateTicketsDto', {
            requirement: 'Add webhook signature verification and retry queue across BE and FE settings UI.',
            projectId: 'prj_1',
            repositoryIds: ['repo_be', 'repo_fe'],
            azureConnectionId: 'az_conn_1',
            includeCodeContext: true,
            includeDocsContext: true,
            includeAzureContext: true,
            ticketGranularity: 'balanced',
          }),
          responses: {
            '200': jsonResponse('Generated breakdown & CSV', {
              model: 'openai/gpt-oss-120b',
              analysis: { summary: 'Requires NestJS webhook guard and Next.js settings form.', affectedModules: ['webhooks', 'settings'] },
              tickets: [{ ref: 'T-1', workItemType: 'Feature', title: 'Webhook Verification', priority: 2 }],
              csvContent: 'ID,Work Item Type,Title,...',
              fileName: 'sd-hub-azure-tickets.csv',
            }),
            '400': error400,
          },
        },
      },
      '/api/ai/push-azure-tickets': {
        post: {
          tags: ['AI'],
          summary: 'Create generated AI tickets directly in Azure DevOps with hierarchy links',
          requestBody: jsonRequestBody('PushAiTicketsDto', {
            azureConnectionId: 'az_conn_1',
            tickets: [
              {
                ref: 'FEAT-1',
                workItemType: 'Feature',
                layer: 'General',
                title: 'Webhook Verification',
                priority: 2,
              },
            ],
          }),
          responses: {
            '200': jsonResponse('Created Azure DevOps work item IDs & URLs', {
              organization: 'MechlinTechno',
              azureProject: 'EngOps',
              createdCount: 1,
              failedCount: 0,
              createdItems: [
                {
                  ref: 'FEAT-1',
                  externalId: 1428,
                  workItemType: 'Feature',
                  url: 'https://dev.azure.com/...',
                },
              ],
              errors: [],
            }),
            '400': error400,
          },
        },
      },
      '/api/modules': {
        get: {
          tags: ['Modules'],
          summary: 'List all platform modules with submodules and counts',
          responses: { '200': jsonResponse('Modules list', { modules: [], users: [], releases: [] }) },
        },
        post: {
          tags: ['Modules'],
          summary: 'Create a platform module',
          requestBody: jsonRequestBody('ModuleDto', {
            code: 'MOD-G',
            name: 'Incident Response',
            shortDescription: 'Centralized incident triage and alerts',
            description: 'Detailed module specification...',
            purpose: 'Reduce MTTR across services',
            status: 'PLANNED',
            priority: 'HIGH',
            progress: 0,
          }),
          responses: { '201': jsonResponse('Module created', { id: 'mod_1', code: 'MOD-G' }) },
        },
      },
      '/api/modules/{id}': {
        get: {
          tags: ['Modules'],
          summary: 'Get full module details',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Module detail', { module: {}, users: [], releases: [] }) },
        },
        patch: {
          tags: ['Modules'],
          summary: 'Update a platform module',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ModuleDto', {
            code: 'MOD-A',
            name: 'Workflow Automation Engine',
            shortDescription: 'Automate engineering workflows',
            description: '...',
            purpose: '...',
            status: 'IN_PROGRESS',
            priority: 'HIGH',
            progress: 45,
          }),
          responses: { '200': jsonResponse('Updated', { id: 'mod_1' }) },
        },
        delete: {
          tags: ['Modules'],
          summary: 'Delete a platform module',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Deleted', { deleted: true }) },
        },
      },
      '/api/modules/{id}/quick-fields': {
        patch: {
          tags: ['Modules'],
          summary: 'Quickly update module status, priority, or progress',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ModuleQuickFieldsDto', { status: 'IN_PROGRESS', progress: 50 }),
          responses: { '200': jsonResponse('Updated', { id: 'mod_1', progress: 50 }) },
        },
      },
      '/api/modules/{id}/technical': {
        patch: {
          tags: ['Modules'],
          summary: 'Update module architecture & technical notes',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ModuleTechnicalDto', { architectureNotes: 'Event-driven NestJS workers' }),
          responses: { '200': jsonResponse('Updated', { id: 'mod_1' }) },
        },
      },
      '/api/modules/{id}/functionalities': {
        patch: {
          tags: ['Modules'],
          summary: 'Update module planned functionalities list',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('FunctionalitiesListDto', {
            items: [{ name: 'MOM Sync', description: 'Distribute MOMs', status: 'PLANNED' }],
          }),
          responses: { '200': jsonResponse('Updated', { id: 'mod_1' }) },
        },
      },
      '/api/modules/{id}/submodules': {
        post: {
          tags: ['Modules'],
          summary: 'Add a submodule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('SubmoduleDto', {
            name: 'Teams Notifications',
            description: 'Post release alerts to Teams',
            status: 'PLANNED',
            priority: 'HIGH',
            progress: 10,
          }),
          responses: { '201': jsonResponse('Submodule created', { id: 'sub_1' }) },
        },
      },
      '/api/modules/{id}/requirements': {
        post: {
          tags: ['Modules'],
          summary: 'Add a requirement to a module',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ModuleRequirementDto', {
            title: 'Webhook signature check',
            description: 'Verify HMAC SHA-256 signatures',
            type: 'SECURITY',
            priority: 'CRITICAL',
          }),
          responses: { '201': jsonResponse('Requirement created', { id: 'req_1' }) },
        },
      },
      '/api/modules/{id}/tasks': {
        post: {
          tags: ['Modules'],
          summary: 'Add a task to a module',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ModuleTaskDto', {
            title: 'Implement OAuth state JWT',
            priority: 'HIGH',
            status: 'IN_PROGRESS',
          }),
          responses: { '201': jsonResponse('Task created', { id: 'tsk_1' }) },
        },
      },
      '/api/modules/{id}/decisions': {
        post: {
          tags: ['Modules'],
          summary: 'Record an architectural decision for a module',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ModuleDecisionDto', {
            title: 'Use Groq for AI Ticket Drafting',
            topic: 'AI Provider',
            description: 'Low-latency inference for codebase context.',
            status: 'APPROVED',
          }),
          responses: { '201': jsonResponse('Decision created', { id: 'dec_1' }) },
        },
      },
      '/api/roadmap': {
        get: {
          tags: ['Roadmap'],
          summary: 'List roadmap releases, milestones, and linked modules',
          responses: { '200': jsonResponse('Roadmap workspace', { releases: [], allModules: [] }) },
        },
      },
      '/api/roadmap/releases': {
        post: {
          tags: ['Roadmap'],
          summary: 'Create a roadmap release',
          requestBody: jsonRequestBody('ReleaseDto', {
            code: 'R6',
            name: 'R6 – Governance',
            description: 'Audit trails and compliance reporting',
            status: 'PLANNED',
          }),
          responses: { '201': jsonResponse('Release created', { id: 'rel_1', code: 'R6' }) },
        },
      },
      '/api/roadmap/milestones': {
        post: {
          tags: ['Roadmap'],
          summary: 'Create a milestone under a release',
          requestBody: jsonRequestBody('MilestoneDto', {
            releaseId: 'rel_1',
            title: 'Audit log export',
            status: 'NOT_STARTED',
          }),
          responses: { '201': jsonResponse('Milestone created', { id: 'ms_1' }) },
        },
      },
      '/api/roadmap/milestones/{id}/status': {
        patch: {
          tags: ['Roadmap'],
          summary: 'Update milestone status',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('MilestoneStatusPatchDto', { status: 'COMPLETED' }),
          responses: { '200': jsonResponse('Status updated', { id: 'ms_1', status: 'COMPLETED' }) },
        },
      },
      '/api/documentation': {
        get: {
          tags: ['Documentation'],
          summary: 'List platform and imported repository documents',
          responses: { '200': jsonResponse('Documents list', { documents: [], projects: [], modules: [] }) },
        },
        post: {
          tags: ['Documentation'],
          summary: 'Create a documentation record',
          requestBody: jsonRequestBody('DocDto', {
            title: 'Architecture Overview',
            category: 'PLATFORM_ARCHITECTURE',
            content: '# Architecture\n...',
          }),
          responses: { '201': jsonResponse('Document created', { id: 'doc_1' }) },
        },
      },
      '/api/documentation/{id}': {
        patch: {
          tags: ['Documentation'],
          summary: 'Update a document (increments revision)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('DocDto', {
            title: 'Architecture Overview',
            category: 'PLATFORM_ARCHITECTURE',
            content: '# Updated Architecture\n...',
          }),
          responses: { '200': jsonResponse('Updated', { id: 'doc_1', version: 2 }) },
        },
        delete: {
          tags: ['Documentation'],
          summary: 'Delete a document',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Deleted', { deleted: true }) },
        },
      },
      '/api/settings': {
        get: {
          tags: ['Settings'],
          summary: 'Get workspace configuration and integration readiness',
          responses: { '200': jsonResponse('Settings payload', { workspace: {}, users: [], envStatus: {} }) },
        },
        patch: {
          tags: ['Settings'],
          summary: 'Update workspace metadata',
          requestBody: jsonRequestBody('SettingsDto', {
            workspaceName: 'Engineering Operations Hub',
            currentPhase: 'Phase 1 — Integrations & AI',
          }),
          responses: { '200': jsonResponse('Updated', { workspaceName: 'Engineering Operations Hub' }) },
        },
      },
      '/api/settings/email-provider': {
        patch: {
          tags: ['Settings'],
          summary: 'Enable/disable SMTP or Resend and choose active email provider (Admin only)',
          requestBody: jsonRequestBody('EmailProviderDto', {
            activeEmailProvider: 'RESEND',
            smtpEnabled: false,
            resendEnabled: true,
          }),
          responses: {
            '200': jsonResponse('Updated workspace settings and email provider status', {}),
            '400': jsonResponse('Credentials not configured for selected provider', { message: 'Resend is not available' }),
          },
        },
      },
      '/api/scheduler': {
        get: {
          tags: ['Scheduler'],
          summary: 'Get Scheduling & Automated Delivery workspace overview',
          responses: {
            '200': jsonResponse('Scheduler workspace data', {
              stats: { totalSchedules: 2, activeSchedules: 1, sentDeliveries: 5 },
              providerStatus: { smtpConfigured: false, teamsWebhookConfigured: false },
              schedules: [],
              templates: [],
              destinations: [],
              executions: [],
            }),
          },
        },
      },
      '/api/scheduler/templates': {
        get: {
          tags: ['Scheduler'],
          summary: 'List content templates',
          responses: { '200': jsonResponse('Templates list', []) },
        },
        post: {
          tags: ['Scheduler'],
          summary: 'Create a reusable content template',
          requestBody: jsonRequestBody('CreateTemplateDto', {
            name: 'Weekly Engineering Update',
            contentType: 'WEEKLY_REPORT',
            subjectTemplate: 'Weekly Report — {{ProjectName}}',
            bodyTemplate: 'Highlights:\n{{Highlights}}',
            variables: ['ProjectName', 'Highlights'],
          }),
          responses: { '201': jsonResponse('Template created', { id: 'tpl_1' }) },
        },
      },
      '/api/scheduler/templates/{id}': {
        patch: {
          tags: ['Scheduler'],
          summary: 'Update a content template',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateTemplateDto', { name: 'Updated Template' }),
          responses: { '200': jsonResponse('Template updated', { id: 'tpl_1' }) },
        },
        delete: {
          tags: ['Scheduler'],
          summary: 'Delete a content template',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Template deleted', { deleted: true }) },
        },
      },
      '/api/scheduler/destinations': {
        get: {
          tags: ['Scheduler'],
          summary: 'List delivery destinations (Email groups, Teams channels, Dashboard)',
          responses: { '200': jsonResponse('Destinations list', []) },
        },
        post: {
          tags: ['Scheduler'],
          summary: 'Create a delivery destination',
          requestBody: jsonRequestBody('CreateDestinationDto', {
            name: 'Engineering Management Email Group',
            channelType: 'EMAIL',
            emailRecipients: ['pm@engops.internal'],
          }),
          responses: { '201': jsonResponse('Destination created', { id: 'dest_1' }) },
        },
      },
      '/api/scheduler/destinations/{id}': {
        patch: {
          tags: ['Scheduler'],
          summary: 'Update a delivery destination',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateDestinationDto', { isActive: true }),
          responses: { '200': jsonResponse('Destination updated', { id: 'dest_1' }) },
        },
        delete: {
          tags: ['Scheduler'],
          summary: 'Delete a delivery destination',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Destination deleted', { deleted: true }) },
        },
      },
      '/api/scheduler/schedules': {
        post: {
          tags: ['Scheduler'],
          summary: 'Create a one-time or recurring delivery schedule',
          requestBody: jsonRequestBody('CreateScheduleDto', {
            title: 'Friday Engineering Summary',
            contentType: 'WEEKLY_REPORT',
            subject: 'Weekly Report — ENG-OPS',
            body: 'Summary of completed work and blockers.',
            destinationIds: ['dest_1'],
            frequency: 'WEEKLY',
            timezone: 'Asia/Kolkata',
            runAt: '2026-12-25T11:30:00.000Z',
            weekdays: [5],
            timeOfDay: '17:00',
          }),
          responses: { '201': jsonResponse('Schedule created', { id: 'sch_1' }), '400': error400 },
        },
      },
      '/api/scheduler/schedules/{id}': {
        patch: {
          tags: ['Scheduler'],
          summary: 'Update a schedule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateScheduleDto', { status: 'PAUSED' }),
          responses: { '200': jsonResponse('Schedule updated', { id: 'sch_1' }) },
        },
        delete: {
          tags: ['Scheduler'],
          summary: 'Delete a schedule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Schedule deleted', { deleted: true }) },
        },
      },
      '/api/scheduler/schedules/{id}/pause': {
        post: {
          tags: ['Scheduler'],
          summary: 'Pause a schedule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Schedule paused', { status: 'PAUSED' }) },
        },
      },
      '/api/scheduler/schedules/{id}/resume': {
        post: {
          tags: ['Scheduler'],
          summary: 'Resume a paused schedule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Schedule resumed', { status: 'ACTIVE' }) },
        },
      },
      '/api/scheduler/schedules/{id}/skip-next': {
        post: {
          tags: ['Scheduler'],
          summary: 'Skip the next occurrence of a recurring schedule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Next occurrence skipped', { id: 'sch_1' }) },
        },
      },
      '/api/scheduler/schedules/{id}/duplicate': {
        post: {
          tags: ['Scheduler'],
          summary: 'Duplicate a schedule as a draft',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '201': jsonResponse('Schedule duplicated', { id: 'sch_2' }) },
        },
      },
      '/api/scheduler/schedules/{id}/run-now': {
        post: {
          tags: ['Scheduler'],
          summary: 'Trigger an immediate delivery execution for a schedule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '201': jsonResponse('Delivery executed', { status: 'SENT' }) },
        },
      },
      '/api/scheduler/deliveries/trigger': {
        post: {
          tags: ['Scheduler'],
          summary: 'Send an ad-hoc delivery immediately (or queue for approval)',
          requestBody: jsonRequestBody('TriggerDeliveryDto', {
            title: 'Production Deployment Notice',
            contentType: 'ANNOUNCEMENT',
            subject: '[PROD] Release v1.2 Deployed',
            body: 'Deployment completed successfully.',
            destinationIds: ['dest_1'],
          }),
          responses: { '201': jsonResponse('Delivery triggered', { id: 'exec_1', status: 'SENT' }) },
        },
      },
      '/api/scheduler/deliveries/{id}/approve': {
        post: {
          tags: ['Scheduler'],
          summary: 'Approve and dispatch an execution awaiting approval',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Delivery approved & dispatched', { status: 'SENT' }) },
        },
      },
      '/api/scheduler/deliveries/{id}/retry': {
        post: {
          tags: ['Scheduler'],
          summary: 'Retry failed destination attempts for an execution',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Delivery retried', { status: 'SENT' }) },
        },
      },
      '/api/scheduler/deliveries/{id}/cancel': {
        post: {
          tags: ['Scheduler'],
          summary: 'Cancel a queued or pending delivery execution',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Delivery cancelled', { status: 'CANCELLED' }) },
        },
      },
      '/api/scheduler/rules': {
        post: {
          tags: ['Scheduler'],
          summary: 'Create an event-triggered automation rule with conditions',
          requestBody: jsonRequestBody('CreateAutomationRuleDto', {
            name: 'Production Deployment Failure Alert',
            eventType: 'DEPLOYMENT_FAILED',
            conditions: { environment: 'production', onlyOnFailure: true },
            contentType: 'DEPLOYMENT_NOTIFICATION',
            subjectTemplate: '[ALERT] {{ProjectName}} Deployment Failed ({{Environment}})',
            bodyTemplate: 'Branch {{branch}} failed deployment. Error: {{error}}',
            destinationIds: ['dest_1'],
          }),
          responses: { '201': jsonResponse('Rule created', { id: 'rule_1' }) },
        },
      },
      '/api/scheduler/rules/{id}': {
        patch: {
          tags: ['Scheduler'],
          summary: 'Update or toggle an automation rule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateAutomationRuleDto', { isActive: false }),
          responses: { '200': jsonResponse('Rule updated', { id: 'rule_1' }) },
        },
        delete: {
          tags: ['Scheduler'],
          summary: 'Delete an automation rule',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Rule deleted', { deleted: true }) },
        },
      },
      '/api/scheduler/events/trigger': {
        post: {
          tags: ['Scheduler'],
          summary: 'Emit or simulate an engineering event to evaluate matching automation rules',
          requestBody: jsonRequestBody('TriggerAutomationEventDto', {
            eventType: 'PR_MERGED',
            context: { ProjectName: 'ENG-OPS', branch: 'main', prTitle: 'Add Scheduler' },
          }),
          responses: { '201': jsonResponse('Event evaluated', { matchedRules: 1, executions: [] }) },
        },
      },
      '/api/releases': {
        get: {
          tags: ['Releases'],
          summary: 'List product releases, templates, projects, and publishing destinations',
          responses: { '200': jsonResponse('Releases workspace', { stats: {}, releases: [] }) },
        },
        post: {
          tags: ['Releases'],
          summary: 'Create a project release and optionally collect changes from GitHub & Azure Boards',
          requestBody: jsonRequestBody('CreateReleaseDto', {
            projectId: 'prj_1',
            name: 'ENG-OPS v1.2.0',
            version: '1.2.0',
            releaseType: 'MINOR',
            environment: 'PRODUCTION',
            autoCollect: true,
          }),
          responses: { '201': jsonResponse('Release created', { id: 'rel_1' }), '400': error400 },
        },
      },
      '/api/releases/changelog': {
        get: {
          tags: ['Releases'],
          summary: 'Searchable release history across versions, features, fixes, and ticket IDs',
          parameters: [
            { name: 'q', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'projectId', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'environment', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: { '200': jsonResponse('Changelog entries', []) },
        },
      },
      '/api/releases/{id}': {
        get: {
          tags: ['Releases'],
          summary: 'Get full release details (changes, versioned notes, approvals, publications)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Release detail', { id: 'rel_1' }) },
        },
        patch: {
          tags: ['Releases'],
          summary: 'Update release metadata or deployment status',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateReleaseDto', { deploymentStatus: 'DEPLOYED' }),
          responses: { '200': jsonResponse('Updated', { id: 'rel_1' }) },
        },
        delete: {
          tags: ['Releases'],
          summary: 'Delete a release record',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Deleted', { deleted: true }) },
        },
      },
      '/api/releases/{id}/collect-changes': {
        post: {
          tags: ['Releases'],
          summary: 'Collect merged PRs, commits, and Azure Boards work items for the release',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('CollectChangesDto', {
            includeGitHub: true,
            includeAzure: true,
          }),
          responses: { '201': jsonResponse('Changes collected', { id: 'rel_1', changes: [] }) },
        },
      },
      '/api/releases/{id}/changes': {
        post: {
          tags: ['Releases'],
          summary: 'Add a manual change entry to a release',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('AddManualChangeDto', {
            title: 'Upgraded Neon PostgreSQL pooler configuration',
            category: 'INFRASTRUCTURE',
            visibility: 'INTERNAL_ONLY',
          }),
          responses: { '201': jsonResponse('Change added', { id: 'chg_1' }) },
        },
      },
      '/api/releases/{id}/changes/{changeId}': {
        patch: {
          tags: ['Releases'],
          summary: 'Update category, visibility, or exclusion status on a collected change',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'changeId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: jsonRequestBody('UpdateChangeDto', {
            category: 'NEW_FEATURES',
            visibility: 'PUBLIC',
            isExcluded: false,
          }),
          responses: { '200': jsonResponse('Change updated', { id: 'chg_1' }) },
        },
        delete: {
          tags: ['Releases'],
          summary: 'Remove a change entry',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'changeId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { '200': jsonResponse('Deleted', { deleted: true }) },
        },
      },
      '/api/releases/{id}/generate-notes': {
        post: {
          tags: ['Releases'],
          summary: 'Generate AI release notes for a target audience',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('GenerateNotesDto', {
            audience: 'INTERNAL',
          }),
          responses: { '201': jsonResponse('Notes generated', { id: 'rel_1', notes: [] }) },
        },
      },
      '/api/releases/{id}/notes/{noteId}': {
        patch: {
          tags: ['Releases'],
          summary: 'Save edits to release notes',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'noteId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: jsonRequestBody('UpdateNoteDto', {
            markdownContent: '# Release v1.2.0\n\n## New Features\n- Added Release Notes module.',
          }),
          responses: { '200': jsonResponse('Note saved', { id: 'rel_1' }) },
        },
      },
      '/api/releases/{id}/submit-review': {
        post: {
          tags: ['Releases'],
          summary: 'Submit release notes for team & manager review',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '201': jsonResponse('Submitted', { status: 'UNDER_REVIEW' }) },
        },
      },
      '/api/releases/{id}/approve': {
        post: {
          tags: ['Releases'],
          summary: 'Approve, reject, or request changes on release notes',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('ApprovalDecisionDto', {
            decision: 'APPROVED',
            comment: 'Verified with QA & staging deployment.',
          }),
          responses: { '201': jsonResponse('Decision recorded', { status: 'APPROVED' }) },
        },
      },
      '/api/releases/{id}/publish': {
        post: {
          tags: ['Releases'],
          summary: 'Publish release notes to Changelog, GitHub Releases, Email, and Teams',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('PublishReleaseDto', {
            audience: 'INTERNAL',
            publishToChangelog: true,
            publishToGitHub: true,
            destinationIds: [],
          }),
          responses: { '201': jsonResponse('Published', { status: 'PUBLISHED' }) },
        },
      },
      '/api/releases/{id}/publications/{publicationId}/retry': {
        post: {
          tags: ['Releases'],
          summary: 'Retry a single failed destination publication',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'publicationId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { '201': jsonResponse('Retried', { id: 'rel_1' }) },
        },
      },
      '/api/releases/templates': {
        post: {
          tags: ['Releases'],
          summary: 'Create a reusable release note template',
          requestBody: jsonRequestBody('CreateReleaseTemplateDto', {
            name: 'Customer Release Format',
            defaultAudience: 'USER_FACING',
            templateBody: '# {{ProjectName}} {{ReleaseVersion}}\n{{NewFeatures}}',
          }),
          responses: { '201': jsonResponse('Template created', { id: 'rtpl_1' }) },
        },
      },
      '/api/releases/templates/{templateId}': {
        patch: {
          tags: ['Releases'],
          summary: 'Update a release template',
          parameters: [{ name: 'templateId', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateReleaseTemplateDto', { requireApproval: true }),
          responses: { '200': jsonResponse('Updated', { id: 'rtpl_1' }) },
        },
        delete: {
          tags: ['Releases'],
          summary: 'Delete a release template',
          parameters: [{ name: 'templateId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Deleted', { deleted: true }) },
        },
      },
      '/api/releases/repositories/{repoId}/refs': {
        get: {
          tags: ['Releases'],
          summary: 'Fetch live GitHub branches and tags for a connected repository',
          parameters: [{ name: 'repoId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('Repository refs', { defaultBranch: 'main', branches: [], tags: [] }) },
        },
      },
      '/api/releases/repositories/{repoId}/latest-pr': {
        get: {
          tags: ['Releases'],
          summary: 'Fetch the latest merged PR, its commits, recent commits, and linked AB# tickets on a branch',
          parameters: [
            { name: 'repoId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'branch', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'prNumber', in: 'query', required: false, schema: { type: 'integer' } },
          ],
          responses: { '200': jsonResponse('Latest merged PR details', { latestPr: null, recentMergedPrs: [] }) },
        },
      },
      '/api/releases/from-pr': {
        post: {
          tags: ['Releases'],
          summary: 'Create a release and generate AI notes directly from a merged PR or branch commits',
          requestBody: jsonRequestBody('CreateReleaseFromPrDto', {
            repositoryId: 'repo_1',
            branch: 'main',
          }),
          responses: { '201': jsonResponse('Release created with generated notes', { id: 'rel_1' }) },
        },
      },
      '/api/releases/repositories/{repoId}/automation': {
        patch: {
          tags: ['Releases'],
          summary: 'Configure webhook-only auto-release branches and GitHub webhook registration',
          parameters: [{ name: 'repoId', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('RepoAutomationDto', {
            autoReleaseOnPush: true,
            autoReleaseBranches: ['main'],
          }),
          responses: { '200': jsonResponse('Updated', { id: 'repo_1', autoReleaseOnPush: true }) },
        },
      },
      '/api/releases/webhooks/github': {
        post: {
          tags: ['Releases'],
          security: [],
          summary: 'Public GitHub Webhook receiver (push / pull_request) for automatic release notes & channel delivery',
          responses: { '201': jsonResponse('Processed webhook', { id: 'rel_1' }) },
        },
      },
      '/api/qa': {
        get: {
          tags: ['Testing & QA'],
          summary: 'Get Testing & QA workspace (profiles, suites, test cases, runs, defects, quality metrics)',
          parameters: [{ name: 'projectId', in: 'query', required: false, schema: { type: 'string' } }],
          responses: { '200': jsonResponse('QA workspace payload', {}) },
        },
      },
      '/api/qa/profiles/{repositoryId}': {
        patch: {
          tags: ['Testing & QA'],
          summary: 'Review, override, and verify a repository test profile',
          parameters: [{ name: 'repositoryId', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('UpdateTestProfileDto', { isVerified: true }),
          responses: { '200': jsonResponse('Updated test profile', {}) },
        },
      },
      '/api/qa/suites': {
        post: {
          tags: ['Testing & QA'],
          summary: 'Create a QA test suite',
          requestBody: jsonRequestBody('CreateQaSuiteDto', { projectId: 'proj_1', name: 'Auth Regression' }),
          responses: { '201': jsonResponse('Created suite', {}) },
        },
      },
      '/api/qa/cases': {
        post: {
          tags: ['Testing & QA'],
          summary: 'Create a QA test case',
          requestBody: jsonRequestBody('CreateQaTestCaseDto', {
            projectId: 'proj_1',
            title: 'Verify login succeeds with valid credentials',
            expectedResult: 'JWT returned cleanly',
          }),
          responses: { '201': jsonResponse('Created test case', {}) },
        },
      },
      '/api/qa/ai-plan': {
        post: {
          tags: ['Testing & QA'],
          summary: 'Generate AI QA test cases from module, Azure ticket, PR diff, and codebase context',
          requestBody: jsonRequestBody('AiGenerateQaPlanDto', { projectId: 'proj_1', prompt: 'Auth login flow' }),
          responses: { '200': jsonResponse('Generated test plan', { createdCount: 4 }) },
        },
      },
      '/api/qa/runs/manual': {
        post: {
          tags: ['Testing & QA'],
          summary: 'Record manual QA execution results (case, suite, module, ticket, PR, or regression)',
          requestBody: jsonRequestBody('CreateManualRunDto', { projectId: 'proj_1', results: [] }),
          responses: { '201': jsonResponse('Recorded QA run', {}) },
        },
      },
      '/api/qa/runs/ci': {
        post: {
          tags: ['Testing & QA'],
          summary: 'Trigger an automated GitHub Actions test workflow run',
          requestBody: jsonRequestBody('TriggerCiTestRunDto', {
            projectId: 'proj_1',
            repositoryId: 'repo_1',
            workflowId: '1234',
            ref: 'main',
          }),
          responses: { '201': jsonResponse('Triggered CI QA run', {}) },
        },
      },
      '/api/qa/defects': {
        post: {
          tags: ['Testing & QA'],
          summary: 'Log a QA defect with automated failure & commit correlation',
          requestBody: jsonRequestBody('CreateQaDefectDto', {
            projectId: 'proj_1',
            title: 'Login fails on invalid role',
            description: 'Returns 500 instead of 403',
          }),
          responses: { '201': jsonResponse('Created defect', {}) },
        },
      },
      '/api/qa/defects/{id}/push': {
        post: {
          tags: ['Testing & QA'],
          summary: 'Push a QA defect to Azure DevOps (Bug) or GitHub (Issue)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('PushDefectDto', { target: 'AZURE_DEVOPS' }),
          responses: { '200': jsonResponse('Pushed defect', {}) },
        },
      },
      '/api/qa/releases/{releaseId}/sign-off': {
        patch: {
          tags: ['Testing & QA'],
          summary: 'Approve or reject QA quality gate sign-off for a release',
          parameters: [{ name: 'releaseId', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonRequestBody('QaSignOffDto', { qaSignOffStatus: 'PASSED' }),
          responses: { '200': jsonResponse('Updated release sign-off', {}) },
        },
      },
    },
  };
}
