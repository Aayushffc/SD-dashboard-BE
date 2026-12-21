export default () => ({
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  auth: {
    jwtSecret: process.env.JWT_SECRET ?? '',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
    internalApiSecret:
      process.env.INTERNAL_API_SECRET ?? 'dev-internal-sync-secret-16chars',
  },
  integrations: {
    githubToken: process.env.GITHUB_TOKEN ?? '',
    azureDevOpsPat: process.env.AZURE_DEVOPS_PAT ?? '',
    openAiApiKey: process.env.OPENAI_API_KEY ?? '',
    awsBedrockModelId: process.env.AWS_BEDROCK_MODEL_ID ?? '',
  },
});
