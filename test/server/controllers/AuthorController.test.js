const { expect } = require('chai')
const { Sequelize } = require('sequelize')
const sinon = require('sinon')
const os = require('os')
const Path = require('path')
const fs = require('fs/promises')

const Database = require('../../../server/Database')
const AuthorController = require('../../../server/controllers/AuthorController')
const AuthorFinder = require('../../../server/finders/AuthorFinder')
const Logger = require('../../../server/Logger')
const CacheManager = require('../../../server/managers/CacheManager')
const SocketAuthority = require('../../../server/SocketAuthority')

const unsafeDescription = '<p>Hello</p><script>alert(1)</script><img src="x" onerror="alert(document.domain)"><a href="https://example.com">link</a>'
const safeDescription = '<p>Hello</p><a href="https://example.com">link</a>'

describe('AuthorController', () => {
  beforeEach(async () => {
    global.ServerSettings = {}
    Database.sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
    Database.sequelize.uppercaseFirst = (str) => (str ? `${str[0].toUpperCase()}${str.substr(1)}` : '')
    await Database.buildModels()

    sinon.stub(Logger, 'info')
    sinon.stub(Logger, 'debug')
  })

  afterEach(async () => {
    sinon.restore()

    // Clear all tables
    await Database.sequelize.sync({ force: true })
  })

  /**
   * @param {string} [description]
   */
  async function createAuthor(description) {
    const library = await Database.libraryModel.create({ name: 'Test Library', mediaType: 'book' })
    return Database.authorModel.create({
      name: 'Test Author',
      libraryId: library.id,
      description: description || null
    })
  }

  describe('update', () => {
    it('should store and return a sanitized description', async () => {
      const author = await createAuthor()
      const fakeReq = {
        body: {
          description: unsafeDescription
        },
        author
      }
      const fakeRes = {
        status: sinon.stub().returnsThis(),
        send: sinon.spy(),
        json: sinon.spy()
      }

      await AuthorController.update(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const response = fakeRes.json.firstCall.args[0]
      expect(response.updated).to.be.true
      expect(response.author.description).to.equal(safeDescription)
      expect(response.author.description).to.not.include('script')
      expect(response.author.description).to.not.include('onerror')

      const stored = await Database.authorModel.findByPk(author.id)
      expect(stored.description).to.equal(safeDescription)
    })

    it('should store null when sanitizing leaves an empty description', async () => {
      const author = await createAuthor('<p>Existing</p>')
      const fakeReq = {
        body: {
          description: '<script>alert(1)</script><img src="x" onerror="alert(1)">'
        },
        author
      }
      const fakeRes = {
        json: sinon.spy()
      }

      await AuthorController.update(fakeReq, fakeRes)

      const response = fakeRes.json.firstCall.args[0]
      expect(response.author.description).to.equal(null)

      const stored = await Database.authorModel.findByPk(author.id)
      expect(stored.description).to.equal(null)
    })
  })

  describe('toOldJSON', () => {
    it('should sanitize a stored description without rewriting the row', async () => {
      const author = await createAuthor(unsafeDescription)

      expect(author.toOldJSON().description).to.equal(safeDescription)
      expect(author.description).to.equal(unsafeDescription)

      const stored = await Database.authorModel.findByPk(author.id)
      expect(stored.description).to.equal(unsafeDescription)
      expect(stored.toOldJSON().description).to.equal(safeDescription)
    })
  })

  describe('match', () => {
    it('should store the sanitized Audnexus description', async () => {
      const author = await createAuthor()
      sinon.stub(AuthorFinder, 'findAuthorByASIN').resolves({
        asin: 'B00TEST000',
        name: 'Test Author',
        description: '<p>Bio</p><script>alert(1)</script>',
        image: null
      })

      const fakeReq = {
        body: {
          asin: 'B00TEST000'
        },
        author
      }
      const fakeRes = {
        status: sinon.stub().returnsThis(),
        send: sinon.spy(),
        json: sinon.spy()
      }

      await AuthorController.match(fakeReq, fakeRes)

      expect(fakeRes.json.calledOnce).to.be.true
      const response = fakeRes.json.firstCall.args[0]
      expect(response.updated).to.be.true
      expect(response.author.description).to.equal('<p>Bio</p>')

      const stored = await Database.authorModel.findByPk(author.id)
      expect(stored.description).to.equal('<p>Bio</p>')
    })
  })

  describe('uploadImage', () => {
    /** @type {string} */
    let root
    /** @type {import('../../../server/models/Author')} */
    let author
    /** @type {string | undefined} */
    let prevMetadataPath

    const uploadUser = {
      username: 'uploader',
      canUpload: true,
      canUpdate: true,
      canDelete: false,
      checkCanAccessLibrary: () => true
    }

    async function pathExists(targetPath) {
      try {
        await fs.access(targetPath)
        return true
      } catch {
        return false
      }
    }

    function mockRes() {
      return {
        statusCode: 200,
        body: undefined,
        status(code) {
          this.statusCode = code
          return this
        },
        send(body) {
          this.body = body
          return this
        },
        sendStatus(code) {
          this.statusCode = code
          return this
        },
        json(body) {
          this.body = body
          return this
        }
      }
    }

    /**
     * @param {string} name
     * @param {string} contents
     */
    function fakeUploadFile(name, contents) {
      const tempFilePath = Path.join(root, `tmp-${name}-${Math.random().toString(16).slice(2)}`)
      return {
        name,
        tempFilePath,
        async mv(destination) {
          await fs.writeFile(destination, contents)
          await fs.rm(tempFilePath, { force: true })
        }
      }
    }

    /**
     * @param {object} [overrides]
     */
    function imageRequest(overrides = {}) {
      return {
        user: uploadUser,
        author,
        body: {},
        files: {},
        ...overrides
      }
    }

    beforeEach(async () => {
      prevMetadataPath = global.MetadataPath
      root = await fs.mkdtemp(Path.join(os.tmpdir(), 'abs-author-image-'))
      global.MetadataPath = root
      author = await createAuthor()

      sinon.stub(Logger, 'warn')
      sinon.stub(Logger, 'error')
      sinon.stub(CacheManager, 'purgeImageCache')
      sinon.stub(SocketAuthority, 'libraryEmitter')
    })

    afterEach(async () => {
      sinon.restore()
      global.MetadataPath = prevMetadataPath
      if (root) {
        await fs.rm(root, { recursive: true, force: true })
      }
    })

    it('should save an uploaded image file and emit author_updated', async () => {
      const file = fakeUploadFile('photo.png', 'png-bytes')
      const req = imageRequest({ files: { image: file } })
      const res = mockRes()

      await AuthorController.uploadImage(req, res)

      expect(res.statusCode).to.equal(200)
      const expectedPath = Path.posix.join(root, 'authors', `${author.id}.png`)
      expect(res.body.author.imagePath).to.equal(expectedPath)
      expect(await fs.readFile(expectedPath, 'utf8')).to.equal('png-bytes')
      expect(await pathExists(file.tempFilePath)).to.equal(false)

      const stored = await Database.authorModel.findByPk(author.id)
      expect(stored.imagePath).to.equal(expectedPath)

      expect(SocketAuthority.libraryEmitter.calledWith('author_updated')).to.be.true
      // No previous image, so no cache to purge
      expect(CacheManager.purgeImageCache.called).to.be.false
    })

    it('should remove the old image file and purge the cache when the extension changes', async () => {
      await fs.mkdir(Path.join(root, 'authors'), { recursive: true })
      const oldPath = Path.join(root, 'authors', `${author.id}.jpg`)
      await fs.writeFile(oldPath, 'old-bytes')
      author.imagePath = oldPath
      await author.save()

      const req = imageRequest({ files: { image: fakeUploadFile('photo.png', 'new-bytes') } })
      const res = mockRes()

      await AuthorController.uploadImage(req, res)

      expect(res.statusCode).to.equal(200)
      const newPath = Path.posix.join(root, 'authors', `${author.id}.png`)
      expect(res.body.author.imagePath).to.equal(newPath)
      expect(await fs.readFile(newPath, 'utf8')).to.equal('new-bytes')
      expect(await pathExists(oldPath)).to.equal(false)
      expect(CacheManager.purgeImageCache.calledWith(author.id)).to.be.true
      expect(SocketAuthority.libraryEmitter.calledWith('author_updated')).to.be.true
    })

    it('should return 400 when the uploaded file has an unsupported image type', async () => {
      const req = imageRequest({ files: { image: fakeUploadFile('photo.gif', 'gif-bytes') } })
      const res = mockRes()

      await AuthorController.uploadImage(req, res)

      expect(res.statusCode).to.equal(400)
      expect(res.body).to.include('Invalid image type .gif')
      expect(await pathExists(Path.join(root, 'authors'))).to.equal(false)
    })

    it('should return 400 when no file or url is provided', async () => {
      const req = imageRequest()
      const res = mockRes()

      await AuthorController.uploadImage(req, res)

      expect(res.statusCode).to.equal(400)
      expect(res.body).to.equal(`Invalid request payload. 'url' not in request body`)
    })

    it('should keep the url flow unchanged', async () => {
      const saveAuthorImageStub = sinon
        .stub(AuthorFinder, 'saveAuthorImage')
        .resolves({ path: Path.posix.join(root, 'authors', `${author.id}.jpg`) })

      const req = imageRequest({ body: { url: 'https://example.com/photo.jpg' } })
      const res = mockRes()

      await AuthorController.uploadImage(req, res)

      expect(saveAuthorImageStub.calledOnceWith(author.id, 'https://example.com/photo.jpg')).to.be.true
      expect(res.statusCode).to.equal(200)
      const stored = await Database.authorModel.findByPk(author.id)
      expect(stored.imagePath).to.equal(Path.posix.join(root, 'authors', `${author.id}.jpg`))
      expect(SocketAuthority.libraryEmitter.calledWith('author_updated')).to.be.true
    })

    it('should return 400 for an invalid url without downloading', async () => {
      const saveAuthorImageStub = sinon.stub(AuthorFinder, 'saveAuthorImage').resolves({ path: '/unused' })

      const req = imageRequest({ body: { url: 'ftp://example.com/photo.jpg' } })
      const res = mockRes()

      await AuthorController.uploadImage(req, res)

      expect(res.statusCode).to.equal(400)
      expect(res.body).to.include('Invalid url')
      expect(saveAuthorImageStub.called).to.be.false
    })

    it('should return 403 when the user cannot upload', async () => {
      const req = imageRequest({
        user: { ...uploadUser, canUpload: false },
        files: { image: fakeUploadFile('photo.png', 'png-bytes') }
      })
      const res = mockRes()

      await AuthorController.uploadImage(req, res)

      expect(res.statusCode).to.equal(403)
      expect(await pathExists(Path.join(root, 'authors'))).to.equal(false)
    })

    it('middleware should return 403 when the user cannot update authors', async () => {
      const req = {
        method: 'POST',
        params: { id: author.id },
        user: {
          username: 'reader',
          canUpdate: false,
          checkCanAccessLibrary: () => true
        }
      }
      const res = {
        statusCode: 200,
        sendStatus(code) {
          this.statusCode = code
          return this
        }
      }

      await AuthorController.middleware(req, res)

      expect(res.statusCode).to.equal(403)
    })
  })
})
