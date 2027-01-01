export abstract class BaseError extends Error {
  abstract readonly status: number;
  abstract readonly title: string;
  abstract readonly type: string;

  constructor(public readonly detail: string) {
    super(detail);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = new.target.name;
  }
}

export class DuplicateResourceError extends BaseError {
  readonly status = 409;
  readonly title = "Conflict";
  readonly type = "about:blank";
  constructor(detail: string) {
    super(detail);
  }
}

export class ResourceNotFoundError extends BaseError {
  readonly status = 404;
  readonly title = "Not Found";
  readonly type = "about:blank";
  constructor(detail: string) {
    super(detail);
  }
}

export class UnauthorizedError extends BaseError {
  readonly status = 401;
  readonly title = "Unauthorized";
  readonly type = "about:blank";

  constructor(detail: string) {
    super(detail);
  }
}

export class InvalidQueryError extends BaseError {
  readonly status = 400;
  readonly title = "Bad Request";
  readonly type = "about:blank";
}

export class ServiceUnavailableError extends BaseError {
  readonly status = 503;
  readonly title = "Service Unavailable";
  readonly type = "about:blank";
}
