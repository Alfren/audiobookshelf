const crypto = require('crypto')
const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')
const { parseStringPromise } = require('xml2js')

const Database = require('../../../server/Database')
const OpdsController = require('../../../server/controllers/OpdsController')
const opdsBasicAuth = require('../../../server/auth/OpdsBasicAuth')
const Logger = require('../../../server/Logger')

/**
 * Database → Auth → TokenManager circular require can leave TokenManager with a partial
 * Database reference (see the same workaround in test/server/auth/TokenManager.test.js).
 * Reload both modules so jwtAuthCheck resolves models against the initialized Database instance.
 */
function loadAuthModule() {
  delete require.cache[require.resolve('../../../server/auth/TokenManager')]
  delete require.cache[require.resolve('../../../server/Auth')]
  const Auth = require('../../../server/Auth')
  const TokenManager = require('../../../server/auth/TokenManager')
  return { Auth, TokenManager }
}

describe('OpdsController', () => {
  beforeEach(async () => {
    global.ServerSettings = { authActiveAuthMethods: ['local'] }
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')
    sinon.stub(Logger, 'debug')
  })

  afterEach(async () => {
    sinon.restore()

    // Clear all tables
    await Database.sequelize.sync({ force: true })
  })

  //
  // Helpers
  //
  async function createLibrary(name, mediaType = 'book') {
    const library = await Database.libraryModel.create({ name, mediaType })
    const libraryFolder = await Database.libraryFolderModel.create({ path: `/test/${name}`, libraryId: library.id })
    return { library, libraryFolder }
  }

  async function createBookItem(options) {
    const { library, libraryFolder, title, ebook = null, language = null, explicit = false, tags = [] } = options
    const bookData = {
      title,
      explicit,
      tags,
      audioFiles: [],
      narrators: [],
      genres: [],
      chapters: []
    }
    if (language) bookData.language = language
    if (ebook) {
      bookData.ebookFile = {
        ino: ebook.ino || '12345',
        ebookFormat: ebook.format,
        metadata: {
          filename: `${title}.${ebook.format}`,
          ext: `.${ebook.format}`,
          path: `/books/${library.id}/${title}.${ebook.format}`,
          format: ebook.format
        }
      }
    }
    const book = await Database.bookModel.create(bookData)
    const libraryItem = await Database.libraryItemModel.create({
      libraryFiles: [],
      mediaId: book.id,
      mediaType: 'book',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    return { book, libraryItem }
  }

  function makeUser(overrides = {}) {
    const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
    return Database.userModel.create({
      username: 'opdsuser',
      pash: 'hash',
      token: 'token',
      type: 'user',
      isActive: true,
      permissions,
      bookmarks: [],
      extraData: {},
      ...overrides
    })
  }

  function makeReq(overrides = {}) {
    return {
      query: {},
      params: {},
      headers: {},
      originalHostPrefix: 'http://testlocalhost:8080',
      ...overrides
    }
  }

  function makeRes() {
    return {
      statusCode: null,
      headers: {},
      body: null,
      set(key, value) {
        this.headers[String(key).toLowerCase()] = value
        return this
      },
      send(body) {
        this.body = body
        return this
      },
      sendStatus(code) {
        this.statusCode = code
        return this
      },
      status(code) {
        this.statusCode = code
        return this
      },
      sendFile: sinon.stub().callsFake((path, callback) => {
        if (typeof callback === 'function') callback()
      })
    }
  }

  async function parseFeed(xml) {
    return parseStringPromise(xml)
  }

  function getLinks(entry, rel) {
    return (entry.link || []).filter((link) => link.$.rel === rel).map((link) => link.$)
  }

  //
  // Root catalog
  //
  describe('getRootCatalog', () => {
    it('should list accessible book libraries as navigation entries', async () => {
      const { library: library1 } = await createLibrary('Books 1')
      const { library: library2 } = await createLibrary('Books 2')
      const { library: podcastLibrary } = await createLibrary('Podcasts', 'podcast')

      const user = await makeUser()
      const req = makeReq({ user })
      const res = makeRes()
      await OpdsController.getRootCatalog(req, res)

      expect(res.headers['content-type']).to.equal('application/atom+xml;profile=opds-catalog;kind=navigation')

      const feed = (await parseFeed(res.body)).feed
      expect(feed.entry).to.have.length(2)

      const entryIds = feed.entry.map((entry) => entry.id[0])
      expect(entryIds).to.include(`urn:uuid:${library1.id}`)
      expect(entryIds).to.include(`urn:uuid:${library2.id}`)

      const hrefs = feed.entry.flatMap((entry) => getLinks(entry, 'subsection').map((link) => link.href))
      expect(hrefs).to.include(`http://testlocalhost:8080/opds/libraries/${library1.id}`)
      expect(hrefs).to.include(`http://testlocalhost:8080/opds/libraries/${library2.id}`)

      // Podcast libraries can never contain ebook files, so they are excluded
      expect(res.body).to.not.include(podcastLibrary.id)
    })

    it('should exclude libraries the user cannot access', async () => {
      const { library: library1 } = await createLibrary('Books 1')
      const { library: library2 } = await createLibrary('Books 2')

      const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
      permissions.accessAllLibraries = false
      permissions.librariesAccessible = [library1.id]
      const user = await makeUser({ permissions })

      const req = makeReq({ user })
      const res = makeRes()
      await OpdsController.getRootCatalog(req, res)

      const feed = (await parseFeed(res.body)).feed
      expect(feed.entry).to.have.length(1)
      expect(feed.entry[0].id[0]).to.equal(`urn:uuid:${library1.id}`)
      expect(res.body).to.not.include(library2.id)
    })

    it('should include self and start links', async () => {
      await createLibrary('Books')
      const user = await makeUser()

      const req = makeReq({ user })
      const res = makeRes()
      await OpdsController.getRootCatalog(req, res)

      const feed = (await parseFeed(res.body)).feed
      const selfLinks = getLinks(feed, 'self')
      const startLinks = getLinks(feed, 'start')
      expect(selfLinks).to.have.length(1)
      expect(startLinks).to.have.length(1)
      expect(selfLinks[0].href).to.equal('http://testlocalhost:8080/opds')
      expect(startLinks[0].href).to.equal('http://testlocalhost:8080/opds')
    })

    it('should return a valid empty feed when no libraries are accessible', async () => {
      await createLibrary('Books')

      const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
      permissions.accessAllLibraries = false
      permissions.librariesAccessible = []
      const user = await makeUser({ permissions })

      const req = makeReq({ user })
      const res = makeRes()
      await OpdsController.getRootCatalog(req, res)

      const feed = (await parseFeed(res.body)).feed
      expect(feed.entry).to.be.undefined
      expect(feed.title[0]).to.equal('audiobookshelf')
    })
  })

  //
  // Library acquisition feed
  //
  describe('getLibraryFeed', () => {
    it('should list ebook items as acquisition entries with author, language, image and acquisition links', async () => {
      const { library, libraryFolder } = await createLibrary('Books')

      const author = await Database.authorModel.create({ name: 'Test Author', libraryId: library.id })
      const { book, libraryItem } = await createBookItem({
        library,
        libraryFolder,
        title: 'Ebook Adventure',
        ebook: { format: 'epub' },
        language: 'eng'
      })
      await Database.bookAuthorModel.create({ bookId: book.id, authorId: author.id })

      // Books without an ebook file must not appear in the feed
      await createBookItem({ library, libraryFolder, title: 'Audio Only Book' })

      const user = await makeUser()
      const req = makeReq({ user, params: { id: library.id } })
      const res = makeRes()
      await OpdsController.getLibraryFeed(req, res)

      expect(res.headers['content-type']).to.equal('application/atom+xml;profile=opds-catalog;kind=acquisition')

      const feed = (await parseFeed(res.body)).feed
      expect(feed.entry).to.have.length(1)

      const entry = feed.entry[0]
      expect(entry.id[0]).to.equal(`urn:uuid:${libraryItem.id}`)
      expect(entry.title[0]).to.equal('Ebook Adventure')
      expect(entry.author[0].name[0]).to.equal('Test Author')
      expect(entry['dc:language'][0]).to.equal('eng')

      const acquisitionLinks = getLinks(entry, 'http://opds-spec.org/acquisition')
      expect(acquisitionLinks).to.have.length(1)
      expect(acquisitionLinks[0].type).to.equal('application/epub+zip')
      expect(acquisitionLinks[0].href).to.equal(`http://testlocalhost:8080/opds/items/${libraryItem.id}/ebook`)

      const imageLinks = getLinks(entry, 'http://opds-spec.org/image')
      expect(imageLinks).to.have.length(1)
      expect(imageLinks[0].href).to.equal(`http://testlocalhost:8080/opds/items/${libraryItem.id}/cover`)

      const thumbnailLinks = getLinks(entry, 'http://opds-spec.org/image/thumbnail')
      expect(thumbnailLinks).to.have.length(1)
      expect(thumbnailLinks[0].href).to.include(`width=300`)
    })

    it('should use the ebook file format for the acquisition link mime type', async () => {
      const { library, libraryFolder } = await createLibrary('Books')
      const { libraryItem } = await createBookItem({ library, libraryFolder, title: 'PDF Book', ebook: { format: 'pdf' } })

      const user = await makeUser()
      const req = makeReq({ user, params: { id: library.id } })
      const res = makeRes()
      await OpdsController.getLibraryFeed(req, res)

      const feed = (await parseFeed(res.body)).feed
      const acquisitionLinks = getLinks(feed.entry[0], 'http://opds-spec.org/acquisition')
      expect(acquisitionLinks[0].type).to.equal('application/pdf')
      expect(acquisitionLinks[0].href).to.equal(`http://testlocalhost:8080/opds/items/${libraryItem.id}/ebook`)
    })

    it('should only list items from the requested library', async () => {
      const { library: library1, libraryFolder: folder1 } = await createLibrary('Books 1')
      const { library: library2, libraryFolder: folder2 } = await createLibrary('Books 2')

      const { libraryItem: item1 } = await createBookItem({ library: library1, libraryFolder: folder1, title: 'Book 1', ebook: { format: 'epub' } })
      await createBookItem({ library: library2, libraryFolder: folder2, title: 'Book 2', ebook: { format: 'epub' } })

      const user = await makeUser()
      const req = makeReq({ user, params: { id: library1.id } })
      const res = makeRes()
      await OpdsController.getLibraryFeed(req, res)

      const feed = (await parseFeed(res.body)).feed
      expect(feed.entry).to.have.length(1)
      expect(feed.entry[0].id[0]).to.equal(`urn:uuid:${item1.id}`)
    })

    it('should exclude explicit books when user cannot access explicit content', async () => {
      const { library, libraryFolder } = await createLibrary('Books')
      await createBookItem({ library, libraryFolder, title: 'Normal Book', ebook: { format: 'epub' } })
      await createBookItem({ library, libraryFolder, title: 'Explicit Book', ebook: { format: 'epub' }, explicit: true })

      // Default "user" permissions have accessExplicitContent: false
      const user = await makeUser()
      const req = makeReq({ user, params: { id: library.id } })
      const res = makeRes()
      await OpdsController.getLibraryFeed(req, res)

      const feed = (await parseFeed(res.body)).feed
      expect(feed.entry).to.have.length(1)
      expect(feed.entry[0].title[0]).to.equal('Normal Book')
    })

    it('should exclude tag-restricted books', async () => {
      const { library, libraryFolder } = await createLibrary('Books')
      await createBookItem({ library, libraryFolder, title: 'Allowed Book', ebook: { format: 'epub' }, tags: ['allowed-tag'] })
      await createBookItem({ library, libraryFolder, title: 'Blocked Book', ebook: { format: 'epub' }, tags: ['other-tag'] })

      const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
      permissions.accessAllTags = false
      permissions.itemTagsSelected = ['allowed-tag']
      permissions.selectedTagsNotAccessible = false
      const user = await makeUser({ permissions })

      const req = makeReq({ user, params: { id: library.id } })
      const res = makeRes()
      await OpdsController.getLibraryFeed(req, res)

      const feed = (await parseFeed(res.body)).feed
      expect(feed.entry).to.have.length(1)
      expect(feed.entry[0].title[0]).to.equal('Allowed Book')
    })

    it('should return 403 for a library the user cannot access', async () => {
      const { library } = await createLibrary('Books')

      const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
      permissions.accessAllLibraries = false
      permissions.librariesAccessible = []
      const user = await makeUser({ permissions })

      const req = makeReq({ user, params: { id: library.id } })
      const res = makeRes()
      await OpdsController.getLibraryFeed(req, res)

      expect(res.statusCode).to.equal(403)
    })

    it('should return 404 for a missing library', async () => {
      const user = await makeUser()
      const req = makeReq({ user, params: { id: crypto.randomUUID() } })
      const res = makeRes()
      await OpdsController.getLibraryFeed(req, res)

      expect(res.statusCode).to.equal(404)
    })
  })

  //
  // XML escaping
  //
  describe('XML escaping', () => {
    it('should escape adversarial titles, authors and library names', async () => {
      const adversarialLibraryName = 'Books & <More>'
      const adversarialTitle = `Tom & Jerry's <b>"Adventure"</b> & 'stuff'`
      const adversarialAuthorName = 'Äuthor & <script>alert("xss")</script>'

      const { library, libraryFolder } = await createLibrary(adversarialLibraryName)
      const author = await Database.authorModel.create({ name: adversarialAuthorName, libraryId: library.id })
      const { book } = await createBookItem({ library, libraryFolder, title: adversarialTitle, ebook: { format: 'epub' } })
      await Database.bookAuthorModel.create({ bookId: book.id, authorId: author.id })

      const user = await makeUser()

      // Root catalog: library name is escaped
      const rootRes = makeRes()
      await OpdsController.getRootCatalog(makeReq({ user }), rootRes)
      const rootFeed = (await parseFeed(rootRes.body)).feed
      expect(rootFeed.title[0]).to.equal('audiobookshelf')
      expect(rootFeed.entry[0].title[0]).to.equal(adversarialLibraryName)
      expect(rootRes.body).to.include('&amp;')
      expect(rootRes.body).to.include('&lt;More&gt;')

      // Library feed: title + author are escaped but round-trip exactly
      const res = makeRes()
      await OpdsController.getLibraryFeed(makeReq({ user, params: { id: library.id } }), res)
      expect(res.body).to.not.include('<script>')
      expect(res.body).to.not.include('<b>')
      expect(res.body).to.include('&lt;script&gt;')
      expect(res.body).to.include('&lt;b&gt;')

      const feed = (await parseFeed(res.body)).feed
      expect(feed.title[0]).to.equal(adversarialLibraryName)
      expect(feed.entry[0].title[0]).to.equal(adversarialTitle)
      expect(feed.entry[0].author[0].name[0]).to.equal(adversarialAuthorName)
    })

    it('should strip characters that are invalid in XML 1.0', async () => {
      const { library, libraryFolder } = await createLibrary('Books')
      await createBookItem({ library, libraryFolder, title: 'Bad\x01Title', ebook: { format: 'epub' } })

      const user = await makeUser()
      const req = makeReq({ user, params: { id: library.id } })
      const res = makeRes()
      await OpdsController.getLibraryFeed(req, res)

      // Parsing would fail if the control character were not stripped
      const feed = (await parseFeed(res.body)).feed
      expect(feed.entry[0].title[0]).to.equal('BadTitle')
    })
  })

  //
  // Item middleware
  //
  describe('middleware', () => {
    it('should call next for an item in an accessible library', async () => {
      const { library, libraryFolder } = await createLibrary('Books')
      const { libraryItem } = await createBookItem({ library, libraryFolder, title: 'Book', ebook: { format: 'epub' } })

      const user = await makeUser()
      const req = makeReq({ user, params: { id: libraryItem.id } })
      const res = makeRes()
      const next = sinon.spy()
      await OpdsController.middleware(req, res, next)

      expect(next.called).to.be.true
      expect(req.libraryItem.id).to.equal(libraryItem.id)
    })

    it('should return 403 for an item in an inaccessible library', async () => {
      const { library, libraryFolder } = await createLibrary('Books 1')
      const { library: library2, libraryFolder: folder2 } = await createLibrary('Books 2')
      const { libraryItem } = await createBookItem({ library: library2, libraryFolder: folder2, title: 'Book', ebook: { format: 'epub' } })

      const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
      permissions.accessAllLibraries = false
      permissions.librariesAccessible = [library.id]
      const user = await makeUser({ permissions })

      const req = makeReq({ user, params: { id: libraryItem.id } })
      const res = makeRes()
      const next = sinon.spy()
      await OpdsController.middleware(req, res, next)

      expect(next.called).to.be.false
      expect(res.statusCode).to.equal(403)
    })

    it('should return 404 for a missing item', async () => {
      const user = await makeUser()
      const req = makeReq({ user, params: { id: crypto.randomUUID() } })
      const res = makeRes()
      const next = sinon.spy()
      await OpdsController.middleware(req, res, next)

      expect(next.called).to.be.false
      expect(res.statusCode).to.equal(404)
    })
  })

  //
  // Ebook file (delegates to LibraryItemController.getEBookFile)
  //
  describe('getEBookFile', () => {
    it('should return 404 when the item has no ebook file', async () => {
      const { library, libraryFolder } = await createLibrary('Books')
      const { libraryItem } = await createBookItem({ library, libraryFolder, title: 'Audio Only' })
      const expandedItem = await Database.libraryItemModel.getExpandedById(libraryItem.id)

      const req = makeReq({ user: { username: 'opdsuser' }, params: { id: libraryItem.id } })
      req.libraryItem = expandedItem
      const res = makeRes()
      await OpdsController.getEBookFile(req, res)

      expect(res.statusCode).to.equal(404)
    })

    it('should return 400 for an invalid fileid', async () => {
      const { library, libraryFolder } = await createLibrary('Books')
      const { libraryItem } = await createBookItem({ library, libraryFolder, title: 'Book', ebook: { format: 'epub' } })
      const expandedItem = await Database.libraryItemModel.getExpandedById(libraryItem.id)

      const req = makeReq({ user: { username: 'opdsuser' }, params: { id: libraryItem.id, fileid: '999999' } })
      req.libraryItem = expandedItem
      const res = makeRes()
      await OpdsController.getEBookFile(req, res)

      expect(res.statusCode).to.equal(400)
    })

    it('should send the primary ebook file', async () => {
      const { library, libraryFolder } = await createLibrary('Books')
      const { libraryItem } = await createBookItem({ library, libraryFolder, title: 'Book', ebook: { format: 'epub' } })
      const expandedItem = await Database.libraryItemModel.getExpandedById(libraryItem.id)

      const req = makeReq({ user: { username: 'opdsuser' }, params: { id: libraryItem.id } })
      req.libraryItem = expandedItem
      const res = makeRes()
      await OpdsController.getEBookFile(req, res)

      const expectedPath = expandedItem.media.ebookFile.metadata.path
      expect(res.sendFile.calledWith(expectedPath)).to.be.true
    })
  })

  //
  // Cover (delegates to LibraryItemController.getCover)
  //
  describe('getCover', () => {
    it('should return 400 for a non-UUID item id', async () => {
      const req = makeReq({ params: { id: 'not-a-uuid' } })
      const res = makeRes()
      await OpdsController.getCover(req, res)

      expect(res.statusCode).to.equal(400)
    })
  })
})

describe('OpdsBasicAuth', () => {
  /** @type {import('../../../server/Auth')} */
  let auth
  /** @type {string} */
  let tokenSecret
  /** @type {import('../../../server/models/User')} */
  let passwordUser

  const password = 'test-password-123'

  beforeEach(async () => {
    global.ServerSettings = { authActiveAuthMethods: ['local'] }
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    const { Auth: AuthClass, TokenManager: TokenManagerClass } = loadAuthModule()
    auth = new AuthClass()
    tokenSecret = 'test-token-secret'
    TokenManagerClass.TokenSecret = tokenSecret

    const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
    passwordUser = await Database.userModel.create({
      username: 'passworduser',
      pash: await auth.localAuthStrategy.hashPassword(password),
      token: 'token',
      type: 'user',
      isActive: true,
      permissions,
      bookmarks: [],
      extraData: {}
    })

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')
    sinon.stub(Logger, 'debug')
  })

  afterEach(async () => {
    sinon.restore()

    // Clear all tables
    await Database.sequelize.sync({ force: true })
  })

  function basicAuthHeader(username, secret) {
    return 'Basic ' + Buffer.from(`${username}:${secret}`).toString('base64')
  }

  function makeReq(overrides = {}) {
    return {
      headers: {},
      ...overrides
    }
  }

  function makeRes() {
    return {
      statusCode: null,
      headers: {},
      body: null,
      set(key, value) {
        this.headers[String(key).toLowerCase()] = value
        return this
      },
      send(body) {
        this.body = body
        return this
      },
      status(code) {
        this.statusCode = code
        return this
      }
    }
  }

  it('should return 401 without an authorization header', async () => {
    const middleware = opdsBasicAuth(auth)
    const req = makeReq()
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.false
    expect(res.statusCode).to.equal(401)
    expect(res.headers['www-authenticate']).to.equal('Basic realm="audiobookshelf"')
  })

  it('should return 401 for a non-Basic authorization header', async () => {
    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: 'Bearer some-jwt' } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.false
    expect(res.statusCode).to.equal(401)
  })

  it('should authenticate a user with username and password', async () => {
    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: basicAuthHeader('passworduser', password) } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.true
    expect(res.statusCode).to.be.null
    expect(req.user.id).to.equal(passwordUser.id)
  })

  it('should return 401 for a wrong password', async () => {
    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: basicAuthHeader('passworduser', 'wrong-password') } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.false
    expect(res.statusCode).to.equal(401)
  })

  it('should return 401 for an unknown user', async () => {
    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: basicAuthHeader('nobody', password) } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.false
    expect(res.statusCode).to.equal(401)
  })

  it('should return 401 for an inactive user', async () => {
    // Use a fresh username: getUserByUsername caches users process-wide and the cache
    // outlives the per-test database reset
    const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
    await Database.userModel.create({
      username: 'inactiveuser',
      pash: await auth.localAuthStrategy.hashPassword(password),
      token: 'token',
      type: 'user',
      isActive: false,
      permissions,
      bookmarks: [],
      extraData: {}
    })

    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: basicAuthHeader('inactiveuser', password) } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.false
    expect(res.statusCode).to.equal(401)
  })

  it('should not allow password auth when local auth is disabled', async () => {
    global.ServerSettings.authActiveAuthMethods = ['openid']

    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: basicAuthHeader('passworduser', password) } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.false
    expect(res.statusCode).to.equal(401)
  })

  it('should authenticate a user with username and API key', async () => {
    const keyId = crypto.randomUUID()
    const apiKey = await Database.apiKeyModel.generateApiKey(tokenSecret, keyId, 'opds-key')
    await Database.apiKeyModel.create({
      id: keyId,
      name: 'opds-key',
      userId: passwordUser.id,
      isActive: true,
      permissions: Database.apiKeyModel.getDefaultPermissions()
    })

    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: basicAuthHeader('passworduser', apiKey) } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.true
    expect(req.user.id).to.equal(passwordUser.id)
  })

  it('should return 401 for an inactive API key', async () => {
    const keyId = crypto.randomUUID()
    const apiKey = await Database.apiKeyModel.generateApiKey(tokenSecret, keyId, 'opds-key')
    await Database.apiKeyModel.create({
      id: keyId,
      name: 'opds-key',
      userId: passwordUser.id,
      isActive: false,
      permissions: Database.apiKeyModel.getDefaultPermissions()
    })

    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: basicAuthHeader('passworduser', apiKey) } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.false
    expect(res.statusCode).to.equal(401)
  })

  it('should authenticate a root user with an empty password when local auth is active', async () => {
    // Mirrors LocalAuthStrategy behavior: root without a password can log in with an empty password
    await Database.userModel.create({
      username: 'root',
      type: 'root',
      isActive: true,
      pash: null,
      permissions: Database.userModel.getDefaultPermissionsForUserType('root'),
      bookmarks: [],
      extraData: {}
    })

    const middleware = opdsBasicAuth(auth)
    const req = makeReq({ headers: { authorization: basicAuthHeader('root', '') } })
    const res = makeRes()
    const next = sinon.spy()
    await middleware(req, res, next)

    expect(next.called).to.be.true
    expect(req.user.type).to.equal('root')
  })
})
