// An error the user can act on: what happened, and what to do next.
export class UserError extends Error {
  constructor(message, { next = [], code = 1 } = {}) {
    super(message);
    this.name = 'UserError';
    this.next = Array.isArray(next) ? next : [next];
    this.exitCode = code;
  }
}

// Most people can't make a Git project themselves, and Claude can.
export const notGit = (example) =>
  new UserError('This folder is not a Git project. A sandbox gets a copy of what is saved in Git.', {
    next: ['Ask Claude: Turn this folder into a Git project, with a first commit', `Or name another project: ${example}`],
    code: 2,
  });

export class Cancelled extends UserError {
  constructor(message = 'Cancelled. Nothing was changed.') {
    super(message, { code: 130 });
    this.name = 'Cancelled';
  }
}
