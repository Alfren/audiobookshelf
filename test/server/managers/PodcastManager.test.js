const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')
const { v4: uuidv4 } = require('uuid')
const Path = require('path')
const os = require('os')
const fs = require('../../../server/libs/fsExtra')

const Database = require('../../../server/Database')
const Logger = require('../../../server/Logger')
const PodcastManager = require('../../../server/managers/PodcastManager')

describe('PodcastManager getRemoveOldestEpisode', () => {
  let podcastManager
  let tempDir
  let userA
  let userB

  /**
   * Creates an episode-like object backed by a real file on disk so the
   * retention removal actually deletes (or keeps) a file
   *
   * @param {number|null} publishedAt
   * @param {string} [title]
   * @returns {Promise<Object>}
   */
  const createEpisode = async (publishedAt, title = null) => {
    const id = uuidv4()
    const filePath = Path.join(tempDir, `${id}.mp3`)
    await fs.ensureFile(filePath)
    return {
      id,
      title: title || `Episode ${id}`,
      publishedAt,
      audioFile: {
        ino: `ino-${id}`,
        metadata: {
          filename: `${id}.mp3`,
          path: filePath,
          size: 1024
        }
      }
    }
  }

  const makeLibraryItem = (episodes) => ({
    id: 'library-item-1',
    media: {
      podcastEpisodes: episodes
    }
  })

  /**
   * @param {string} mediaItemId
   * @param {{userId?: string, currentTime?: number|null, isFinished?: boolean|null}} [options]
   */
  const addMediaProgress = async (mediaItemId, options = {}) => {
    return Database.mediaProgressModel.create({
      userId: options.userId || userA.id,
      mediaItemId,
      mediaItemType: 'podcastEpisode',
      duration: 120,
      currentTime: options.currentTime === undefined ? 30 : options.currentTime,
      isFinished: options.isFinished === undefined ? false : options.isFinished
    })
  }

  const fileExists = async (episode) => {
    return fs.pathExists(episode.audioFile.metadata.path)
  }

  beforeEach(async () => {
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'debug')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')

    podcastManager = new PodcastManager()

    tempDir = await fs.mkdtemp(Path.join(os.tmpdir(), 'abs-podcast-manager-test-'))

    userA = await Database.userModel.create({
      username: 'user-a',
      type: 'user',
      isActive: true,
      permissions: {
        download: true,
        update: true,
        delete: true,
        upload: true,
        accessAllLibraries: true
      }
    })
    userB = await Database.userModel.create({
      username: 'user-b',
      type: 'user',
      isActive: true,
      permissions: {
        download: true,
        update: true,
        delete: true,
        upload: true,
        accessAllLibraries: true
      }
    })
  })

  afterEach(async () => {
    sinon.restore()
    await fs.remove(tempDir)
    await Database.sequelize.close()
    Database.sequelize = null
  })

  it('removes the oldest episode when no candidates have playback progress', async () => {
    const ep1 = await createEpisode(100, 'Oldest')
    const ep2 = await createEpisode(200, 'Middle')
    const ep3 = await createEpisode(300, 'Newest')
    const libraryItem = makeLibraryItem([ep1, ep2, ep3])

    const episodeToRemove = await podcastManager.getRemoveOldestEpisode(libraryItem, ep3.id)

    expect(episodeToRemove?.id).to.equal(ep1.id)
    expect(await fileExists(ep1)).to.be.false
    expect(await fileExists(ep2)).to.be.true
    expect(await fileExists(ep3)).to.be.true
  })

  it('protects episodes with unfinished progress from any user and removes the next oldest', async () => {
    const ep1 = await createEpisode(100, 'Oldest')
    const ep2 = await createEpisode(200, 'Middle')
    const ep3 = await createEpisode(300, 'Unprotected')
    const ep4 = await createEpisode(400, 'Just downloaded')
    const libraryItem = makeLibraryItem([ep1, ep2, ep3, ep4])

    await addMediaProgress(ep1.id, { userId: userA.id, currentTime: 30 })
    await addMediaProgress(ep2.id, { userId: userB.id, currentTime: 10 })

    const episodeToRemove = await podcastManager.getRemoveOldestEpisode(libraryItem, ep4.id)

    expect(episodeToRemove?.id).to.equal(ep3.id)
    expect(await fileExists(ep1)).to.be.true
    expect(await fileExists(ep2)).to.be.true
    expect(await fileExists(ep3)).to.be.false
    expect(await fileExists(ep4)).to.be.true
  })

  it('still removes episodes whose only playback progress is finished', async () => {
    const ep1 = await createEpisode(100, 'Oldest')
    const ep2 = await createEpisode(200, 'Just downloaded')
    const libraryItem = makeLibraryItem([ep1, ep2])

    await addMediaProgress(ep1.id, { currentTime: 120, isFinished: true })

    const episodeToRemove = await podcastManager.getRemoveOldestEpisode(libraryItem, ep2.id)

    expect(episodeToRemove?.id).to.equal(ep1.id)
    expect(await fileExists(ep1)).to.be.false
  })

  it('does not protect episodes with zero listening time', async () => {
    const ep1 = await createEpisode(100, 'Oldest')
    const ep2 = await createEpisode(200, 'Just downloaded')
    const libraryItem = makeLibraryItem([ep1, ep2])

    await addMediaProgress(ep1.id, { currentTime: 0 })

    const episodeToRemove = await podcastManager.getRemoveOldestEpisode(libraryItem, ep2.id)

    expect(episodeToRemove?.id).to.equal(ep1.id)
    expect(await fileExists(ep1)).to.be.false
  })

  it('treats playback progress with null isFinished as unfinished', async () => {
    const ep1 = await createEpisode(100, 'Oldest')
    const ep2 = await createEpisode(200, 'Just downloaded')
    const libraryItem = makeLibraryItem([ep1, ep2])

    await Database.mediaProgressModel.create({
      userId: userA.id,
      mediaItemId: ep1.id,
      mediaItemType: 'podcastEpisode',
      duration: 120,
      currentTime: 30,
      isFinished: null
    })

    const episodeToRemove = await podcastManager.getRemoveOldestEpisode(libraryItem, ep2.id)

    expect(episodeToRemove).to.be.null
    expect(await fileExists(ep1)).to.be.true
  })

  it('returns null and deletes nothing when every candidate is protected', async () => {
    const ep1 = await createEpisode(100, 'Oldest')
    const ep2 = await createEpisode(200, 'Middle')
    const ep3 = await createEpisode(300, 'Just downloaded')
    const libraryItem = makeLibraryItem([ep1, ep2, ep3])

    await addMediaProgress(ep1.id, { userId: userA.id })
    await addMediaProgress(ep2.id, { userId: userB.id })

    const episodeToRemove = await podcastManager.getRemoveOldestEpisode(libraryItem, ep3.id)

    expect(episodeToRemove).to.be.null
    expect(await fileExists(ep1)).to.be.true
    expect(await fileExists(ep2)).to.be.true
    expect(await fileExists(ep3)).to.be.true
  })

  it('removes an episode again after its media progress is deleted by the user', async () => {
    const ep1 = await createEpisode(100, 'Oldest')
    const ep2 = await createEpisode(200, 'Just downloaded')
    const libraryItem = makeLibraryItem([ep1, ep2])

    const mediaProgress = await addMediaProgress(ep1.id, { currentTime: 30 })

    expect(await podcastManager.getRemoveOldestEpisode(libraryItem, ep2.id)).to.be.null

    await mediaProgress.destroy()

    const episodeToRemove = await podcastManager.getRemoveOldestEpisode(libraryItem, ep2.id)

    expect(episodeToRemove?.id).to.equal(ep1.id)
    expect(await fileExists(ep1)).to.be.false
  })

  it('ignores episodes without publishedAt and the just-downloaded episode', async () => {
    const epNoDate = await createEpisode(null, 'No publishedAt')
    const ep1 = await createEpisode(100, 'Oldest with date')
    const epJustDownloaded = await createEpisode(50, 'Just downloaded')
    const libraryItem = makeLibraryItem([epNoDate, ep1, epJustDownloaded])

    const episodeToRemove = await podcastManager.getRemoveOldestEpisode(libraryItem, epJustDownloaded.id)

    expect(episodeToRemove?.id).to.equal(ep1.id)
    expect(await fileExists(ep1)).to.be.false
    expect(await fileExists(epNoDate)).to.be.true
    expect(await fileExists(epJustDownloaded)).to.be.true
  })
})
