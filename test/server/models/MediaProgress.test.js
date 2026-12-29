const { expect } = require('chai')
const sinon = require('sinon')
const { Sequelize } = require('sequelize')

const Database = require('../../../server/Database')
const MeController = require('../../../server/controllers/MeController')
const SocketAuthority = require('../../../server/SocketAuthority')
const { clampPlaybackRate } = require('../../../server/utils')

describe('MediaProgress - per-item playback rate (#1173)', () => {
  let bookIds = []
  let bookLibraryItemIds = []
  let user

  beforeEach(async () => {
    bookIds = []
    bookLibraryItemIds = []

    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    const bookLibrary = await Database.libraryModel.create({ name: 'Book Library', mediaType: 'book' })
    const bookLibraryFolder = await Database.libraryFolderModel.create({ path: '/books', libraryId: bookLibrary.id })

    for (let i = 1; i <= 2; i++) {
      const book = await Database.bookModel.create({
        title: `Test Book ${i}`,
        audioFiles: [{ index: i, ino: `${i}`, metadata: { filename: `track${i}.mp3`, ext: '.mp3', path: `/track${i}.mp3`, relPath: `track${i}.mp3`, size: 1000 } }]
      })
      const libraryItem = await Database.libraryItemModel.create({
        libraryFiles: [{ ino: `${i}`, metadata: { filename: `track${i}.mp3`, ext: '.mp3', path: `/track${i}.mp3`, relPath: `track${i}.mp3` } }],
        mediaId: book.id,
        mediaType: 'book',
        libraryId: bookLibrary.id,
        libraryFolderId: bookLibraryFolder.id
      })
      bookIds.push(book.id)
      bookLibraryItemIds.push(libraryItem.id)
    }

    user = await Database.userModel.create({
      username: 'tester',
      type: 'user',
      isActive: true,
      extraData: {},
      permissions: {
        accessAllLibraries: true,
        accessAllTags: true,
        accessExplicitContent: true
      }
    })
    user.mediaProgresses = []
  })

  afterEach(async () => {
    sinon.restore()
    await Database.sequelize.sync({ force: true })
  })

  describe('clampPlaybackRate', () => {
    it('passes through rates within bounds', () => {
      expect(clampPlaybackRate(1)).to.equal(1)
      expect(clampPlaybackRate(0.5)).to.equal(0.5)
      expect(clampPlaybackRate(10)).to.equal(10)
      expect(clampPlaybackRate(1.5)).to.equal(1.5)
    })

    it('clamps out-of-range rates to bounds', () => {
      expect(clampPlaybackRate(0.4)).to.equal(0.5)
      expect(clampPlaybackRate(0)).to.equal(0.5)
      expect(clampPlaybackRate(-3)).to.equal(0.5)
      expect(clampPlaybackRate(11)).to.equal(10)
      expect(clampPlaybackRate(1000)).to.equal(10)
    })

    it('accepts numeric strings', () => {
      expect(clampPlaybackRate('1.5')).to.equal(1.5)
    })

    it('returns null for missing or non-numeric values', () => {
      expect(clampPlaybackRate(undefined)).to.equal(null)
      expect(clampPlaybackRate(null)).to.equal(null)
      expect(clampPlaybackRate('abc')).to.equal(null)
      expect(clampPlaybackRate('')).to.equal(null)
      expect(clampPlaybackRate({})).to.equal(null)
      expect(clampPlaybackRate([])).to.equal(null)
      expect(clampPlaybackRate(true)).to.equal(null)
      expect(clampPlaybackRate(NaN)).to.equal(null)
      expect(clampPlaybackRate(Infinity)).to.equal(null)
    })
  })

  describe('applyProgressUpdate', () => {
    async function createProgress(extraData) {
      return Database.mediaProgressModel.create({
        userId: user.id,
        mediaItemId: bookIds[0],
        mediaItemType: 'book',
        duration: 1000,
        currentTime: 0,
        isFinished: false,
        extraData
      })
    }

    it('stores playbackRate in extraData and preserves other keys', async () => {
      const mediaProgress = await createProgress({ libraryItemId: bookLibraryItemIds[0], progress: 0.25 })

      await mediaProgress.applyProgressUpdate({ playbackRate: 1.5 })

      const reloaded = await Database.mediaProgressModel.findByPk(mediaProgress.id)
      expect(reloaded.extraData.libraryItemId).to.equal(bookLibraryItemIds[0])
      expect(reloaded.extraData.progress).to.equal(0.25)
      expect(reloaded.extraData.playbackRate).to.equal(1.5)
    })

    it('clamps out-of-range playbackRate values', async () => {
      const low = await createProgress({})
      await low.applyProgressUpdate({ playbackRate: 0.4 })
      expect((await Database.mediaProgressModel.findByPk(low.id)).extraData.playbackRate).to.equal(0.5)

      const high = await createProgress({})
      await high.applyProgressUpdate({ playbackRate: 11 })
      expect((await Database.mediaProgressModel.findByPk(high.id)).extraData.playbackRate).to.equal(10)
    })

    it('ignores missing or invalid playbackRate, keeping any stored rate', async () => {
      const mediaProgress = await createProgress({ libraryItemId: bookLibraryItemIds[0], progress: 0.25 })
      mediaProgress.extraData.playbackRate = 2
      mediaProgress.changed('extraData', true)
      await mediaProgress.save()

      // A progress-only update (e.g. session sync) must not clear the stored rate
      await mediaProgress.applyProgressUpdate({ currentTime: 100 })
      expect((await Database.mediaProgressModel.findByPk(mediaProgress.id)).extraData.playbackRate).to.equal(2)

      // Invalid values are ignored
      await mediaProgress.applyProgressUpdate({ playbackRate: 'abc' })
      expect((await Database.mediaProgressModel.findByPk(mediaProgress.id)).extraData.playbackRate).to.equal(2)

      await mediaProgress.applyProgressUpdate({ playbackRate: null })
      expect((await Database.mediaProgressModel.findByPk(mediaProgress.id)).extraData.playbackRate).to.equal(2)
    })
  })

  describe('getOldMediaProgress', () => {
    it('exposes playbackRate from extraData', async () => {
      const mediaProgress = await Database.mediaProgressModel.create({
        userId: user.id,
        mediaItemId: bookIds[0],
        mediaItemType: 'book',
        duration: 1000,
        currentTime: 250,
        extraData: { libraryItemId: bookLibraryItemIds[0], progress: 0.25, playbackRate: 1.25 }
      })

      const oldJson = mediaProgress.getOldMediaProgress()
      expect(oldJson.playbackRate).to.equal(1.25)
      expect(oldJson.libraryItemId).to.equal(bookLibraryItemIds[0])
      expect(oldJson.progress).to.equal(0.25)
    })

    it('returns null playbackRate when no rate is stored', async () => {
      const mediaProgress = await Database.mediaProgressModel.create({
        userId: user.id,
        mediaItemId: bookIds[1],
        mediaItemType: 'book',
        duration: 1000,
        currentTime: 0,
        extraData: { libraryItemId: bookLibraryItemIds[1], progress: 0 }
      })

      expect(mediaProgress.getOldMediaProgress().playbackRate).to.equal(null)
    })
  })

  describe('createUpdateMediaProgressFromPayload', () => {
    it('stores playbackRate when creating new media progress', async () => {
      const response = await user.createUpdateMediaProgressFromPayload({
        libraryItemId: bookLibraryItemIds[0],
        duration: 1200,
        currentTime: 60,
        progress: 0.05,
        playbackRate: 1.8
      })
      expect(response.error).to.be.undefined

      const reloaded = await Database.mediaProgressModel.findByPk(response.mediaProgress.id)
      expect(reloaded.mediaItemType).to.equal('book')
      expect(reloaded.extraData.libraryItemId).to.equal(bookLibraryItemIds[0])
      expect(reloaded.extraData.progress).to.equal(0.05)
      expect(reloaded.extraData.playbackRate).to.equal(1.8)
    })

    it('leaves extraData unchanged for payloads without playbackRate (backward compat)', async () => {
      const response = await user.createUpdateMediaProgressFromPayload({
        libraryItemId: bookLibraryItemIds[0],
        duration: 1200,
        currentTime: 60
      })
      expect(response.error).to.be.undefined

      const reloaded = await Database.mediaProgressModel.findByPk(response.mediaProgress.id)
      expect(reloaded.extraData).to.not.have.property('playbackRate')
      expect(reloaded.extraData.progress).to.equal(0)
      expect(reloaded.getOldMediaProgress().playbackRate).to.equal(null)
    })

    it('updates playbackRate on existing media progress, preserving other keys', async () => {
      const first = await user.createUpdateMediaProgressFromPayload({
        libraryItemId: bookLibraryItemIds[0],
        duration: 1200,
        currentTime: 60,
        playbackRate: 1.5
      })
      expect(first.error).to.be.undefined

      const second = await user.createUpdateMediaProgressFromPayload({
        libraryItemId: bookLibraryItemIds[0],
        currentTime: 300,
        playbackRate: 2.5
      })
      expect(second.error).to.be.undefined
      expect(second.mediaProgress.id).to.equal(first.mediaProgress.id)

      const reloaded = await Database.mediaProgressModel.findByPk(first.mediaProgress.id)
      expect(reloaded.extraData.playbackRate).to.equal(2.5)
      expect(reloaded.extraData.libraryItemId).to.equal(bookLibraryItemIds[0])
      expect(reloaded.currentTime).to.equal(300)
    })

    it('exposes playbackRate in user browser serialization (user_updated payloads)', async () => {
      await user.createUpdateMediaProgressFromPayload({
        libraryItemId: bookLibraryItemIds[0],
        duration: 1200,
        currentTime: 60,
        playbackRate: 1.8
      })

      const browserJson = user.toOldJSONForBrowser()
      const mpJson = browserJson.mediaProgress.find((mp) => mp.mediaItemId === bookIds[0])
      expect(mpJson).to.exist
      expect(mpJson.playbackRate).to.equal(1.8)
    })
  })

  describe('MeController.batchUpdateMediaProgress', () => {
    it('stores playbackRate for each item in the batch', async () => {
      sinon.stub(SocketAuthority, 'clientEmitter')
      const fakeRes = { sendStatus: sinon.spy() }

      await MeController.batchUpdateMediaProgress(
        {
          user,
          body: [
            { libraryItemId: bookLibraryItemIds[0], duration: 1200, currentTime: 60, playbackRate: 1.2 },
            { libraryItemId: bookLibraryItemIds[1], duration: 600, currentTime: 30, playbackRate: 100 }
          ]
        },
        fakeRes
      )

      expect(fakeRes.sendStatus.calledWith(200)).to.be.true

      const mp0 = user.mediaProgresses.find((mp) => mp.extraData.libraryItemId === bookLibraryItemIds[0])
      const mp1 = user.mediaProgresses.find((mp) => mp.extraData.libraryItemId === bookLibraryItemIds[1])
      expect(mp0).to.exist
      expect(mp1).to.exist
      expect(mp0.extraData.playbackRate).to.equal(1.2)

      // Out-of-range rate was clamped and persisted
      const reloaded = await Database.mediaProgressModel.findByPk(mp1.id)
      expect(reloaded.extraData.playbackRate).to.equal(10)
    })
  })

  describe('podcast episodes', () => {
    it('stores a rate per episode independently', async () => {
      const podcastLibrary = await Database.libraryModel.create({ name: 'Podcast Library', mediaType: 'podcast' })
      const podcastLibraryFolder = await Database.libraryFolderModel.create({ path: '/podcasts', libraryId: podcastLibrary.id })

      const podcast = await Database.podcastModel.create({
        title: 'Test Podcast',
        tags: ['news'],
        autoDownloadEpisodes: false
      })
      const podcastLibraryItem = await Database.libraryItemModel.create({
        libraryFiles: [],
        mediaId: podcast.id,
        mediaType: 'podcast',
        libraryId: podcastLibrary.id,
        libraryFolderId: podcastLibraryFolder.id
      })

      const episode1 = await Database.podcastEpisodeModel.create({
        podcastId: podcast.id,
        title: 'Episode 1',
        index: 1,
        audioFile: { ino: 'ep1', metadata: { filename: 'ep1.mp3', ext: '.mp3', path: '/ep1.mp3', relPath: 'ep1.mp3' } },
        extraData: {}
      })
      const episode2 = await Database.podcastEpisodeModel.create({
        podcastId: podcast.id,
        title: 'Episode 2',
        index: 2,
        audioFile: { ino: 'ep2', metadata: { filename: 'ep2.mp3', ext: '.mp3', path: '/ep2.mp3', relPath: 'ep2.mp3' } },
        extraData: {}
      })

      const ep1Response = await user.createUpdateMediaProgressFromPayload({
        episodeId: episode1.id,
        libraryItemId: podcastLibraryItem.id,
        duration: 1000,
        currentTime: 100,
        playbackRate: 1.5
      })
      expect(ep1Response.error).to.be.undefined

      const ep2Response = await user.createUpdateMediaProgressFromPayload({
        episodeId: episode2.id,
        libraryItemId: podcastLibraryItem.id,
        duration: 2000,
        currentTime: 50,
        playbackRate: 2
      })
      expect(ep2Response.error).to.be.undefined

      const reloadedEp1 = await Database.mediaProgressModel.findByPk(ep1Response.mediaProgress.id)
      expect(reloadedEp1.mediaItemType).to.equal('podcastEpisode')
      expect(reloadedEp1.mediaItemId).to.equal(episode1.id)
      expect(reloadedEp1.extraData.playbackRate).to.equal(1.5)

      const reloadedEp2 = await Database.mediaProgressModel.findByPk(ep2Response.mediaProgress.id)
      expect(reloadedEp2.extraData.playbackRate).to.equal(2)
    })
  })
})
