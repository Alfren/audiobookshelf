const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')

const Database = require('../../../server/Database')
const MeController = require('../../../server/controllers/MeController')
const Logger = require('../../../server/Logger')
const SocketAuthority = require('../../../server/SocketAuthority')

describe('MeController - Bookmark Episode Scoping', () => {
  let libraryItem
  let episode1
  let episode2
  let user

  function createFakeRes() {
    return {
      status: sinon.stub().returnsThis(),
      send: sinon.spy(),
      sendStatus: sinon.spy(),
      json: sinon.spy()
    }
  }

  function createAudioFile(filename, filePath, ino) {
    return {
      ino,
      duration: 120,
      metadata: {
        filename,
        path: filePath,
        size: 1024
      }
    }
  }

  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'debug')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')
    sinon.stub(SocketAuthority, 'clientEmitter')

    const library = await Database.libraryModel.create({ name: 'Podcasts', mediaType: 'podcast' })
    const libraryFolder = await Database.libraryFolderModel.create({ path: '/podcasts', libraryId: library.id })

    const podcast = await Database.podcastModel.create({
      title: 'Podcast One',
      explicit: false,
      tags: [],
      genres: []
    })
    libraryItem = await Database.libraryItemModel.create({
      path: '/podcasts/podcast-one',
      libraryFiles: [],
      mediaId: podcast.id,
      mediaType: 'podcast',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })

    episode1 = await Database.podcastEpisodeModel.create({
      title: 'Ep 1',
      podcastId: podcast.id,
      audioFile: createAudioFile('ep1.mp3', '/podcasts/podcast-one/ep1.mp3', '101'),
      chapters: [],
      extraData: {}
    })
    episode2 = await Database.podcastEpisodeModel.create({
      title: 'Ep 2',
      podcastId: podcast.id,
      audioFile: createAudioFile('ep2.mp3', '/podcasts/podcast-one/ep2.mp3', '102'),
      chapters: [],
      extraData: {}
    })

    user = await Database.userModel.create({
      username: 'tester',
      type: 'user',
      isActive: true,
      bookmarks: [],
      permissions: {
        download: true,
        update: true,
        delete: false,
        upload: false,
        accessAllLibraries: true,
        accessAllTags: true,
        accessExplicitContent: true
      }
    })
  })

  afterEach(async () => {
    sinon.restore()
    await Database.sequelize.sync({ force: true })
  })

  describe('User bookmark helpers', () => {
    it('keeps episode bookmarks independent for the same libraryItemId and time', async () => {
      await user.createBookmark(libraryItem.id, 100, 'Ep 1 at 100', episode1.id)
      await user.createBookmark(libraryItem.id, 100, 'Ep 2 at 100', episode2.id)

      expect(user.bookmarks).to.have.lengthOf(2)

      const found1 = user.findBookmark(libraryItem.id, 100, episode1.id)
      expect(found1).to.exist
      expect(found1.episodeId).to.equal(episode1.id)
      expect(found1.title).to.equal('Ep 1 at 100')

      const found2 = user.findBookmark(libraryItem.id, 100, episode2.id)
      expect(found2).to.exist
      expect(found2.episodeId).to.equal(episode2.id)
      expect(found2.title).to.equal('Ep 2 at 100')
    })

    it('does not match episode bookmarks when no episodeId is given', async () => {
      await user.createBookmark(libraryItem.id, 100, 'Ep 1 at 100', episode1.id)

      expect(user.findBookmark(libraryItem.id, 100)).to.be.undefined
    })

    it('creates a book bookmark without an episodeId field', async () => {
      const bookmark = await user.createBookmark(libraryItem.id, 100, 'Book bookmark')

      expect(bookmark.libraryItemId).to.equal(libraryItem.id)
      expect(bookmark.time).to.equal(100)
      expect(bookmark.title).to.equal('Book bookmark')
      expect(bookmark).to.not.have.property('episodeId')
    })

    it('leaves legacy bookmarks without episodeId working untouched', async () => {
      // Simulate a bookmark stored by an older server version (no episodeId field)
      user.bookmarks = [
        {
          libraryItemId: libraryItem.id,
          time: 100,
          title: 'Legacy bookmark',
          createdAt: Date.now()
        }
      ]

      // Legacy lookup still finds it
      const legacy = user.findBookmark(libraryItem.id, 100)
      expect(legacy).to.exist
      expect(legacy.title).to.equal('Legacy bookmark')

      // Episode-scoped lookup does not match it
      expect(user.findBookmark(libraryItem.id, 100, episode1.id)).to.be.undefined

      // Episode bookmark at the same time coexists with the legacy one
      await user.createBookmark(libraryItem.id, 100, 'Ep 1 at 100', episode1.id)
      expect(user.bookmarks).to.have.lengthOf(2)

      // Legacy update works and does not add an episodeId
      const updated = await user.updateBookmark(libraryItem.id, 100, 'Updated legacy')
      expect(updated.title).to.equal('Updated legacy')
      expect(updated).to.not.have.property('episodeId')

      // Legacy remove only removes the legacy bookmark
      const removed = await user.removeBookmark(libraryItem.id, 100)
      expect(removed).to.be.true
      expect(user.bookmarks).to.have.lengthOf(1)
      expect(user.bookmarks[0].episodeId).to.equal(episode1.id)
    })
  })

  describe('createBookmark handler', () => {
    it('creates an episode bookmark when episodeId is provided', async () => {
      const fakeReq = {
        user,
        params: { id: libraryItem.id },
        body: { time: 420, title: 'Ep 1 bookmark', episodeId: episode1.id }
      }
      const fakeRes = createFakeRes()

      await MeController.createBookmark(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const bookmark = fakeRes.json.firstCall.args[0]
      expect(bookmark.libraryItemId).to.equal(libraryItem.id)
      expect(bookmark.episodeId).to.equal(episode1.id)
      expect(bookmark.time).to.equal(420)
      expect(bookmark.title).to.equal('Ep 1 bookmark')
      expect(user.bookmarks).to.have.lengthOf(1)
      expect(user.bookmarks[0].episodeId).to.equal(episode1.id)
    })

    it('creates a book bookmark without episodeId when not provided', async () => {
      const fakeReq = {
        user,
        params: { id: libraryItem.id },
        body: { time: 50, title: 'Book bookmark' }
      }
      const fakeRes = createFakeRes()

      await MeController.createBookmark(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const bookmark = fakeRes.json.firstCall.args[0]
      expect(bookmark).to.not.have.property('episodeId')
      expect(user.bookmarks).to.have.lengthOf(1)
    })

    it('rejects a non-string episodeId', async () => {
      const fakeReq = {
        user,
        params: { id: libraryItem.id },
        body: { time: 100, title: 'Bad episode', episodeId: 123 }
      }
      const fakeRes = createFakeRes()

      await MeController.createBookmark(fakeReq, fakeRes)

      expect(fakeRes.status.calledOnceWith(400)).to.be.true
      expect(fakeRes.send.calledOnceWith('Invalid episodeId')).to.be.true
      expect(user.bookmarks).to.have.lengthOf(0)
    })
  })

  describe('updateBookmark handler', () => {
    it('updates only the bookmark of the given episode', async () => {
      await user.createBookmark(libraryItem.id, 100, 'Ep 1 at 100', episode1.id)
      await user.createBookmark(libraryItem.id, 100, 'Ep 2 at 100', episode2.id)

      const fakeReq = {
        user,
        params: { id: libraryItem.id },
        body: { time: 100, title: 'Ep 2 updated', episodeId: episode2.id }
      }
      const fakeRes = createFakeRes()

      await MeController.updateBookmark(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const bookmark = fakeRes.json.firstCall.args[0]
      expect(bookmark.episodeId).to.equal(episode2.id)
      expect(bookmark.title).to.equal('Ep 2 updated')

      const ep1Bookmark = user.findBookmark(libraryItem.id, 100, episode1.id)
      expect(ep1Bookmark.title).to.equal('Ep 1 at 100')
    })

    it('does not update episode bookmarks when no episodeId is given', async () => {
      await user.createBookmark(libraryItem.id, 100, 'Ep 1 at 100', episode1.id)

      const fakeReq = {
        user,
        params: { id: libraryItem.id },
        body: { time: 100, title: 'Should not apply' }
      }
      const fakeRes = createFakeRes()

      await MeController.updateBookmark(fakeReq, fakeRes)

      expect(fakeRes.sendStatus.calledWith(404)).to.be.true
      expect(user.bookmarks[0].title).to.equal('Ep 1 at 100')
    })
  })

  describe('removeBookmark handler', () => {
    it('does not remove episode bookmarks when no episode query is given', async () => {
      await user.createBookmark(libraryItem.id, 100, 'Ep 1 at 100', episode1.id)

      const fakeReq = {
        user,
        params: { id: libraryItem.id, time: '100' },
        query: {}
      }
      const fakeRes = createFakeRes()

      await MeController.removeBookmark(fakeReq, fakeRes)

      expect(fakeRes.sendStatus.calledWith(404)).to.be.true
      expect(user.bookmarks).to.have.lengthOf(1)
    })

    it('removes only the given episode bookmark', async () => {
      await user.createBookmark(libraryItem.id, 100, 'Ep 1 at 100', episode1.id)
      await user.createBookmark(libraryItem.id, 100, 'Ep 2 at 100', episode2.id)

      const fakeReq = {
        user,
        params: { id: libraryItem.id, time: '100' },
        query: { episode: episode1.id }
      }
      const fakeRes = createFakeRes()

      await MeController.removeBookmark(fakeReq, fakeRes)

      expect(fakeRes.sendStatus.calledWith(200)).to.be.true
      expect(user.bookmarks).to.have.lengthOf(1)
      expect(user.bookmarks[0].episodeId).to.equal(episode2.id)
    })
  })

  describe('getBookmarksForLibraryItem handler', () => {
    beforeEach(async () => {
      await user.createBookmark(libraryItem.id, 100, 'Ep 1 at 100', episode1.id)
      await user.createBookmark(libraryItem.id, 100, 'Ep 2 at 100', episode2.id)
      await user.createBookmark(libraryItem.id, 200, 'Legacy at 200')
    })

    it('returns only the requested episode bookmarks when episode query is given', async () => {
      const fakeReq = {
        user,
        params: { libraryItemId: libraryItem.id },
        query: { episode: episode1.id }
      }
      const fakeRes = createFakeRes()

      await MeController.getBookmarksForLibraryItem(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const { bookmarks } = fakeRes.json.firstCall.args[0]
      expect(bookmarks).to.have.lengthOf(1)
      expect(bookmarks[0].episodeId).to.equal(episode1.id)
      expect(bookmarks[0].title).to.equal('Ep 1 at 100')
    })

    it('returns all bookmarks for the item when no episode query is given', async () => {
      const fakeReq = {
        user,
        params: { libraryItemId: libraryItem.id },
        query: {}
      }
      const fakeRes = createFakeRes()

      await MeController.getBookmarksForLibraryItem(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const { bookmarks } = fakeRes.json.firstCall.args[0]
      expect(bookmarks).to.have.lengthOf(3)
    })
  })

  it('round trips an episode bookmark through create, list, update, and delete', async () => {
    // Create via POST handler
    const createReq = {
      user,
      params: { id: libraryItem.id },
      body: { time: 420, title: 'First title', episodeId: episode1.id }
    }
    const createRes = createFakeRes()
    await MeController.createBookmark(createReq, createRes)
    expect(createRes.json.calledOnce).to.be.true
    expect(createRes.json.firstCall.args[0].episodeId).to.equal(episode1.id)

    // Bookmark is persisted
    await user.reload()
    expect(user.bookmarks).to.have.lengthOf(1)
    expect(user.bookmarks[0].episodeId).to.equal(episode1.id)

    // List via GET handler filtered to the episode
    const listReq = {
      user,
      params: { libraryItemId: libraryItem.id },
      query: { episode: episode1.id }
    }
    const listRes = createFakeRes()
    await MeController.getBookmarksForLibraryItem(listReq, listRes)
    expect(listRes.json.firstCall.args[0].bookmarks).to.have.lengthOf(1)

    // Update via PATCH handler
    const updateReq = {
      user,
      params: { id: libraryItem.id },
      body: { time: 420, title: 'Second title', episodeId: episode1.id }
    }
    const updateRes = createFakeRes()
    await MeController.updateBookmark(updateReq, updateRes)
    expect(updateRes.json.calledOnce).to.be.true
    expect(updateRes.json.firstCall.args[0].title).to.equal('Second title')
    expect(updateRes.json.firstCall.args[0].episodeId).to.equal(episode1.id)

    // Delete via DELETE handler
    const deleteReq = {
      user,
      params: { id: libraryItem.id, time: '420' },
      query: { episode: episode1.id }
    }
    const deleteRes = createFakeRes()
    await MeController.removeBookmark(deleteReq, deleteRes)
    expect(deleteRes.sendStatus.calledWith(200)).to.be.true

    await user.reload()
    expect(user.bookmarks).to.have.lengthOf(0)
  })
})
