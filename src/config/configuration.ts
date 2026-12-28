export default () => ({
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  frontendUrl: (process.env.FRONTEND_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  auth: {
    jwtSecret: process.env.JWT_SECRET ?? '',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
    internalApiSecret: (
      process.env.INTERNAL_API_SECRET ?? 'dev-internal-sync-secret-16chars'
    )
      .trim()
      .replace(/^["']|["']$/g, ''),
  },
  integrations: {
    githubToken: process.env.GITHUB_TOKEN ?? '',
    githubClientId: process.env.GITHUB_CLIENT_ID ?? '',
    githubClientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
    githubOAuthRedirectUri:
      process.env.GITHUB_OAUTH_REDIRECT_URI ??
      'http://localhost:4000/api/github/oauth/callback',
    githubWebhookSecret: process.env.GITHUB_WEBHOOK_SECRET ?? '',
    azureClientId: process.env.AZURE_CLIENT_ID ?? '',
    azureClientSecret: process.env.AZURE_CLIENT_SECRET ?? '',
    azureTenantId: process.env.AZURE_TENANT_ID ?? 'common',
    azureOAuthRedirectUri:
      process.env.AZURE_OAUTH_REDIRECT_URI ??
      'http://localhost:4000/api/azure-devops/oauth/callback',
    azureDevOpsPat: process.env.AZURE_DEVOPS_PAT ?? '',
    azureDevOpsOrg: process.env.AZURE_DEVOPS_ORG ?? '',
    groqApiKey: process.env.GROQ_API_KEY ?? '',
    groqModel: process.env.GROQ_MODEL ?? 'openai/gpt-oss-120b',
    geminiApiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
    geminiEmbeddingModel:
      (process.env.GEMINI_EMBEDDING_MODEL ?? 'gemini-embedding-001').trim() ||
      'gemini-embedding-001',
    smtpHost: process.env.SMTP_HOST ?? '',
    smtpPort: Number(process.env.SMTP_PORT ?? 587),
    smtpUser: process.env.SMTP_USER ?? '',
    smtpPass: process.env.SMTP_PASS ?? '',
    smtpFrom: process.env.SMTP_FROM ?? 'engops@internal.local',
    resendApiKey: (process.env.RESEND_API_KEY ?? '').trim(),
    resendFrom: (process.env.RESEND_FROM ?? '').trim(),
    teamsWebhookUrl: process.env.TEAMS_WEBHOOK_URL ?? '',
  },
});
