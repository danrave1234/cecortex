/**
 * One plain email address: no display name, no list, no angle brackets. Anything the assistant
 * proposes to write to is checked against this before it is shown or stored. The Gmail boundary
 * in `connections/google.ts` applies its own stricter check again before a send.
 */
export const EMAIL_ADDRESS = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
