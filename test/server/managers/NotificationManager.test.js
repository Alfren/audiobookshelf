const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')

const Database = require('../../../server/Database')
const Logger = require('../../../server/Logger')
const NotificationManager = require('../../../server/managers/NotificationManager')

describe('NotificationManager.onItemsAdded', () => {
  /** @type {import('../../../server/models/Library')} */
  let library
  /** @type {import('../../../server/models/LibraryItem')} */
  let libraryItem
  /** @type {sinon.SinonStub} */
  let triggerNotificationStub

  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'debug')
    sinon.stub(Logger, 'warn')
    sinon.stub(Logger, 'error')

    triggerNotificationStub = sinon.stub(NotificationManager, 'triggerNotification').resolves()

    library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
    const libraryFolder = await Database.libraryFolderModel.create({ path: '/test', libraryId: library.id })
    const author = await Database.authorModel.create({
      name: 'Test Author',
      lastFirst: Database.authorModel.getLastFirst('Test Author'),
      libraryId: library.id
    })
    const book = await Database.bookModel.create({ title: 'Test Book', audioFiles: [], tags: ['TestTag'], narrators: [], genres: ['TestGenre'], chapters: [] })
    book.authors = [author]
    libraryItem = await Database.libraryItemModel.create({
      libraryFiles: [],
      mediaId: book.id,
      mediaType: 'book',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    libraryItem.media = book

    Database.notificationSettings = {
      isUseable: true,
      getHasActiveNotificationsForEvent: () => true
    }
  })

  afterEach(async () => {
    sinon.restore()
    Database.notificationSettings = null
    await Database.sequelize.sync({ force: true })
  })

  it('triggers a notification per added item with item details', async () => {
    await NotificationManager.onItemsAdded([libraryItem])

    expect(triggerNotificationStub.callCount).to.equal(1)
    const [eventName, eventData] = triggerNotificationStub.firstCall.args
    expect(eventName).to.equal('onItemsAdded')
    expect(eventData.libraryItemId).to.equal(libraryItem.id)
    expect(eventData.libraryId).to.equal(library.id)
    expect(eventData.libraryName).to.equal('Test Library')
    expect(eventData.mediaType).to.equal('book')
    expect(eventData.title).to.equal('Test Book')
    expect(eventData.tags).to.equal('TestTag')
    expect(eventData.authors).to.equal('Test Author')
    expect(eventData.genres).to.equal('TestGenre')
    expect(eventData.description).to.equal('')
    expect(eventData.publishedYear).to.equal('')
    expect(eventData.addedAt).to.be.a('string')
    expect(new Date(eventData.addedAt).toISOString()).to.equal(eventData.addedAt)
  })

  it('triggers one notification per item', async () => {
    const libraryFolder = await Database.libraryFolderModel.findOne({ where: { libraryId: library.id } })
    const book2 = await Database.bookModel.create({ title: 'Test Book 2', audioFiles: [], tags: [], narrators: [], genres: [], chapters: [] })
    const libraryItem2 = await Database.libraryItemModel.create({
      libraryFiles: [],
      mediaId: book2.id,
      mediaType: 'book',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    libraryItem2.media = book2

    await NotificationManager.onItemsAdded([libraryItem, libraryItem2])

    expect(triggerNotificationStub.callCount).to.equal(2)
    expect(triggerNotificationStub.firstCall.args[1].title).to.equal('Test Book')
    expect(triggerNotificationStub.secondCall.args[1].title).to.equal('Test Book 2')
  })

  it('uses the podcast author string for podcast items', async () => {
    const libraryFolder = await Database.libraryFolderModel.findOne({ where: { libraryId: library.id } })
    const podcast = await Database.podcastModel.create({ title: 'Test Podcast', author: 'Podcast Host', tags: [], genres: [] })
    const podcastLibraryItem = await Database.libraryItemModel.create({
      libraryFiles: [],
      mediaId: podcast.id,
      mediaType: 'podcast',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    podcastLibraryItem.media = podcast

    await NotificationManager.onItemsAdded([podcastLibraryItem])

    expect(triggerNotificationStub.callCount).to.equal(1)
    const [eventName, eventData] = triggerNotificationStub.firstCall.args
    expect(eventName).to.equal('onItemsAdded')
    expect(eventData.mediaType).to.equal('podcast')
    expect(eventData.title).to.equal('Test Podcast')
    expect(eventData.authors).to.equal('Podcast Host')
  })

  it('does not trigger when the event has no active notifications', async () => {
    Database.notificationSettings.getHasActiveNotificationsForEvent = () => false

    await NotificationManager.onItemsAdded([libraryItem])

    expect(triggerNotificationStub.callCount).to.equal(0)
  })

  it('does nothing when notifications are not usable', async () => {
    Database.notificationSettings.isUseable = false

    await NotificationManager.onItemsAdded([libraryItem])

    expect(triggerNotificationStub.callCount).to.equal(0)
  })
})
