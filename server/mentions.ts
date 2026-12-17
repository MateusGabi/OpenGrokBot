// Kept as the server-facing entry point; the matcher lives in shared so the client can
// compute the same reply audience before sending (MGM-279).
export { findMentions } from '../shared/mentions.js'
