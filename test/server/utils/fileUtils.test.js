const chai = require('chai')
const expect = chai.expect
const sinon = require('sinon')
const fileUtils = require('../../../server/utils/fileUtils')
const fs = require('fs')
const fsExtra = require('../../../server/libs/fsExtra')
const Logger = require('../../../server/Logger')

describe('fileUtils', () => {
  it('shouldIgnoreFile', () => {
    global.isWin = process.platform === 'win32'

    const testCases = [
      { path: 'test.txt', expected: null },
      { path: 'folder/test.mp3', expected: null },
      { path: 'normal/path/file.m4b', expected: null },
      { path: 'test.txt.part', expected: '.part file' },
      { path: 'test.txt.tmp', expected: '.tmp file' },
      { path: 'test.txt.crdownload', expected: '.crdownload file' },
      { path: 'test.txt.download', expected: '.download file' },
      { path: 'test.txt.bak', expected: '.bak file' },
      { path: 'test.txt.old', expected: '.old file' },
      { path: 'test.txt.temp', expected: '.temp file' },
      { path: 'test.txt.tempfile', expected: '.tempfile file' },
      { path: 'test.txt.tempfile~', expected: '.tempfile~ file' },
      { path: '.gitignore', expected: 'dotfile' },
      { path: 'folder/.hidden', expected: 'dotfile' },
      { path: '.git/config', expected: 'dotpath' },
      { path: 'path/.hidden/file.txt', expected: 'dotpath' },
      { path: '@eaDir', expected: '@eaDir directory' },
      { path: 'folder/@eaDir', expected: '@eaDir directory' },
      { path: 'path/@eaDir/file.txt', expected: '@eaDir directory' },
      { path: '.hidden/test.tmp', expected: 'dotpath' },
      { path: '@eaDir/test.part', expected: '@eaDir directory' }
    ]

    testCases.forEach(({ path, expected }) => {
      const result = fileUtils.shouldIgnoreFile(path)
      expect(result).to.equal(expected)
    })
  })

  describe('recurseFiles', () => {
    let readdirStub, realpathStub, statStub

    beforeEach(() => {
      global.isWin = process.platform === 'win32'

      // Mock file structure with normalized paths
      const mockDirContents = new Map([
        ['/test', ['file1.mp3', 'subfolder', 'ignoreme', 'ignoremenot.mp3', 'temp.mp3.tmp']],
        ['/test/subfolder', ['file2.m4b']],
        ['/test/ignoreme', ['.ignore', 'ignored.mp3']]
      ])

      const mockStats = new Map([
        ['/test/file1.mp3', { isDirectory: () => false, size: 1024, mtimeMs: Date.now(), ino: '1' }],
        ['/test/subfolder', { isDirectory: () => true, size: 0, mtimeMs: Date.now(), ino: '2' }],
        ['/test/subfolder/file2.m4b', { isDirectory: () => false, size: 1024, mtimeMs: Date.now(), ino: '3' }],
        ['/test/ignoreme', { isDirectory: () => true, size: 0, mtimeMs: Date.now(), ino: '4' }],
        ['/test/ignoreme/.ignore', { isDirectory: () => false, size: 0, mtimeMs: Date.now(), ino: '5' }],
        ['/test/ignoreme/ignored.mp3', { isDirectory: () => false, size: 1024, mtimeMs: Date.now(), ino: '6' }],
        ['/test/ignoremenot.mp3', { isDirectory: () => false, size: 1024, mtimeMs: Date.now(), ino: '7' }],
        ['/test/temp.mp3.tmp', { isDirectory: () => false, size: 1024, mtimeMs: Date.now(), ino: '8' }]
      ])

      // Stub fs.readdir
      readdirStub = sinon.stub(fs, 'readdir')
      readdirStub.callsFake((path, callback) => {
        const contents = mockDirContents.get(path)
        if (contents) {
          callback(null, contents)
        } else {
          callback(new Error(`ENOENT: no such file or directory, scandir '${path}'`))
        }
      })

      // Stub fs.realpath
      realpathStub = sinon.stub(fs, 'realpath')
      realpathStub.callsFake((path, callback) => {
        // Return normalized path
        callback(null, fileUtils.filePathToPOSIX(path).replace(/\/$/, ''))
      })

      // Stub fs.stat
      statStub = sinon.stub(fs, 'stat')
      statStub.callsFake((path, callback) => {
        const normalizedPath = fileUtils.filePathToPOSIX(path).replace(/\/$/, '')
        const stats = mockStats.get(normalizedPath)
        if (stats) {
          callback(null, stats)
        } else {
          callback(new Error(`ENOENT: no such file or directory, stat '${normalizedPath}'`))
        }
      })

      // Stub Logger
      sinon.stub(Logger, 'debug')

      // .ignore files in this mock are empty, preserving the directory-flag behavior
      sinon.stub(fsExtra, 'readFile').callsFake((path) => {
        if (String(path).endsWith('.ignore')) return Promise.resolve('')
        return Promise.reject(new Error(`ENOENT: no such file or directory, open '${path}'`))
      })
    })

    afterEach(() => {
      sinon.restore()
    })

    it('should return filtered file list', async () => {
      const files = await fileUtils.recurseFiles('/test')
      expect(files).to.be.an('array')
      expect(files).to.have.lengthOf(3)

      expect(files[0]).to.deep.equal({
        name: 'file1.mp3',
        path: 'file1.mp3',
        reldirpath: '',
        fullpath: '/test/file1.mp3',
        extension: '.mp3',
        deep: 0
      })

      expect(files[1]).to.deep.equal({
        name: 'ignoremenot.mp3',
        path: 'ignoremenot.mp3',
        reldirpath: '',
        fullpath: '/test/ignoremenot.mp3',
        extension: '.mp3',
        deep: 0
      })

      expect(files[2]).to.deep.equal({
        name: 'file2.m4b',
        path: 'subfolder/file2.m4b',
        reldirpath: 'subfolder',
        fullpath: '/test/subfolder/file2.m4b',
        extension: '.m4b',
        deep: 1
      })
    })
  })

  describe('recurseFiles .ignore patterns', () => {
    let readdirStub, realpathStub, statStub, readFileStub, inoCounter

    /**
     * Build a mocked file system from a list of entries.
     * Entries with a "contents" property are .ignore files whose contents are returned
     * by the stubbed fsExtra.readFile (all other entries are plain files).
     *
     * @param {{ path: string, contents?: string }[]} entries
     */
    function setupMockFileSystem(entries) {
      const mockDirContents = new Map()
      const mockStats = new Map()
      const mockFileContents = new Map()

      const ensureDir = (dirPath) => {
        if (!dirPath || dirPath === '/') return
        const normalized = dirPath.replace(/\/+$/, '')
        const parent = normalized.slice(0, normalized.lastIndexOf('/'))
        if (parent) ensureDir(parent)
        if (!mockDirContents.has(normalized)) {
          mockDirContents.set(normalized, [])
          mockStats.set(normalized, { isDirectory: () => true, size: 0, mtimeMs: Date.now(), ino: String(++inoCounter) })
          // Register the directory in its parent's listing so readdir recursion reaches it
          if (parent) {
            const dirName = normalized.slice(normalized.lastIndexOf('/') + 1)
            if (!mockDirContents.get(parent).includes(dirName)) {
              mockDirContents.get(parent).push(dirName)
            }
          }
        }
      }

      entries.forEach((entry) => {
        const lastSlash = entry.path.lastIndexOf('/')
        const parentDir = entry.path.slice(0, lastSlash)
        ensureDir(parentDir)
        mockDirContents.get(parentDir).push(entry.path.slice(lastSlash + 1))
        mockStats.set(entry.path, { isDirectory: () => false, size: 1024, mtimeMs: Date.now(), ino: String(++inoCounter) })
        if (entry.contents !== undefined) {
          mockFileContents.set(entry.path, entry.contents)
        }
      })

      readdirStub = sinon.stub(fs, 'readdir')
      readdirStub.callsFake((path, callback) => {
        const normalized = String(path).replace(/\/+$/, '')
        const contents = mockDirContents.get(normalized)
        if (contents) {
          callback(null, contents)
        } else {
          callback(new Error(`ENOENT: no such file or directory, scandir '${path}'`))
        }
      })

      realpathStub = sinon.stub(fs, 'realpath')
      realpathStub.callsFake((path, callback) => {
        callback(null, String(path).replace(/\/+$/, ''))
      })

      statStub = sinon.stub(fs, 'stat')
      statStub.callsFake((path, callback) => {
        const normalized = String(path).replace(/\/+$/, '')
        const stats = mockStats.get(normalized)
        if (stats) {
          callback(null, stats)
        } else {
          callback(new Error(`ENOENT: no such file or directory, stat '${normalized}'`))
        }
      })

      readFileStub = sinon.stub(fsExtra, 'readFile')
      readFileStub.callsFake((path) => {
        const contents = mockFileContents.get(String(path))
        if (contents !== undefined) {
          return Promise.resolve(contents)
        }
        return Promise.reject(new Error(`ENOENT: no such file or directory, open '${path}'`))
      })

      sinon.stub(Logger, 'debug')
    }

    /**
     * Standard mock tree used by most tests:
     * /test/.ignore, /test/keep.mp3, /test/drop.junk
     * /test/logs/a.log, /test/logs/keep.log
     * /test/sub/.ignore, /test/sub/nested.log, /test/sub/other.mp3
     * /test/sub/build/artifact.o
     * /test/sub/deep/deeper.junk
     */
    function standardTree(rootIgnoreContents, subIgnoreContents) {
      const entries = [{ path: '/test/.ignore', contents: rootIgnoreContents }, { path: '/test/keep.mp3' }, { path: '/test/drop.junk' }, { path: '/test/logs/a.log' }, { path: '/test/logs/keep.log' }]
      if (subIgnoreContents !== undefined) {
        entries.push({ path: '/test/sub/.ignore', contents: subIgnoreContents })
      }
      entries.push({ path: '/test/sub/nested.log' }, { path: '/test/sub/other.mp3' }, { path: '/test/sub/drop.junk' }, { path: '/test/sub/build/artifact.o' }, { path: '/test/sub/deep/deeper.junk' })
      return entries
    }

    function resultPaths(files) {
      return files.map((file) => file.path)
    }

    beforeEach(() => {
      global.isWin = process.platform === 'win32'
      inoCounter = 0
    })

    afterEach(() => {
      sinon.restore()
    })

    it('should apply root .ignore glob and directory patterns at any depth', async () => {
      setupMockFileSystem(standardTree('*.junk\nlogs/\n', undefined))

      const files = await fileUtils.recurseFiles('/test')
      const paths = resultPaths(files)

      // Unanchored glob matches at any depth; dir pattern excludes its whole tree
      expect(paths).to.include('keep.mp3')
      expect(paths).to.include('sub/nested.log')
      expect(paths).to.include('sub/other.mp3')
      expect(paths).to.include('sub/build/artifact.o')
      expect(paths).to.not.include('drop.junk')
      expect(paths).to.not.include('sub/deep/deeper.junk')
      expect(paths).to.not.include('logs/a.log')
      expect(paths).to.not.include('logs/keep.log')
    })

    it('should support negation patterns', async () => {
      setupMockFileSystem(standardTree('*.log\n!logs/keep.log\n', undefined))

      const files = await fileUtils.recurseFiles('/test')
      const paths = resultPaths(files)

      expect(paths).to.not.include('logs/a.log')
      expect(paths).to.include('logs/keep.log')
    })

    it('should support anchored patterns (leading slash)', async () => {
      setupMockFileSystem(standardTree('/drop.junk\n', undefined))

      const files = await fileUtils.recurseFiles('/test')
      const paths = resultPaths(files)

      // The anchored pattern only excludes the root-level file...
      expect(paths).to.not.include('drop.junk')
      // ...while the same name nested in a subdirectory is kept
      expect(paths).to.include('sub/drop.junk')
      expect(paths).to.include('keep.mp3')
    })

    it('should let nested .ignore files re-include files ignored by a parent .ignore', async () => {
      setupMockFileSystem(standardTree('*.log\n', '!nested.log\n'))

      const files = await fileUtils.recurseFiles('/test')
      const paths = resultPaths(files)

      expect(paths).to.not.include('logs/a.log')
      expect(paths).to.not.include('logs/keep.log')
      // sub/.ignore re-includes nested.log which the root .ignore had ignored
      expect(paths).to.include('sub/nested.log')
    })

    it('should not re-include files when a parent .ignore excluded the containing directory', async () => {
      // Root ignores the whole logs/ directory; logs/.ignore cannot re-include its contents
      const entries = [{ path: '/test/.ignore', contents: 'logs/\n' }, { path: '/test/keep.mp3' }, { path: '/test/logs/.ignore', contents: '!a.log\n' }, { path: '/test/logs/a.log' }]
      setupMockFileSystem(entries)

      const files = await fileUtils.recurseFiles('/test')
      const paths = resultPaths(files)

      expect(paths).to.include('keep.mp3')
      expect(paths).to.not.include('logs/a.log')
    })

    it('should keep empty .ignore files as directory flags (backward compatible)', async () => {
      setupMockFileSystem(standardTree('', undefined))

      const files = await fileUtils.recurseFiles('/test')
      // An empty .ignore at the scan root flags the whole directory as ignored
      expect(files).to.be.an('array')
      expect(files).to.have.lengthOf(0)
    })

    it('should keep comments-only .ignore files as directory flags (backward compatible)', async () => {
      setupMockFileSystem(standardTree('# nothing to ignore here\n\n', undefined))

      const files = await fileUtils.recurseFiles('/test')
      expect(files).to.have.lengthOf(0)
    })

    it('should exclude .ignore files themselves from results in patterns mode', async () => {
      setupMockFileSystem(standardTree('*.junk\n', '!nested.log\n'))

      const files = await fileUtils.recurseFiles('/test')
      const paths = resultPaths(files)

      expect(paths.every((path) => !path.endsWith('.ignore'))).to.equal(true)
      expect(paths).to.not.include('.ignore')
      expect(paths).to.not.include('sub/.ignore')
    })

    it('should apply patterns of a nested empty .ignore as a whole-directory flag', async () => {
      // Root pattern would not ignore sub/, but the empty sub/.ignore flags the whole subtree
      setupMockFileSystem(standardTree('*.junk\n', ''))

      const files = await fileUtils.recurseFiles('/test')
      const paths = resultPaths(files)

      expect(paths).to.include('keep.mp3')
      expect(paths).to.include('logs/a.log')
      expect(paths).to.not.include('drop.junk')
      expect(paths).to.not.include('sub/nested.log')
      expect(paths).to.not.include('sub/other.mp3')
      expect(paths).to.not.include('sub/drop.junk')
      expect(paths).to.not.include('sub/build/artifact.o')
      expect(paths).to.not.include('sub/deep/deeper.junk')
    })

    it('should handle a large tree with multiple .ignore files efficiently', async function () {
      this.timeout(15000)

      // Build a tree with 20 folders x 100 files plus a few .ignore files
      const entries = [{ path: '/big/.ignore', contents: 'skip*\n!skipkeep.mp3\n' }]
      for (let folderIndex = 0; folderIndex < 20; folderIndex++) {
        const folderPath = `/big/folder${folderIndex}`
        entries.push({ path: `${folderPath}/file0.mp3` })
        for (let fileIndex = 1; fileIndex < 100; fileIndex++) {
          entries.push({ path: `${folderPath}/file${fileIndex}.mp3` })
        }
        entries.push({ path: `${folderPath}/skipme${folderIndex}.junk` })
        if (folderIndex % 5 === 0) {
          entries.push({ path: `${folderPath}/.ignore`, contents: '*.junk\n' })
        }
      }
      setupMockFileSystem(entries)

      const start = Date.now()
      const files = await fileUtils.recurseFiles('/big')
      const durationMs = Date.now() - start

      const paths = resultPaths(files)
      // 20 folders x 101 files = 2020, minus the 20 skipme*.junk files matched by the root pattern
      expect(paths).to.have.lengthOf(2000)
      // All skip* files are ignored by the root pattern (skipkeep.mp3 was never created)
      expect(paths.some((path) => path.includes('skipme'))).to.equal(false)
      expect(durationMs).to.be.below(10000)
    })
  })

  describe('shouldIgnoreByIgnoreFiles (watcher parity)', () => {
    let existsSyncStub, readFileSyncStub

    /**
     * Stub the synchronous fs reads used by shouldIgnoreByIgnoreFiles
     * @param {Map<string, string>} ignoreFiles - .ignore file path to contents
     */
    function stubIgnoreFiles(ignoreFiles) {
      existsSyncStub = sinon.stub(fs, 'existsSync')
      existsSyncStub.callsFake((path) => ignoreFiles.has(String(path)))

      readFileSyncStub = sinon.stub(fs, 'readFileSync')
      readFileSyncStub.callsFake((path) => {
        const contents = ignoreFiles.get(String(path))
        if (contents !== undefined) return contents
        throw new Error(`ENOENT: no such file or directory, open '${path}'`)
      })

      sinon.stub(Logger, 'debug')
    }

    beforeEach(() => {
      global.isWin = process.platform === 'win32'
    })

    afterEach(() => {
      sinon.restore()
    })

    it('should ignore nothing when there are no .ignore files', () => {
      stubIgnoreFiles(new Map())

      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', '/Author/Book/file.mp3')).to.equal(false)
    })

    it('should apply root .ignore patterns to relative paths', () => {
      stubIgnoreFiles(new Map([['/lib/.ignore', '*.tmp\n!keep.tmp\n']]))

      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', '/drop.tmp')).to.equal(true)
      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', 'drop.tmp')).to.equal(true)
      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', '/keep.tmp')).to.equal(false)
      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', '/Author/Book/file.mp3')).to.equal(false)
    })

    it('should apply patterns from .ignore files in parent directories', () => {
      stubIgnoreFiles(
        new Map([
          ['/lib/.ignore', 'build/\n'],
          ['/lib/Author/.ignore', '*.log\n']
        ])
      )

      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', '/Author/Book/build/out.o')).to.equal(true)
      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', '/Author/Book/debug.log')).to.equal(true)
      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', '/Author/Book/file.mp3')).to.equal(false)
    })

    it('should treat empty .ignore files as ignoring the whole directory', () => {
      stubIgnoreFiles(new Map([['/lib/.ignore', '']]))

      expect(fileUtils.shouldIgnoreByIgnoreFiles('/lib', '/Author/Book/file.mp3')).to.equal(true)
    })
  })

  describe('isSameOrSubPath and isStrictSubPath', () => {
    let prevIsWin

    beforeEach(() => {
      prevIsWin = global.isWin
    })

    afterEach(() => {
      global.isWin = prevIsWin
    })

    it('identifies POSIX same paths, subpaths, and paths outside the parent', () => {
      global.isWin = false

      expect(fileUtils.isSameOrSubPath('/a/b', '/a/b')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('/a/b/', '/a/b')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('/a/b', '/a/b/')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('/a/b', '/a/b/c')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('/a/b', '/a/b/..foo')).to.equal(true)

      expect(fileUtils.isSameOrSubPath('/a/b', '/a/bc')).to.equal(false)
      expect(fileUtils.isSameOrSubPath('/a/b', '/a')).to.equal(false)
      expect(fileUtils.isSameOrSubPath('/a/b', '/a/b/../c')).to.equal(false)

      expect(fileUtils.isStrictSubPath('/a/b', '/a/b')).to.equal(false)
      expect(fileUtils.isStrictSubPath('/a/b/', '/a/b')).to.equal(false)
      expect(fileUtils.isStrictSubPath('/a/b', '/a/b/')).to.equal(false)
      expect(fileUtils.isStrictSubPath('/a/b', '/a/b/c')).to.equal(true)
      expect(fileUtils.isStrictSubPath('/a/b', '/a/b/..foo')).to.equal(true)
      expect(fileUtils.isStrictSubPath('/a/b', '/a/bc')).to.equal(false)
    })

    it('matches standard and Windows namespaced drive and UNC paths', () => {
      global.isWin = true

      expect(fileUtils.isSameOrSubPath('C:\\lib\\Author', '\\\\?\\C:\\lib\\Author')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('\\\\?\\C:\\lib\\Author', 'C:\\lib\\Author\\Book')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('C:/lib', '\\\\?\\C:\\lib\\Author')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('C:\\lib', 'C:\\lib\\..foo')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('\\\\server\\share\\lib', '\\\\?\\UNC\\server\\share\\lib\\Author')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('\\\\server/share/lib', '\\\\?\\UNC\\server\\share\\lib\\Author')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('\\\\?\\UNC\\server\\share\\lib', '\\\\server\\share\\lib\\Author')).to.equal(true)
      expect(fileUtils.isSameOrSubPath('\\\\?\\Volume{1234}\\lib', '\\\\?\\Volume{1234}\\lib\\Author')).to.equal(true)

      expect(fileUtils.isSameOrSubPath('C:\\lib', '\\\\?\\D:\\lib\\Author')).to.equal(false)
      expect(fileUtils.isSameOrSubPath('C:\\lib', 'C:\\lib2\\Author')).to.equal(false)
      expect(fileUtils.isSameOrSubPath('\\\\server\\share\\lib', '\\\\other\\share\\lib\\Author')).to.equal(false)
      expect(fileUtils.isSameOrSubPath('\\\\?\\UNC\\server\\share\\lib', '\\\\other\\share\\lib\\Author')).to.equal(false)
      expect(fileUtils.isSameOrSubPath('\\\\?\\C:\\lib', '\\\\?\\UNC\\server\\share\\lib')).to.equal(false)

      expect(fileUtils.isStrictSubPath('\\\\?\\C:\\lib\\Author', 'C:\\lib\\Author')).to.equal(false)
      expect(fileUtils.isStrictSubPath('\\\\?\\C:\\lib\\Author', 'C:\\lib\\Author\\Book')).to.equal(true)
      expect(fileUtils.isStrictSubPath('\\\\server\\share\\lib', '\\\\?\\UNC\\server\\share\\lib\\Author')).to.equal(true)
    })
  })
})
