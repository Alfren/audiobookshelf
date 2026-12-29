const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')

const Database = require('../../../server/Database')
const LibraryController = require('../../../server/controllers/LibraryController')
const zipHelpers = require('../../../server/utils/zipHelpers')
const Logger = require('../../../server/Logger')
const ApiRouter = require('../../../server/routers/ApiRouter')
const ApiCacheManager = require('../../../server/managers/ApiCacheManager')
const Auth = require('../../../server/Auth')
const SocketAuthority = require('../../../server/SocketAuthority')

describe('LibraryController.downloadMultiple', () => {
  let library
  let libraryFolder
  let allowedItemId
  let explicitItemId
  let taggedItemId
  let restrictedUser
  let libraryRecord

  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
    libraryFolder = await Database.libraryFolderModel.create({ path: '/test-lib', libraryId: library.id })
    libraryRecord = await Database.libraryModel.findByIdWithFolders(library.id)

    const allowedBook = await Database.bookModel.create({
      title: 'Allowed Book',
      explicit: false,
      audioFiles: [],
      tags: ['allowed-tag'],
      narrators: [],
      genres: [],
      chapters: []
    })
    const allowedItem = await Database.libraryItemModel.create({
      path: '/test-lib/allowed',
      isFile: false,
      libraryFiles: [],
      mediaId: allowedBook.id,
      mediaType: 'book',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    allowedItemId = allowedItem.id

    const explicitBook = await Database.bookModel.create({
      title: 'Explicit Book',
      explicit: true,
      audioFiles: [],
      tags: [],
      narrators: [],
      genres: [],
      chapters: []
    })
    const explicitItem = await Database.libraryItemModel.create({
      path: '/test-lib/explicit',
      isFile: false,
      libraryFiles: [],
      mediaId: explicitBook.id,
      mediaType: 'book',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    explicitItemId = explicitItem.id

    const taggedBook = await Database.bookModel.create({
      title: 'Tagged Book',
      explicit: false,
      audioFiles: [],
      tags: ['restricted-tag'],
      narrators: [],
      genres: [],
      chapters: []
    })
    const taggedItem = await Database.libraryItemModel.create({
      path: '/test-lib/tagged',
      isFile: false,
      libraryFiles: [],
      mediaId: taggedBook.id,
      mediaType: 'book',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    taggedItemId = taggedItem.id

    const permissions = Database.userModel.getDefaultPermissionsForUserType('user')
    permissions.download = true
    permissions.accessExplicitContent = false
    permissions.accessAllLibraries = false
    permissions.accessAllTags = false
    permissions.librariesAccessible = [library.id]
    permissions.itemTagsSelected = ['allowed-tag']
    permissions.selectedTagsNotAccessible = false

    restrictedUser = await Database.userModel.create({
      username: 'restricted',
      pash: 'hash',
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
    sinon.stub(zipHelpers, 'zipDirectoriesPipe').resolves()
  })

  afterEach(async () => {
    sinon.restore()
    await Database.sequelize.sync({ force: true })
  })

  function makeReq(ids) {
    return {
      query: { ids: ids.join(',') },
      user: restrictedUser,
      library: libraryRecord
    }
  }

  function makeRes() {
    return {
      sendStatus: sinon.spy(),
      status: sinon.stub().returnsThis(),
      send: sinon.spy()
    }
  }

  it('returns 403 for bulk download of an explicit item', async () => {
    const req = makeReq([explicitItemId])
    const res = makeRes()

    await LibraryController.downloadMultiple(req, res)

    expect(res.sendStatus.calledWith(403)).to.be.true
    expect(zipHelpers.zipDirectoriesPipe.called).to.be.false
  })

  it('returns 403 for bulk download of a tag-restricted item', async () => {
    const req = makeReq([taggedItemId])
    const res = makeRes()

    await LibraryController.downloadMultiple(req, res)

    expect(res.sendStatus.calledWith(403)).to.be.true
    expect(zipHelpers.zipDirectoriesPipe.called).to.be.false
  })

  it('returns 403 when bulk download includes both allowed and forbidden items', async () => {
    const req = makeReq([allowedItemId, explicitItemId])
    const res = makeRes()

    await LibraryController.downloadMultiple(req, res)

    expect(res.sendStatus.calledWith(403)).to.be.true
    expect(zipHelpers.zipDirectoriesPipe.called).to.be.false
  })

  it('starts zip download for allowed items only', async () => {
    const req = makeReq([allowedItemId])
    const res = makeRes()

    await LibraryController.downloadMultiple(req, res)

    expect(res.sendStatus.called).to.be.false
    expect(zipHelpers.zipDirectoriesPipe.calledOnce).to.be.true
    const pathObjects = zipHelpers.zipDirectoriesPipe.firstCall.args[0]
    expect(pathObjects).to.have.length(1)
    expect(pathObjects[0].path).to.equal('/test-lib/allowed')
  })
})

describe('LibraryController.purgeEmptyAuthors', () => {
  /** @type {ApiRouter} */
  let apiRouter
  let library
  let otherLibrary
  let adminUser
  let regularUser

  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    apiRouter = new ApiRouter({
      auth: new Auth(),
      apiCacheManager: new ApiCacheManager()
    })

    library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
    otherLibrary = await Database.libraryModel.create({ name: 'Other Library', mediaType: 'book' })

    adminUser = await Database.userModel.create({
      username: 'admin',
      pash: 'hash',
      token: 'token',
      type: 'admin',
      isActive: true,
      permissions: Database.userModel.getDefaultPermissionsForUserType('admin'),
      bookmarks: [],
      extraData: {}
    })
    regularUser = await Database.userModel.create({
      username: 'regular',
      pash: 'hash',
      token: 'token',
      type: 'user',
      isActive: true,
      permissions: Database.userModel.getDefaultPermissionsForUserType('user'),
      bookmarks: [],
      extraData: {}
    })

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'error')
    sinon.stub(SocketAuthority, 'libraryEmitter')
  })

  afterEach(async () => {
    sinon.restore()
    await Database.sequelize.sync({ force: true })
  })

  function makeReq(user) {
    return { user, library }
  }

  function makeRes() {
    return {
      sendStatus: sinon.spy(),
      status: sinon.stub().returnsThis(),
      send: sinon.spy(),
      json: sinon.spy()
    }
  }

  it('purges zero-link authors without curated metadata and preserves the rest', async () => {
    // Orphan author: no book links, no asin/description/imagePath
    const orphanAuthor = await Database.authorModel.create({ name: 'Orphan', libraryId: library.id })

    // Author with a book link must be kept
    const linkedAuthor = await Database.authorModel.create({ name: 'Linked', libraryId: library.id })
    const book = await Database.bookModel.create({ title: 'Book', audioFiles: [], tags: [], narrators: [], genres: [], chapters: [] })
    await Database.bookAuthorModel.create({ bookId: book.id, authorId: linkedAuthor.id })

    // Authors protected by curated metadata must be kept
    const asinAuthor = await Database.authorModel.create({ name: 'Has Asin', asin: 'asin123', libraryId: library.id })
    const descriptionAuthor = await Database.authorModel.create({ name: 'Has Description', description: 'A bio', libraryId: library.id })
    const imageAuthor = await Database.authorModel.create({ name: 'Has Image', imagePath: '/fake/author.png', libraryId: library.id })

    const res = makeRes()
    await LibraryController.purgeEmptyAuthors.bind(apiRouter)(makeReq(adminUser), res)

    expect(res.json.calledOnceWithExactly({ purged: 1 })).to.be.true

    expect(await Database.authorModel.checkExistsById(orphanAuthor.id)).to.be.false
    expect(await Database.authorModel.checkExistsById(linkedAuthor.id)).to.be.true
    expect(await Database.authorModel.checkExistsById(asinAuthor.id)).to.be.true
    expect(await Database.authorModel.checkExistsById(descriptionAuthor.id)).to.be.true
    expect(await Database.authorModel.checkExistsById(imageAuthor.id)).to.be.true
  })

  it('emits author_removed and cleans filter data for each purged author', async () => {
    const orphanAuthor = await Database.authorModel.create({ name: 'Orphan', libraryId: library.id })
    Database.libraryFilterData[library.id] = {
      authors: [{ id: orphanAuthor.id, name: 'Orphan' }],
      series: [],
      tags: [],
      genres: [],
      narrators: [],
      publishers: []
    }

    const res = makeRes()
    await LibraryController.purgeEmptyAuthors.bind(apiRouter)(makeReq(adminUser), res)

    expect(res.json.calledOnceWithExactly({ purged: 1 })).to.be.true
    expect(SocketAuthority.libraryEmitter.calledOnceWithExactly('author_removed', { id: orphanAuthor.id, libraryId: library.id }, library.id)).to.be.true
    expect(Database.libraryFilterData[library.id].authors).to.have.length(0)
  })

  it('returns 403 for non-admin users and purges nothing', async () => {
    const orphanAuthor = await Database.authorModel.create({ name: 'Orphan', libraryId: library.id })

    const res = makeRes()
    await LibraryController.purgeEmptyAuthors.bind(apiRouter)(makeReq(regularUser), res)

    expect(res.sendStatus.calledWith(403)).to.be.true
    expect(res.json.called).to.be.false
    expect(await Database.authorModel.checkExistsById(orphanAuthor.id)).to.be.true
  })

  it('is idempotent: a second purge reports 0', async () => {
    await Database.authorModel.create({ name: 'Orphan', libraryId: library.id })

    const res1 = makeRes()
    await LibraryController.purgeEmptyAuthors.bind(apiRouter)(makeReq(adminUser), res1)
    expect(res1.json.calledOnceWithExactly({ purged: 1 })).to.be.true

    const res2 = makeRes()
    await LibraryController.purgeEmptyAuthors.bind(apiRouter)(makeReq(adminUser), res2)
    expect(res2.json.calledOnceWithExactly({ purged: 0 })).to.be.true
    expect(SocketAuthority.libraryEmitter.calledOnce).to.be.true
  })

  it('does not touch authors of other libraries', async () => {
    const orphanAuthorLibrary = await Database.authorModel.create({ name: 'Orphan A', libraryId: library.id })
    const orphanAuthorOther = await Database.authorModel.create({ name: 'Orphan B', libraryId: otherLibrary.id })

    const res = makeRes()
    await LibraryController.purgeEmptyAuthors.bind(apiRouter)(makeReq(adminUser), res)

    expect(res.json.calledOnceWithExactly({ purged: 1 })).to.be.true
    expect(await Database.authorModel.checkExistsById(orphanAuthorLibrary.id)).to.be.false
    expect(await Database.authorModel.checkExistsById(orphanAuthorOther.id)).to.be.true
  })

  it('rolls back and returns 500 when a delete fails', async () => {
    await Database.authorModel.create({ name: 'Orphan 1', libraryId: library.id })
    await Database.authorModel.create({ name: 'Orphan 2', libraryId: library.id })

    sinon.stub(Database.authorModel, 'destroy').rejects(new Error('deliberate failure'))

    const res = makeRes()
    await LibraryController.purgeEmptyAuthors.bind(apiRouter)(makeReq(adminUser), res)

    expect(res.status.calledWith(500)).to.be.true
    expect(res.json.called).to.be.false
    expect(SocketAuthority.libraryEmitter.called).to.be.false

    // Both authors survive the rolled-back transaction
    const authors = await Database.authorModel.findAll({ attributes: ['name'] })
    expect(authors.map((au) => au.name).sort()).to.deep.equal(['Orphan 1', 'Orphan 2'])
  })
})
