/** A PLai API call made by the app's server failed. */
export class PlaiAppApiError extends Error {
  /** HTTP status, or `undefined` when the request never got a response. */
  readonly status?: number
  /** Response body as text, when there was one. */
  readonly body?: string

  constructor(
    message: string,
    options: { status?: number; body?: string; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause })
    this.name = "PlaiAppApiError"
    this.status = options.status
    this.body = options.body
  }
}
