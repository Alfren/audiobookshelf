const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')

const Database = require('../../../server/Database')
const SeriesController = require('../../../server/controllers/SeriesController')
const Logger = require('../../../server/Logger')
const { getTitleIgnorePrefix } = require('../../../server/utils/index')

const unsafeDescription = '<p>Hello</p><script>alert(1)</script><img src="x" onerror="alert(document.domain)"><a href="https://example.com">link</a>'
const safeDescription = '<p>Hello</p><a href="https://example.com">link</a>'

describe('SeriesController', () => {
  beforeEach(async () => {
    global.ServerSettings = { sortingPrefixes: ['the', 'a'] }
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'debug')
  })

  afterEach(async () => {
    sinon.restore()

    // Clear all tables
    await Database.sequelize.sync({ force: true })
  })

  /**
   * @param {import('../../../server/models/Library')} library
   * @param {string} name
   */
  async function createSeries(library, name) {
    return Database.seriesModel.create({
      name,
      nameIgnorePrefix: getTitleIgnorePrefix(name),
      libraryId: library.id
    })
  }

  function createFakeRes() {
    return {
      status: sinon.stub().returnsThis(),
      send: sinon.spy(),
      json: sinon.spy()
    }
  }

  describe('update', () => {
    it('should return 400 when no valid fields are provided', async () => {
      const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
      const series = await createSeries(library, 'Jack Reacher')
      const fakeReq = {
        body: {
          invalid: 123
        },
        series
      }
      const fakeRes = createFakeRes()

      await SeriesController.update(fakeReq, fakeRes)

      expect(fakeRes.status.calledOnce).to.be.true
      expect(fakeRes.status.firstCall.args[0]).to.equal(400)
      expect(fakeRes.json.called).to.be.false
    })

    it('should reject a rename to an existing series name in the same library with 409', async () => {
      const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
      const series = await createSeries(library, 'Jack Reacher')
      await createSeries(library, 'The Stand')
      const fakeReq = {
        body: {
          name: 'The Stand'
        },
        series
      }
      const fakeRes = createFakeRes()

      await SeriesController.update(fakeReq, fakeRes)

      expect(fakeRes.status.calledOnce).to.be.true
      expect(fakeRes.status.firstCall.args[0]).to.equal(409)
      expect(fakeRes.send.firstCall.args[0]).to.equal('A series with that name already exists in this library')
      expect(fakeRes.json.called).to.be.false

      const stored = await Database.seriesModel.findByPk(series.id)
      expect(stored.name).to.equal('Jack Reacher')
    })

    it('should reject a rename colliding case-insensitively with 409', async () => {
      const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
      const series = await createSeries(library, 'Jack Reacher')
      await createSeries(library, 'The Stand')
      const fakeReq = {
        body: {
          // different casing than the existing series name
          name: 'the stand'
        },
        series
      }
      const fakeRes = createFakeRes()

      await SeriesController.update(fakeReq, fakeRes)

      expect(fakeRes.status.calledOnce).to.be.true
      expect(fakeRes.status.firstCall.args[0]).to.equal(409)

      const stored = await Database.seriesModel.findByPk(series.id)
      expect(stored.name).to.equal('Jack Reacher')
    })

    it('should allow a rename to the same name with different casing', async () => {
      const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
      const series = await createSeries(library, 'Jack Reacher')
      const fakeReq = {
        body: {
          name: 'JACK REACHER'
        },
        series
      }
      const fakeRes = createFakeRes()

      await SeriesController.update(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      expect(fakeRes.json.firstCall.args[0].name).to.equal('JACK REACHER')

      const stored = await Database.seriesModel.findByPk(series.id)
      expect(stored.name).to.equal('JACK REACHER')
    })

    it('should allow a rename to a name used in a different library', async () => {
      const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
      const otherLibrary = await Database.libraryModel.create({ name: 'Other Library', mediaType: 'book' })
      const series = await createSeries(library, 'Jack Reacher')
      await createSeries(otherLibrary, 'The Stand')
      const fakeReq = {
        body: {
          name: 'The Stand'
        },
        series
      }
      const fakeRes = createFakeRes()

      await SeriesController.update(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      expect(fakeRes.json.firstCall.args[0].name).to.equal('The Stand')

      const stored = await Database.seriesModel.findByPk(series.id)
      expect(stored.name).to.equal('The Stand')
    })

    it('should rename to a unique name and recompute nameIgnorePrefix', async () => {
      const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
      const series = await createSeries(library, 'The Stand')
      const fakeReq = {
        body: {
          name: 'The Great Escape'
        },
        series
      }
      const fakeRes = createFakeRes()

      await SeriesController.update(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const response = fakeRes.json.firstCall.args[0]
      expect(response.name).to.equal('The Great Escape')

      const stored = await Database.seriesModel.findByPk(series.id)
      expect(stored.name).to.equal('The Great Escape')
      expect(stored.nameIgnorePrefix).to.equal(getTitleIgnorePrefix('The Great Escape'))
      expect(stored.nameIgnorePrefix).to.equal('Great Escape')
    })

    it('should store and return a sanitized description', async () => {
      const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
      const series = await createSeries(library, 'Jack Reacher')
      const fakeReq = {
        body: {
          description: unsafeDescription
        },
        series
      }
      const fakeRes = createFakeRes()

      await SeriesController.update(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const response = fakeRes.json.firstCall.args[0]
      expect(response.description).to.equal(safeDescription)
      expect(response.description).to.not.include('script')
      expect(response.description).to.not.include('onerror')

      const stored = await Database.seriesModel.findByPk(series.id)
      expect(stored.description).to.equal(safeDescription)
    })

    it('should return 409 when the save hits the unique name constraint (race)', async () => {
      const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
      const series = await createSeries(library, 'Jack Reacher')
      await createSeries(library, 'The Stand')

      // Simulate a concurrent rename/create passing the duplicate check before this save
      sinon.stub(Database.seriesModel, 'getByNameAndLibrary').resolves(null)

      const fakeReq = {
        body: {
          name: 'The Stand'
        },
        series
      }
      const fakeRes = createFakeRes()

      await SeriesController.update(fakeReq, fakeRes)

      expect(fakeRes.status.calledOnce).to.be.true
      expect(fakeRes.status.firstCall.args[0]).to.equal(409)
      expect(fakeRes.send.firstCall.args[0]).to.equal('A series with that name already exists in this library')

      const stored = await Database.seriesModel.findByPk(series.id)
      expect(stored.name).to.equal('Jack Reacher')
    })
  })
})
