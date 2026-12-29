const { expect } = require('chai')
const { Sequelize } = require('sequelize')

const Database = require('../../../server/Database')

describe('Podcast model', () => {
  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()
  })

  afterEach(async () => {
    await Database.sequelize.sync({ force: true })
  })

  describe('filenameFormat', () => {
    describe('createFromRequest', () => {
      it('defaults filenameFormat to an empty string when not provided (e.g. OPML import)', async () => {
        const podcast = await Database.podcastModel.createFromRequest({
          metadata: { title: 'Test Podcast' },
          autoDownloadEpisodes: false
        })
        expect(podcast.filenameFormat).to.equal('')
      })

      it('uses a provided filenameFormat string', async () => {
        const podcast = await Database.podcastModel.createFromRequest({
          metadata: { title: 'Test Podcast' },
          filenameFormat: '%S - %T'
        })
        expect(podcast.filenameFormat).to.equal('%S - %T')
      })

      it('defaults filenameFormat to an empty string when the provided value is not a string', async () => {
        const podcast = await Database.podcastModel.createFromRequest({
          metadata: { title: 'Test Podcast' },
          filenameFormat: 123
        })
        expect(podcast.filenameFormat).to.equal('')
      })
    })

    describe('updateFromRequest', () => {
      it('updates filenameFormat when a string is provided', async () => {
        const podcast = await Database.podcastModel.create({ title: 'Test Podcast' })

        const hasUpdates = await podcast.updateFromRequest({ filenameFormat: '%E - %T' })

        expect(hasUpdates).to.be.true
        expect(podcast.filenameFormat).to.equal('%E - %T')

        const reloaded = await Database.podcastModel.findByPk(podcast.id)
        expect(reloaded.filenameFormat).to.equal('%E - %T')
      })

      it('ignores a non-string filenameFormat', async () => {
        const podcast = await Database.podcastModel.create({ title: 'Test Podcast' })

        const hasUpdates = await podcast.updateFromRequest({ filenameFormat: 123 })

        expect(hasUpdates).to.be.false
        expect(podcast.filenameFormat ?? '').to.equal('')
      })

      it('resets filenameFormat to an empty string', async () => {
        const podcast = await Database.podcastModel.create({ title: 'Test Podcast', filenameFormat: '%S - %T' })

        const hasUpdates = await podcast.updateFromRequest({ filenameFormat: '' })

        expect(hasUpdates).to.be.true
        expect(podcast.filenameFormat).to.equal('')
      })

      it('reports no updates when filenameFormat is unchanged', async () => {
        const podcast = await Database.podcastModel.create({ title: 'Test Podcast', filenameFormat: '%S - %T' })

        const hasUpdates = await podcast.updateFromRequest({ filenameFormat: '%S - %T' })

        expect(hasUpdates).to.be.false
      })
    })

    describe('serialization', () => {
      it('includes filenameFormat in toOldJSON, toOldJSONMinified and toOldJSONExpanded', async () => {
        const podcast = await Database.podcastModel.create({ title: 'Test Podcast', filenameFormat: '%S - %T' })
        podcast.podcastEpisodes = []

        expect(podcast.toOldJSON('li-1').filenameFormat).to.equal('%S - %T')
        expect(podcast.toOldJSONMinified().filenameFormat).to.equal('%S - %T')
        expect(podcast.toOldJSONExpanded('li-1').filenameFormat).to.equal('%S - %T')
      })

      it('serializes an unset filenameFormat as an empty string', async () => {
        const podcast = await Database.podcastModel.create({ title: 'Test Podcast' })
        podcast.podcastEpisodes = []

        expect(podcast.toOldJSON('li-1').filenameFormat).to.equal('')
        expect(podcast.toOldJSONMinified().filenameFormat).to.equal('')
        expect(podcast.toOldJSONExpanded('li-1').filenameFormat).to.equal('')
      })
    })
  })
})
