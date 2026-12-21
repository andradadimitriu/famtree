// An error whose message is meant for the person using the app. Actions
// return it to the form as `{ error }`; any other error is a bug or an
// outage, and is thrown.
export class UserError extends Error {}
