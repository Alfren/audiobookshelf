const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')

const Database = require('../../../server/Database')
const Logger = require('../../../server/Logger')
const BookScanner = require('../../../server/scanner/BookScanner')
const LibraryScan = require('../../../server/scanner/LibraryScan')
const LibraryFile = require('../../../server/objects/files/LibraryFile')
const FileMetadata = require('../../../server/objects/metadata/FileMetadata')

/**
 * Build a LibraryFile instance for scanner tests without touching the filesystem
 *
 * @param {string} ino
 * @param {string} filename
 * @param {string} ext
 * @param {number} [size]
 * @returns {LibraryFile}
 */
function buildLibraryFile(ino, filename, ext, size = 100) {
  const libraryFile = new LibraryFile()
  libraryFile.ino = ino
  libraryFile.metadata = new FileMetadata({
    filename,
    ext,
    path: `/test/${filename}`,
    relPath: filename,
    size,
    mtimeMs: 1,
    ctimeMs: 1,
    birthtimeMs: 1
  })
  libraryFile.addedAt = 1
  libraryFile.updatedAt = 1
  return libraryFile
}

describe('BookScanner.rescanExistingBookLibraryItem', () => {
  /** @type {import('../../../server/models/Library')} */
  let library
  /** @type {import('../../../server/models/LibraryItem')} */
  let libraryItem
  /** @type {import('../../../server/models/Book')} */
  let book
  /** @type {LibraryScan} */
  let libraryScan

  const librarySettings = { audiobooksOnly: true }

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
    const libraryFolder = await Database.libraryFolderModel.create({ path: '/test', libraryId: library.id })
    book = await Database.bookModel.create({ title: 'Test Book', audioFiles: [], tags: [], narrators: [], genres: [], chapters: [], coverPath: '/cover.jpg' })
    libraryItem = await Database.libraryItemModel.create({
      libraryFiles: [],
      mediaId: book.id,
      mediaType: 'book',
      libraryId: library.id,
      libraryFolderId: libraryFolder.id
    })
    libraryItem.isMissing = true
    libraryItem.isFile = true
    // Stale associations: the rows exist in the database, but this scan's loaded book does not see them
    sinon.stub(libraryItem, 'getMedia').callsFake(async () => {
      book.authors = []
      book.series = []
      book.audioFiles = []
      book.coverPath = '/cover.jpg'
      return book
    })

    libraryScan = new LibraryScan()
    libraryScan.library = library
  })

  afterEach(async () => {
    sinon.restore()
    await Database.sequelize.sync({ force: true })
  })

  function scanData() {
    return {
      hasAudioFileChanges: false,
      audioLibraryFiles: [],
      imageLibraryFiles: [],
      imageLibraryFilesRemoved: [],
      imageLibraryFilesModified: [],
      ebookLibraryFiles: [],
      ebookLibraryFilesModified: [],
      subtitleLibraryFiles: [],
      subtitleLibraryFilesAdded: [],
      subtitleLibraryFilesRemoved: [],
      subtitleLibraryFilesModified: [],
      libraryId: library.id
    }
  }

  it('does not throw when the bookSeries link already exists', async () => {
    const series = await Database.seriesModel.create({ name: 'Crescent City', libraryId: library.id })
    await Database.bookSeriesModel.create({ bookId: book.id, seriesId: series.id, sequence: '3' })
    sinon.stub(BookScanner, 'getBookMetadataFromScanData').resolves({
      title: 'Test Book',
      authors: [],
      series: [{ name: 'Crescent City', sequence: '3' }]
    })

    const result = await BookScanner.rescanExistingBookLibraryItem(libraryItem, scanData(), librarySettings, libraryScan)

    expect(result.wasUpdated).to.be.true
    const links = await Database.bookSeriesModel.findAll({ where: { bookId: book.id, seriesId: series.id } })
    expect(links).to.have.lengthOf(1)
  })

  it('reuses an existing series when create hits the name unique constraint', async () => {
    const series = await Database.seriesModel.create({ name: 'Crescent City', libraryId: library.id })
    sinon.stub(Database, 'getSeriesIdByName').resolves(null)
    sinon.stub(BookScanner, 'getBookMetadataFromScanData').resolves({
      title: 'Test Book',
      authors: [],
      series: [{ name: 'Crescent City', sequence: '3' }]
    })

    await BookScanner.rescanExistingBookLibraryItem(libraryItem, scanData(), librarySettings, libraryScan)

    const seriesRows = await Database.seriesModel.findAll({ where: { libraryId: library.id, name: 'Crescent City' } })
    expect(seriesRows).to.have.lengthOf(1)
    const links = await Database.bookSeriesModel.findAll({ where: { bookId: book.id, seriesId: series.id } })
    expect(links).to.have.lengthOf(1)
  })

  it('does not throw when the bookAuthor link already exists', async () => {
    const author = await Database.authorModel.create({ name: 'Sarah Maas', libraryId: library.id })
    await Database.bookAuthorModel.create({ bookId: book.id, authorId: author.id })
    sinon.stub(BookScanner, 'getBookMetadataFromScanData').resolves({
      title: 'Test Book',
      authors: ['Sarah Maas'],
      series: []
    })

    await BookScanner.rescanExistingBookLibraryItem(libraryItem, scanData(), librarySettings, libraryScan)

    const links = await Database.bookAuthorModel.findAll({ where: { bookId: book.id, authorId: author.id } })
    expect(links).to.have.lengthOf(1)
  })

  describe('subtitle sidecar files', () => {
    beforeEach(() => {
      sinon.stub(BookScanner, 'getBookMetadataFromScanData').resolves({
        title: 'Test Book',
        authors: [],
        series: []
      })
      // Avoid writing metadata files to global.MetadataPath (not set in tests)
      sinon.stub(BookScanner, 'saveMetadataFile').resolves(null)
    })

    it('attaches subtitle sidecar files found next to the audio', async () => {
      const data = scanData()
      data.subtitleLibraryFiles = [buildLibraryFile('srt-ino', 'subtitles.srt', '.srt'), buildLibraryFile('vtt-ino', 'subtitles.vtt', '.vtt')]

      const result = await BookScanner.rescanExistingBookLibraryItem(libraryItem, data, librarySettings, libraryScan)

      expect(result.wasUpdated).to.be.true
      expect(book.subtitleFiles).to.have.lengthOf(2)
      expect(book.subtitleFiles.map((sf) => sf.ino)).to.deep.equal(['srt-ino', 'vtt-ino'])
      expect(book.subtitleFiles[0].metadata.filename).to.equal('subtitles.srt')
      expect(book.subtitleFiles[0].metadata.ext).to.equal('.srt')
    })

    it('attaches subtitle sidecar files even when audiobooksOnly is set', async () => {
      expect(librarySettings.audiobooksOnly).to.be.true
      const data = scanData()
      data.subtitleLibraryFiles = [buildLibraryFile('srt-ino', 'subtitles.srt', '.srt')]

      const result = await BookScanner.rescanExistingBookLibraryItem(libraryItem, data, librarySettings, libraryScan)

      expect(result.wasUpdated).to.be.true
      expect(book.subtitleFiles).to.have.lengthOf(1)
    })

    it('removes subtitle files that are no longer in the library item', async () => {
      book.subtitleFiles = [buildLibraryFile('srt-ino', 'subtitles.srt', '.srt').toJSON()]

      const result = await BookScanner.rescanExistingBookLibraryItem(libraryItem, scanData(), librarySettings, libraryScan)

      expect(result.wasUpdated).to.be.true
      expect(book.subtitleFiles).to.be.null
    })

    it('updates modified subtitle files', async () => {
      const oldSubtitleFile = buildLibraryFile('srt-ino', 'subtitles.srt', '.srt', 100)
      book.subtitleFiles = [oldSubtitleFile.toJSON()]

      const newSubtitleFile = buildLibraryFile('srt-ino', 'subtitles.srt', '.srt', 200)
      newSubtitleFile.metadata.mtimeMs = 2
      const data = scanData()
      data.subtitleLibraryFiles = [newSubtitleFile]
      data.subtitleLibraryFilesModified = [{ old: oldSubtitleFile, new: newSubtitleFile }]

      const result = await BookScanner.rescanExistingBookLibraryItem(libraryItem, data, librarySettings, libraryScan)

      expect(result.wasUpdated).to.be.true
      expect(book.subtitleFiles).to.have.lengthOf(1)
      expect(book.subtitleFiles[0].metadata.size).to.equal(200)
      expect(book.subtitleFiles[0].metadata.mtimeMs).to.equal(2)
    })

    it('does not set subtitleFiles when no subtitle files are scanned or set', async () => {
      const result = await BookScanner.rescanExistingBookLibraryItem(libraryItem, scanData(), librarySettings, libraryScan)

      expect(book.subtitleFiles ?? null).to.be.null
      expect(result.wasUpdated).to.be.false
    })
  })
})
