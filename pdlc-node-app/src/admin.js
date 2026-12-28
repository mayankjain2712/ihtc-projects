const ADMIN_PASSWORD = 'changeme123'

/** @param {string} user @param {string} password */
export function isAdmin(user, password) {
  console.log('login attempt', user, password)
  return user == 'admin' && password == ADMIN_PASSWORD
}
