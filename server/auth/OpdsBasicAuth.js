const Logger = require('../Logger')
const Database = require('../Database')
const jwt = require('../libs/jsonwebtoken')

/**
 * HTTP Basic auth middleware for the OPDS routes.
 *
 * OPDS clients (Moon+, KOReader, FBReader, Marvin, PocketBook, Boox) authenticate with HTTP Basic.
 * Two credential types are supported. Both resolve to an existing user by reusing existing auth
 * internals rather than duplicating credential logic:
 *
 * 1. Username + API key: the "password" is an API key (JWT signed with the token secret, type "api").
 *    It is validated with TokenManager.jwtAuthCheck — the same checks used for Bearer/API key auth,
 *    including inactive and expired key handling.
 * 2. Username + password: validated with LocalAuthStrategy.comparePassword — the same bcrypt
 *    comparison used by the local login strategy. Only attempted when "local" is an active auth
 *    method, mirroring initPassportJs.
 *
 * This middleware is mounted only on the OPDS router. Global auth is not changed.
 *
 * @param {import('../Auth')} auth
 * @returns {import('express').RequestHandler}
 */
module.exports = function opdsBasicAuth(auth) {
  return async function opdsBasicAuthMiddleware(req, res, next) {
    const sendUnauthorized = () => {
      res.status(401).set('WWW-Authenticate', 'Basic realm="audiobookshelf"').send('Unauthorized')
    }

    const authHeader = req.headers.authorization
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Basic ')) {
      return sendUnauthorized()
    }

    const credentials = Buffer.from(authHeader.slice(6), 'base64').toString('utf8')
    const separatorIndex = credentials.indexOf(':')
    if (separatorIndex < 0) {
      return sendUnauthorized()
    }

    // Split on the first colon only: usernames cannot contain ":" but passwords can
    const username = credentials.slice(0, separatorIndex)
    const password = credentials.slice(separatorIndex + 1)

    let user = null

    // API key auth: the password is a signed API key JWT (type "api")
    try {
      const payload = jwt.verify(password, auth.tokenManager.TokenSecret, { ignoreExpiration: true })
      if (payload?.type === 'api') {
        // Reuse the JWT strategy's API key validation (inactive/expired key handling included).
        // Fail closed: if validation errors, treat as unauthenticated.
        user = await new Promise((resolve) => {
          Promise.resolve(
            auth.tokenManager.jwtAuthCheck(payload, (error, authenticatedUser) => {
              resolve(error ? null : authenticatedUser || null)
            })
          ).catch(() => resolve(null))
        })
      }
    } catch (error) {
      // Not a valid API key — fall through to password auth below
    }

    // Password auth: only when local (username + password) auth is an active auth method
    if (!user && global.ServerSettings?.authActiveAuthMethods?.includes('local')) {
      const candidateUser = await Database.userModel.getUserByUsername(username.toLowerCase())
      if (candidateUser?.isActive && (await auth.localAuthStrategy.comparePassword(password, candidateUser))) {
        user = candidateUser
      }
    }

    if (!user) {
      Logger.warn(`[OpdsBasicAuth] Failed authentication attempt for username "${username}"`)
      return sendUnauthorized()
    }

    req.user = user
    next()
  }
}
