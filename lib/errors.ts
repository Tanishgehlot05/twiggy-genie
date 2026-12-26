/** A rule said no. `code` is stable for programs, `message` is written for the model and the user. */
export class RuleError extends Error {
  constructor(public code: string, message: string, public details: Record<string, unknown> = {}, public status = 422) {
    super(message);
  }
  toJSON() {
    return { code: this.code, message: this.message, ...this.details };
  }
}
