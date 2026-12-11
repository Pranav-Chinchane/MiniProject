export class ApiError extends Error {
  status: number;
  /** field name -> message, from FastAPI 422 `detail[].loc` */
  fieldErrors: Record<string, string>;
  data: unknown;

  constructor(status: number, message: string, fieldErrors: Record<string, string> = {}, data: unknown = null) {
    super(message);
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.data = data;
  }
}

interface FastApiValidationItem {
  loc?: (string | number)[];
  msg?: string;
}

/** Turns a non-OK fetch Response into an ApiError, understanding FastAPI's error shapes. */
export async function toApiError(res: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (Array.isArray(detail)) {
    const fields: Record<string, string> = {};
    for (const item of detail as FastApiValidationItem[]) {
      const key = item.loc?.[item.loc.length - 1];
      if (key !== undefined && item.msg) fields[String(key)] = item.msg;
    }
    return new ApiError(res.status, 'Some fields are not valid.', fields, body);
  }
  const message = typeof detail === 'string' ? detail : defaultMessage(res.status);
  return new ApiError(res.status, message, {}, body);
}

export function defaultMessage(status: number): string {
  switch (status) {
    case 401:
      return 'Your session has ended. Please log in again.';
    case 403:
      return 'Your role is not allowed to do this.';
    case 404:
      return 'Not found.';
    case 409:
      return 'This action needs confirmation.';
    default:
      return `Request failed (HTTP ${status}).`;
  }
}
