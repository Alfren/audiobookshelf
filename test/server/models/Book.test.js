const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')

const Database = require('../../../server/Database')
const Logger = require('../../../server/Logger')

describe('Book author and series updates', () => {
  /** @type {import('../../../server/models/Library')} */
  let library
  /** @type {import('../../../server/models/Book')} */
  let book

  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'debug')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')

    library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
    book = await Database.bookModel.create({ title: 'Test Book', audioFiles: [], tags: [], narrators: [], genres: [], chapters: [] })
    book.authors = []
    book.series = []
  })

  afterEach(async () => {
    sinon.restore()
    await Database.sequelize.sync({ force: true })
  })

  it('does not throw when the bookSeries link already exists', async () => {
    const series = await Database.seriesModel.create({ name: 'Crescent City', libraryId: library.id })
    await Database.bookSeriesModel.create({ bookId: book.id, seriesId: series.id, sequence: '3' })

    const result = await book.updateSeriesFromRequest([{ name: 'Crescent City', sequence: '3' }], library.id)

    expect(result.hasUpdates).to.be.false
    const links = await Database.bookSeriesModel.findAll({ where: { bookId: book.id, seriesId: series.id } })
    expect(links).to.have.lengthOf(1)
  })

  it('reuses an existing series when create hits the name unique constraint', async () => {
    const series = await Database.seriesModel.create({ name: 'Crescent City', libraryId: library.id })
    sinon.stub(Database.seriesModel, 'getByNameAndLibrary').resolves(null)

    const result = await book.updateSeriesFromRequest([{ name: 'Crescent City', sequence: '3' }], library.id)

    expect(result.seriesAdded).to.have.lengthOf(1)
    expect(result.seriesAdded[0].id).to.equal(series.id)
    const seriesRows = await Database.seriesModel.findAll({ where: { libraryId: library.id, name: 'Crescent City' } })
    expect(seriesRows).to.have.lengthOf(1)
    const links = await Database.bookSeriesModel.findAll({ where: { bookId: book.id, seriesId: series.id } })
    expect(links).to.have.lengthOf(1)
  })

  it('does not throw when the bookAuthor link already exists', async () => {
    const author = await Database.authorModel.create({ name: 'Sarah Maas', libraryId: library.id })
    await Database.bookAuthorModel.create({ bookId: book.id, authorId: author.id })

    const result = await book.updateAuthorsFromRequest(['Sarah Maas'], library.id)

    expect(result.authorsAdded).to.have.lengthOf(0)
    const links = await Database.bookAuthorModel.findAll({ where: { bookId: book.id, authorId: author.id } })
    expect(links).to.have.lengthOf(1)
  })
})

describe('Book dramatized flag', () => {
  /** @type {import('../../../server/models/Book')} */
  let book

  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'debug')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')

    book = await Database.bookModel.create({ title: 'Test Book', audioFiles: [], tags: [], narrators: [], genres: [], chapters: [] })
    book.authors = []
    book.series = []
  })

  afterEach(async () => {
    sinon.restore()
    await Database.sequelize.sync({ force: true })
  })

  it('is nullable and unset by default like the abridged flag', async () => {
    const reloaded = await Database.bookModel.findByPk(book.id)
    expect(reloaded.dramatized).to.be.null
    expect(reloaded.abridged).to.be.null
  })

  it('updateFromRequest sets dramatized and reports an update', async () => {
    const hasUpdates = await book.updateFromRequest({ metadata: { dramatized: true } })

    expect(hasUpdates).to.be.true
    expect(book.dramatized).to.be.true

    const reloaded = await Database.bookModel.findByPk(book.id)
    expect(reloaded.dramatized).to.be.true
  })

  it('updateFromRequest sets dramatized back to false', async () => {
    book.dramatized = true
    await book.save()

    const hasUpdates = await book.updateFromRequest({ metadata: { dramatized: false } })

    expect(hasUpdates).to.be.true
    expect(book.dramatized).to.be.false
  })

  it('updateFromRequest leaves dramatized untouched when undefined', async () => {
    book.dramatized = true

    const hasUpdates = await book.updateFromRequest({ metadata: { title: 'Test Book' } })

    expect(hasUpdates).to.be.false
    expect(book.dramatized).to.be.true
  })

  it('getAbsMetadataJson coerces dramatized to a boolean', () => {
    expect(book.getAbsMetadataJson().dramatized).to.be.false

    book.dramatized = true
    expect(book.getAbsMetadataJson().dramatized).to.be.true
  })

  it('old metadata JSON includes dramatized like abridged', () => {
    book.dramatized = true

    expect(book.oldMetadataToJSON().dramatized).to.be.true
    expect(book.oldMetadataToJSONMinified().dramatized).to.be.true
  })
})
