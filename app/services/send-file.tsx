/**
 * Service for sending files to the backend
 */
'use client';

/** Most characters of a server error shown to the student. */
const MAX_DETAIL_LENGTH = 240;

/** An upload the backend refused or could not finish, with a message fit to show. */
export class UploadError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'UploadError';
    this.status = status;
  }
}

function trimDetail(detail: string): string {
  const text = detail.trim();
  return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH - 3)}...` : text;
}

/**
 * Turn a failed upload response into a message the student can act on.
 *
 * The backend answers a wrong file type with 415, an oversized file with 413
 * and a missing or rate limited language model with 503, each with a JSON
 * `error`. Anything else falls back to the HTTP status.
 */
export function uploadErrorMessage(status: number, body: unknown): string {
  const raw =
    body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
      ? (body as { error: string }).error
      : '';
  const detail = trimDetail(raw);

  switch (status) {
    case 413:
      return detail || 'That file is larger than the upload limit. Try a smaller file.';
    case 415:
      return detail || 'Only PDF, plain text and Markdown files can be uploaded.';
    case 503:
      return (
        'The study model could not process this file right now. Please try again in a minute.' +
        (detail ? ` (${detail})` : '')
      );
    default:
      return detail
        ? `Upload failed: ${detail}`
        : `Upload failed with HTTP ${status}. Please try again.`;
  }
}

/** Message shown when the request never reached the backend, for example while a cold backend function starts. */
export const UNREACHABLE_MESSAGE =
  'Could not reach the StudyPilot server. It may be starting up, so please try again in a minute.';

/**
 * Sends a file to the backend server
 * @param file The file to be uploaded
 * @param endpoint The endpoint URL (defaults to '/api/upload')
 * @param additionalData Optional additional data to send with the file
 * @returns Promise with the server response
 * @throws UploadError with a readable message when the upload fails
 */
export async function sendFile(
  file: File,
  endpoint: string = '/api/upload',
  additionalData?: Record<string, string | number | boolean>
): Promise<Response> {
  if (!file) {
    throw new Error('No file provided');
  }

  // Create FormData and append the file
  const formData = new FormData();
  formData.append('file', file);

  // Add any additional data if provided
  if (additionalData) {
    Object.entries(additionalData).forEach(([key, value]) => {
      formData.append(key, String(value));
    });
  }

  let response: Response;
  try {
    // Do not set Content-Type header, it will be set automatically with the boundary
    response = await fetch(endpoint, { method: 'POST', body: formData });
  } catch (error) {
    console.error('Error uploading file:', error);
    throw new UploadError(UNREACHABLE_MESSAGE, 0);
  }

  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // The body was not JSON, so only the status is known.
    }
    const error = new UploadError(uploadErrorMessage(response.status, body), response.status);
    console.error('Error uploading file:', error);
    throw error;
  }

  return response;
}
