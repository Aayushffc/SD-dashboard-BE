import type { GeneratedTicketItem, TicketLayer } from '../ai/ai.service.js';

export type TemplateRequirementType =
  | 'FUNCTIONAL'
  | 'NON_FUNCTIONAL'
  | 'TECHNICAL'
  | 'SECURITY'
  | 'INFRASTRUCTURE'
  | 'INTEGRATION'
  | 'UX_UI';

export interface TemplateTicketInput {
  code: string;
  title: string;
  description: string;
  requirementType: TemplateRequirementType;
  priority: number;
  acceptanceCriteria: string;
  areaPath: string;
}

export interface TaskBlueprint {
  layer: Exclude<TicketLayer, 'General'>;
  titlePattern: string;
  descriptionPattern: string;
  effort: number;
  tags: string[];
}

export interface HierarchyBlueprint {
  titlePattern: string;
  descriptionPattern: string;
}

export interface TemplateBlueprint {
  epic: HierarchyBlueprint;
  feature: HierarchyBlueprint;
  story: HierarchyBlueprint;
  tasks: TaskBlueprint[];
}

const TYPE_LABELS: Record<TemplateRequirementType, string> = {
  FUNCTIONAL: 'Functional',
  NON_FUNCTIONAL: 'Non-Functional',
  TECHNICAL: 'Technical',
  SECURITY: 'Security',
  INFRASTRUCTURE: 'Infrastructure',
  INTEGRATION: 'Integration',
  UX_UI: 'UX / UI',
};

export function requirementTypeLabel(type: TemplateRequirementType): string {
  return TYPE_LABELS[type] ?? 'Functional';
}

const BLUEPRINTS_BY_TYPE: Record<TemplateRequirementType, TaskBlueprint[]> = {
  FUNCTIONAL: [
    {
      layer: 'BE',
      titlePattern: 'Implement backend logic & API endpoints for {{title}}',
      descriptionPattern:
        'Build the server-side logic, validation, and persistence required for {{title}}.\n\nScope: {{description}}',
      effort: 4,
      tags: ['backend', 'api'],
    },
    {
      layer: 'FE',
      titlePattern: 'Build UI & form integration for {{title}}',
      descriptionPattern:
        'Implement the user interface, client state, and API wiring for {{title}}.\n\nScope: {{description}}',
      effort: 3,
      tags: ['frontend', 'ui'],
    },
    {
      layer: 'QA',
      titlePattern: 'Verify functional flows & acceptance criteria for {{title}}',
      descriptionPattern:
        'Validate end-to-end behaviour for {{title}} against the acceptance criteria.\n\nExpected: {{description}}',
      effort: 2,
      tags: ['testing', 'functional'],
    },
    {
      layer: 'QA',
      titlePattern: 'Verify edge cases & regression for {{title}}',
      descriptionPattern:
        'Exercise invalid inputs, boundary conditions, and regression paths related to {{title}}.',
      effort: 2,
      tags: ['testing', 'regression'],
    },
  ],
  NON_FUNCTIONAL: [
    {
      layer: 'BE',
      titlePattern: 'Implement performance & reliability improvements for {{title}}',
      descriptionPattern:
        'Apply the performance, scalability, and reliability changes required for {{title}}.\n\nTarget: {{description}}',
      effort: 4,
      tags: ['performance', 'reliability'],
    },
    {
      layer: 'BE',
      titlePattern: 'Add benchmarks, monitoring & error handling for {{title}}',
      descriptionPattern:
        'Add measurable benchmarks, telemetry, and graceful failure handling for {{title}}.',
      effort: 2,
      tags: ['observability'],
    },
    {
      layer: 'FE',
      titlePattern: 'Surface performance feedback & graceful degradation for {{title}}',
      descriptionPattern:
        'Ensure the UI reflects loading, throttling, and graceful degradation states for {{title}}.',
      effort: 2,
      tags: ['frontend', 'performance'],
    },
    {
      layer: 'QA',
      titlePattern: 'Verify non-functional thresholds for {{title}}',
      descriptionPattern:
        'Test {{title}} under target load and confirm the expected thresholds: {{description}}',
      effort: 3,
      tags: ['testing', 'performance'],
    },
    {
      layer: 'QA',
      titlePattern: 'Run stability & regression checks for {{title}}',
      descriptionPattern:
        'Confirm no regressions and stable behaviour around {{title}} after the change.',
      effort: 2,
      tags: ['testing', 'regression'],
    },
  ],
  TECHNICAL: [
    {
      layer: 'BE',
      titlePattern: 'Implement technical changes for {{title}}',
      descriptionPattern:
        'Deliver the engineering implementation described for {{title}}.\n\nScope: {{description}}',
      effort: 4,
      tags: ['technical', 'engineering'],
    },
    {
      layer: 'BE',
      titlePattern: 'Add unit & integration tests for {{title}}',
      descriptionPattern:
        'Cover the core behaviour and edge cases of {{title}} with automated tests.',
      effort: 2,
      tags: ['testing'],
    },
    {
      layer: 'FE',
      titlePattern: 'Integrate technical changes into the UI for {{title}}',
      descriptionPattern:
        'Wire the frontend to the updated technical contract and surface loading and error states for {{title}}.',
      effort: 2,
      tags: ['frontend'],
    },
    {
      layer: 'QA',
      titlePattern: 'Verify technical behaviour & regression for {{title}}',
      descriptionPattern:
        'Validate the implementation and guard against regressions across {{title}}.',
      effort: 2,
      tags: ['testing', 'regression'],
    },
  ],
  SECURITY: [
    {
      layer: 'BE',
      titlePattern: 'Implement security controls for {{title}}',
      descriptionPattern:
        'Apply the required authentication, authorization, validation, and protection controls for {{title}}.\n\nScope: {{description}}',
      effort: 4,
      tags: ['security'],
    },
    {
      layer: 'BE',
      titlePattern: 'Add validation & audit logging for {{title}}',
      descriptionPattern:
        'Validate untrusted input and record auditable events for {{title}}.',
      effort: 3,
      tags: ['security', 'audit'],
    },
    {
      layer: 'FE',
      titlePattern: 'Add security-aware UI states & access guards for {{title}}',
      descriptionPattern:
        'Expose only permitted actions and show clear authorization and error states in the UI for {{title}}.',
      effort: 2,
      tags: ['frontend', 'security'],
    },
    {
      layer: 'QA',
      titlePattern: 'Verify security & negative test cases for {{title}}',
      descriptionPattern:
        'Confirm invalid or unauthorized inputs are rejected for {{title}}.\n\nExpected: {{description}}',
      effort: 3,
      tags: ['testing', 'security'],
    },
    {
      layer: 'QA',
      titlePattern: 'Audit trail & compliance check for {{title}}',
      descriptionPattern:
        'Confirm audit records and compliance expectations for {{title}} are met.',
      effort: 2,
      tags: ['testing', 'audit'],
    },
  ],
  INFRASTRUCTURE: [
    {
      layer: 'BE',
      titlePattern: 'Set up infrastructure & configuration for {{title}}',
      descriptionPattern:
        'Provision or update the environment, configuration, and deployment wiring for {{title}}.\n\nScope: {{description}}',
      effort: 4,
      tags: ['infrastructure'],
    },
    {
      layer: 'BE',
      titlePattern: 'Add monitoring, alerts & rollback plan for {{title}}',
      descriptionPattern:
        'Add observability and a safe rollback path for {{title}}.',
      effort: 3,
      tags: ['observability', 'infrastructure'],
    },
    {
      layer: 'FE',
      titlePattern: 'Surface environment configuration & status in the UI for {{title}}',
      descriptionPattern:
        'Display configuration, health, and connectivity state in the UI for {{title}}.',
      effort: 2,
      tags: ['frontend', 'infrastructure'],
    },
    {
      layer: 'QA',
      titlePattern: 'Verify deployment & environment checks for {{title}}',
      descriptionPattern:
        'Validate environment configuration, startup, and deployment health for {{title}}.',
      effort: 2,
      tags: ['testing', 'infrastructure'],
    },
  ],
  INTEGRATION: [
    {
      layer: 'BE',
      titlePattern: 'Implement integration & data mapping for {{title}}',
      descriptionPattern:
        'Wire up the external integration, authentication, and data mapping for {{title}}.\n\nScope: {{description}}',
      effort: 4,
      tags: ['integration', 'api'],
    },
    {
      layer: 'BE',
      titlePattern: 'Add retries, timeouts & error handling for {{title}}',
      descriptionPattern:
        'Harden the integration with retry, timeout, and failure handling for {{title}}.',
      effort: 3,
      tags: ['integration'],
    },
    {
      layer: 'FE',
      titlePattern: 'Surface integration status & error states for {{title}}',
      descriptionPattern:
        'Show connection status, results, and recoverable errors in the UI for {{title}}.',
      effort: 2,
      tags: ['integration', 'ui'],
    },
    {
      layer: 'QA',
      titlePattern: 'Verify integration contracts & failure scenarios for {{title}}',
      descriptionPattern:
        'Validate request/response contracts, failure modes, and recovery for {{title}}.',
      effort: 3,
      tags: ['testing', 'integration'],
    },
  ],
  UX_UI: [
    {
      layer: 'BE',
      titlePattern: 'Provide UI data & state endpoints for {{title}}',
      descriptionPattern:
        'Expose or extend the server endpoints and data needed to drive the UI for {{title}}.\n\nScope: {{description}}',
      effort: 3,
      tags: ['backend', 'api'],
    },
    {
      layer: 'FE',
      titlePattern: 'Build UI components & layout for {{title}}',
      descriptionPattern:
        'Implement the components, layout, and styling for {{title}}.\n\nScope: {{description}}',
      effort: 4,
      tags: ['frontend', 'ui'],
    },
    {
      layer: 'FE',
      titlePattern: 'Add validation, loading & error states for {{title}}',
      descriptionPattern:
        'Handle form validation, empty/loading/error states, and feedback for {{title}}.',
      effort: 2,
      tags: ['frontend', 'ux'],
    },
    {
      layer: 'QA',
      titlePattern: 'Verify UX flows, accessibility & responsiveness for {{title}}',
      descriptionPattern:
        'Validate the user flows, keyboard/screen-reader accessibility, and responsive layout for {{title}}.',
      effort: 3,
      tags: ['testing', 'ux', 'accessibility'],
    },
  ],
};

export function getDefaultBlueprints(requirementType: TemplateRequirementType): TaskBlueprint[] {
  const blueprints = BLUEPRINTS_BY_TYPE[requirementType] ?? BLUEPRINTS_BY_TYPE.FUNCTIONAL;
  return blueprints.map((blueprint) => ({ ...blueprint, tags: [...blueprint.tags] }));
}

export function getDefaultTemplateBlueprint(
  requirementType: TemplateRequirementType,
): TemplateBlueprint {
  return {
    epic: {
      titlePattern: '{{title}}',
      descriptionPattern: 'Epic goal: {{description}}\n\nDeliver {{title}} across the product.',
    },
    feature: {
      titlePattern: 'Feature: {{title}}',
      descriptionPattern: 'Feature scope: {{description}}\n\nSupports the {{title}} epic.',
    },
    story: {
      titlePattern: 'Story: {{title}}',
      descriptionPattern: 'User story: {{title}}\n\nValue: {{description}}',
    },
    tasks: getDefaultBlueprints(requirementType),
  };
}

const PLACEHOLDER_REGEX = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

function fillPattern(pattern: string, values: Record<string, string>): string {
  return pattern.replace(PLACEHOLDER_REGEX, (_match, key: string) => values[key] ?? '');
}

function truncate(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 3)}...` : single;
}

function truncateMultiline(text: string, max: number): string {
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return normalized.length > max ? `${normalized.slice(0, max - 3)}...` : normalized;
}

function firstSentence(text: string, max = 160): string {
  const single = text.replace(/\s+/g, ' ').trim();
  const match = single.match(/^(.+?[.!?])(\s|$)/);
  const picked = (match ? match[1] : single).replace(/[.!?]+$/, '');
  return truncate(picked || 'the requirement is delivered', max);
}

function storyPointsForPriority(priority: number): number {
  switch (priority) {
    case 1:
      return 5;
    case 2:
      return 3;
    case 3:
      return 2;
    default:
      return 1;
  }
}

function buildAcceptanceCriteria(input: TemplateTicketInput): string {
  const supplied = input.acceptanceCriteria.trim();
  if (supplied) {
    return supplied
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => (/^([-*]|\d+[.)])\s*/.test(line) ? line : `- ${line}`))
      .join('\n');
  }
  return [
    `- Given ${input.code} is in scope, when ${input.title} is used, then ${firstSentence(input.description)}.`,
    `- Given invalid or incomplete input for ${input.title}, when submitted, then validation errors are shown without corrupting data.`,
  ].join('\n');
}

function parseScopeClauses(description: string): string[] {
  const clauses = description
    .split(/\r?\n|;/)
    .map((part) => part.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((part) => part.length >= 6);
  return clauses.length >= 2 ? clauses.slice(0, 5) : [];
}

function inferLayer(text: string): TicketLayer {
  const hay = text.toLowerCase();
  if (/\b(test|tests|testing|qa|e2e|regression|playwright|vitest|verification)\b/.test(hay)) {
    return 'QA';
  }
  if (/\b(ui|ux|frontend|front-end|component|page|form|modal|dialog|layout|css|tailwind|react|next)\b/.test(hay)) {
    return 'FE';
  }
  if (/\b(api|backend|back-end|endpoint|database|db|schema|prisma|service|controller|dto|migration|webhook|queue|worker)\b/.test(hay)) {
    return 'BE';
  }
  return 'General';
}

function taskTitle(layer: TicketLayer, title: string): string {
  return layer === 'General' ? title : `[${layer}] ${title}`;
}

function buildTaskTags(layer: TicketLayer, tags: string[], code: string): string {
  const base = layer === 'General' ? [] : [layer];
  return Array.from(new Set([...base, ...tags, 'template', code])).join('; ');
}

interface TaskSeed {
  layer: TicketLayer;
  title: string;
  description: string;
  effort: number;
  tags: string[];
}

function buildTaskSeeds(input: TemplateTicketInput, customBlueprints?: TaskBlueprint[]): TaskSeed[] {
  const values: Record<string, string> = {
    title: input.title,
    code: input.code,
    description: truncate(input.description, 800),
  };

  const clauses = parseScopeClauses(input.description);
  if (!customBlueprints && clauses.length >= 2) {
    const clauseSeeds: TaskSeed[] = clauses.map((clause) => {
      const layer = inferLayer(clause);
      return {
        layer,
        title: `Implement: ${truncate(clause, 110)}`,
        description: `From ${input.code} scope: ${clause}.\n\nRequirement: ${input.title}`,
        effort: 3,
        tags: ['scope', 'implementation'],
      };
    });
    if (!clauseSeeds.some((seed) => seed.layer === 'FE')) {
      clauseSeeds.push({
        layer: 'FE',
        title: `Integrate UI states for ${truncate(input.title, 100)}`,
        description: `Connect the frontend to the ${input.code} scope and surface loading, error, and success states.`,
        effort: 3,
        tags: ['frontend', 'ui'],
      });
    }
    return [
      ...clauseSeeds,
      {
        layer: 'QA' as TicketLayer,
        title: `Add unit & integration tests for ${input.code}`,
        description: `Cover the scope clauses of ${input.title} with automated tests.`,
        effort: 2,
        tags: ['testing'],
      },
      {
        layer: 'QA' as TicketLayer,
        title: `Verify acceptance criteria & regression for ${truncate(input.title, 100)}`,
        description: `Validate the delivered scope of ${input.code} against the acceptance criteria.`,
        effort: 2,
        tags: ['testing', 'regression'],
      },
    ];
  }

  const blueprints =
    customBlueprints ?? BLUEPRINTS_BY_TYPE[input.requirementType] ?? BLUEPRINTS_BY_TYPE.FUNCTIONAL;
  return blueprints.map((blueprint) => ({
    layer: blueprint.layer,
    title: fillPattern(blueprint.titlePattern, values),
    description: `${fillPattern(blueprint.descriptionPattern, values)}\n\nRequirement: ${input.code} — ${input.title}`,
    effort: blueprint.effort,
    tags: blueprint.tags,
  }));
}

export function buildTemplateTickets(
  input: TemplateTicketInput,
  customBlueprint?: TemplateBlueprint,
): GeneratedTicketItem[] {
  const blueprint = customBlueprint ?? getDefaultTemplateBlueprint(input.requirementType);
  const acceptanceCriteria = buildAcceptanceCriteria(input);
  const storyPoints = storyPointsForPriority(input.priority);
  const typeTag = input.requirementType.toLowerCase();
  const tickets: GeneratedTicketItem[] = [];
  const hierarchyValues: Record<string, string> = {
    title: input.title,
    code: input.code,
    description: input.description,
  };
  const renderHierarchy = (item: HierarchyBlueprint) => ({
    title: truncate(fillPattern(item.titlePattern, hierarchyValues), 200),
    description: truncateMultiline(fillPattern(item.descriptionPattern, hierarchyValues), 1200),
  });
  const epic = renderHierarchy(blueprint.epic);
  const feature = renderHierarchy(blueprint.feature);
  const story = renderHierarchy(blueprint.story);

  const base = () => ({
    priority: input.priority,
    areaPath: input.areaPath,
    iterationPath: input.areaPath,
    relevantFiles: [] as string[],
  });

  tickets.push({
    ...base(),
    ref: 'EPIC-1',
    parentRef: '',
    workItemType: 'Epic',
    layer: 'General',
    title: epic.title,
    description: epic.description,
    acceptanceCriteria,
    effort: null,
    tags: `template; epic; ${typeTag}`,
  });

  tickets.push({
    ...base(),
    ref: 'FEAT-1',
    parentRef: 'EPIC-1',
    workItemType: 'Feature',
    layer: 'General',
    title: feature.title,
    description: feature.description,
    acceptanceCriteria,
    effort: null,
    tags: `template; feature; ${typeTag}`,
  });

  const storyRef = 'STORY-1';
  tickets.push({
    ...base(),
    ref: storyRef,
    parentRef: 'FEAT-1',
    workItemType: 'User Story',
    layer: 'General',
    title: story.title,
    description: story.description,
    acceptanceCriteria,
    effort: storyPoints,
    tags: `template; user-story; ${typeTag}`,
  });

  const seeds = buildTaskSeeds(input, customBlueprint?.tasks);
  seeds.forEach((seed, index) => {
    const title = taskTitle(seed.layer, seed.title);
    tickets.push({
      ...base(),
      ref: `TASK-${index + 1}`,
      parentRef: storyRef,
      workItemType: 'Task',
      layer: seed.layer,
      title: truncate(title, 240),
      description: seed.description,
      acceptanceCriteria: `- ${truncate(seed.title, 160)} is completed and verified for ${input.code}.`,
      effort: seed.effort,
      tags: buildTaskTags(seed.layer, seed.tags, input.code),
    });
  });

  return tickets;
}
