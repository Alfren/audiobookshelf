const express = require('express')
const opdsBasicAuth = require('../auth/OpdsBasicAuth')
const OpdsController = require('../controllers/OpdsController')

/**
 * Router for the read-only OPDS catalog (#1953).
 * Every route requires HTTP Basic auth (username + password or username + API key).
 * The Basic auth middleware is mounted only here — global auth is not changed.
 */
class OpdsRouter {
  constructor(Server) {
    /** @type {import('../Auth')} */
    this.auth = Server.auth

    this.router = express()
    this.router.disable('x-powered-by')
    this.init()
  }

  init() {
    // HTTP Basic auth for OPDS clients (Moon+, KOReader, FBReader, Marvin, PocketBook, Boox)
    this.router.use(opdsBasicAuth(this.auth))

    // Catalog root: navigation entries for the user's accessible book libraries
    this.router.get('/', OpdsController.getRootCatalog)

    // Library acquisition feed: ebook items in the library
    this.router.get('/libraries/:id', OpdsController.getLibraryFeed)

    // Ebook file (reuses LibraryItemController.getEBookFile)
    this.router.get('/items/:id/ebook/:fileid?', OpdsController.middleware, OpdsController.getEBookFile)

    // Item cover (reuses LibraryItemController.getCover)
    this.router.get('/items/:id/cover', OpdsController.middleware, OpdsController.getCover)
  }
}

module.exports = OpdsRouter
