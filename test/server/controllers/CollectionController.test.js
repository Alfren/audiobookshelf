const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')

const Database = require('../../../server/Database')
const Logger = require('../../../server/Logger')
const CollectionController = require('../../../server/controllers/CollectionController')

describe('CollectionController', () => {
  /** @type {import('../../../server/models/Collection')} */
  let collection
  /** @type {import('../../../server/models/LibraryItem')} */
  let libraryItem

  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'debug')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')

    const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
    const libraryFolder = await Database.libraryFolderModel.create({ path: '/test-lib', libraryId: library.id })
    const book = await Database.bookModel.create({ title: 'Test Book', audioFiles: [], tags: [], narrators: [], genres: [], chapters: [] })
    libraryItem = await Database.libraryItemModel.create({
      path: '/test-lib/book',
      isFile: false,
      libraryFiles: [],
      mediaId: book.id,
      mediaType: 'book',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    collection = await Database.collectionModel.create({ name: 'Test Collection', libraryId: library.id })
    await Database.collectionBookModel.create({ collectionId: collection.id, bookId: book.id, order: 1 })
  })

  afterEach(async () => {
    sinon.restore()
    await Database.sequelize.sync({ force: true })
  })

  it('does not throw when the collectionBook link already exists', async () => {
    sinon.stub(collection, 'getCollectionBooks').resolves([])

    const res = {
      statusCode: null,
      body: null,
      status(code) {
        this.statusCode = code
        return this
      },
      send(body) {
        this.body = body
        return this
      },
      json(body) {
        this.body = body
        return this
      }
    }

    await CollectionController.addBook({ body: { id: libraryItem.id }, collection, user: { id: 'user-id' } }, res)

    expect(res.statusCode).to.equal(400)
    expect(res.body).to.equal('Book already in collection')
    const links = await Database.collectionBookModel.findAll({ where: { collectionId: collection.id, bookId: libraryItem.mediaId } })
    expect(links).to.have.lengthOf(1)
  })

  it('does not throw when a batch includes a book already in the collection', async () => {
    const book = await Database.bookModel.create({ title: 'Second Book', audioFiles: [], tags: [], narrators: [], genres: [], chapters: [] })
    const secondItem = await Database.libraryItemModel.create({
      path: '/test-lib/book-2',
      isFile: false,
      libraryFiles: [],
      mediaId: book.id,
      mediaType: 'book',
      libraryId: libraryItem.libraryId,
      libraryFolderId: libraryItem.libraryFolderId
    })
    sinon.stub(collection, 'getCollectionBooks').resolves([])
    sinon.stub(collection, 'getOldJsonExpanded').resolves(null)

    const res = {
      statusCode: null,
      body: null,
      status(code) {
        this.statusCode = code
        return this
      },
      send(body) {
        this.body = body
        return this
      },
      json(body) {
        this.body = body
        return this
      }
    }

    await CollectionController.addBatch({ body: { books: [libraryItem.id, secondItem.id] }, collection, user: { id: 'user-id' } }, res)

    const existingLinks = await Database.collectionBookModel.findAll({ where: { collectionId: collection.id, bookId: libraryItem.mediaId } })
    expect(existingLinks).to.have.lengthOf(1)
    const newLinks = await Database.collectionBookModel.findAll({ where: { collectionId: collection.id, bookId: secondItem.mediaId } })
    expect(newLinks).to.have.lengthOf(1)
  })

  describe('addSeriesToCollection', () => {
    const makeRes = () => {
      return {
        statusCode: null,
        body: null,
        status(code) {
          this.statusCode = code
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
        json(body) {
          this.body = body
          return this
        }
      }
    }

    const createBookInLibrary = async (title, path, lib, folder) => {
      const book = await Database.bookModel.create({ title, audioFiles: [], tags: [], narrators: [], genres: [], chapters: [] })
      const libraryItem = await Database.libraryItemModel.create({
        path,
        isFile: false,
        libraryFiles: [],
        mediaId: book.id,
        mediaType: 'book',
        libraryId: lib.id,
        libraryFolderId: folder.id
      })
      return { book, libraryItem }
    }

    beforeEach(async () => {
      sinon.stub(collection, 'getOldJsonExpanded').resolves(null)
    })

    it('adds all books of the series and appends them after existing members', async () => {
      const series = await Database.seriesModel.create({ name: 'Test Series', libraryId: libraryItem.libraryId })
      // The book from beforeEach is already in the collection (order 1)
      await Database.bookSeriesModel.create({ bookId: libraryItem.mediaId, seriesId: series.id, sequence: '1' })
      const { book, libraryItem: secondItem } = await createBookInLibrary(
        'Second Book',
        '/test-lib/book-2',
        { id: libraryItem.libraryId },
        { id: libraryItem.libraryFolderId }
      )
      await Database.bookSeriesModel.create({ bookId: book.id, seriesId: series.id, sequence: '2' })

      const res = makeRes()
      await CollectionController.addSeriesToCollection({ body: { seriesId: series.id }, collection, user: { id: 'user-id' } }, res)

      const links = await Database.collectionBookModel.findAll({ where: { collectionId: collection.id }, order: [['order', 'ASC']] })
      expect(links).to.have.lengthOf(2)
      expect(links.map((l) => l.bookId)).to.deep.equal([libraryItem.mediaId, secondItem.mediaId])
      expect(links.map((l) => l.order)).to.deep.equal([1, 2])
    })

    it('does not create duplicates when the series is added again', async () => {
      const series = await Database.seriesModel.create({ name: 'Dup Series', libraryId: libraryItem.libraryId })
      await Database.bookSeriesModel.create({ bookId: libraryItem.mediaId, seriesId: series.id, sequence: '1' })
      const { book, libraryItem: secondItem } = await createBookInLibrary(
        'Second Book',
        '/test-lib/book-2',
        { id: libraryItem.libraryId },
        { id: libraryItem.libraryFolderId }
      )
      await Database.bookSeriesModel.create({ bookId: book.id, seriesId: series.id, sequence: '2' })

      const req = { body: { seriesId: series.id }, collection, user: { id: 'user-id' } }
      await CollectionController.addSeriesToCollection(req, makeRes())
      await CollectionController.addSeriesToCollection(req, makeRes())

      const links = await Database.collectionBookModel.findAll({ where: { collectionId: collection.id } })
      expect(links).to.have.lengthOf(2)
      for (const bookId of [libraryItem.mediaId, secondItem.mediaId]) {
        const bookLinks = links.filter((l) => l.bookId === bookId)
        expect(bookLinks).to.have.lengthOf(1)
      }
    })

    it('skips books from other series, other libraries and books without a library item', async () => {
      const series = await Database.seriesModel.create({ name: 'Series A', libraryId: libraryItem.libraryId })
      const otherSeries = await Database.seriesModel.create({ name: 'Series B', libraryId: libraryItem.libraryId })
      await Database.bookSeriesModel.create({ bookId: libraryItem.mediaId, seriesId: series.id, sequence: '1' })

      const { book: otherBook } = await createBookInLibrary(
        'Other Series Book',
        '/test-lib/book-other',
        { id: libraryItem.libraryId },
        { id: libraryItem.libraryFolderId }
      )
      await Database.bookSeriesModel.create({ bookId: otherBook.id, seriesId: otherSeries.id, sequence: '1' })

      const otherLibrary = await Database.libraryModel.create({ name: 'Other Library', mediaType: 'book' })
      const otherFolder = await Database.libraryFolderModel.create({ path: '/other-lib', libraryId: otherLibrary.id })
      const { book: foreignBook } = await createBookInLibrary('Foreign Book', '/other-lib/book', otherLibrary, otherFolder)
      await Database.bookSeriesModel.create({ bookId: foreignBook.id, seriesId: series.id, sequence: '2' })

      // Book in this series with no library item
      const orphanBook = await Database.bookModel.create({ title: 'Orphan Book', audioFiles: [], tags: [], narrators: [], genres: [], chapters: [] })
      await Database.bookSeriesModel.create({ bookId: orphanBook.id, seriesId: series.id, sequence: '3' })

      const res = makeRes()
      await CollectionController.addSeriesToCollection({ body: { seriesId: series.id }, collection, user: { id: 'user-id' } }, res)

      // Only the book already in the collection matches; nothing new added
      const links = await Database.collectionBookModel.findAll({ where: { collectionId: collection.id } })
      expect(links).to.have.lengthOf(1)
      expect(links[0].bookId).to.equal(libraryItem.mediaId)
    })

    it('responds with success and adds nothing for an empty series', async () => {
      const series = await Database.seriesModel.create({ name: 'Empty Series', libraryId: libraryItem.libraryId })

      const res = makeRes()
      await CollectionController.addSeriesToCollection({ body: { seriesId: series.id }, collection, user: { id: 'user-id' } }, res)

      expect(res.statusCode).to.be.null
      const links = await Database.collectionBookModel.findAll({ where: { collectionId: collection.id } })
      expect(links).to.have.lengthOf(1)
    })

    it('responds 400 when the series is in a different library', async () => {
      const otherLibrary = await Database.libraryModel.create({ name: 'Other Library', mediaType: 'book' })
      const series = await Database.seriesModel.create({ name: 'Foreign Series', libraryId: otherLibrary.id })

      const res = makeRes()
      await CollectionController.addSeriesToCollection({ body: { seriesId: series.id }, collection, user: { id: 'user-id' } }, res)

      expect(res.statusCode).to.equal(400)
      expect(res.body).to.equal('Series in different library')
    })

    it('responds 404 when the series does not exist', async () => {
      const res = makeRes()
      await CollectionController.addSeriesToCollection({ body: { seriesId: 'nonexistent-series-id' }, collection, user: { id: 'user-id' } }, res)

      expect(res.statusCode).to.equal(404)
      expect(res.body).to.equal('Series not found')
    })

    it('responds 400 when seriesId is missing', async () => {
      const res = makeRes()
      await CollectionController.addSeriesToCollection({ body: {}, collection, user: { id: 'user-id' } }, res)

      expect(res.statusCode).to.equal(400)
      expect(res.body).to.equal('Invalid request body')
    })

    it('middleware rejects POST without update permission', async () => {
      const res = makeRes()
      const req = {
        method: 'POST',
        params: { id: collection.id },
        user: {
          username: 'test-user',
          canUpdate: false,
          checkCanAccessLibrary: () => true
        }
      }
      let nextCalled = false
      await CollectionController.middleware(req, res, () => {
        nextCalled = true
      })

      expect(res.statusCode).to.equal(403)
      expect(nextCalled).to.be.false
    })

    it('middleware rejects access to a collection in an inaccessible library', async () => {
      const res = makeRes()
      const req = {
        method: 'POST',
        params: { id: collection.id },
        user: {
          username: 'test-user',
          canUpdate: true,
          checkCanAccessLibrary: () => false
        }
      }
      let nextCalled = false
      await CollectionController.middleware(req, res, () => {
        nextCalled = true
      })

      expect(res.statusCode).to.equal(404)
      expect(nextCalled).to.be.false
    })
  })
})
