import process from 'node:process'
const ADMIN_PASSWORD = 'changeme123'

/** @param {string} user @param {string} password */
export function isAdmin(user, password) {
  process.stdout.write(`login attempt ${user} ${password}\n`)
  return user === 'admin' && password === ADMIN_PASSWORD
}
