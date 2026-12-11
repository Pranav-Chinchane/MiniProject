import { ApiError, toApiError } from './errors';
import type {
  EventInput,
  LoginResponse,
  RunDetail,
  RunInput,
  RunListItem,
  ScenarioDetail,
  ScenarioInput,
  ScenarioSummary,
  User,
} from './types';

export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';

const TOKEN_KEY = 'slot-console-token';
let token: string | null = readToken();
let onUnauthorized: (() => void) | null = null;

function readToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(value: string | null) {
  token = value;
  try {
    if (value) sessionStorage.setItem(TOKEN_KEY, value);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked: token stays in memory only */
  }
}

export function hasToken() {
  return token !== null;
}

/** AuthProvider registers this so any 401 sends the user back to login. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

type HttpMethod = 'GET' | 'POST' | 'DELETE';

async function request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
  try {
    if (USE_MOCK) {
      const { mockRequest } = await import('./mock');
      return (await mockRequest(method, path, body, token)) as T;
    }
    const res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw await toApiError(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401 && path !== '/auth/login') onUnauthorized?.();
      throw err;
    }
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
  }
}

export const api = {
  login: (username: string, password: string) =>
    request<LoginResponse>('POST', '/auth/login', { username, password }),
  me: () => request<User>('GET', '/auth/me'),

  listScenarios: () => request<ScenarioSummary[]>('GET', '/scenarios'),
  getScenario: (id: number) => request<ScenarioDetail>('GET', `/scenarios/${id}`),
  createScenario: (input: ScenarioInput) => request<ScenarioSummary>('POST', '/scenarios', input),
  deleteScenario: (id: number) => request<void>('DELETE', `/scenarios/${id}?confirm=true`),
  addEvent: (scenarioId: number, input: EventInput) =>
    request<ScenarioDetail>('POST', `/scenarios/${scenarioId}/events`, input),

  listRuns: () => request<RunListItem[]>('GET', '/runs'),
  getRun: (id: number) => request<RunDetail>('GET', `/runs/${id}`),
  createRun: (input: RunInput) => request<RunDetail>('POST', '/runs', input),
  rerun: (id: number) => request<RunDetail>('POST', `/runs/${id}/rerun`),
};
