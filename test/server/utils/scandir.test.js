const Path = require('path')
const chai = require('chai')
const expect = chai.expect
const scanUtils = require('../../../server/utils/scandir')

describe('scanUtils', async () => {
  it('should properly group files into potential book library items', async () => {
    global.isWin = process.platform === 'win32'
    global.ServerSettings = {
      scannerParseSubtitle: true
    }

    const filePaths = [
      'randomfile.txt', // Should be ignored because it's not a book media file
      'Book1.m4b', // Root single file audiobook
      'Book2/audiofile.m4b',
      'Book2/disk 001/audiofile.m4b',
      'Book2/disk 002/audiofile.m4b',
      'Author/Book3/audiofile.mp3',
      'Author/Book3/Disc 1/audiofile.mp3',
      'Author/Book3/Disc 2/audiofile.mp3',
      'Author/Series/Book4/cover.jpg',
      'Author/Series/Book4/CD1/audiofile.mp3',
      'Author/Series/Book4/CD2/audiofile.mp3',
      'Author/Series2/Book5/deeply/nested/cd 01/audiofile.mp3',
      'Author/Series2/Book5/deeply/nested/cd 02/audiofile.mp3',
      'Author/Series2/Book5/randomfile.js' // Should be ignored because it's not a book media file
    ]

    // Create fileItems to match the format of fileUtils.recurseFiles
    const fileItems = []
    for (const filePath of filePaths) {
      const dirname = Path.dirname(filePath)
      fileItems.push({
        name: Path.basename(filePath),
        reldirpath: dirname === '.' ? '' : dirname,
        extension: Path.extname(filePath),
        deep: filePath.split('/').length - 1
      })
    }

    const libraryItemGrouping = scanUtils.groupFileItemsIntoLibraryItemDirs('book', fileItems, false)

    expect(libraryItemGrouping).to.deep.equal({
      'Book1.m4b': 'Book1.m4b',
      Book2: ['audiofile.m4b', 'disk 001/audiofile.m4b', 'disk 002/audiofile.m4b'],
      'Author/Book3': ['audiofile.mp3', 'Disc 1/audiofile.mp3', 'Disc 2/audiofile.mp3'],
      'Author/Series/Book4': ['CD1/audiofile.mp3', 'CD2/audiofile.mp3', 'cover.jpg'],
      'Author/Series2/Book5/deeply/nested': ['cd 01/audiofile.mp3', 'cd 02/audiofile.mp3']
    })
  })

  it('should group only ebook files when library is ebook-only', async () => {
    global.isWin = process.platform === 'win32'
    global.ServerSettings = {
      scannerParseSubtitle: true
    }

    const filePaths = [
      'randomfile.txt', // Should be ignored because it's not a book media file
      'Book1.m4b', // Root single file audiobook - should be ignored when ebook-only
      'Book2/book.epub',
      'Book3/book.pdf',
      'Author/Book4/book.epub',
      'Author/Book4/audiofile.m4b', // Audio file is not media but is added to the group as a companion file
      'Author/Book4/cover.jpg',
      'Author/Book5/audiofile.mp3', // Audio-only folder should be ignored when ebook-only
      'Author/Series/Book6/cover.jpg' // Folder without media files should be ignored
    ]

    const fileItems = buildFileItems(filePaths)

    const libraryItemGrouping = scanUtils.groupFileItemsIntoLibraryItemDirs('book', fileItems, false, false, true)

    expect(libraryItemGrouping).to.deep.equal({
      Book2: ['book.epub'],
      Book3: ['book.pdf'],
      'Author/Book4': ['book.epub', 'audiofile.m4b', 'cover.jpg']
    })
  })

  it('should group only audio files when library is audiobook-only', async () => {
    global.isWin = process.platform === 'win32'
    global.ServerSettings = {
      scannerParseSubtitle: true
    }

    const filePaths = [
      'randomfile.txt', // Should be ignored because it's not a book media file
      'Book1.m4b', // Root single file audiobook
      'Book2/book.epub', // Ebook-only folder should be ignored when audiobook-only
      'Author/Book3/audiofile.mp3',
      'Author/Book3/book.epub', // Ebook file is not media but is added to the group as a companion file
      'Author/Book4/book.epub' // Ebook-only folder should be ignored when audiobook-only
    ]

    const fileItems = buildFileItems(filePaths)

    const libraryItemGrouping = scanUtils.groupFileItemsIntoLibraryItemDirs('book', fileItems, true)

    expect(libraryItemGrouping).to.deep.equal({
      'Book1.m4b': 'Book1.m4b',
      'Author/Book3': ['audiofile.mp3', 'book.epub']
    })
  })

  it('should let audiobooksOnly take precedence when both ebook-only and audiobook-only are set', async () => {
    global.isWin = process.platform === 'win32'
    global.ServerSettings = {
      scannerParseSubtitle: true
    }

    const filePaths = ['Book1.m4b', 'Book2/book.epub', 'Author/Book3/audiofile.mp3', 'Author/Book3/book.epub']

    const fileItems = buildFileItems(filePaths)

    // Both flags set behaves the same as audiobooksOnly only
    const libraryItemGrouping = scanUtils.groupFileItemsIntoLibraryItemDirs('book', fileItems, true, false, true)

    expect(libraryItemGrouping).to.deep.equal({
      'Book1.m4b': 'Book1.m4b',
      'Author/Book3': ['audiofile.mp3', 'book.epub']
    })
  })
})

/**
 * Create fileItems to match the format of fileUtils.recurseFiles
 * @param {string[]} filePaths
 * @returns {import('../../../server/utils/fileUtils').FilePathItem[]}
 */
function buildFileItems(filePaths) {
  const fileItems = []
  for (const filePath of filePaths) {
    const dirname = Path.dirname(filePath)
    fileItems.push({
      name: Path.basename(filePath),
      reldirpath: dirname === '.' ? '' : dirname,
      extension: Path.extname(filePath),
      deep: filePath.split('/').length - 1
    })
  }
  return fileItems
}
