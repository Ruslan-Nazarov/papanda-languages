import { deleteAiHubCredentials } from '../src/services/aiHubCredentials';

export const TEST_AI_HUB_URL = 'https://hub.test.invalid/v1';
export const TEST_AI_HUB_TOKEN = 'fg_cloud_test_token_000000000001';

export function configureTestAiHub(): void {
  process.env.PAPANDA_TEST_AI_HUB_URL = TEST_AI_HUB_URL;
  process.env.PAPANDA_TEST_AI_HUB_TOKEN = TEST_AI_HUB_TOKEN;
}

export async function clearTestAiHub(): Promise<void> {
  delete process.env.PAPANDA_TEST_AI_HUB_URL;
  delete process.env.PAPANDA_TEST_AI_HUB_TOKEN;
  await deleteAiHubCredentials();
}

export function aiHubBody(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
}

export function aiHubInput(init?: RequestInit): string {
  const body = aiHubBody(init);
  return typeof body.input === 'string' ? body.input : '';
}

export function aiHubPrompt(init?: RequestInit): string {
  const body = aiHubBody(init);
  return [body.instructions, body.input].filter((part): part is string => typeof part === 'string' && part.length > 0).join('\n\n');
}

export function aiHubReply(data: unknown, init?: RequestInit, model = 'gpt-5.4-mini'): Response {
  let payload = data;
  if (init?.body && Array.isArray(data)) {
    const body = aiHubBody(init);
    const schema = (body.text as { format?: { schema?: { properties?: Record<string, unknown> } } } | undefined)?.format?.schema;
    if (schema?.properties && 'items' in schema.properties) {
      payload = { items: data };
    }
  }
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return Response.json({
    id: 'resp_test_1',
    object: 'response',
    model,
    status: 'completed',
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
  });
}
