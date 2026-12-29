const { expect } = require('chai')
const LibraryFile = require('../../../server/objects/files/LibraryFile')
const FileMetadata = require('../../../server/objects/metadata/FileMetadata')

describe('LibraryFile', () => {
  /**
   * @param {string} ext
   * @returns {LibraryFile}
   */
  function buildLibraryFile(ext) {
    const libraryFile = new LibraryFile()
    libraryFile.ino = '1'
    libraryFile.metadata = new FileMetadata({
      filename: `file${ext}`,
      ext,
      path: `/file${ext}`,
      relPath: `file${ext}`,
      size: 1
    })
    return libraryFile
  }

  it('classifies srt and vtt files as subtitles', () => {
    expect(buildLibraryFile('.srt').fileType).to.equal('subtitle')
    expect(buildLibraryFile('.vtt').fileType).to.equal('subtitle')
    expect(buildLibraryFile('.SRT').fileType).to.equal('subtitle')
  })

  it('does not treat subtitle files as media or ebook files', () => {
    const subtitleFile = buildLibraryFile('.srt')
    expect(subtitleFile.isSubtitleFile).to.be.true
    expect(subtitleFile.isMediaFile).to.be.false
    expect(subtitleFile.isEBookFile).to.be.false
  })

  it('keeps ebook classification intact', () => {
    const ebookFile = buildLibraryFile('.epub')
    expect(ebookFile.fileType).to.equal('ebook')
    expect(ebookFile.isMediaFile).to.be.true
    expect(ebookFile.isEBookFile).to.be.true
    expect(ebookFile.isSubtitleFile).to.be.false
  })

  it('keeps audio classification intact', () => {
    const audioFile = buildLibraryFile('.m4b')
    expect(audioFile.fileType).to.equal('audio')
    expect(audioFile.isMediaFile).to.be.true
    expect(audioFile.isEBookFile).to.be.false
    expect(audioFile.isSubtitleFile).to.be.false
  })
})
